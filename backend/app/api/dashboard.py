import math
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from sqlalchemy import func, text
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings
from app.core.deps import ROLE_SUPER_ADMIN, AuthContext, get_auth_context, require_roles
from app.core.events import ws_manager
from app.core.security import decode_token
from app.database.bootstrap import get_setting_int
from app.database.session import SessionLocal, get_db
from app.ml.forecasting import available_forecast_algorithms
from app.models.entities import (
    AnomalyEvent,
    Category,
    Inventory,
    InventoryMovement,
    ModelVersion,
    Notification,
    OrganizationMembership,
    Product,
    ProductBatch,
    PurchaseOrder,
    Sale,
    SaleItem,
    Supplier,
    SystemSetting,
)
from app.schemas.common import DemoImportRequest, SettingUpdateRequest
from app.services import storage
from app.services.inventory_service import apply_stock_movement, get_or_create_inventory
from app.services.notifications import evaluate_expiry_alerts

router = APIRouter(tags=["Dashboard, Analytics, Notifications & Settings"])


@router.get("/dashboard/summary")
def dashboard_summary(
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    category_id: Optional[int] = Query(default=None),
    product_id: Optional[int] = Query(default=None),
    warehouse_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    org_id = ctx.org_id
    pq = db.query(Product).options(joinedload(Product.inventory)).filter(Product.organization_id == org_id, Product.is_active.is_(True))
    if category_id:
        pq = pq.filter(Product.category_id == category_id)
    if product_id:
        pq = pq.filter(Product.id == product_id)
    products = pq.all()

    total_products = len(products)
    total_units = 0.0
    total_value = 0.0
    low_stock_count = 0
    oos_count = 0
    for p in products:
        inv = p.inventory
        curr = float(inv.current_stock) if inv else 0.0
        avail = float(inv.available_stock) if inv else 0.0
        total_units += curr
        total_value += curr * float(p.purchase_price or 0)
        if curr <= 0:
            oos_count += 1
        elif (float(p.min_stock_level) > 0 and avail <= float(p.min_stock_level)) or (
            float(p.reorder_threshold) > 0 and avail <= float(p.reorder_threshold)
        ):
            low_stock_count += 1

    sq = db.query(Sale).filter(Sale.organization_id == org_id, Sale.status.in_(["completed", "partially_returned"]))
    if start_date:
        sq = sq.filter(Sale.sale_date >= datetime.fromisoformat(start_date))
    if end_date:
        dt_end = datetime.fromisoformat(end_date)
        if len(end_date) == 10:
            dt_end = dt_end.replace(hour=23, minute=59, second=59)
        sq = sq.filter(Sale.sale_date <= dt_end)
    if warehouse_id:
        sq = sq.filter(Sale.warehouse_id == warehouse_id)
    sales_rows = sq.all()

    if category_id or product_id:
        valid_ids = {p.id for p in products}
        sale_ids = [s.id for s in sales_rows]
        if sale_ids:
            si_rows = db.query(SaleItem).filter(SaleItem.organization_id == org_id, SaleItem.sale_id.in_(sale_ids), SaleItem.product_id.in_(valid_ids)).all()
            revenue = sum(float(i.line_total or 0) for i in si_rows)
            cost_of_goods = sum(float(i.unit_cost or 0) * float((i.quantity or 0) - (i.returned_quantity or 0)) for i in si_rows)
            total_sales = len({i.sale_id for i in si_rows})
        else:
            revenue = 0.0
            cost_of_goods = 0.0
            total_sales = 0
    else:
        total_sales = len(sales_rows)
        revenue = sum(float(s.total_amount or 0) for s in sales_rows)
        cost_of_goods = sum(float(s.total_cost or 0) for s in sales_rows)

    po_q = db.query(PurchaseOrder).filter(PurchaseOrder.organization_id == org_id, PurchaseOrder.status != "cancelled")
    if start_date:
        po_q = po_q.filter(PurchaseOrder.created_at >= datetime.fromisoformat(start_date))
    if end_date:
        dt_end = datetime.fromisoformat(end_date)
        if len(end_date) == 10:
            dt_end = dt_end.replace(hour=23, minute=59, second=59)
        po_q = po_q.filter(PurchaseOrder.created_at <= dt_end)
    all_pos = po_q.all()
    purchase_costs = sum(float(p.total_amount or 0) for p in all_pos)
    pending_pos = sum(1 for p in all_pos if p.status in ("pending_approval", "approved", "partially_received"))

    warn_days = get_setting_int(db, org_id, "expiry_warning_days", 30)
    today = date.today()
    expiring_batches = db.query(ProductBatch).filter(ProductBatch.organization_id == org_id, ProductBatch.is_active.is_(True), ProductBatch.quantity > 0, ProductBatch.expiry_date.isnot(None)).all()
    expiring_count = sum(1 for b in expiring_batches if (b.expiry_date - today).days <= warn_days)
    expired_count = sum(1 for b in expiring_batches if (b.expiry_date - today).days < 0)

    active_forecasts = db.query(func.count(ModelVersion.id)).filter(ModelVersion.organization_id == org_id, ModelVersion.is_active.is_(True)).scalar() or 0
    open_anomalies = db.query(func.count(AnomalyEvent.id)).filter(AnomalyEvent.organization_id == org_id, AnomalyEvent.status == "open").scalar() or 0
    unread_notifs = db.query(func.count(Notification.id)).filter(Notification.organization_id == org_id, Notification.is_read.is_(False)).scalar() or 0
    demo_records = db.query(func.count(Product.id)).filter(Product.organization_id == org_id, Product.is_demo.is_(True)).scalar() or 0
    uncategorized_count = sum(1 for p in products if p.category_id is None)

    return {
        "organization_name": ctx.organization.name,
        "total_products": total_products,
        "uncategorized_products": uncategorized_count,
        "total_inventory_value": round(total_value, 2),
        "total_stock_units": round(total_units, 3),
        "low_stock_products": low_stock_count,
        "out_of_stock_products": oos_count,
        "total_sales": total_sales,
        "revenue": round(revenue, 2),
        "purchase_costs": round(purchase_costs, 2),
        "profit": round(revenue - cost_of_goods, 2) if (revenue > 0 and cost_of_goods > 0) else None,
        "expiring_batches": expiring_count,
        "expired_batches": expired_count,
        "pending_purchase_orders": pending_pos,
        "active_forecasts": int(active_forecasts),
        "open_anomalies": int(open_anomalies),
        "unread_notifications": int(unread_notifs),
        "has_demo_data": demo_records > 0,
        "is_empty": total_products == 0 and total_sales == 0,
    }


@router.get("/dashboard/charts")
def dashboard_charts(
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    granularity: str = Query(default="daily", pattern="^(daily|weekly|monthly)$"),
    category_id: Optional[int] = Query(default=None),
    warehouse_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    org_id = ctx.org_id
    sq = db.query(Sale).filter(Sale.organization_id == org_id, Sale.status.in_(["completed", "partially_returned"]))
    if start_date:
        sq = sq.filter(Sale.sale_date >= datetime.fromisoformat(start_date))
    if end_date:
        dt_end = datetime.fromisoformat(end_date)
        if len(end_date) == 10:
            dt_end = dt_end.replace(hour=23, minute=59, second=59)
        sq = sq.filter(Sale.sale_date <= dt_end)
    if warehouse_id:
        sq = sq.filter(Sale.warehouse_id == warehouse_id)
    sales_list = sq.order_by(Sale.sale_date.asc()).all()

    buckets: dict[str, dict] = {}
    for s in sales_list:
        d = s.sale_date.date() if s.sale_date else date.today()
        key = d.strftime("%Y-%m") if granularity == "monthly" else f"{d.isocalendar().year}-W{d.isocalendar().week:02d}" if granularity == "weekly" else d.isoformat()
        if key not in buckets:
            buckets[key] = {"period": key, "revenue": 0.0, "orders": 0, "cost": 0.0}
        buckets[key]["revenue"] = round(buckets[key]["revenue"] + float(s.total_amount or 0), 2)
        buckets[key]["cost"] = round(buckets[key]["cost"] + float(s.total_cost or 0), 2)
        buckets[key]["orders"] += 1
    sales_trends = [buckets[k] for k in sorted(buckets.keys())]

    pw_q = (
        db.query(Product.name, func.sum(SaleItem.quantity - SaleItem.returned_quantity).label("units"), func.sum(SaleItem.line_total).label("revenue"))
        .join(SaleItem, SaleItem.product_id == Product.id)
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(Sale.organization_id == org_id, Sale.status.in_(["completed", "partially_returned"]))
    )
    if category_id:
        pw_q = pw_q.filter(Product.category_id == category_id)
    if start_date:
        pw_q = pw_q.filter(Sale.sale_date >= datetime.fromisoformat(start_date))
    if end_date:
        dt_end = datetime.fromisoformat(end_date)
        if len(end_date) == 10:
            dt_end = dt_end.replace(hour=23, minute=59, second=59)
        pw_q = pw_q.filter(Sale.sale_date <= dt_end)
    product_sales = [{"product": r.name, "units": round(float(r.units or 0), 2), "revenue": round(float(r.revenue or 0), 2)} for r in pw_q.group_by(Product.id, Product.name).order_by(func.sum(SaleItem.line_total).desc()).limit(10).all()]

    cat_sales_q = (
        db.query(
            func.coalesce(Category.name, "Uncategorized").label("category"),
            func.sum(SaleItem.line_total).label("revenue"),
            func.sum(SaleItem.quantity - SaleItem.returned_quantity).label("units"),
        )
        .select_from(SaleItem)
        .join(Sale, Sale.id == SaleItem.sale_id)
        .join(Product, Product.id == SaleItem.product_id)
        .outerjoin(Category, Category.id == Product.category_id)
        .filter(Sale.organization_id == org_id, Sale.status.in_(["completed", "partially_returned"]))
    )
    if start_date:
        cat_sales_q = cat_sales_q.filter(Sale.sale_date >= datetime.fromisoformat(start_date))
    if end_date:
        dt_end = datetime.fromisoformat(end_date)
        if len(end_date) == 10:
            dt_end = dt_end.replace(hour=23, minute=59, second=59)
        cat_sales_q = cat_sales_q.filter(Sale.sale_date <= dt_end)
    if category_id:
        cat_sales_q = cat_sales_q.filter(Product.category_id == category_id)
    if warehouse_id:
        cat_sales_q = cat_sales_q.filter(Sale.warehouse_id == warehouse_id)
    cat_sales_rows = cat_sales_q.group_by(func.coalesce(Category.name, "Uncategorized")).all()
    category_performance = [
        {"category": r.category, "revenue": round(float(r.revenue or 0), 2), "units": round(float(r.units or 0), 2)}
        for r in cat_sales_rows
    ]

    val_q = (
        db.query(
            func.coalesce(Category.name, "Uncategorized").label("category"),
            func.sum(Inventory.current_stock * Product.purchase_price).label("value"),
            func.sum(Inventory.current_stock).label("units"),
            func.count(Product.id).label("product_count"),
        )
        .select_from(Product)
        .outerjoin(Inventory, Inventory.product_id == Product.id)
        .outerjoin(Category, Category.id == Product.category_id)
        .filter(Product.organization_id == org_id, Product.is_active.is_(True))
    )
    if category_id:
        val_q = val_q.filter(Product.category_id == category_id)
    val_rows = val_q.group_by(func.coalesce(Category.name, "Uncategorized")).all()
    inventory_valuation = [
        {
            "category": r.category,
            "value": round(float(r.value or 0), 2),
            "units": round(float(r.units or 0), 2),
            "product_count": int(r.product_count or 0),
        }
        for r in val_rows
        if float(r.value or 0) > 0 or float(r.units or 0) > 0
    ]

    # Category-wise product distribution directly from DB (includes every created category)
    cat_all = db.query(Category).filter(Category.organization_id == org_id).order_by(Category.name.asc()).all()
    cat_prod_map: dict[int | None, dict] = {
        c.id: {"category_id": c.id, "category": c.name, "product_count": 0, "units": 0.0, "value": 0.0}
        for c in cat_all
    }
    active_prods = (
        db.query(Product)
        .options(joinedload(Product.inventory))
        .filter(Product.organization_id == org_id, Product.is_active.is_(True))
        .all()
    )
    if category_id:
        active_prods = [p for p in active_prods if p.category_id == category_id]
        cat_prod_map = {k: v for k, v in cat_prod_map.items() if k == category_id}

    uncat_bucket = {"category_id": None, "category": "Uncategorized", "product_count": 0, "units": 0.0, "value": 0.0}
    for p in active_prods:
        qty = float(p.inventory.current_stock) if p.inventory else 0.0
        val = qty * float(p.purchase_price or 0)
        target = cat_prod_map.get(p.category_id)
        if target is not None:
            target["product_count"] += 1
            target["units"] = round(target["units"] + qty, 2)
            target["value"] = round(target["value"] + val, 2)
        else:
            uncat_bucket["product_count"] += 1
            uncat_bucket["units"] = round(uncat_bucket["units"] + qty, 2)
            uncat_bucket["value"] = round(uncat_bucket["value"] + val, 2)

    category_products = list(cat_prod_map.values())
    if uncat_bucket["product_count"] > 0:
        category_products.append(uncat_bucket)
    category_products.sort(key=lambda x: (-x["product_count"], x["category"]))

    mv_q = db.query(InventoryMovement).filter(InventoryMovement.organization_id == org_id).order_by(InventoryMovement.created_at.asc())
    if start_date:
        mv_q = mv_q.filter(InventoryMovement.created_at >= datetime.fromisoformat(start_date))
    if warehouse_id:
        mv_q = mv_q.filter(InventoryMovement.warehouse_id == warehouse_id)
    mv_buckets: dict[str, dict] = {}
    for m in mv_q.all():
        d_key = m.created_at.date().isoformat() if m.created_at else date.today().isoformat()
        if d_key not in mv_buckets:
            mv_buckets[d_key] = {"date": d_key, "inbound": 0.0, "outbound": 0.0}
        chg = float(m.quantity_changed or 0)
        if chg >= 0:
            mv_buckets[d_key]["inbound"] = round(mv_buckets[d_key]["inbound"] + chg, 2)
        else:
            mv_buckets[d_key]["outbound"] = round(mv_buckets[d_key]["outbound"] + abs(chg), 2)
    stock_movements = [mv_buckets[k] for k in sorted(mv_buckets.keys())][-30:]

    sup_rows = (
        db.query(Supplier.name, func.sum(PurchaseOrder.total_amount).label("spend"), func.count(PurchaseOrder.id).label("orders"))
        .join(PurchaseOrder, PurchaseOrder.supplier_id == Supplier.id)
        .filter(PurchaseOrder.organization_id == org_id, PurchaseOrder.status != "cancelled")
        .group_by(Supplier.id, Supplier.name).order_by(func.sum(PurchaseOrder.total_amount).desc()).limit(10).all()
    )
    supplier_performance = [{"supplier": r.name, "spend": round(float(r.spend or 0), 2), "orders": int(r.orders)} for r in sup_rows]

    return {
        "sales_trends": sales_trends,
        "product_sales": product_sales,
        "category_performance": category_performance,
        "category_products": category_products,
        "inventory_valuation": inventory_valuation,
        "stock_movements": stock_movements,
        "supplier_performance": supplier_performance,
    }


@router.get("/notifications")
def list_notifications(
    unread_only: bool = Query(default=False),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = db.query(Notification).filter(Notification.organization_id == ctx.org_id)
    if unread_only:
        q = q.filter(Notification.is_read.is_(False))
    rows = q.order_by(Notification.created_at.desc()).limit(100).all()
    return [
        {"id": n.id, "category": n.category, "severity": n.severity, "title": n.title, "message": n.message, "entity_type": n.entity_type, "entity_id": n.entity_id, "is_read": n.is_read, "read_at": n.read_at.isoformat() if n.read_at else None, "created_at": n.created_at.isoformat() if n.created_at else None}
        for n in rows
    ]


@router.post("/notifications/scan")
def scan_alerts(db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    return {"expiry_alerts_evaluated": evaluate_expiry_alerts(db, ctx.org_id)}


@router.post("/notifications/{notif_id}/read")
def mark_notification_read(notif_id: int, db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    n = db.query(Notification).filter(Notification.id == notif_id, Notification.organization_id == ctx.org_id).first()
    if not n:
        raise HTTPException(status_code=404, detail="Notification not found.")
    n.is_read = True
    n.read_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": n.id, "is_read": True}


@router.post("/notifications/read-all")
def mark_all_read(db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    now = datetime.now(timezone.utc)
    db.query(Notification).filter(Notification.organization_id == ctx.org_id, Notification.is_read.is_(False)).update({"is_read": True, "read_at": now})
    db.commit()
    return {"status": "ok"}


@router.get("/settings")
def get_settings_list(db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    rows = db.query(SystemSetting).filter(SystemSetting.organization_id == ctx.org_id).order_by(SystemSetting.key.asc()).all()
    return [{"key": r.key, "value": r.value, "value_type": r.value_type, "description": r.description, "updated_at": r.updated_at.isoformat() if r.updated_at else None} for r in rows]


@router.patch("/settings/{key}")
def update_setting(
    key: str,
    payload: SettingUpdateRequest,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN)),
):
    row = db.query(SystemSetting).filter(SystemSetting.organization_id == ctx.org_id, SystemSetting.key == key).first()
    if not row:
        raise HTTPException(status_code=404, detail="Setting key not found.")
    row.value = str(payload.value)
    if key == "currency_code":
        ctx.organization.currency_code = str(payload.value).upper()[:10]
    row.updated_by = ctx.user_id
    db.commit()
    return {"key": row.key, "value": row.value}


@router.get("/integrations/status")
async def integration_status(db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    db_ok = False
    db_dialect = db.bind.dialect.name if db.bind else "unknown"
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        pass

    llm_configured = bool(settings.LLM_API_KEY and settings.LLM_BASE_URL and settings.LLM_MODEL)
    fx_status = "not_configured"
    fx_detail = "Set EXTERNAL_FX_API_URL in server env to enable live currency exchange rates."
    if settings.EXTERNAL_FX_API_URL:
        try:
            async with httpx.AsyncClient(timeout=settings.EXTERNAL_WEBHOOK_TIMEOUT_SECONDS) as client:
                r = await client.get(settings.EXTERNAL_FX_API_URL)
                fx_status = "connected" if r.status_code == 200 else "error"
                fx_detail = f"Upstream HTTP {r.status_code}."
        except Exception:
            fx_status = "unreachable"
            fx_detail = "Unable to reach configured external FX API."

    return {
        "database": {"status": "connected" if db_ok else "disconnected", "engine": db_dialect},
        "storage": storage.storage_status(),
        "email_smtp": {"status": "configured" if settings.smtp_configured else "not_configured"},
        "ml_engine": {"status": "ready", "algorithms": available_forecast_algorithms()},
        "ai_assistant": {"status": "llm_configured" if llm_configured else "rule_based_fallback", "provider": settings.LLM_PROVIDER or "local_deterministic_sql"},
        "external_fx_api": {"status": fx_status, "detail": fx_detail},
    }


@router.post("/demo/import")
async def import_explicit_demo_data(
    payload: DemoImportRequest,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN)),
):
    if not settings.ALLOW_DEMO_DATA_IMPORT:
        raise HTTPException(status_code=403, detail="Demo data import is disabled in this environment.")
    if not payload.confirm:
        raise HTTPException(status_code=400, detail="Explicit confirmation required.")
    if db.query(Product).filter(Product.organization_id == ctx.org_id, Product.is_demo.is_(True)).count() > 0:
        raise HTTPException(status_code=409, detail="Demonstration data is already loaded for this organisation.")

    cat_names = ["Beverages (Demo)", "Snacks (Demo)", "Dairy (Demo)"]
    cats = {}
    for cn in cat_names:
        c = db.query(Category).filter(Category.organization_id == ctx.org_id, Category.name == cn).first()
        if not c:
            c = Category(organization_id=ctx.org_id, name=cn, description="Labelled demonstration category")
            db.add(c)
            db.flush()
        cats[cn] = c

    sup = Supplier(organization_id=ctx.org_id, name="Apex Wholesale Supply (Demo)", code=f"DEMO-{ctx.org_id}-01", email="demo-supplier@example.com", lead_time_days=5, is_demo=True)
    db.add(sup)
    db.flush()

    specs = [
        ("DEMO-COF-01", "Cold Brew Coffee 330ml (Demo)", "Beverages (Demo)", Decimal("1.50"), Decimal("3.50"), Decimal("45"), Decimal("20"), 4.2),
        ("DEMO-OAT-02", "Organic Oat Bar (Demo)", "Snacks (Demo)", Decimal("0.80"), Decimal("2.25"), Decimal("18"), Decimal("25"), 6.0),
        ("DEMO-YOG-03", "Greek Yogurt Cup (Demo)", "Dairy (Demo)", Decimal("1.20"), Decimal("2.95"), Decimal("12"), Decimal("15"), 3.5),
    ]
    created_prods = []
    today = date.today()
    for sku, name, cname, pprice, sprice, stock, min_lvl, base_d in specs:
        p = Product(organization_id=ctx.org_id, sku=sku, name=name, category_id=cats[cname].id, default_supplier_id=sup.id, purchase_price=pprice, selling_price=sprice, min_stock_level=min_lvl, reorder_threshold=min_lvl, safety_stock=min_lvl, is_demo=True)
        db.add(p)
        db.flush()
        get_or_create_inventory(db, ctx.org_id, p.id)
        apply_stock_movement(db, product=p, movement_type="opening", quantity_delta=stock, user_id=ctx.user_id, reason="[DEMO] Opening demonstration balance", reference_type="demo_import")
        if "Dairy" in cname:
            db.add(ProductBatch(organization_id=ctx.org_id, product_id=p.id, supplier_id=sup.id, batch_number=f"DEMO-B-{today.strftime('%y%m%d')}", initial_quantity=stock, quantity=stock, manufacturing_date=today - timedelta(days=10), expiry_date=today + timedelta(days=12), storage_location="Cold Room A (Demo)", unit_cost=pprice))
        created_prods.append((p, base_d))

    for d_offset in range(35, 0, -1):
        sale_dt = datetime.combine(today - timedelta(days=d_offset), datetime.min.time(), tzinfo=timezone.utc)
        for p, base_d in created_prods:
            qty = max(1, int(round(base_d * (1.0 + 0.25 * math.sin(d_offset * 2 * math.pi / 7.0)))))
            qty_dec = Decimal(str(qty))
            lt = (qty_dec * p.selling_price).quantize(Decimal("0.01"))
            sale = Sale(organization_id=ctx.org_id, invoice_number=f"DEMO-{sale_dt.strftime('%Y%m%d')}-{p.sku}-{uuid.uuid4().hex[:3].upper()}", sale_date=sale_dt, customer_name="Demonstration Customer", status="completed", subtotal=lt, total_amount=lt, total_cost=(qty_dec * p.purchase_price).quantize(Decimal("0.01")), user_id=ctx.user_id, source="demo_import", is_demo=True)
            db.add(sale)
            db.flush()
            db.add(SaleItem(organization_id=ctx.org_id, sale_id=sale.id, product_id=p.id, quantity=qty_dec, unit_price=p.selling_price, unit_cost=p.purchase_price, line_total=lt))

    db.commit()
    evaluate_expiry_alerts(db, ctx.org_id)
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"demo": True})
    return {"status": "imported", "message": "Demonstration dataset imported exclusively for your organisation."}


@router.delete("/demo/clear")
async def clear_demo_data(
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN)),
):
    for s in db.query(Sale).filter(Sale.organization_id == ctx.org_id, Sale.is_demo.is_(True)).all():
        db.delete(s)
    for p in db.query(Product).filter(Product.organization_id == ctx.org_id, Product.is_demo.is_(True)).all():
        db.delete(p)
    for sup in db.query(Supplier).filter(Supplier.organization_id == ctx.org_id, Supplier.is_demo.is_(True)).all():
        db.delete(sup)
    db.query(Category).filter(Category.organization_id == ctx.org_id, Category.name.like("%(Demo)")).delete(synchronize_session=False)
    db.query(Notification).filter(Notification.organization_id == ctx.org_id, Notification.title.like("%(Demo)%")).delete(synchronize_session=False)
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"demo_cleared": True})
    return {"status": "cleared", "message": "Demonstration records removed for your organisation."}


# ---------------- ORG-ISOLATED WEBSOCKET LIVE UPDATES ----------------
@router.websocket("/ws/live")
async def websocket_live(websocket: WebSocket, token: Optional[str] = Query(default=None)):
    if not token:
        await websocket.close(code=1008)
        return
    payload = decode_token(token)
    if not payload or payload.get("type") != "access" or not payload.get("org_id"):
        await websocket.close(code=1008)
        return

    user_id = int(payload["sub"])
    org_id = int(payload["org_id"])
    # Verify active membership on server side before subscribing to org channel
    db = SessionLocal()
    try:
        mem = (
            db.query(OrganizationMembership)
            .filter(
                OrganizationMembership.user_id == user_id,
                OrganizationMembership.organization_id == org_id,
                OrganizationMembership.is_active.is_(True),
            )
            .first()
        )
        if not mem:
            await websocket.close(code=1008)
            return
    finally:
        db.close()

    await ws_manager.connect(websocket, org_id)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket, org_id)
    except Exception:
        ws_manager.disconnect(websocket, org_id)

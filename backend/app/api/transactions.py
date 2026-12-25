import uuid
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.core.deps import (
    ROLE_INVENTORY_MANAGER,
    ROLE_SALES_STAFF,
    ROLE_SUPER_ADMIN,
    AuthContext,
    get_auth_context,
    log_audit,
    require_roles,
)
from app.core.events import ws_manager
from app.database.session import get_db
from app.models.entities import (
    GoodsReceipt,
    GoodsReceiptItem,
    Product,
    ProductBatch,
    PurchaseOrder,
    PurchaseOrderItem,
    Sale,
    SaleItem,
    Supplier,
    Warehouse,
)
from app.schemas.common import (
    GoodsReceiptCreateRequest,
    POActionRequest,
    POCreateRequest,
    POPaymentUpdateRequest,
    SaleCreateRequest,
    SaleReturnRequest,
)
from app.services.inventory_service import apply_stock_movement, get_or_create_inventory
from app.services.notifications import create_notification, evaluate_expiry_alerts

router = APIRouter(tags=["Sales, Purchase Orders & Goods Receipts"])


def _gen_invoice() -> str:
    return f"INV-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:5].upper()}"


def _gen_po() -> str:
    return f"PO-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:5].upper()}"


def _gen_grn() -> str:
    return f"GRN-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:5].upper()}"


def _serialize_sale(s: Sale) -> dict:
    return {
        "id": s.id,
        "invoice_number": s.invoice_number,
        "sale_date": s.sale_date.isoformat() if s.sale_date else None,
        "customer_name": s.customer_name,
        "customer_email": s.customer_email,
        "status": s.status,
        "subtotal": float(s.subtotal or 0),
        "discount_amount": float(s.discount_amount or 0),
        "tax_amount": float(s.tax_amount or 0),
        "total_amount": float(s.total_amount or 0),
        "total_cost": float(s.total_cost or 0),
        "payment_method": s.payment_method,
        "notes": s.notes,
        "source": s.source,
        "is_demo": s.is_demo,
        "warehouse_id": s.warehouse_id,
        "user_name": s.user.full_name if s.user else None,
        "items": [
            {
                "id": it.id,
                "product_id": it.product_id,
                "product_name": it.product.name if it.product else None,
                "sku": it.product.sku if it.product else None,
                "batch_id": it.batch_id,
                "quantity": float(it.quantity),
                "returned_quantity": float(it.returned_quantity or 0),
                "unit_price": float(it.unit_price),
                "unit_cost": float(it.unit_cost or 0),
                "discount_amount": float(it.discount_amount or 0),
                "tax_rate": float(it.tax_rate or 0),
                "tax_amount": float(it.tax_amount or 0),
                "line_total": float(it.line_total),
            }
            for it in s.items
        ],
        "created_at": s.created_at.isoformat() if s.created_at else None,
    }


@router.get("/sales")
def list_sales(
    search: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None),
    start_date: Optional[str] = Query(default=None),
    end_date: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = (
        db.query(Sale)
        .options(joinedload(Sale.items).joinedload(SaleItem.product), joinedload(Sale.user))
        .filter(Sale.organization_id == ctx.org_id)
    )
    if search:
        s = f"%{search.strip()}%"
        q = q.filter(or_(Sale.invoice_number.ilike(s), Sale.customer_name.ilike(s), Sale.customer_email.ilike(s)))
    if status_filter:
        q = q.filter(Sale.status == status_filter)
    if start_date:
        q = q.filter(Sale.sale_date >= datetime.fromisoformat(start_date))
    if end_date:
        dt_end = datetime.fromisoformat(end_date)
        if len(end_date) == 10:
            dt_end = dt_end.replace(hour=23, minute=59, second=59)
        q = q.filter(Sale.sale_date <= dt_end)
    rows = q.order_by(Sale.sale_date.desc(), Sale.id.desc()).limit(limit).all()
    return [_serialize_sale(r) for r in rows]


@router.get("/sales/{sale_id}")
def get_sale(sale_id: int, db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    s = (
        db.query(Sale)
        .options(joinedload(Sale.items).joinedload(SaleItem.product), joinedload(Sale.user))
        .filter(Sale.id == sale_id, Sale.organization_id == ctx.org_id)
        .first()
    )
    if not s:
        raise HTTPException(status_code=404, detail="Sale not found.")
    return _serialize_sale(s)


@router.post("/sales", status_code=status.HTTP_201_CREATED)
async def create_sale(
    payload: SaleCreateRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER, ROLE_SALES_STAFF)),
):
    if payload.warehouse_id and not db.query(Warehouse).filter(Warehouse.id == payload.warehouse_id, Warehouse.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    try:
        sale = Sale(
            organization_id=ctx.org_id,
            invoice_number=_gen_invoice(),
            sale_date=payload.sale_date or datetime.now(timezone.utc),
            customer_name=payload.customer_name,
            customer_email=payload.customer_email,
            payment_method=payload.payment_method or "cash",
            notes=payload.notes,
            warehouse_id=payload.warehouse_id,
            user_id=ctx.user_id,
            status="completed",
            source="pos",
        )
        db.add(sale)
        db.flush()

        subtotal = Decimal("0.00")
        total_tax = Decimal("0.00")
        total_cost = Decimal("0.00")

        for item in payload.items:
            product = (
                db.query(Product)
                .filter(
                    Product.id == item.product_id,
                    Product.organization_id == ctx.org_id,
                    Product.is_active.is_(True),
                )
                .first()
            )
            if not product:
                raise HTTPException(status_code=404, detail=f"Product ID {item.product_id} not found.")

            qty = Decimal(item.quantity)
            unit_price = Decimal(item.unit_price) if item.unit_price is not None else Decimal(product.selling_price or 0)
            unit_cost = Decimal(product.purchase_price or 0)
            line_sub = (qty * unit_price) - Decimal(item.discount_amount or 0)
            if line_sub < 0:
                raise HTTPException(status_code=400, detail=f"Discount exceeds line total for {product.name}.")
            tax_rate = Decimal(product.tax_rate or 0)
            tax_amt = (line_sub * tax_rate / Decimal("100")).quantize(Decimal("0.01"))
            line_total = (line_sub + tax_amt).quantize(Decimal("0.01"))

            if item.batch_id:
                batch = (
                    db.query(ProductBatch)
                    .filter(
                        ProductBatch.id == item.batch_id,
                        ProductBatch.organization_id == ctx.org_id,
                        ProductBatch.product_id == product.id,
                    )
                    .first()
                )
                if not batch:
                    raise HTTPException(status_code=404, detail="Selected batch not found.")
                if Decimal(batch.quantity) < qty:
                    raise HTTPException(status_code=400, detail=f"Insufficient stock in batch {batch.batch_number}.")
                batch.quantity = Decimal(batch.quantity) - qty

            db.add(
                SaleItem(
                    organization_id=ctx.org_id,
                    sale_id=sale.id,
                    product_id=product.id,
                    batch_id=item.batch_id,
                    quantity=qty,
                    unit_price=unit_price,
                    unit_cost=unit_cost,
                    discount_amount=Decimal(item.discount_amount or 0),
                    tax_rate=tax_rate,
                    tax_amount=tax_amt,
                    line_total=line_total,
                )
            )

            apply_stock_movement(
                db,
                product=product,
                movement_type="sale",
                quantity_delta=-qty,
                user_id=ctx.user_id,
                warehouse_id=payload.warehouse_id,
                reason=f"Sale invoice {sale.invoice_number}",
                reference_type="sale",
                reference_id=sale.id,
            )

            subtotal += line_sub
            total_tax += tax_amt
            total_cost += qty * unit_cost

        order_discount = Decimal(payload.discount_amount or 0)
        grand_total = max(Decimal("0.00"), (subtotal - order_discount + total_tax).quantize(Decimal("0.01")))
        sale.subtotal = subtotal.quantize(Decimal("0.01"))
        sale.discount_amount = order_discount.quantize(Decimal("0.01"))
        sale.tax_amount = total_tax.quantize(Decimal("0.01"))
        sale.total_amount = grand_total
        sale.total_cost = total_cost.quantize(Decimal("0.01"))

        log_audit(
            db,
            organization_id=ctx.org_id,
            user_id=ctx.user_id,
            action="sale_created",
            entity_type="sale",
            entity_id=sale.id,
            details={"invoice": sale.invoice_number, "total": str(grand_total)},
            request=request,
        )
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise HTTPException(status_code=500, detail="Failed to record sale transaction.")

    sale = (
        db.query(Sale)
        .options(joinedload(Sale.items).joinedload(SaleItem.product), joinedload(Sale.user))
        .filter(Sale.id == sale.id, Sale.organization_id == ctx.org_id)
        .first()
    )
    await ws_manager.broadcast_org(ctx.org_id, "sale_created", {"sale_id": sale.id, "invoice_number": sale.invoice_number})
    return _serialize_sale(sale)


@router.post("/sales/{sale_id}/return")
async def return_sale_items(
    sale_id: int,
    payload: SaleReturnRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER, ROLE_SALES_STAFF)),
):
    sale = (
        db.query(Sale)
        .options(joinedload(Sale.items))
        .filter(Sale.id == sale_id, Sale.organization_id == ctx.org_id)
        .first()
    )
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found.")
    if sale.status == "cancelled":
        raise HTTPException(status_code=400, detail="Cannot return items from a cancelled sale.")

    item_map = {it.id: it for it in sale.items}
    try:
        for req_item in payload.items:
            si = item_map.get(req_item.sale_item_id)
            if not si:
                raise HTTPException(status_code=404, detail=f"Sale item {req_item.sale_item_id} not found.")
            returnable = Decimal(si.quantity) - Decimal(si.returned_quantity or 0)
            if req_item.quantity > returnable:
                raise HTTPException(status_code=400, detail=f"Cannot return {req_item.quantity}; only {returnable} returnable.")
            si.returned_quantity = Decimal(si.returned_quantity or 0) + Decimal(req_item.quantity)
            product = db.query(Product).filter(Product.id == si.product_id, Product.organization_id == ctx.org_id).first()
            if product:
                apply_stock_movement(
                    db,
                    product=product,
                    movement_type="sale_return",
                    quantity_delta=Decimal(req_item.quantity),
                    user_id=ctx.user_id,
                    warehouse_id=sale.warehouse_id,
                    reason=f"Return on {sale.invoice_number}: {payload.reason}",
                    reference_type="sale",
                    reference_id=sale.id,
                )
            if si.batch_id:
                batch = db.query(ProductBatch).filter(ProductBatch.id == si.batch_id, ProductBatch.organization_id == ctx.org_id).first()
                if batch:
                    batch.quantity = Decimal(batch.quantity) + Decimal(req_item.quantity)

        all_returned = all(Decimal(it.returned_quantity or 0) >= Decimal(it.quantity) for it in sale.items)
        sale.status = "returned" if all_returned else "partially_returned"
        log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="sale_returned", entity_type="sale", entity_id=sale.id, details={"status": sale.status}, request=request)
        db.commit()
    except HTTPException:
        db.rollback()
        raise

    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"sale_id": sale.id})
    return {"status": sale.status, "sale_id": sale.id}


@router.post("/sales/{sale_id}/cancel")
async def cancel_sale(
    sale_id: int,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    sale = (
        db.query(Sale)
        .options(joinedload(Sale.items))
        .filter(Sale.id == sale_id, Sale.organization_id == ctx.org_id)
        .first()
    )
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found.")
    if sale.status in ("cancelled", "returned"):
        raise HTTPException(status_code=400, detail=f"Sale is already {sale.status}.")

    for si in sale.items:
        remaining = Decimal(si.quantity) - Decimal(si.returned_quantity or 0)
        if remaining > 0:
            product = db.query(Product).filter(Product.id == si.product_id, Product.organization_id == ctx.org_id).first()
            if product:
                apply_stock_movement(
                    db,
                    product=product,
                    movement_type="cancellation_reversal",
                    quantity_delta=remaining,
                    user_id=ctx.user_id,
                    warehouse_id=sale.warehouse_id,
                    reason=f"Cancelled sale {sale.invoice_number}",
                    reference_type="sale",
                    reference_id=sale.id,
                )
            si.returned_quantity = si.quantity
            if si.batch_id:
                batch = db.query(ProductBatch).filter(ProductBatch.id == si.batch_id, ProductBatch.organization_id == ctx.org_id).first()
                if batch:
                    batch.quantity = Decimal(batch.quantity) + remaining

    sale.status = "cancelled"
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="sale_cancelled", entity_type="sale", entity_id=sale.id, request=request)
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"sale_id": sale.id})
    return {"status": "cancelled", "sale_id": sale.id}


# ---------------- PURCHASE ORDERS ----------------
def _serialize_po(po: PurchaseOrder) -> dict:
    return {
        "id": po.id,
        "po_number": po.po_number,
        "supplier_id": po.supplier_id,
        "supplier_name": po.supplier.name if po.supplier else None,
        "warehouse_id": po.warehouse_id,
        "warehouse_name": po.warehouse.name if po.warehouse else None,
        "status": po.status,
        "expected_delivery_date": po.expected_delivery_date.isoformat() if po.expected_delivery_date else None,
        "subtotal": float(po.subtotal or 0),
        "tax_amount": float(po.tax_amount or 0),
        "total_amount": float(po.total_amount or 0),
        "amount_paid": float(po.amount_paid or 0),
        "balance_due": float(max(Decimal("0"), Decimal(po.total_amount or 0) - Decimal(po.amount_paid or 0))) if po.status != "cancelled" else 0.0,
        "payment_status": po.payment_status or "unpaid",
        "notes": po.notes,
        "approved_at": po.approved_at.isoformat() if po.approved_at else None,
        "created_at": po.created_at.isoformat() if po.created_at else None,
        "items": [
            {
                "id": it.id,
                "product_id": it.product_id,
                "product_name": it.product.name if it.product else None,
                "sku": it.product.sku if it.product else None,
                "quantity_ordered": float(it.quantity_ordered),
                "quantity_received": float(it.quantity_received or 0),
                "quantity_pending": float(max(Decimal("0"), Decimal(it.quantity_ordered) - Decimal(it.quantity_received or 0))),
                "unit_cost": float(it.unit_cost),
                "tax_rate": float(it.tax_rate or 0),
                "line_total": float(it.line_total),
            }
            for it in po.items
        ],
        "receipts_count": len(po.receipts) if po.receipts else 0,
    }


@router.get("/purchase-orders")
def list_purchase_orders(
    status_filter: Optional[str] = Query(default=None),
    supplier_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = (
        db.query(PurchaseOrder)
        .options(
            joinedload(PurchaseOrder.supplier),
            joinedload(PurchaseOrder.warehouse),
            joinedload(PurchaseOrder.items).joinedload(PurchaseOrderItem.product),
            joinedload(PurchaseOrder.receipts),
        )
        .filter(PurchaseOrder.organization_id == ctx.org_id)
    )
    if status_filter:
        q = q.filter(PurchaseOrder.status == status_filter)
    if supplier_id:
        q = q.filter(PurchaseOrder.supplier_id == supplier_id)
    rows = q.order_by(PurchaseOrder.created_at.desc()).all()
    return [_serialize_po(r) for r in rows]


@router.post("/purchase-orders", status_code=status.HTTP_201_CREATED)
async def create_purchase_order(
    payload: POCreateRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    supplier = db.query(Supplier).filter(Supplier.id == payload.supplier_id, Supplier.organization_id == ctx.org_id).first()
    if not supplier:
        raise HTTPException(status_code=404, detail="Supplier not found.")
    if payload.warehouse_id and not db.query(Warehouse).filter(Warehouse.id == payload.warehouse_id, Warehouse.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=404, detail="Warehouse not found.")

    po = PurchaseOrder(
        organization_id=ctx.org_id,
        po_number=_gen_po(),
        supplier_id=supplier.id,
        warehouse_id=payload.warehouse_id,
        expected_delivery_date=payload.expected_delivery_date,
        notes=payload.notes,
        status="pending_approval" if payload.submit_for_approval else "draft",
        created_by=ctx.user_id,
    )
    db.add(po)
    db.flush()

    subtotal = Decimal("0.00")
    total_tax = Decimal("0.00")
    for item in payload.items:
        prod = db.query(Product).filter(Product.id == item.product_id, Product.organization_id == ctx.org_id).first()
        if not prod:
            raise HTTPException(status_code=404, detail=f"Product ID {item.product_id} not found.")
        unit_cost = Decimal(item.unit_cost) if item.unit_cost is not None else Decimal(prod.purchase_price or 0)
        tax_rate = Decimal(item.tax_rate) if item.tax_rate is not None else Decimal(prod.tax_rate or 0)
        line_sub = Decimal(item.quantity_ordered) * unit_cost
        tax_amt = (line_sub * tax_rate / Decimal("100")).quantize(Decimal("0.01"))
        line_total = (line_sub + tax_amt).quantize(Decimal("0.01"))
        db.add(
            PurchaseOrderItem(
                organization_id=ctx.org_id,
                purchase_order_id=po.id,
                product_id=prod.id,
                quantity_ordered=item.quantity_ordered,
                unit_cost=unit_cost,
                tax_rate=tax_rate,
                line_total=line_total,
            )
        )
        subtotal += line_sub
        total_tax += tax_amt

    po.subtotal = subtotal.quantize(Decimal("0.01"))
    po.tax_amount = total_tax.quantize(Decimal("0.01"))
    po.total_amount = (subtotal + total_tax).quantize(Decimal("0.01"))

    create_notification(
        db,
        organization_id=ctx.org_id,
        category="purchase_order",
        severity="info",
        title=f"Purchase order created: {po.po_number}",
        message=f"PO for {supplier.name} created ({po.status}), total {po.total_amount}.",
        entity_type="purchase_order",
        entity_id=po.id,
        dedup_key=f"po:created:{po.id}",
    )
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="po_created", entity_type="purchase_order", entity_id=po.id, details={"po_number": po.po_number}, request=request)
    db.commit()
    po = (
        db.query(PurchaseOrder)
        .options(
            joinedload(PurchaseOrder.supplier),
            joinedload(PurchaseOrder.warehouse),
            joinedload(PurchaseOrder.items).joinedload(PurchaseOrderItem.product),
            joinedload(PurchaseOrder.receipts),
        )
        .filter(PurchaseOrder.id == po.id, PurchaseOrder.organization_id == ctx.org_id)
        .first()
    )
    await ws_manager.broadcast_org(ctx.org_id, "po_updated", {"po_id": po.id})
    return _serialize_po(po)


@router.post("/purchase-orders/{po_id}/submit")
async def submit_po(
    po_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    po = db.query(PurchaseOrder).filter(PurchaseOrder.id == po_id, PurchaseOrder.organization_id == ctx.org_id).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase order not found.")
    if po.status != "draft":
        raise HTTPException(status_code=400, detail="Only draft purchase orders can be submitted.")
    po.status = "pending_approval"
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "po_updated", {"po_id": po.id})
    return {"status": po.status}


@router.post("/purchase-orders/{po_id}/approve")
async def approve_po(
    po_id: int,
    payload: POActionRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    po = db.query(PurchaseOrder).options(joinedload(PurchaseOrder.items)).filter(PurchaseOrder.id == po_id, PurchaseOrder.organization_id == ctx.org_id).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase order not found.")
    if po.status not in ("draft", "pending_approval"):
        raise HTTPException(status_code=400, detail=f"Cannot approve PO in status '{po.status}'.")
    po.status = "approved"
    po.approved_by = ctx.user_id
    po.approved_at = datetime.now(timezone.utc)
    if payload.notes:
        po.notes = (po.notes + "\n" if po.notes else "") + payload.notes

    for it in po.items:
        inv = get_or_create_inventory(db, ctx.org_id, it.product_id)
        inv.incoming_stock = Decimal(inv.incoming_stock or 0) + Decimal(it.quantity_ordered)

    create_notification(
        db,
        organization_id=ctx.org_id,
        category="purchase_order",
        severity="info",
        title=f"PO approved: {po.po_number}",
        message=f"Purchase order {po.po_number} approved and awaiting goods receipt.",
        entity_type="purchase_order",
        entity_id=po.id,
        dedup_key=f"po:approved:{po.id}",
    )
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="po_approved", entity_type="purchase_order", entity_id=po.id, request=request)
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "po_updated", {"po_id": po.id})
    return {"status": po.status}


@router.post("/purchase-orders/{po_id}/cancel")
async def cancel_po(
    po_id: int,
    payload: POActionRequest,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    po = db.query(PurchaseOrder).options(joinedload(PurchaseOrder.items)).filter(PurchaseOrder.id == po_id, PurchaseOrder.organization_id == ctx.org_id).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase order not found.")
    if po.status in ("completed", "cancelled", "partially_received"):
        raise HTTPException(status_code=400, detail=f"Cannot cancel PO in status '{po.status}'.")
    if po.status == "approved":
        for it in po.items:
            inv = get_or_create_inventory(db, ctx.org_id, it.product_id)
            inv.incoming_stock = max(Decimal("0"), Decimal(inv.incoming_stock or 0) - Decimal(it.quantity_ordered))
    po.status = "cancelled"
    if payload.notes:
        po.notes = (po.notes + "\n" if po.notes else "") + payload.notes
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="po_cancelled", entity_type="purchase_order", entity_id=po.id)
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "po_updated", {"po_id": po.id})
    return {"status": po.status}


@router.post("/purchase-orders/{po_id}/receive", status_code=status.HTTP_201_CREATED)
async def receive_goods(
    po_id: int,
    payload: GoodsReceiptCreateRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    po = db.query(PurchaseOrder).options(joinedload(PurchaseOrder.items)).filter(PurchaseOrder.id == po_id, PurchaseOrder.organization_id == ctx.org_id).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase order not found.")
    if po.status not in ("approved", "partially_received"):
        raise HTTPException(status_code=400, detail="Goods can only be received for approved or partially received POs.")

    item_map = {it.id: it for it in po.items}
    wh_id = payload.warehouse_id or po.warehouse_id

    try:
        grn = GoodsReceipt(
            organization_id=ctx.org_id,
            receipt_number=_gen_grn(),
            purchase_order_id=po.id,
            warehouse_id=wh_id,
            received_date=payload.received_date or datetime.now(timezone.utc),
            notes=payload.notes,
            received_by=ctx.user_id,
        )
        db.add(grn)
        db.flush()

        any_received = False
        for req_it in payload.items:
            po_item = item_map.get(req_it.purchase_order_item_id)
            if not po_item:
                raise HTTPException(status_code=404, detail=f"PO item {req_it.purchase_order_item_id} not found.")
            good_qty = Decimal(req_it.quantity_received)
            dmg_qty = Decimal(req_it.damaged_quantity or 0)
            total_delivered = good_qty + dmg_qty
            if total_delivered <= 0:
                continue
            pending = Decimal(po_item.quantity_ordered) - Decimal(po_item.quantity_received or 0)
            if total_delivered > pending:
                raise HTTPException(status_code=400, detail=f"Received ({total_delivered}) exceeds pending ({pending}).")
            any_received = True
            product = db.query(Product).filter(Product.id == po_item.product_id, Product.organization_id == ctx.org_id).first()
            po_item.quantity_received = Decimal(po_item.quantity_received or 0) + total_delivered

            inv = get_or_create_inventory(db, ctx.org_id, po_item.product_id)
            inv.incoming_stock = max(Decimal("0"), Decimal(inv.incoming_stock or 0) - total_delivered)

            db.add(
                GoodsReceiptItem(
                    organization_id=ctx.org_id,
                    goods_receipt_id=grn.id,
                    purchase_order_item_id=po_item.id,
                    product_id=po_item.product_id,
                    quantity_received=good_qty,
                    damaged_quantity=dmg_qty,
                    batch_number=req_it.batch_number,
                    manufacturing_date=req_it.manufacturing_date,
                    expiry_date=req_it.expiry_date,
                    storage_location=req_it.storage_location,
                    unit_cost=po_item.unit_cost,
                )
            )

            if good_qty > 0 and product:
                apply_stock_movement(
                    db,
                    product=product,
                    movement_type="purchase_receipt",
                    quantity_delta=good_qty,
                    user_id=ctx.user_id,
                    warehouse_id=wh_id,
                    reason=f"Goods receipt {grn.receipt_number} for {po.po_number}",
                    reference_type="goods_receipt",
                    reference_id=grn.id,
                )
            if dmg_qty > 0 and product:
                inv.damaged_stock = Decimal(inv.damaged_stock or 0) + dmg_qty

            if req_it.batch_number and good_qty > 0 and product:
                existing_batch = (
                    db.query(ProductBatch)
                    .filter(
                        ProductBatch.organization_id == ctx.org_id,
                        ProductBatch.product_id == product.id,
                        ProductBatch.batch_number == req_it.batch_number.strip(),
                    )
                    .first()
                )
                if existing_batch:
                    existing_batch.quantity = Decimal(existing_batch.quantity) + good_qty
                else:
                    db.add(
                        ProductBatch(
                            organization_id=ctx.org_id,
                            product_id=product.id,
                            warehouse_id=wh_id,
                            supplier_id=po.supplier_id,
                            batch_number=req_it.batch_number.strip(),
                            initial_quantity=good_qty,
                            quantity=good_qty,
                            manufacturing_date=req_it.manufacturing_date,
                            expiry_date=req_it.expiry_date,
                            storage_location=req_it.storage_location,
                            unit_cost=po_item.unit_cost,
                        )
                    )

        if not any_received:
            raise HTTPException(status_code=400, detail="Enter at least one positive received quantity.")

        all_complete = all(Decimal(it.quantity_received or 0) >= Decimal(it.quantity_ordered) for it in po.items)
        po.status = "completed" if all_complete else "partially_received"

        create_notification(
            db,
            organization_id=ctx.org_id,
            category="purchase_order",
            severity="info",
            title=f"Goods received: {grn.receipt_number}",
            message=f"Received goods against {po.po_number}. Status is now '{po.status}'.",
            entity_type="purchase_order",
            entity_id=po.id,
            dedup_key=f"grn:{grn.id}",
        )
        log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="goods_received", entity_type="goods_receipt", entity_id=grn.id, details={"po_number": po.po_number, "receipt_number": grn.receipt_number}, request=request)
        db.commit()
    except HTTPException:
        db.rollback()
        raise

    evaluate_expiry_alerts(db, ctx.org_id)
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"po_id": po.id, "grn_id": grn.id})
    return {"receipt_number": grn.receipt_number, "po_status": po.status, "grn_id": grn.id}


@router.patch("/purchase-orders/{po_id}/payment")
async def update_po_payment(
    po_id: int,
    payload: POPaymentUpdateRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    po = db.query(PurchaseOrder).filter(PurchaseOrder.id == po_id, PurchaseOrder.organization_id == ctx.org_id).first()
    if not po:
        raise HTTPException(status_code=404, detail="Purchase order not found.")
    total = Decimal(po.total_amount or 0)
    paid = Decimal(payload.amount_paid)
    if paid > total:
        raise HTTPException(status_code=400, detail=f"Paid amount ({float(paid)}) cannot exceed PO total ({float(total)}).")
    po.amount_paid = paid
    po.payment_status = "paid" if paid >= total and total > 0 else "partial" if paid > 0 else "unpaid"
    if payload.notes:
        po.notes = (po.notes + "\n" if po.notes else "") + payload.notes.strip()
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="po_payment_updated",
        entity_type="purchase_order",
        entity_id=po.id,
        details={"po_number": po.po_number, "amount_paid": str(paid), "payment_status": po.payment_status},
        request=request,
    )
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "supplier_updated", {"supplier_id": po.supplier_id, "po_id": po.id})
    return {
        "po_id": po.id,
        "po_number": po.po_number,
        "total_amount": float(total),
        "amount_paid": float(paid),
        "balance_due": float(total - paid),
        "payment_status": po.payment_status,
    }

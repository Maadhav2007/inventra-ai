from datetime import date
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.core.deps import (
    ROLE_INVENTORY_MANAGER,
    ROLE_SUPER_ADMIN,
    AuthContext,
    get_auth_context,
    log_audit,
    require_roles,
)
from app.core.events import ws_manager
from app.database.bootstrap import get_setting_int
from app.database.session import get_db
from app.models.entities import (
    InventoryMovement,
    Product,
    ProductBatch,
    Supplier,
    Warehouse,
    WarehouseInventory,
)
from app.schemas.common import (
    BatchCreateRequest,
    StockAdjustmentRequest,
    StockReconcileRequest,
    WarehouseTransferRequest,
)
from app.services.inventory_service import apply_stock_movement, get_or_create_warehouse_inventory
from app.services.notifications import evaluate_expiry_alerts

router = APIRouter(tags=["Inventory & Expiry"])


@router.get("/inventory")
def list_inventory(
    search: Optional[str] = Query(default=None),
    stock_filter: Optional[str] = Query(default=None),
    category_id: Optional[str] = Query(default=None),
    warehouse_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = (
        db.query(Product)
        .options(
            joinedload(Product.inventory),
            joinedload(Product.category),
            joinedload(Product.default_supplier),
        )
        .filter(Product.organization_id == ctx.org_id, Product.is_active.is_(True))
    )
    if search:
        s = f"%{search.strip()}%"
        q = q.filter(
            or_(
                Product.name.ilike(s),
                Product.sku.ilike(s),
                Product.barcode.ilike(s),
                Product.brand.ilike(s),
            )
        )
    if category_id is not None and category_id != "":
        if category_id.lower() == "uncategorized":
            q = q.filter(Product.category_id.is_(None))
        else:
            try:
                q = q.filter(Product.category_id == int(category_id))
            except ValueError:
                raise HTTPException(status_code=400, detail="Invalid category_id filter.")
    if warehouse_id:
        q = q.join(WarehouseInventory, WarehouseInventory.product_id == Product.id).filter(
            WarehouseInventory.organization_id == ctx.org_id,
            WarehouseInventory.warehouse_id == warehouse_id,
            WarehouseInventory.quantity > 0,
        )

    products = q.order_by(Product.name.asc()).all()
    pids = [p.id for p in products]
    wh_map: dict[int, list[dict]] = {}
    if pids:
        wi_rows = (
            db.query(WarehouseInventory)
            .options(joinedload(WarehouseInventory.warehouse))
            .filter(
                WarehouseInventory.organization_id == ctx.org_id,
                WarehouseInventory.product_id.in_(pids),
            )
            .all()
        )
        for wr in wi_rows:
            if not wr.warehouse:
                continue
            wh_map.setdefault(wr.product_id, []).append(
                {
                    "warehouse_id": wr.warehouse_id,
                    "warehouse_name": wr.warehouse.name,
                    "warehouse_code": wr.warehouse.code,
                    "quantity": float(wr.quantity or 0),
                }
            )
    items = []
    for p in products:
        inv = p.inventory
        current = float(inv.current_stock) if inv else 0.0
        reserved = float(inv.reserved_stock) if inv else 0.0
        incoming = float(inv.incoming_stock) if inv else 0.0
        damaged = float(inv.damaged_stock) if inv else 0.0
        available = float(inv.available_stock) if inv else 0.0
        is_oos = current <= 0
        is_low = not is_oos and (
            (float(p.min_stock_level) > 0 and available <= float(p.min_stock_level))
            or (float(p.reorder_threshold) > 0 and available <= float(p.reorder_threshold))
        )
        status_label = "out_of_stock" if is_oos else "low_stock" if is_low else "in_stock"
        if stock_filter and stock_filter != status_label:
            continue
        items.append(
            {
                "product_id": p.id,
                "sku": p.sku,
                "barcode": p.barcode,
                "brand": p.brand,
                "name": p.name,
                "category_id": p.category_id,
                "category_name": p.category.name if p.category else None,
                "supplier_name": p.default_supplier.name if p.default_supplier else None,
                "unit": p.unit,
                "purchase_price": float(p.purchase_price or 0),
                "current_stock": current,
                "available_stock": available,
                "reserved_stock": reserved,
                "incoming_stock": incoming,
                "damaged_stock": damaged,
                "min_stock_level": float(p.min_stock_level or 0),
                "reorder_threshold": float(p.reorder_threshold or 0),
                "stock_value": round(current * float(p.purchase_price or 0), 2),
                "warehouse_locations": wh_map.get(p.id, []),
                "status": status_label,
                "updated_at": inv.updated_at.isoformat() if (inv and inv.updated_at) else None,
            }
        )
    return items


@router.post("/inventory/transfer")
async def transfer_stock_between_warehouses(
    payload: WarehouseTransferRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    if payload.from_warehouse_id == payload.to_warehouse_id:
        raise HTTPException(status_code=400, detail="Source and destination warehouses must be different.")
    product = (
        db.query(Product)
        .filter(Product.id == payload.product_id, Product.organization_id == ctx.org_id)
        .first()
    )
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    from_wh = (
        db.query(Warehouse)
        .filter(Warehouse.id == payload.from_warehouse_id, Warehouse.organization_id == ctx.org_id)
        .first()
    )
    to_wh = (
        db.query(Warehouse)
        .filter(Warehouse.id == payload.to_warehouse_id, Warehouse.organization_id == ctx.org_id)
        .first()
    )
    if not from_wh or not to_wh:
        raise HTTPException(status_code=404, detail="Source or destination warehouse not found.")

    qty = Decimal(payload.quantity)
    src_wi = get_or_create_warehouse_inventory(db, ctx.org_id, from_wh.id, product.id)
    src_prev = Decimal(src_wi.quantity or 0)
    if src_prev < qty:
        raise HTTPException(
            status_code=400,
            detail=f"Insufficient stock in '{from_wh.name}'. Available: {float(src_prev)}, requested: {float(qty)}.",
        )
    dst_wi = get_or_create_warehouse_inventory(db, ctx.org_id, to_wh.id, product.id)
    dst_prev = Decimal(dst_wi.quantity or 0)

    src_wi.quantity = src_prev - qty
    dst_wi.quantity = dst_prev + qty

    db.add(
        InventoryMovement(
            organization_id=ctx.org_id,
            product_id=product.id,
            warehouse_id=from_wh.id,
            movement_type="transfer_out",
            previous_quantity=src_prev,
            new_quantity=src_wi.quantity,
            quantity_changed=-qty,
            reference_type="warehouse_transfer",
            reference_id=to_wh.id,
            reason=f"Transfer to {to_wh.name}: {payload.reason}",
            user_id=ctx.user_id,
        )
    )
    db.add(
        InventoryMovement(
            organization_id=ctx.org_id,
            product_id=product.id,
            warehouse_id=to_wh.id,
            movement_type="transfer_in",
            previous_quantity=dst_prev,
            new_quantity=dst_wi.quantity,
            quantity_changed=qty,
            reference_type="warehouse_transfer",
            reference_id=from_wh.id,
            reason=f"Transfer from {from_wh.name}: {payload.reason}",
            user_id=ctx.user_id,
        )
    )
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="warehouse_transfer",
        entity_type="warehouse_inventory",
        entity_id=product.id,
        details={
            "product_id": product.id,
            "from_warehouse": from_wh.code,
            "to_warehouse": to_wh.code,
            "quantity": str(qty),
        },
        request=request,
    )
    db.commit()
    await ws_manager.broadcast_org(
        ctx.org_id,
        "inventory_updated",
        {"product_id": product.id, "from_warehouse_id": from_wh.id, "to_warehouse_id": to_wh.id},
    )
    return {
        "status": "transferred",
        "product_id": product.id,
        "from_warehouse": from_wh.name,
        "to_warehouse": to_wh.name,
        "quantity": float(qty),
        "from_new_quantity": float(src_wi.quantity),
        "to_new_quantity": float(dst_wi.quantity),
    }


@router.get("/inventory/warehouses")
def list_warehouse_inventory(
    warehouse_id: Optional[int] = Query(default=None),
    product_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = (
        db.query(WarehouseInventory)
        .options(joinedload(WarehouseInventory.warehouse), joinedload(WarehouseInventory.product))
        .filter(WarehouseInventory.organization_id == ctx.org_id)
    )
    if warehouse_id:
        q = q.filter(WarehouseInventory.warehouse_id == warehouse_id)
    if product_id:
        q = q.filter(WarehouseInventory.product_id == product_id)
    rows = q.all()
    return [
        {
            "id": r.id,
            "warehouse_id": r.warehouse_id,
            "warehouse_name": r.warehouse.name if r.warehouse else None,
            "product_id": r.product_id,
            "product_name": r.product.name if r.product else None,
            "sku": r.product.sku if r.product else None,
            "quantity": float(r.quantity or 0),
            "reserved_quantity": float(r.reserved_quantity or 0),
            "damaged_quantity": float(r.damaged_quantity or 0),
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in rows
    ]


@router.post("/inventory/adjust")
async def adjust_stock(
    payload: StockAdjustmentRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    product = (
        db.query(Product)
        .filter(Product.id == payload.product_id, Product.organization_id == ctx.org_id)
        .first()
    )
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")

    qty = Decimal(payload.quantity)
    damaged_delta = Decimal("0.000")
    if payload.movement_type in ("opening", "adjustment_in"):
        delta = qty
    elif payload.movement_type == "damaged":
        delta = -qty
        damaged_delta = qty
    else:
        delta = -qty

    mov = apply_stock_movement(
        db,
        product=product,
        movement_type=payload.movement_type,
        quantity_delta=delta,
        user_id=ctx.user_id,
        warehouse_id=payload.warehouse_id,
        reason=payload.reason,
        damaged_delta=damaged_delta,
        reference_type="manual_adjustment",
    )
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="stock_adjusted",
        entity_type="inventory_movement",
        entity_id=mov.id,
        details={"product_id": product.id, "movement_type": payload.movement_type, "delta": str(delta)},
        request=request,
    )
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"product_id": product.id})
    return {
        "movement_id": mov.id,
        "product_id": product.id,
        "previous_quantity": float(mov.previous_quantity),
        "new_quantity": float(mov.new_quantity),
        "quantity_changed": float(mov.quantity_changed),
        "movement_type": mov.movement_type,
    }


@router.post("/inventory/reconcile")
async def reconcile_stock(
    payload: StockReconcileRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    product = (
        db.query(Product)
        .options(joinedload(Product.inventory))
        .filter(Product.id == payload.product_id, Product.organization_id == ctx.org_id)
        .first()
    )
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    current = Decimal(product.inventory.current_stock) if product.inventory else Decimal("0")
    diff = Decimal(payload.counted_quantity) - current
    if diff == Decimal("0"):
        return {"status": "matched", "message": "Counted stock matches recorded balance.", "difference": 0.0}
    mov = apply_stock_movement(
        db,
        product=product,
        movement_type="adjustment_in" if diff > 0 else "adjustment_out",
        quantity_delta=diff,
        user_id=ctx.user_id,
        warehouse_id=payload.warehouse_id,
        reason=f"Reconciliation: {payload.reason} (counted {payload.counted_quantity}, recorded {current})",
        reference_type="reconciliation",
    )
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="stock_reconciled",
        entity_type="inventory_movement",
        entity_id=mov.id,
        details={"counted": str(payload.counted_quantity), "previous": str(current), "diff": str(diff)},
        request=request,
    )
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"product_id": product.id})
    return {
        "status": "adjusted",
        "previous_quantity": float(current),
        "new_quantity": float(payload.counted_quantity),
        "difference": float(diff),
        "movement_id": mov.id,
    }


@router.get("/inventory/movements")
def list_movements(
    product_id: Optional[int] = Query(default=None),
    movement_type: Optional[str] = Query(default=None),
    limit: int = Query(default=150, ge=1, le=500),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = (
        db.query(InventoryMovement)
        .options(
            joinedload(InventoryMovement.product),
            joinedload(InventoryMovement.warehouse),
            joinedload(InventoryMovement.user),
        )
        .filter(InventoryMovement.organization_id == ctx.org_id)
    )
    if product_id:
        q = q.filter(InventoryMovement.product_id == product_id)
    if movement_type:
        q = q.filter(InventoryMovement.movement_type == movement_type)
    rows = q.order_by(InventoryMovement.created_at.desc()).limit(limit).all()
    return [
        {
            "id": m.id,
            "product_id": m.product_id,
            "product_name": m.product.name if m.product else None,
            "sku": m.product.sku if m.product else None,
            "warehouse_name": m.warehouse.name if m.warehouse else None,
            "movement_type": m.movement_type,
            "previous_quantity": float(m.previous_quantity),
            "new_quantity": float(m.new_quantity),
            "quantity_changed": float(m.quantity_changed),
            "reference_type": m.reference_type,
            "reference_id": m.reference_id,
            "reason": m.reason,
            "user_name": m.user.full_name if m.user else "System",
            "created_at": m.created_at.isoformat() if m.created_at else None,
        }
        for m in rows
    ]


@router.get("/batches")
def list_batches(
    product_id: Optional[int] = Query(default=None),
    status_filter: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    warning_days = get_setting_int(db, ctx.org_id, "expiry_warning_days", 30)
    critical_days = get_setting_int(db, ctx.org_id, "expiry_critical_days", 7)
    today = date.today()
    q = (
        db.query(ProductBatch)
        .options(
            joinedload(ProductBatch.product),
            joinedload(ProductBatch.supplier),
            joinedload(ProductBatch.warehouse),
        )
        .filter(ProductBatch.organization_id == ctx.org_id, ProductBatch.is_active.is_(True))
    )
    if product_id:
        q = q.filter(ProductBatch.product_id == product_id)
    batches = q.order_by(ProductBatch.expiry_date.is_(None), ProductBatch.expiry_date.asc()).all()
    results = []
    for b in batches:
        days_left = (b.expiry_date - today).days if b.expiry_date else None
        if days_left is None:
            exp_status = "no_expiry"
        elif days_left < 0:
            exp_status = "expired"
        elif days_left <= critical_days:
            exp_status = "critical"
        elif days_left <= warning_days:
            exp_status = "expiring_soon"
        else:
            exp_status = "healthy"
        if status_filter and status_filter != exp_status:
            continue
        results.append(
            {
                "id": b.id,
                "product_id": b.product_id,
                "product_name": b.product.name if b.product else None,
                "sku": b.product.sku if b.product else None,
                "batch_number": b.batch_number,
                "quantity": float(b.quantity),
                "initial_quantity": float(b.initial_quantity),
                "manufacturing_date": b.manufacturing_date.isoformat() if b.manufacturing_date else None,
                "expiry_date": b.expiry_date.isoformat() if b.expiry_date else None,
                "days_until_expiry": days_left,
                "expiry_status": exp_status,
                "supplier_name": b.supplier.name if b.supplier else None,
                "warehouse_name": b.warehouse.name if b.warehouse else None,
                "storage_location": b.storage_location,
                "unit_cost": float(b.unit_cost or 0),
                "fefo_rank": None,
            }
        )
    ranks: dict[int, int] = {}
    for item in results:
        if item["quantity"] > 0 and item["expiry_status"] != "expired":
            pid = item["product_id"]
            ranks[pid] = ranks.get(pid, 0) + 1
            item["fefo_rank"] = ranks[pid]
    return {
        "warning_threshold_days": warning_days,
        "critical_threshold_days": critical_days,
        "items": results,
    }


@router.post("/batches", status_code=status.HTTP_201_CREATED)
async def create_batch(
    payload: BatchCreateRequest,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    product = (
        db.query(Product)
        .filter(Product.id == payload.product_id, Product.organization_id == ctx.org_id)
        .first()
    )
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    if payload.supplier_id and not db.query(Supplier).filter(Supplier.id == payload.supplier_id, Supplier.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=404, detail="Supplier not found.")
    if payload.warehouse_id and not db.query(Warehouse).filter(Warehouse.id == payload.warehouse_id, Warehouse.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    if (
        db.query(ProductBatch)
        .filter(
            ProductBatch.organization_id == ctx.org_id,
            ProductBatch.product_id == product.id,
            ProductBatch.batch_number == payload.batch_number.strip(),
        )
        .first()
    ):
        raise HTTPException(status_code=400, detail="Batch number already exists for this product.")
    batch = ProductBatch(
        organization_id=ctx.org_id,
        product_id=product.id,
        warehouse_id=payload.warehouse_id,
        supplier_id=payload.supplier_id,
        batch_number=payload.batch_number.strip(),
        initial_quantity=payload.quantity,
        quantity=payload.quantity,
        manufacturing_date=payload.manufacturing_date,
        expiry_date=payload.expiry_date,
        storage_location=payload.storage_location,
        unit_cost=payload.unit_cost or product.purchase_price or Decimal("0"),
    )
    db.add(batch)
    db.flush()
    if payload.add_to_stock:
        apply_stock_movement(
            db,
            product=product,
            movement_type="adjustment_in",
            quantity_delta=Decimal(payload.quantity),
            user_id=ctx.user_id,
            warehouse_id=payload.warehouse_id,
            reason=f"Added batch {batch.batch_number}",
            reference_type="product_batch",
            reference_id=batch.id,
        )
    db.commit()
    evaluate_expiry_alerts(db, ctx.org_id)
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"product_id": product.id})
    return {"id": batch.id, "batch_number": batch.batch_number}

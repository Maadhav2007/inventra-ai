from decimal import Decimal
from typing import Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.entities import (
    Inventory,
    InventoryMovement,
    Product,
    Warehouse,
    WarehouseInventory,
)
from app.services.notifications import evaluate_stock_alerts_for_product


def get_or_create_inventory(db: Session, organization_id: int, product_id: int) -> Inventory:
    inv = (
        db.query(Inventory)
        .filter(Inventory.organization_id == organization_id, Inventory.product_id == product_id)
        .first()
    )
    if not inv:
        inv = Inventory(
            organization_id=organization_id,
            product_id=product_id,
            current_stock=Decimal("0.000"),
            reserved_stock=Decimal("0.000"),
            incoming_stock=Decimal("0.000"),
            damaged_stock=Decimal("0.000"),
        )
        db.add(inv)
        db.flush()
    return inv


def get_or_create_warehouse_inventory(
    db: Session, organization_id: int, warehouse_id: int, product_id: int
) -> WarehouseInventory:
    wi = (
        db.query(WarehouseInventory)
        .filter(
            WarehouseInventory.organization_id == organization_id,
            WarehouseInventory.warehouse_id == warehouse_id,
            WarehouseInventory.product_id == product_id,
        )
        .first()
    )
    if not wi:
        wi = WarehouseInventory(
            organization_id=organization_id,
            warehouse_id=warehouse_id,
            product_id=product_id,
            quantity=Decimal("0.000"),
            reserved_quantity=Decimal("0.000"),
            damaged_quantity=Decimal("0.000"),
        )
        db.add(wi)
        db.flush()
    return wi


def apply_stock_movement(
    db: Session,
    *,
    product: Product,
    movement_type: str,
    quantity_delta: Decimal,
    user_id: Optional[int],
    warehouse_id: Optional[int] = None,
    reason: Optional[str] = None,
    reference_type: Optional[str] = None,
    reference_id: Optional[int] = None,
    damaged_delta: Decimal = Decimal("0.000"),
    allow_negative: bool = False,
) -> InventoryMovement:
    org_id = product.organization_id
    inv = get_or_create_inventory(db, org_id, product.id)
    prev_qty = Decimal(inv.current_stock or 0)
    new_qty = prev_qty + Decimal(quantity_delta)

    if not allow_negative and new_qty < Decimal("0"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Insufficient stock for {product.name} (SKU: {product.sku}). "
                f"Current: {prev_qty}, requested change: {quantity_delta}."
            ),
        )

    inv.current_stock = new_qty

    if damaged_delta != Decimal("0"):
        new_damaged = Decimal(inv.damaged_stock or 0) + Decimal(damaged_delta)
        inv.damaged_stock = max(Decimal("0.000"), new_damaged)

    if warehouse_id is not None:
        wh = (
            db.query(Warehouse)
            .filter(Warehouse.id == warehouse_id, Warehouse.organization_id == org_id)
            .first()
        )
        if not wh:
            raise HTTPException(status_code=404, detail="Warehouse not found.")
        wi = get_or_create_warehouse_inventory(db, org_id, warehouse_id, product.id)
        wh_new_qty = Decimal(wi.quantity or 0) + Decimal(quantity_delta)
        if not allow_negative and wh_new_qty < Decimal("0"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Insufficient stock in warehouse '{wh.name}' for {product.name}. "
                    f"Warehouse stock: {wi.quantity}, requested change: {quantity_delta}."
                ),
            )
        wi.quantity = wh_new_qty
        if damaged_delta != Decimal("0"):
            wi.damaged_quantity = max(
                Decimal("0.000"), Decimal(wi.damaged_quantity or 0) + Decimal(damaged_delta)
            )

    movement = InventoryMovement(
        organization_id=org_id,
        product_id=product.id,
        warehouse_id=warehouse_id,
        movement_type=movement_type,
        previous_quantity=prev_qty,
        new_quantity=new_qty,
        quantity_changed=Decimal(quantity_delta),
        reference_type=reference_type,
        reference_id=reference_id,
        reason=reason,
        user_id=user_id,
    )
    db.add(movement)
    db.flush()

    evaluate_stock_alerts_for_product(db, product, inv)
    return movement

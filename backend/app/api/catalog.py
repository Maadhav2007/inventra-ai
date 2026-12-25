import mimetypes
import re
import uuid
from decimal import Decimal
from pathlib import Path
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import RedirectResponse, Response
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload

from app.core.config import settings

from app.core.deps import (
    ROLE_INVENTORY_MANAGER,
    ROLE_SUPER_ADMIN,
    AuthContext,
    get_auth_context,
    log_audit,
    require_roles,
)
from app.core.events import ws_manager
from app.database.session import get_db
from app.models.entities import (
    Category,
    GoodsReceipt,
    InventoryMovement,
    Product,
    PurchaseOrder,
    SaleItem,
    Supplier,
    SupplierProduct,
    Warehouse,
    WarehouseInventory,
)
from app.schemas.common import (
    CategoryCreate,
    CategoryOut,
    CategoryUpdate,
    ProductCreate,
    ProductUpdate,
    SupplierCreate,
    SupplierProductLink,
    SupplierUpdate,
    WarehouseAssignProductRequest,
    WarehouseCreate,
    WarehouseOut,
    WarehouseUpdate,
)
from app.services import storage
from app.services.inventory_service import (
    apply_stock_movement,
    get_or_create_inventory,
    get_or_create_warehouse_inventory,
)

router = APIRouter(tags=["Catalog (Categories, Products, Suppliers, Warehouses)"])

ALLOWED_IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif"}


def _generate_sku(name: str, org_id: int, db: Session) -> str:
    prefix = re.sub(r"[^A-Z0-9]", "", name.upper())[:4] or "PRD"
    for _ in range(10):
        candidate = f"{prefix}-{uuid.uuid4().hex[:6].upper()}"
        if not db.query(Product).filter(Product.organization_id == org_id, Product.sku == candidate).first():
            return candidate
    return f"SKU-{uuid.uuid4().hex[:8].upper()}"


def _clean_barcode_input(raw: str) -> str:
    # Strip whitespace and common invisible HID scanner control chars (CR/LF/TAB/GS1)
    return re.sub(r"[\x00-\x1f\x7f]", "", (raw or "")).strip()


def _barcode_candidates(cleaned: str) -> list[str]:
    """Generate exact + hyphen/space-stripped + leading-zero UPC-A <-> EAN-13 barcode variants."""
    compact = re.sub(r"[\s\-]", "", cleaned)
    candidates = [cleaned]
    if compact and compact != cleaned:
        candidates.append(compact)
    if compact.isdigit():
        if len(compact) == 12:
            candidates.append("0" + compact)  # UPC-A scanned as EAN-13
        elif len(compact) == 13 and compact.startswith("0"):
            candidates.append(compact[1:])  # EAN-13 with leading 0 stored as UPC-A
    return list(dict.fromkeys([c for c in candidates if c]))


def _load_warehouse_map(db: Session, org_id: int, product_ids: list[int]) -> dict[int, list[dict]]:
    if not product_ids:
        return {}
    rows = (
        db.query(WarehouseInventory)
        .options(joinedload(WarehouseInventory.warehouse))
        .filter(
            WarehouseInventory.organization_id == org_id,
            WarehouseInventory.product_id.in_(product_ids),
        )
        .all()
    )
    out: dict[int, list[dict]] = {}
    for r in rows:
        if not r.warehouse:
            continue
        out.setdefault(r.product_id, []).append(
            {
                "warehouse_id": r.warehouse_id,
                "warehouse_name": r.warehouse.name,
                "warehouse_code": r.warehouse.code,
                "warehouse_type": r.warehouse.warehouse_type,
                "city": r.warehouse.city,
                "quantity": float(r.quantity or 0),
                "reserved_quantity": float(r.reserved_quantity or 0),
                "damaged_quantity": float(r.damaged_quantity or 0),
            }
        )
    for pid in out:
        out[pid].sort(key=lambda x: (-x["quantity"], x["warehouse_name"]))
    return out


def _serialize_product(p: Product, warehouse_locations: Optional[list[dict]] = None) -> dict:
    inv = p.inventory
    current = float(inv.current_stock) if inv else 0.0
    reserved = float(inv.reserved_stock) if inv else 0.0
    incoming = float(inv.incoming_stock) if inv else 0.0
    damaged = float(inv.damaged_stock) if inv else 0.0
    available = float(inv.available_stock) if inv else 0.0
    image_endpoint = f"/api/v1/products/{p.id}/image" if p.image_storage_key else None
    wh_locs = warehouse_locations or []
    primary_wh = None
    if wh_locs:
        top = next((w for w in wh_locs if w["quantity"] > 0), wh_locs[0])
        primary_wh = f"{top['warehouse_name']} ({top['warehouse_code']})"
    return {
        "id": p.id,
        "sku": p.sku,
        "barcode": p.barcode,
        "name": p.name,
        "brand": p.brand,
        "description": p.description,
        "category_id": p.category_id,
        "category_name": p.category.name if p.category else None,
        "default_supplier_id": p.default_supplier_id,
        "supplier_name": p.default_supplier.name if p.default_supplier else None,
        "unit": p.unit,
        "purchase_price": float(p.purchase_price or 0),
        "selling_price": float(p.selling_price or 0),
        "tax_rate": float(p.tax_rate or 0),
        "min_stock_level": float(p.min_stock_level or 0),
        "reorder_threshold": float(p.reorder_threshold or 0),
        "safety_stock": float(p.safety_stock or 0),
        "image_url": image_endpoint,
        "is_active": p.is_active,
        "is_demo": p.is_demo,
        "current_stock": current,
        "available_stock": available,
        "reserved_stock": reserved,
        "incoming_stock": incoming,
        "damaged_stock": damaged,
        "warehouse_locations": wh_locs,
        "primary_warehouse": primary_wh,
        "stock_status": (
            "out_of_stock"
            if current <= 0
            else "low_stock"
            if (p.min_stock_level > 0 and available <= float(p.min_stock_level))
            or (p.reorder_threshold > 0 and available <= float(p.reorder_threshold))
            else "in_stock"
        ),
        "created_at": p.created_at.isoformat() if p.created_at else None,
        "updated_at": p.updated_at.isoformat() if p.updated_at else None,
    }


def _serialize_warehouse(db: Session, wh: Warehouse) -> dict:
    rows = (
        db.query(WarehouseInventory, Product.purchase_price)
        .join(Product, Product.id == WarehouseInventory.product_id)
        .filter(
            WarehouseInventory.organization_id == wh.organization_id,
            WarehouseInventory.warehouse_id == wh.id,
            Product.is_active.is_(True),
        )
        .all()
    )
    current_units = sum(float(wi.quantity or 0) for wi, _ in rows)
    product_count = sum(1 for wi, _ in rows if float(wi.quantity or 0) > 0)
    stock_value = sum(float(wi.quantity or 0) * float(price or 0) for wi, price in rows)
    cap = float(wh.storage_capacity or 0)
    available_cap = round(max(0.0, cap - current_units), 3) if cap > 0 else None
    utilization = round(min(100.0, (current_units / cap) * 100.0), 1) if cap > 0 else None
    return {
        "id": wh.id,
        "name": wh.name,
        "code": wh.code,
        "warehouse_type": wh.warehouse_type or "Main Warehouse",
        "manager_name": wh.manager_name,
        "contact_number": wh.contact_number,
        "email": wh.email,
        "address": wh.address,
        "city": wh.city,
        "state": wh.state,
        "pin_code": wh.pin_code,
        "storage_capacity": cap,
        "current_stock_units": round(current_units, 3),
        "available_capacity": available_cap,
        "utilization_pct": utilization,
        "product_count": int(product_count),
        "stock_value": round(stock_value, 2),
        "status": wh.status or "active",
        "is_default": wh.is_default,
        "is_active": wh.is_active,
        "created_at": wh.created_at,
    }


def _serialize_supplier(db: Session, sup: Supplier) -> dict:
    org_id = sup.organization_id
    pos = (
        db.query(PurchaseOrder)
        .options(joinedload(PurchaseOrder.warehouse))
        .filter(PurchaseOrder.organization_id == org_id, PurchaseOrder.supplier_id == sup.id)
        .order_by(PurchaseOrder.created_at.desc())
        .all()
    )
    active_pos = [p for p in pos if p.status != "cancelled"]
    po_count = len(pos)
    completed_pos = sum(1 for p in pos if p.status == "completed")
    total_spend = sum(float(p.total_amount or 0) for p in active_pos)
    total_paid = sum(float(p.amount_paid or 0) for p in active_pos)
    outstanding = max(0.0, round(total_spend - total_paid, 2))
    last_po_date = pos[0].created_at.isoformat() if (pos and pos[0].created_at) else None

    linked_rows = (
        db.query(SupplierProduct.product_id)
        .filter(SupplierProduct.organization_id == org_id, SupplierProduct.supplier_id == sup.id)
        .all()
    )
    default_rows = (
        db.query(Product.id)
        .filter(
            Product.organization_id == org_id,
            Product.default_supplier_id == sup.id,
            Product.is_active.is_(True),
        )
        .all()
    )
    all_pids = list({r[0] for r in linked_rows} | {r[0] for r in default_rows})

    wh_set: dict[int, dict] = {}
    for p in pos:
        if p.warehouse:
            wh_set[p.warehouse.id] = {
                "warehouse_id": p.warehouse.id,
                "warehouse_name": p.warehouse.name,
                "warehouse_code": p.warehouse.code,
            }
    if all_pids:
        wi_whs = (
            db.query(Warehouse)
            .join(WarehouseInventory, WarehouseInventory.warehouse_id == Warehouse.id)
            .filter(
                WarehouseInventory.organization_id == org_id,
                WarehouseInventory.product_id.in_(all_pids),
                WarehouseInventory.quantity > 0,
            )
            .all()
        )
        for w in wi_whs:
            wh_set[w.id] = {
                "warehouse_id": w.id,
                "warehouse_name": w.name,
                "warehouse_code": w.code,
            }

    return {
        "id": sup.id,
        "name": sup.name,
        "business_name": sup.business_name,
        "code": sup.code,
        "contact_name": sup.contact_name,
        "email": sup.email,
        "phone": sup.phone,
        "alternate_phone": sup.alternate_phone,
        "website": sup.website,
        "gst_number": sup.gst_number,
        "pan_number": sup.pan_number,
        "business_registration": sup.business_registration,
        "credit_limit": float(sup.credit_limit or 0),
        "address": sup.address,
        "city": sup.city,
        "state": sup.state,
        "pin_code": sup.pin_code,
        "country": sup.country,
        "supplier_category": sup.supplier_category,
        "lead_time_days": sup.lead_time_days,
        "payment_terms": sup.payment_terms,
        "notes": sup.notes,
        "status": sup.status or ("active" if sup.is_active else "inactive"),
        "is_active": sup.is_active,
        "is_demo": sup.is_demo,
        "po_count": int(po_count),
        "completed_po_count": int(completed_pos),
        "total_spend": round(total_spend, 2),
        "total_paid": round(total_paid, 2),
        "outstanding_amount": outstanding,
        "last_purchase_date": last_po_date,
        "linked_products_count": len(all_pids),
        "associated_warehouses": list(wh_set.values()),
        "created_at": sup.created_at.isoformat() if sup.created_at else None,
    }


# ---------------- CATEGORIES ----------------
@router.get("/categories", response_model=list[CategoryOut])
def list_categories(db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    cats = (
        db.query(Category)
        .filter(Category.organization_id == ctx.org_id)
        .order_by(Category.name.asc())
        .all()
    )
    counts_raw = (
        db.query(Product.category_id, func.count(Product.id))
        .filter(
            Product.organization_id == ctx.org_id,
            Product.is_active.is_(True),
            Product.category_id.isnot(None),
        )
        .group_by(Product.category_id)
        .all()
    )
    count_map = {cid: int(cnt) for cid, cnt in counts_raw}
    return [
        CategoryOut(
            id=c.id,
            name=c.name,
            description=c.description,
            product_count=count_map.get(c.id, 0),
            created_at=c.created_at,
        )
        for c in cats
    ]


@router.post("/categories", response_model=CategoryOut, status_code=status.HTTP_201_CREATED)
async def create_category(
    payload: CategoryCreate,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    name = payload.name.strip()
    if (
        db.query(Category)
        .filter(Category.organization_id == ctx.org_id, func.lower(Category.name) == name.lower())
        .first()
    ):
        raise HTTPException(status_code=400, detail="Category already exists.")
    cat = Category(organization_id=ctx.org_id, name=name, description=payload.description)
    db.add(cat)
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="category_created", entity_type="category", details={"name": name})
    db.commit()
    db.refresh(cat)
    await ws_manager.broadcast_org(ctx.org_id, "catalog_updated", {"category_id": cat.id})
    return CategoryOut(id=cat.id, name=cat.name, description=cat.description, product_count=0, created_at=cat.created_at)


@router.patch("/categories/{category_id}", response_model=CategoryOut)
async def update_category(
    category_id: int,
    payload: CategoryUpdate,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    cat = db.query(Category).filter(Category.id == category_id, Category.organization_id == ctx.org_id).first()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found.")
    if payload.name is not None:
        new_name = payload.name.strip()
        dup = (
            db.query(Category)
            .filter(
                Category.organization_id == ctx.org_id,
                Category.id != category_id,
                func.lower(Category.name) == new_name.lower(),
            )
            .first()
        )
        if dup:
            raise HTTPException(status_code=400, detail="Another category with that name already exists.")
        cat.name = new_name
    if payload.description is not None:
        cat.description = payload.description
    db.commit()
    db.refresh(cat)
    cnt = (
        db.query(func.count(Product.id))
        .filter(Product.organization_id == ctx.org_id, Product.category_id == cat.id, Product.is_active.is_(True))
        .scalar()
        or 0
    )
    await ws_manager.broadcast_org(ctx.org_id, "catalog_updated", {"category_id": cat.id})
    return CategoryOut(id=cat.id, name=cat.name, description=cat.description, product_count=int(cnt), created_at=cat.created_at)


@router.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_category(
    category_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    cat = db.query(Category).filter(Category.id == category_id, Category.organization_id == ctx.org_id).first()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found.")
    db.delete(cat)
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "catalog_updated", {"category_id": category_id})


# ---------------- WAREHOUSES ----------------
@router.get("/warehouses", response_model=list[WarehouseOut])
def list_warehouses(
    search: Optional[str] = Query(default=None),
    warehouse_type: Optional[str] = Query(default=None),
    status_filter: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = db.query(Warehouse).filter(Warehouse.organization_id == ctx.org_id)
    if search:
        s = f"%{search.strip()}%"
        q = q.filter(
            or_(
                Warehouse.name.ilike(s),
                Warehouse.code.ilike(s),
                Warehouse.city.ilike(s),
                Warehouse.manager_name.ilike(s),
            )
        )
    if warehouse_type:
        q = q.filter(func.lower(Warehouse.warehouse_type) == warehouse_type.strip().lower())
    if status_filter:
        q = q.filter(Warehouse.status == status_filter)
    rows = q.order_by(Warehouse.is_default.desc(), Warehouse.name.asc()).all()
    return [_serialize_warehouse(db, wh) for wh in rows]


@router.get("/warehouses/{warehouse_id}/details")
def get_warehouse_details(
    warehouse_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.organization_id == ctx.org_id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    wi_rows = (
        db.query(WarehouseInventory)
        .options(joinedload(WarehouseInventory.product).joinedload(Product.category))
        .filter(
            WarehouseInventory.organization_id == ctx.org_id,
            WarehouseInventory.warehouse_id == warehouse_id,
        )
        .all()
    )
    items = [
        {
            "product_id": r.product_id,
            "product_name": r.product.name if r.product else None,
            "sku": r.product.sku if r.product else None,
            "barcode": r.product.barcode if r.product else None,
            "category_name": r.product.category.name if (r.product and r.product.category) else None,
            "unit": r.product.unit if r.product else "pcs",
            "quantity": float(r.quantity or 0),
            "reserved_quantity": float(r.reserved_quantity or 0),
            "damaged_quantity": float(r.damaged_quantity or 0),
            "stock_value": round(float(r.quantity or 0) * float(r.product.purchase_price or 0), 2) if r.product else 0.0,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in wi_rows
        if r.product and r.product.is_active
    ]
    recent_moves = (
        db.query(InventoryMovement)
        .options(joinedload(InventoryMovement.product), joinedload(InventoryMovement.user))
        .filter(
            InventoryMovement.organization_id == ctx.org_id,
            InventoryMovement.warehouse_id == warehouse_id,
        )
        .order_by(InventoryMovement.created_at.desc())
        .limit(25)
        .all()
    )
    summary = _serialize_warehouse(db, wh)
    summary["created_at"] = wh.created_at.isoformat() if wh.created_at else None
    return {
        "warehouse": summary,
        "items": items,
        "recent_movements": [
            {
                "id": m.id,
                "product_name": m.product.name if m.product else None,
                "movement_type": m.movement_type,
                "quantity_changed": float(m.quantity_changed),
                "reason": m.reason,
                "user_name": m.user.full_name if m.user else "System",
                "created_at": m.created_at.isoformat() if m.created_at else None,
            }
            for m in recent_moves
        ],
    }


@router.post("/warehouses", response_model=WarehouseOut, status_code=status.HTTP_201_CREATED)
async def create_warehouse(
    payload: WarehouseCreate,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    code = payload.code.strip().upper()
    name = payload.name.strip()
    if (
        db.query(Warehouse)
        .filter(
            Warehouse.organization_id == ctx.org_id,
            or_(func.lower(Warehouse.name) == name.lower(), Warehouse.code == code),
        )
        .first()
    ):
        raise HTTPException(status_code=400, detail="Warehouse name or code already exists.")
    if payload.is_default:
        db.query(Warehouse).filter(Warehouse.organization_id == ctx.org_id).update({"is_default": False})
    wh = Warehouse(
        organization_id=ctx.org_id,
        name=name,
        code=code,
        warehouse_type=(payload.warehouse_type or "Main Warehouse").strip(),
        manager_name=payload.manager_name.strip() if payload.manager_name else None,
        contact_number=payload.contact_number.strip() if payload.contact_number else None,
        email=str(payload.email) if payload.email else None,
        address=payload.address,
        city=payload.city.strip() if payload.city else None,
        state=payload.state.strip() if payload.state else None,
        pin_code=payload.pin_code.strip() if payload.pin_code else None,
        storage_capacity=payload.storage_capacity,
        status=payload.status,
        is_default=payload.is_default,
        is_active=(payload.status != "inactive"),
    )
    db.add(wh)
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="warehouse_created", entity_type="warehouse", details={"code": wh.code, "type": wh.warehouse_type})
    db.commit()
    db.refresh(wh)
    await ws_manager.broadcast_org(ctx.org_id, "warehouse_updated", {"warehouse_id": wh.id})
    return _serialize_warehouse(db, wh)


@router.patch("/warehouses/{warehouse_id}", response_model=WarehouseOut)
async def update_warehouse(
    warehouse_id: int,
    payload: WarehouseUpdate,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.organization_id == ctx.org_id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    data = payload.model_dump(exclude_unset=True)
    if "code" in data and data["code"]:
        new_code = data["code"].strip().upper()
        if new_code != wh.code and db.query(Warehouse).filter(Warehouse.organization_id == ctx.org_id, Warehouse.code == new_code).first():
            raise HTTPException(status_code=400, detail="Warehouse code already exists.")
        data["code"] = new_code
    if "name" in data and data["name"]:
        new_name = data["name"].strip()
        if new_name.lower() != wh.name.lower() and db.query(Warehouse).filter(Warehouse.organization_id == ctx.org_id, func.lower(Warehouse.name) == new_name.lower()).first():
            raise HTTPException(status_code=400, detail="Warehouse name already exists.")
        data["name"] = new_name
    if data.get("is_default"):
        db.query(Warehouse).filter(Warehouse.organization_id == ctx.org_id).update({"is_default": False})
    if "status" in data and data["status"] is not None:
        data["is_active"] = data["status"] != "inactive"
    for k, v in data.items():
        setattr(wh, k, v)
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="warehouse_updated", entity_type="warehouse", entity_id=wh.id, details={k: str(v) for k, v in data.items()})
    db.commit()
    db.refresh(wh)
    await ws_manager.broadcast_org(ctx.org_id, "warehouse_updated", {"warehouse_id": wh.id})
    return _serialize_warehouse(db, wh)


@router.delete("/warehouses/{warehouse_id}")
async def delete_warehouse(
    warehouse_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.organization_id == ctx.org_id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    stock_sum = (
        db.query(func.sum(WarehouseInventory.quantity))
        .filter(
            WarehouseInventory.organization_id == ctx.org_id,
            WarehouseInventory.warehouse_id == warehouse_id,
        )
        .scalar()
        or 0
    )
    if float(stock_sum) > 0:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot delete warehouse '{wh.name}' while it holds {float(stock_sum):.2f} units of stock. Transfer or adjust stock first.",
        )
    db.delete(wh)
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="warehouse_deleted", entity_type="warehouse", entity_id=warehouse_id)
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "warehouse_updated", {"warehouse_id": warehouse_id})
    return {"status": "deleted", "message": f"Warehouse '{wh.name}' deleted."}


@router.post("/warehouses/{warehouse_id}/assign-product")
async def assign_product_to_warehouse(
    warehouse_id: int,
    payload: WarehouseAssignProductRequest,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.organization_id == ctx.org_id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    product = db.query(Product).filter(Product.id == payload.product_id, Product.organization_id == ctx.org_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")

    qty = Decimal(payload.quantity or 0)
    if qty > 0 and payload.add_to_global_stock:
        apply_stock_movement(
            db,
            product=product,
            movement_type="adjustment_in",
            quantity_delta=qty,
            user_id=ctx.user_id,
            warehouse_id=warehouse_id,
            reason=payload.reason or f"Assigned {qty} units to {wh.name}",
            reference_type="warehouse_assignment",
            reference_id=warehouse_id,
        )
    else:
        wi = get_or_create_warehouse_inventory(db, ctx.org_id, warehouse_id, product.id)
        if qty > 0:
            wi.quantity = Decimal(wi.quantity or 0) + qty
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="warehouse_product_assigned",
        entity_type="warehouse",
        entity_id=warehouse_id,
        details={"product_id": product.id, "quantity": str(qty)},
        request=request,
    )
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"warehouse_id": warehouse_id, "product_id": product.id})
    return {"status": "assigned", "warehouse_id": warehouse_id, "product_id": product.id, "quantity_added": float(qty)}


# ---------------- PRODUCTS ----------------
@router.get("/products")
def list_products(
    search: Optional[str] = Query(default=None),
    category_id: Optional[str] = Query(default=None),
    supplier_id: Optional[int] = Query(default=None),
    warehouse_id: Optional[int] = Query(default=None),
    include_inactive: bool = Query(default=False),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = (
        db.query(Product)
        .options(
            joinedload(Product.category),
            joinedload(Product.default_supplier),
            joinedload(Product.inventory),
        )
        .filter(Product.organization_id == ctx.org_id)
    )
    if not include_inactive:
        q = q.filter(Product.is_active.is_(True))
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
    if supplier_id:
        q = q.filter(Product.default_supplier_id == supplier_id)
    if warehouse_id:
        q = q.join(WarehouseInventory, WarehouseInventory.product_id == Product.id).filter(
            WarehouseInventory.organization_id == ctx.org_id,
            WarehouseInventory.warehouse_id == warehouse_id,
            WarehouseInventory.quantity > 0,
        )
    total = q.count()
    items = q.order_by(Product.created_at.desc()).offset(skip).limit(limit).all()
    wh_map = _load_warehouse_map(db, ctx.org_id, [p.id for p in items])
    return {"total": total, "items": [_serialize_product(p, wh_map.get(p.id, [])) for p in items]}


@router.get("/products/lookup/{code}")
def lookup_product_by_code(
    code: str,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    """
    Org-scoped barcode & SKU lookup for camera, USB, and Bluetooth scanners.
    Checks normalized string barcodes (preserving leading zeros), UPC-A <-> EAN-13
    leading-zero variants, case-insensitive SKU, and supplier_sku.
    """
    cleaned = _clean_barcode_input(code)
    if not cleaned:
        raise HTTPException(status_code=400, detail="Barcode or SKU cannot be empty.")

    candidates = _barcode_candidates(cleaned)
    upper_candidates = [c.upper() for c in candidates]
    norm_col = func.replace(func.replace(func.trim(Product.barcode), " ", ""), "-", "")

    p = (
        db.query(Product)
        .options(
            joinedload(Product.category),
            joinedload(Product.default_supplier),
            joinedload(Product.inventory),
        )
        .filter(
            Product.organization_id == ctx.org_id,
            Product.is_active.is_(True),
            or_(
                Product.barcode.in_(candidates),
                norm_col.in_(candidates),
                func.upper(func.trim(Product.sku)).in_(upper_candidates),
            ),
        )
        .first()
    )

    # Secondary check: supplier-specific barcode / SKU mapped in supplier_products
    if not p:
        sp = (
            db.query(SupplierProduct)
            .filter(
                SupplierProduct.organization_id == ctx.org_id,
                func.upper(func.trim(SupplierProduct.supplier_sku)).in_(upper_candidates),
            )
            .first()
        )
        if sp:
            p = (
                db.query(Product)
                .options(
                    joinedload(Product.category),
                    joinedload(Product.default_supplier),
                    joinedload(Product.inventory),
                )
                .filter(
                    Product.id == sp.product_id,
                    Product.organization_id == ctx.org_id,
                    Product.is_active.is_(True),
                )
                .first()
            )

    if not p:
        # Check whether an archived product owns this barcode so we give an honest reason
        archived = (
            db.query(Product)
            .filter(
                Product.organization_id == ctx.org_id,
                Product.is_active.is_(False),
                or_(Product.barcode.in_(candidates), norm_col.in_(candidates)),
            )
            .first()
        )
        if archived:
            raise HTTPException(
                status_code=404,
                detail=f"Barcode matches archived product '{archived.name}' (SKU: {archived.sku}). Restore it from Products.",
            )
        raise HTTPException(
            status_code=404,
            detail="Product Not Found – This Barcode Is Not Registered.",
        )
    wh_map = _load_warehouse_map(db, ctx.org_id, [p.id])
    return _serialize_product(p, wh_map.get(p.id, []))


@router.get("/products/external-lookup/{code}")
async def external_barcode_lookup(
    code: str,
    _: AuthContext = Depends(get_auth_context),
):
    """
    Optional external barcode lookup using the documented OpenFoodFacts public v2 API.
    Internal database always remains primary; results are returned for manual user review only.
    """
    cleaned = re.sub(r"[\s\-]", "", _clean_barcode_input(code))
    if not cleaned:
        raise HTTPException(status_code=400, detail="Invalid barcode.")
    if not settings.EXTERNAL_BARCODE_LOOKUP_ENABLED or not settings.EXTERNAL_BARCODE_API_URL:
        return {
            "found": False,
            "status": "disabled",
            "message": "External barcode lookup is disabled on this server.",
        }
    url = f"{settings.EXTERNAL_BARCODE_API_URL.rstrip('/')}/{cleaned}.json"
    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            res = await client.get(
                url,
                headers={"User-Agent": "INVENTRA-AI/2.1 (Inventory Management Lookup)"},
            )
        if res.status_code == 404:
            return {
                "found": False,
                "status": "not_found",
                "source": "OpenFoodFacts",
                "message": "No external product record found for this barcode. Please enter details manually.",
            }
        if res.status_code != 200:
            return {
                "found": False,
                "status": "unavailable",
                "source": "OpenFoodFacts",
                "message": f"External barcode API returned HTTP {res.status_code}. Please register manually.",
            }
        body = res.json()
        if body.get("status") != 1 or not body.get("product"):
            return {
                "found": False,
                "status": "not_found",
                "source": "OpenFoodFacts",
                "message": "Barcode not listed in external product database. Please register manually.",
            }
        prod = body["product"]
        raw_cat = prod.get("categories") or ""
        first_cat = raw_cat.split(",")[0].strip() if raw_cat else None
        return {
            "found": True,
            "status": "found",
            "source": "OpenFoodFacts",
            "barcode": cleaned,
            "name": (prod.get("product_name") or prod.get("product_name_en") or "").strip() or None,
            "brand": (prod.get("brands") or "").split(",")[0].strip() or None,
            "category_hint": first_cat,
            "quantity_label": (prod.get("quantity") or "").strip() or None,
        }
    except Exception:
        return {
            "found": False,
            "status": "unavailable",
            "source": "OpenFoodFacts",
            "message": "Unable to reach external barcode database right now. Please register manually.",
        }


@router.get("/products/{product_id}")
def get_product(
    product_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    p = (
        db.query(Product)
        .options(
            joinedload(Product.category),
            joinedload(Product.default_supplier),
            joinedload(Product.inventory),
        )
        .filter(Product.id == product_id, Product.organization_id == ctx.org_id)
        .first()
    )
    if not p:
        raise HTTPException(status_code=404, detail="Product not found.")
    wh_map = _load_warehouse_map(db, ctx.org_id, [p.id])
    return _serialize_product(p, wh_map.get(p.id, []))


@router.post("/products", status_code=status.HTTP_201_CREATED)
async def create_product(
    payload: ProductCreate,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    sku = (
        payload.sku.strip().upper()
        if payload.sku and payload.sku.strip()
        else _generate_sku(payload.name, ctx.org_id, db)
    )
    if db.query(Product).filter(Product.organization_id == ctx.org_id, Product.sku == sku).first():
        raise HTTPException(status_code=400, detail=f"SKU '{sku}' already exists.")
    barcode = _clean_barcode_input(payload.barcode) if payload.barcode else ""
    barcode_val = barcode or None
    if barcode_val and db.query(Product).filter(Product.organization_id == ctx.org_id, Product.barcode == barcode_val).first():
        raise HTTPException(status_code=400, detail=f"Barcode '{barcode_val}' already exists.")

    if payload.category_id and not db.query(Category).filter(Category.id == payload.category_id, Category.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=400, detail="Category not found.")
    if payload.default_supplier_id and not db.query(Supplier).filter(Supplier.id == payload.default_supplier_id, Supplier.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=400, detail="Supplier not found.")
    if payload.warehouse_id and not db.query(Warehouse).filter(Warehouse.id == payload.warehouse_id, Warehouse.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=400, detail="Warehouse not found.")

    product = Product(
        organization_id=ctx.org_id,
        sku=sku,
        barcode=barcode_val,
        name=payload.name.strip(),
        brand=payload.brand.strip() if payload.brand else None,
        description=payload.description,
        category_id=payload.category_id,
        default_supplier_id=payload.default_supplier_id,
        unit=payload.unit.strip() or "pcs",
        purchase_price=payload.purchase_price,
        selling_price=payload.selling_price,
        tax_rate=payload.tax_rate,
        min_stock_level=payload.min_stock_level,
        reorder_threshold=payload.reorder_threshold,
        safety_stock=payload.safety_stock,
    )
    db.add(product)
    db.flush()
    get_or_create_inventory(db, ctx.org_id, product.id)

    if payload.opening_stock and payload.opening_stock > 0:
        apply_stock_movement(
            db,
            product=product,
            movement_type="opening",
            quantity_delta=Decimal(payload.opening_stock),
            user_id=ctx.user_id,
            warehouse_id=payload.warehouse_id,
            reason="Opening stock balance on product creation",
            reference_type="product",
            reference_id=product.id,
        )
    elif payload.warehouse_id:
        get_or_create_warehouse_inventory(db, ctx.org_id, payload.warehouse_id, product.id)

    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="product_created",
        entity_type="product",
        entity_id=product.id,
        details={"sku": product.sku, "name": product.name, "barcode": product.barcode},
        request=request,
    )
    db.commit()
    product = (
        db.query(Product)
        .options(
            joinedload(Product.category),
            joinedload(Product.default_supplier),
            joinedload(Product.inventory),
        )
        .filter(Product.id == product.id, Product.organization_id == ctx.org_id)
        .first()
    )
    wh_map = _load_warehouse_map(db, ctx.org_id, [product.id])
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"product_id": product.id})
    return _serialize_product(product, wh_map.get(product.id, []))


@router.patch("/products/{product_id}")
async def update_product(
    product_id: int,
    payload: ProductUpdate,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    product = db.query(Product).filter(Product.id == product_id, Product.organization_id == ctx.org_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    data = payload.model_dump(exclude_unset=True)
    if "category_id" in data and data["category_id"] is not None:
        if not db.query(Category).filter(Category.id == data["category_id"], Category.organization_id == ctx.org_id).first():
            raise HTTPException(status_code=400, detail="Category not found.")
    if "default_supplier_id" in data and data["default_supplier_id"] is not None:
        if not db.query(Supplier).filter(Supplier.id == data["default_supplier_id"], Supplier.organization_id == ctx.org_id).first():
            raise HTTPException(status_code=400, detail="Supplier not found.")
    if "sku" in data and data["sku"]:
        sku = data["sku"].strip().upper()
        if sku != product.sku and db.query(Product).filter(Product.organization_id == ctx.org_id, Product.sku == sku).first():
            raise HTTPException(status_code=400, detail=f"SKU '{sku}' already exists.")
        data["sku"] = sku
    if "barcode" in data:
        bc = _clean_barcode_input(data["barcode"]) if data["barcode"] else ""
        bc_val = bc or None
        if bc_val and bc_val != product.barcode and db.query(Product).filter(Product.organization_id == ctx.org_id, Product.barcode == bc_val).first():
            raise HTTPException(status_code=400, detail=f"Barcode '{bc_val}' already exists.")
        data["barcode"] = bc_val
    if "brand" in data and data["brand"] is not None:
        data["brand"] = data["brand"].strip() or None
    for k, v in data.items():
        setattr(product, k, v)
    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="product_updated",
        entity_type="product",
        entity_id=product.id,
        details={k: str(v) for k, v in data.items()},
        request=request,
    )
    db.commit()
    product = (
        db.query(Product)
        .options(
            joinedload(Product.category),
            joinedload(Product.default_supplier),
            joinedload(Product.inventory),
        )
        .filter(Product.id == product.id, Product.organization_id == ctx.org_id)
        .first()
    )
    wh_map = _load_warehouse_map(db, ctx.org_id, [product.id])
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"product_id": product.id})
    return _serialize_product(product, wh_map.get(product.id, []))


@router.post("/products/{product_id}/image")
async def upload_product_image(
    product_id: int,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    product = db.query(Product).filter(Product.id == product_id, Product.organization_id == ctx.org_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGE_EXT:
        raise HTTPException(status_code=400, detail="Unsupported image format. Use jpg, jpeg, png, webp, or gif.")
    data = await file.read()
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Image size must not exceed 5 MB.")
    if product.image_storage_key:
        storage.delete_object(product.image_storage_key, organization_id=ctx.org_id)
    ct = file.content_type or mimetypes.guess_type(file.filename or "")[0] or "image/jpeg"
    key = storage.save_bytes(
        organization_id=ctx.org_id,
        category="product_images",
        original_filename=file.filename or f"product{ext}",
        data=data,
        content_type=ct,
    )
    product.image_storage_key = key
    product.image_url = f"/api/v1/products/{product.id}/image"
    db.commit()
    return {"image_url": product.image_url}


@router.get("/products/{product_id}/image")
def get_product_image(
    product_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    """Serves private product images strictly to authenticated members of the owning organisation."""
    product = db.query(Product).filter(Product.id == product_id, Product.organization_id == ctx.org_id).first()
    if not product or not product.image_storage_key:
        raise HTTPException(status_code=404, detail="Product image not found.")
    signed = storage.get_signed_download_url(product.image_storage_key, organization_id=ctx.org_id)
    if signed:
        return RedirectResponse(url=signed)
    try:
        blob = storage.read_bytes(product.image_storage_key, organization_id=ctx.org_id)
    except (FileNotFoundError, PermissionError):
        raise HTTPException(status_code=404, detail="Stored image not found.")
    media = mimetypes.guess_type(product.image_storage_key)[0] or "application/octet-stream"
    return Response(content=blob, media_type=media)


@router.delete("/products/{product_id}")
async def delete_product(
    product_id: int,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    product = db.query(Product).filter(Product.id == product_id, Product.organization_id == ctx.org_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    has_sales = db.query(SaleItem).filter(SaleItem.product_id == product_id, SaleItem.organization_id == ctx.org_id).first() is not None
    if has_sales:
        product.is_active = False
        log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="product_archived", entity_type="product", entity_id=product_id, request=request)
        db.commit()
        await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"product_id": product_id})
        return {"status": "archived", "message": "Product has sales history and was safely archived."}
    if product.image_storage_key:
        storage.delete_object(product.image_storage_key, organization_id=ctx.org_id)
    db.delete(product)
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="product_deleted", entity_type="product", entity_id=product_id, request=request)
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"product_id": product_id})
    return {"status": "deleted", "message": "Product permanently deleted."}


# ---------------- SUPPLIERS ----------------
@router.get("/suppliers")
def list_suppliers(
    search: Optional[str] = Query(default=None),
    supplier_category: Optional[str] = Query(default=None),
    include_inactive: bool = Query(default=False),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = db.query(Supplier).filter(Supplier.organization_id == ctx.org_id)
    if not include_inactive:
        q = q.filter(Supplier.is_active.is_(True))
    if search:
        s = f"%{search.strip()}%"
        q = q.filter(
            or_(
                Supplier.name.ilike(s),
                Supplier.business_name.ilike(s),
                Supplier.contact_name.ilike(s),
                Supplier.email.ilike(s),
                Supplier.phone.ilike(s),
                Supplier.code.ilike(s),
                Supplier.city.ilike(s),
                Supplier.gst_number.ilike(s),
            )
        )
    if supplier_category:
        q = q.filter(func.lower(Supplier.supplier_category) == supplier_category.strip().lower())
    suppliers = q.order_by(Supplier.name.asc()).all()
    return [_serialize_supplier(db, sup) for sup in suppliers]


@router.get("/suppliers/{supplier_id}/details")
def get_supplier_details(
    supplier_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    sup = db.query(Supplier).filter(Supplier.id == supplier_id, Supplier.organization_id == ctx.org_id).first()
    if not sup:
        raise HTTPException(status_code=404, detail="Supplier not found.")

    links = (
        db.query(SupplierProduct)
        .options(joinedload(SupplierProduct.product).joinedload(Product.inventory))
        .filter(SupplierProduct.organization_id == ctx.org_id, SupplierProduct.supplier_id == supplier_id)
        .all()
    )
    default_prods = (
        db.query(Product)
        .options(joinedload(Product.inventory), joinedload(Product.category))
        .filter(
            Product.organization_id == ctx.org_id,
            Product.default_supplier_id == supplier_id,
            Product.is_active.is_(True),
        )
        .all()
    )
    all_pids = list({l.product_id for l in links} | {p.id for p in default_prods})
    wh_map = _load_warehouse_map(db, ctx.org_id, all_pids)

    supplied_products_map: dict[int, dict] = {}
    for p in default_prods:
        supplied_products_map[p.id] = {
            "product_id": p.id,
            "product_name": p.name,
            "sku": p.sku,
            "barcode": p.barcode,
            "category_name": p.category.name if p.category else None,
            "unit_cost": float(p.purchase_price or 0),
            "current_stock": float(p.inventory.current_stock) if p.inventory else 0.0,
            "lead_time_days": sup.lead_time_days,
            "is_preferred": True,
            "warehouse_locations": wh_map.get(p.id, []),
        }
    for l in links:
        if not l.product:
            continue
        supplied_products_map[l.product_id] = {
            "product_id": l.product_id,
            "product_name": l.product.name,
            "sku": l.product.sku,
            "barcode": l.product.barcode,
            "category_name": l.product.category.name if l.product.category else None,
            "supplier_sku": l.supplier_sku,
            "unit_cost": float(l.unit_cost),
            "current_stock": float(l.product.inventory.current_stock) if l.product.inventory else 0.0,
            "lead_time_days": l.lead_time_days,
            "min_order_qty": float(l.min_order_qty),
            "is_preferred": l.is_preferred,
            "warehouse_locations": wh_map.get(l.product_id, []),
        }

    pos = (
        db.query(PurchaseOrder)
        .options(joinedload(PurchaseOrder.warehouse), joinedload(PurchaseOrder.receipts))
        .filter(PurchaseOrder.organization_id == ctx.org_id, PurchaseOrder.supplier_id == supplier_id)
        .order_by(PurchaseOrder.created_at.desc())
        .all()
    )
    purchase_history = []
    transactions = []
    for p in pos:
        total_amt = float(p.total_amount or 0)
        paid_amt = float(p.amount_paid or 0)
        balance = max(0.0, round(total_amt - paid_amt, 2)) if p.status != "cancelled" else 0.0
        purchase_history.append(
            {
                "id": p.id,
                "po_number": p.po_number,
                "status": p.status,
                "warehouse_name": p.warehouse.name if p.warehouse else None,
                "total_amount": total_amt,
                "amount_paid": paid_amt,
                "balance_due": balance,
                "payment_status": p.payment_status or "unpaid",
                "expected_delivery_date": p.expected_delivery_date.isoformat() if p.expected_delivery_date else None,
                "created_at": p.created_at.isoformat() if p.created_at else None,
            }
        )
        transactions.append(
            {
                "type": "purchase_order",
                "reference": p.po_number,
                "status": p.status,
                "amount": total_amt,
                "amount_paid": paid_amt,
                "warehouse_name": p.warehouse.name if p.warehouse else None,
                "date": p.created_at.isoformat() if p.created_at else None,
            }
        )
        for grn in p.receipts:
            transactions.append(
                {
                    "type": "goods_receipt",
                    "reference": grn.receipt_number,
                    "status": f"Received ({p.po_number})",
                    "amount": None,
                    "warehouse_name": p.warehouse.name if p.warehouse else None,
                    "date": grn.received_date.isoformat() if grn.received_date else None,
                }
            )
    transactions.sort(key=lambda t: t["date"] or "", reverse=True)

    return {
        "supplier": _serialize_supplier(db, sup),
        "supplied_products": list(supplied_products_map.values()),
        "purchase_history": purchase_history,
        "transactions": transactions,
    }


@router.post("/suppliers", status_code=status.HTTP_201_CREATED)
async def create_supplier(
    payload: SupplierCreate,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    code = payload.code.strip().upper() if payload.code and payload.code.strip() else None
    if code and db.query(Supplier).filter(Supplier.organization_id == ctx.org_id, Supplier.code == code).first():
        raise HTTPException(status_code=400, detail="Supplier code already exists.")
    sup = Supplier(
        organization_id=ctx.org_id,
        name=payload.name.strip(),
        business_name=payload.business_name.strip() if payload.business_name else None,
        code=code,
        contact_name=payload.contact_name.strip() if payload.contact_name else None,
        email=str(payload.email) if payload.email else None,
        phone=payload.phone.strip() if payload.phone else None,
        alternate_phone=payload.alternate_phone.strip() if payload.alternate_phone else None,
        website=payload.website.strip() if payload.website else None,
        gst_number=payload.gst_number.strip().upper() if payload.gst_number else None,
        pan_number=payload.pan_number.strip().upper() if payload.pan_number else None,
        business_registration=payload.business_registration.strip() if payload.business_registration else None,
        credit_limit=payload.credit_limit,
        address=payload.address,
        city=payload.city.strip() if payload.city else None,
        state=payload.state.strip() if payload.state else None,
        pin_code=payload.pin_code.strip() if payload.pin_code else None,
        country=payload.country.strip() if payload.country else None,
        supplier_category=payload.supplier_category.strip() if payload.supplier_category else None,
        lead_time_days=payload.lead_time_days,
        payment_terms=payload.payment_terms.strip() if payload.payment_terms else None,
        notes=payload.notes,
        status=payload.status,
        is_active=(payload.status != "inactive"),
    )
    db.add(sup)
    db.flush()
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="supplier_created", entity_type="supplier", entity_id=sup.id, details={"name": sup.name}, request=request)
    db.commit()
    db.refresh(sup)
    await ws_manager.broadcast_org(ctx.org_id, "supplier_updated", {"supplier_id": sup.id})
    return _serialize_supplier(db, sup)


@router.patch("/suppliers/{supplier_id}")
async def update_supplier(
    supplier_id: int,
    payload: SupplierUpdate,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    sup = db.query(Supplier).filter(Supplier.id == supplier_id, Supplier.organization_id == ctx.org_id).first()
    if not sup:
        raise HTTPException(status_code=404, detail="Supplier not found.")
    data = payload.model_dump(exclude_unset=True)
    if "code" in data:
        new_code = data["code"].strip().upper() if data["code"] else None
        if new_code and new_code != sup.code and db.query(Supplier).filter(Supplier.organization_id == ctx.org_id, Supplier.code == new_code).first():
            raise HTTPException(status_code=400, detail="Supplier code already exists.")
        data["code"] = new_code
    if "gst_number" in data and data["gst_number"]:
        data["gst_number"] = data["gst_number"].strip().upper()
    if "pan_number" in data and data["pan_number"]:
        data["pan_number"] = data["pan_number"].strip().upper()
    if "status" in data and data["status"] is not None:
        data["is_active"] = data["status"] != "inactive"
    for k, v in data.items():
        setattr(sup, k, v)
    db.commit()
    db.refresh(sup)
    await ws_manager.broadcast_org(ctx.org_id, "supplier_updated", {"supplier_id": sup.id})
    return _serialize_supplier(db, sup)


@router.delete("/suppliers/{supplier_id}")
async def delete_supplier(
    supplier_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    sup = db.query(Supplier).filter(Supplier.id == supplier_id, Supplier.organization_id == ctx.org_id).first()
    if not sup:
        raise HTTPException(status_code=404, detail="Supplier not found.")
    has_pos = db.query(PurchaseOrder).filter(PurchaseOrder.organization_id == ctx.org_id, PurchaseOrder.supplier_id == supplier_id).first() is not None
    if has_pos:
        sup.is_active = False
        db.commit()
        await ws_manager.broadcast_org(ctx.org_id, "supplier_updated", {"supplier_id": supplier_id})
        return {"status": "archived", "message": "Supplier has purchase order history and was archived."}
    db.delete(sup)
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "supplier_updated", {"supplier_id": supplier_id})
    return {"status": "deleted", "message": "Supplier deleted."}


@router.get("/suppliers/{supplier_id}/products")
def list_supplier_products(
    supplier_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    links = (
        db.query(SupplierProduct)
        .options(joinedload(SupplierProduct.product))
        .filter(SupplierProduct.organization_id == ctx.org_id, SupplierProduct.supplier_id == supplier_id)
        .all()
    )
    return [
        {
            "id": l.id,
            "product_id": l.product_id,
            "product_name": l.product.name if l.product else None,
            "product_sku": l.product.sku if l.product else None,
            "supplier_sku": l.supplier_sku,
            "unit_cost": float(l.unit_cost),
            "lead_time_days": l.lead_time_days,
            "min_order_qty": float(l.min_order_qty),
            "is_preferred": l.is_preferred,
        }
        for l in links
    ]


@router.post("/suppliers/{supplier_id}/products", status_code=status.HTTP_201_CREATED)
def link_supplier_product(
    supplier_id: int,
    payload: SupplierProductLink,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    sup = db.query(Supplier).filter(Supplier.id == supplier_id, Supplier.organization_id == ctx.org_id).first()
    if not sup:
        raise HTTPException(status_code=404, detail="Supplier not found.")
    prod = db.query(Product).filter(Product.id == payload.product_id, Product.organization_id == ctx.org_id).first()
    if not prod:
        raise HTTPException(status_code=404, detail="Product not found.")
    existing = (
        db.query(SupplierProduct)
        .filter(
            SupplierProduct.organization_id == ctx.org_id,
            SupplierProduct.supplier_id == supplier_id,
            SupplierProduct.product_id == payload.product_id,
        )
        .first()
    )
    if existing:
        existing.supplier_sku = payload.supplier_sku
        existing.unit_cost = payload.unit_cost
        existing.lead_time_days = payload.lead_time_days
        existing.min_order_qty = payload.min_order_qty
        existing.is_preferred = payload.is_preferred
        db.commit()
        db.refresh(existing)
        return existing
    link = SupplierProduct(
        organization_id=ctx.org_id,
        supplier_id=supplier_id,
        product_id=payload.product_id,
        supplier_sku=payload.supplier_sku,
        unit_cost=payload.unit_cost,
        lead_time_days=payload.lead_time_days,
        min_order_qty=payload.min_order_qty,
        is_preferred=payload.is_preferred,
    )
    db.add(link)
    db.commit()
    db.refresh(link)
    return link


@router.get("/suppliers/{supplier_id}/performance")
def supplier_performance(
    supplier_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    sup = db.query(Supplier).filter(Supplier.id == supplier_id, Supplier.organization_id == ctx.org_id).first()
    if not sup:
        raise HTTPException(status_code=404, detail="Supplier not found.")
    pos = db.query(PurchaseOrder).filter(PurchaseOrder.organization_id == ctx.org_id, PurchaseOrder.supplier_id == supplier_id).all()
    if not pos:
        return {
            "supplier_id": supplier_id,
            "supplier_name": sup.name,
            "total_pos": 0,
            "completed_pos": 0,
            "total_spend": 0.0,
            "on_time_rate": None,
            "avg_lead_days_actual": None,
        }
    completed = [p for p in pos if p.status == "completed"]
    on_time = 0
    lead_days = []
    for p in completed:
        first_receipt = (
            db.query(GoodsReceipt)
            .filter(GoodsReceipt.organization_id == ctx.org_id, GoodsReceipt.purchase_order_id == p.id)
            .order_by(GoodsReceipt.received_date.desc())
            .first()
        )
        if first_receipt and p.created_at:
            diff = (first_receipt.received_date.date() - p.created_at.date()).days
            lead_days.append(max(0, diff))
            if p.expected_delivery_date and first_receipt.received_date.date() <= p.expected_delivery_date:
                on_time += 1
    with_expected = [p for p in completed if p.expected_delivery_date is not None]
    return {
        "supplier_id": supplier_id,
        "supplier_name": sup.name,
        "total_pos": len(pos),
        "completed_pos": len(completed),
        "total_spend": round(sum(float(p.total_amount or 0) for p in pos if p.status != "cancelled"), 2),
        "on_time_rate": round(on_time / len(with_expected) * 100.0, 2) if with_expected else None,
        "avg_lead_days_actual": round(sum(lead_days) / len(lead_days), 2) if lead_days else None,
    }

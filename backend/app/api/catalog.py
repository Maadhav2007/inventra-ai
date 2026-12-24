import mimetypes
import re
import uuid
from decimal import Decimal
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import RedirectResponse, Response
from sqlalchemy import func, or_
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
from app.database.session import get_db
from app.models.entities import (
    Category,
    GoodsReceipt,
    Product,
    PurchaseOrder,
    SaleItem,
    Supplier,
    SupplierProduct,
    Warehouse,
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
    WarehouseCreate,
    WarehouseOut,
    WarehouseUpdate,
)
from app.services import storage
from app.services.inventory_service import apply_stock_movement, get_or_create_inventory

router = APIRouter(tags=["Catalog (Categories, Products, Suppliers, Warehouses)"])

ALLOWED_IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif"}


def _generate_sku(name: str, org_id: int, db: Session) -> str:
    prefix = re.sub(r"[^A-Z0-9]", "", name.upper())[:4] or "PRD"
    for _ in range(10):
        candidate = f"{prefix}-{uuid.uuid4().hex[:6].upper()}"
        if not db.query(Product).filter(Product.organization_id == org_id, Product.sku == candidate).first():
            return candidate
    return f"SKU-{uuid.uuid4().hex[:8].upper()}"


def _serialize_product(p: Product) -> dict:
    inv = p.inventory
    current = float(inv.current_stock) if inv else 0.0
    reserved = float(inv.reserved_stock) if inv else 0.0
    incoming = float(inv.incoming_stock) if inv else 0.0
    damaged = float(inv.damaged_stock) if inv else 0.0
    available = float(inv.available_stock) if inv else 0.0
    image_endpoint = f"/api/v1/products/{p.id}/image" if p.image_storage_key else None
    return {
        "id": p.id,
        "sku": p.sku,
        "barcode": p.barcode,
        "name": p.name,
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


# ---------------- CATEGORIES ----------------
@router.get("/categories", response_model=list[CategoryOut])
def list_categories(db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    return (
        db.query(Category)
        .filter(Category.organization_id == ctx.org_id)
        .order_by(Category.name.asc())
        .all()
    )


@router.post("/categories", response_model=CategoryOut, status_code=status.HTTP_201_CREATED)
def create_category(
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
    return cat


@router.patch("/categories/{category_id}", response_model=CategoryOut)
def update_category(
    category_id: int,
    payload: CategoryUpdate,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    cat = db.query(Category).filter(Category.id == category_id, Category.organization_id == ctx.org_id).first()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found.")
    if payload.name is not None:
        cat.name = payload.name.strip()
    if payload.description is not None:
        cat.description = payload.description
    db.commit()
    db.refresh(cat)
    return cat


@router.delete("/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_category(
    category_id: int,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    cat = db.query(Category).filter(Category.id == category_id, Category.organization_id == ctx.org_id).first()
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found.")
    db.delete(cat)
    db.commit()


# ---------------- WAREHOUSES ----------------
@router.get("/warehouses", response_model=list[WarehouseOut])
def list_warehouses(db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    return (
        db.query(Warehouse)
        .filter(Warehouse.organization_id == ctx.org_id)
        .order_by(Warehouse.is_default.desc(), Warehouse.name.asc())
        .all()
    )


@router.post("/warehouses", response_model=WarehouseOut, status_code=status.HTTP_201_CREATED)
def create_warehouse(
    payload: WarehouseCreate,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    if (
        db.query(Warehouse)
        .filter(
            Warehouse.organization_id == ctx.org_id,
            or_(Warehouse.name == payload.name.strip(), Warehouse.code == payload.code.strip().upper()),
        )
        .first()
    ):
        raise HTTPException(status_code=400, detail="Warehouse name or code already exists.")
    if payload.is_default:
        db.query(Warehouse).filter(Warehouse.organization_id == ctx.org_id).update({"is_default": False})
    wh = Warehouse(
        organization_id=ctx.org_id,
        name=payload.name.strip(),
        code=payload.code.strip().upper(),
        address=payload.address,
        is_default=payload.is_default,
    )
    db.add(wh)
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="warehouse_created", entity_type="warehouse", details={"code": wh.code})
    db.commit()
    db.refresh(wh)
    return wh


@router.patch("/warehouses/{warehouse_id}", response_model=WarehouseOut)
def update_warehouse(
    warehouse_id: int,
    payload: WarehouseUpdate,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.organization_id == ctx.org_id).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    if payload.is_default:
        db.query(Warehouse).filter(Warehouse.organization_id == ctx.org_id).update({"is_default": False})
    for k, v in payload.model_dump(exclude_none=True).items():
        setattr(wh, k, v)
    db.commit()
    db.refresh(wh)
    return wh


# ---------------- PRODUCTS ----------------
@router.get("/products")
def list_products(
    search: Optional[str] = Query(default=None),
    category_id: Optional[int] = Query(default=None),
    supplier_id: Optional[int] = Query(default=None),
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
        q = q.filter(or_(Product.name.ilike(s), Product.sku.ilike(s), Product.barcode.ilike(s)))
    if category_id:
        q = q.filter(Product.category_id == category_id)
    if supplier_id:
        q = q.filter(Product.default_supplier_id == supplier_id)
    total = q.count()
    items = q.order_by(Product.created_at.desc()).offset(skip).limit(limit).all()
    return {"total": total, "items": [_serialize_product(p) for p in items]}


@router.get("/products/lookup/{code}")
def lookup_product_by_code(
    code: str,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    """Exact org-scoped lookup by barcode or SKU for camera and USB/Bluetooth barcode scanners."""
    cleaned = code.strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Barcode or SKU cannot be empty.")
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
                Product.barcode == cleaned,
                func.upper(Product.sku) == cleaned.upper(),
            ),
        )
        .first()
    )
    if not p:
        raise HTTPException(
            status_code=404,
            detail=f"No active product found in your organisation for barcode/SKU '{cleaned}'.",
        )
    return _serialize_product(p)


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
    return _serialize_product(p)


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
    barcode = payload.barcode.strip() if payload.barcode and payload.barcode.strip() else None
    if barcode and db.query(Product).filter(Product.organization_id == ctx.org_id, Product.barcode == barcode).first():
        raise HTTPException(status_code=400, detail=f"Barcode '{barcode}' already exists.")

    if payload.category_id and not db.query(Category).filter(Category.id == payload.category_id, Category.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=400, detail="Category not found.")
    if payload.default_supplier_id and not db.query(Supplier).filter(Supplier.id == payload.default_supplier_id, Supplier.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=400, detail="Supplier not found.")
    if payload.warehouse_id and not db.query(Warehouse).filter(Warehouse.id == payload.warehouse_id, Warehouse.organization_id == ctx.org_id).first():
        raise HTTPException(status_code=400, detail="Warehouse not found.")

    product = Product(
        organization_id=ctx.org_id,
        sku=sku,
        barcode=barcode,
        name=payload.name.strip(),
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

    log_audit(
        db,
        organization_id=ctx.org_id,
        user_id=ctx.user_id,
        action="product_created",
        entity_type="product",
        entity_id=product.id,
        details={"sku": product.sku, "name": product.name},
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
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"product_id": product.id})
    return _serialize_product(product)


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
        bc = data["barcode"].strip() if data["barcode"] else None
        if bc and bc != product.barcode and db.query(Product).filter(Product.organization_id == ctx.org_id, Product.barcode == bc).first():
            raise HTTPException(status_code=400, detail=f"Barcode '{bc}' already exists.")
        data["barcode"] = bc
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
    await ws_manager.broadcast_org(ctx.org_id, "inventory_updated", {"product_id": product.id})
    return _serialize_product(product)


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
    include_inactive: bool = Query(default=False),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = db.query(Supplier).filter(Supplier.organization_id == ctx.org_id)
    if not include_inactive:
        q = q.filter(Supplier.is_active.is_(True))
    if search:
        s = f"%{search.strip()}%"
        q = q.filter(or_(Supplier.name.ilike(s), Supplier.email.ilike(s), Supplier.code.ilike(s)))
    suppliers = q.order_by(Supplier.name.asc()).all()
    results = []
    for sup in suppliers:
        po_count = db.query(func.count(PurchaseOrder.id)).filter(PurchaseOrder.organization_id == ctx.org_id, PurchaseOrder.supplier_id == sup.id).scalar() or 0
        total_spend = (
            db.query(func.sum(PurchaseOrder.total_amount))
            .filter(PurchaseOrder.organization_id == ctx.org_id, PurchaseOrder.supplier_id == sup.id, PurchaseOrder.status != "cancelled")
            .scalar()
            or 0
        )
        completed_pos = (
            db.query(func.count(PurchaseOrder.id))
            .filter(PurchaseOrder.organization_id == ctx.org_id, PurchaseOrder.supplier_id == sup.id, PurchaseOrder.status == "completed")
            .scalar()
            or 0
        )
        prod_count = db.query(func.count(SupplierProduct.id)).filter(SupplierProduct.organization_id == ctx.org_id, SupplierProduct.supplier_id == sup.id).scalar() or 0
        results.append(
            {
                "id": sup.id,
                "name": sup.name,
                "code": sup.code,
                "contact_name": sup.contact_name,
                "email": sup.email,
                "phone": sup.phone,
                "address": sup.address,
                "lead_time_days": sup.lead_time_days,
                "payment_terms": sup.payment_terms,
                "is_active": sup.is_active,
                "is_demo": sup.is_demo,
                "po_count": int(po_count),
                "completed_po_count": int(completed_pos),
                "total_spend": float(total_spend),
                "linked_products_count": int(prod_count),
                "created_at": sup.created_at.isoformat() if sup.created_at else None,
            }
        )
    return results


@router.post("/suppliers", status_code=status.HTTP_201_CREATED)
def create_supplier(
    payload: SupplierCreate,
    request: Request,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    code = payload.code.strip().upper() if payload.code else None
    if code and db.query(Supplier).filter(Supplier.organization_id == ctx.org_id, Supplier.code == code).first():
        raise HTTPException(status_code=400, detail="Supplier code already exists.")
    sup = Supplier(
        organization_id=ctx.org_id,
        name=payload.name.strip(),
        code=code,
        contact_name=payload.contact_name,
        email=payload.email,
        phone=payload.phone,
        address=payload.address,
        lead_time_days=payload.lead_time_days,
        payment_terms=payload.payment_terms,
    )
    db.add(sup)
    db.flush()
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="supplier_created", entity_type="supplier", entity_id=sup.id, details={"name": sup.name}, request=request)
    db.commit()
    db.refresh(sup)
    return sup


@router.patch("/suppliers/{supplier_id}")
def update_supplier(
    supplier_id: int,
    payload: SupplierUpdate,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    sup = db.query(Supplier).filter(Supplier.id == supplier_id, Supplier.organization_id == ctx.org_id).first()
    if not sup:
        raise HTTPException(status_code=404, detail="Supplier not found.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(sup, k, v)
    db.commit()
    db.refresh(sup)
    return sup


@router.delete("/suppliers/{supplier_id}")
def delete_supplier(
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
        return {"status": "archived", "message": "Supplier has purchase order history and was archived."}
    db.delete(sup)
    db.commit()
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

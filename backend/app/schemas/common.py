from datetime import date, datetime
from decimal import Decimal
from typing import Any, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class ORMBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# --- Auth, Organisations & Security ---
class RegisterRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=150)
    password: str = Field(min_length=8, max_length=128)
    organization_name: Optional[str] = Field(default=None, min_length=2, max_length=200)
    industry: Optional[str] = Field(default=None, max_length=120)
    currency_code: str = Field(default="USD", max_length=10)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class RefreshRequest(BaseModel):
    refresh_token: Optional[str] = None


class LogoutRequest(BaseModel):
    refresh_token: Optional[str] = None


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=16)
    new_password: str = Field(min_length=8, max_length=128)


class CreateOrganizationRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    industry: Optional[str] = Field(default=None, max_length=120)
    country: Optional[str] = Field(default=None, max_length=80)
    currency_code: str = Field(default="USD", max_length=10)


class UpdateOrganizationRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=200)
    industry: Optional[str] = Field(default=None, max_length=120)
    country: Optional[str] = Field(default=None, max_length=80)
    currency_code: Optional[str] = Field(default=None, max_length=10)


class SwitchOrganizationRequest(BaseModel):
    organization_id: int


class InviteMemberRequest(BaseModel):
    email: EmailStr
    role_name: str


class AcceptInvitationRequest(BaseModel):
    token: str = Field(min_length=16)


class AdminCreateUserRequest(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=150)
    password: str = Field(min_length=8, max_length=128)
    role_name: str


class UpdateMembershipRequest(BaseModel):
    role_name: Optional[str] = None
    is_active: Optional[bool] = None


class UpdateProfileRequest(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=150)


class RoleOut(ORMBase):
    id: int
    name: str
    display_name: str
    description: Optional[str] = None


class OrganizationOut(ORMBase):
    id: int
    name: str
    slug: str
    industry: Optional[str] = None
    country: Optional[str] = None
    currency_code: str
    role: Optional[RoleOut] = None


class UserOut(ORMBase):
    id: int
    email: str
    full_name: str
    is_active: bool
    email_verified: bool = False
    last_login_at: Optional[datetime] = None
    created_at: datetime


class AuthSessionResponse(BaseModel):
    access_token: str
    refresh_token: Optional[str] = None
    token_type: str = "bearer"
    user: UserOut
    active_organization: Optional[OrganizationOut] = None
    organizations: list[OrganizationOut] = []


# --- Categories ---
class CategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)


class CategoryUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)


class CategoryOut(ORMBase):
    id: int
    name: str
    description: Optional[str] = None
    product_count: int = 0
    created_at: datetime


# --- Warehouses ---
class WarehouseCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    code: str = Field(min_length=1, max_length=40)
    warehouse_type: str = Field(default="Main Warehouse", min_length=1, max_length=80)
    manager_name: Optional[str] = Field(default=None, max_length=150)
    contact_number: Optional[str] = Field(default=None, max_length=60)
    email: Optional[EmailStr] = None
    address: Optional[str] = None
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=100)
    pin_code: Optional[str] = Field(default=None, max_length=20)
    storage_capacity: Decimal = Field(default=Decimal("0"), ge=0)
    status: str = Field(default="active", pattern="^(active|inactive|maintenance)$")
    is_default: bool = False


class WarehouseUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    code: Optional[str] = Field(default=None, min_length=1, max_length=40)
    warehouse_type: Optional[str] = Field(default=None, max_length=80)
    manager_name: Optional[str] = Field(default=None, max_length=150)
    contact_number: Optional[str] = Field(default=None, max_length=60)
    email: Optional[EmailStr] = None
    address: Optional[str] = None
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=100)
    pin_code: Optional[str] = Field(default=None, max_length=20)
    storage_capacity: Optional[Decimal] = Field(default=None, ge=0)
    status: Optional[str] = Field(default=None, pattern="^(active|inactive|maintenance)$")
    is_default: Optional[bool] = None
    is_active: Optional[bool] = None


class WarehouseOut(ORMBase):
    id: int
    name: str
    code: str
    warehouse_type: str = "Main Warehouse"
    manager_name: Optional[str] = None
    contact_number: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    pin_code: Optional[str] = None
    storage_capacity: float = 0.0
    current_stock_units: float = 0.0
    available_capacity: Optional[float] = None
    utilization_pct: Optional[float] = None
    product_count: int = 0
    stock_value: float = 0.0
    status: str = "active"
    is_default: bool
    is_active: bool
    created_at: datetime


class WarehouseTransferRequest(BaseModel):
    product_id: int
    from_warehouse_id: int
    to_warehouse_id: int
    quantity: Decimal = Field(gt=0)
    reason: str = Field(default="Inter-warehouse stock transfer", min_length=2, max_length=500)


class WarehouseAssignProductRequest(BaseModel):
    product_id: int
    quantity: Decimal = Field(default=Decimal("0"), ge=0)
    add_to_global_stock: bool = True
    reason: str = Field(default="Assigned product to warehouse", max_length=500)


# --- Suppliers ---
class SupplierCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    business_name: Optional[str] = Field(default=None, max_length=200)
    code: Optional[str] = Field(default=None, max_length=60)
    contact_name: Optional[str] = None
    email: Optional[EmailStr] = None
    phone: Optional[str] = None
    alternate_phone: Optional[str] = Field(default=None, max_length=60)
    website: Optional[str] = Field(default=None, max_length=255)
    gst_number: Optional[str] = Field(default=None, max_length=50)
    pan_number: Optional[str] = Field(default=None, max_length=30)
    business_registration: Optional[str] = Field(default=None, max_length=120)
    credit_limit: Decimal = Field(default=Decimal("0"), ge=0)
    address: Optional[str] = None
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=100)
    pin_code: Optional[str] = Field(default=None, max_length=20)
    country: Optional[str] = Field(default=None, max_length=100)
    supplier_category: Optional[str] = Field(default=None, max_length=120)
    lead_time_days: int = Field(default=7, ge=1, le=365)
    payment_terms: Optional[str] = None
    notes: Optional[str] = None
    status: str = Field(default="active", pattern="^(active|inactive|blocked)$")


class SupplierUpdate(BaseModel):
    name: Optional[str] = None
    business_name: Optional[str] = Field(default=None, max_length=200)
    code: Optional[str] = None
    contact_name: Optional[str] = None
    email: Optional[EmailStr] = None
    phone: Optional[str] = None
    alternate_phone: Optional[str] = Field(default=None, max_length=60)
    website: Optional[str] = Field(default=None, max_length=255)
    gst_number: Optional[str] = Field(default=None, max_length=50)
    pan_number: Optional[str] = Field(default=None, max_length=30)
    business_registration: Optional[str] = Field(default=None, max_length=120)
    credit_limit: Optional[Decimal] = Field(default=None, ge=0)
    address: Optional[str] = None
    city: Optional[str] = Field(default=None, max_length=100)
    state: Optional[str] = Field(default=None, max_length=100)
    pin_code: Optional[str] = Field(default=None, max_length=20)
    country: Optional[str] = Field(default=None, max_length=100)
    supplier_category: Optional[str] = Field(default=None, max_length=120)
    lead_time_days: Optional[int] = Field(default=None, ge=1, le=365)
    payment_terms: Optional[str] = None
    notes: Optional[str] = None
    status: Optional[str] = Field(default=None, pattern="^(active|inactive|blocked)$")
    is_active: Optional[bool] = None


class POPaymentUpdateRequest(BaseModel):
    amount_paid: Decimal = Field(ge=0)
    notes: Optional[str] = None


class SupplierProductLink(BaseModel):
    product_id: int
    supplier_sku: Optional[str] = None
    unit_cost: Decimal = Field(ge=0)
    lead_time_days: int = Field(default=7, ge=1, le=365)
    min_order_qty: Decimal = Field(default=Decimal("1"), gt=0)
    is_preferred: bool = False


# --- Products ---
class ProductCreate(BaseModel):
    sku: Optional[str] = Field(default=None, max_length=80)
    barcode: Optional[str] = Field(default=None, max_length=100)
    name: str = Field(min_length=1, max_length=220)
    brand: Optional[str] = Field(default=None, max_length=120)
    description: Optional[str] = None
    category_id: Optional[int] = None
    default_supplier_id: Optional[int] = None
    unit: str = Field(default="pcs", max_length=30)
    purchase_price: Decimal = Field(default=Decimal("0"), ge=0)
    selling_price: Decimal = Field(default=Decimal("0"), ge=0)
    tax_rate: Decimal = Field(default=Decimal("0"), ge=0, le=100)
    min_stock_level: Decimal = Field(default=Decimal("0"), ge=0)
    reorder_threshold: Decimal = Field(default=Decimal("0"), ge=0)
    safety_stock: Decimal = Field(default=Decimal("0"), ge=0)
    opening_stock: Optional[Decimal] = Field(default=Decimal("0"), ge=0)
    warehouse_id: Optional[int] = None


class ProductUpdate(BaseModel):
    sku: Optional[str] = None
    barcode: Optional[str] = None
    name: Optional[str] = None
    brand: Optional[str] = Field(default=None, max_length=120)
    description: Optional[str] = None
    category_id: Optional[int] = None
    default_supplier_id: Optional[int] = None
    unit: Optional[str] = None
    purchase_price: Optional[Decimal] = Field(default=None, ge=0)
    selling_price: Optional[Decimal] = Field(default=None, ge=0)
    tax_rate: Optional[Decimal] = Field(default=None, ge=0, le=100)
    min_stock_level: Optional[Decimal] = Field(default=None, ge=0)
    reorder_threshold: Optional[Decimal] = Field(default=None, ge=0)
    safety_stock: Optional[Decimal] = Field(default=None, ge=0)
    is_active: Optional[bool] = None


# --- Inventory & Batches ---
class StockAdjustmentRequest(BaseModel):
    product_id: int
    warehouse_id: Optional[int] = None
    movement_type: str = Field(
        pattern="^(opening|adjustment_in|adjustment_out|damaged|expiry_writeoff|reconciliation)$"
    )
    quantity: Decimal = Field(gt=0)
    reason: str = Field(min_length=2, max_length=500)


class BatchCreateRequest(BaseModel):
    product_id: int
    warehouse_id: Optional[int] = None
    supplier_id: Optional[int] = None
    batch_number: str = Field(min_length=1, max_length=100)
    quantity: Decimal = Field(gt=0)
    manufacturing_date: Optional[date] = None
    expiry_date: Optional[date] = None
    storage_location: Optional[str] = None
    unit_cost: Decimal = Field(default=Decimal("0"), ge=0)
    add_to_stock: bool = False


class StockReconcileRequest(BaseModel):
    product_id: int
    warehouse_id: Optional[int] = None
    counted_quantity: Decimal = Field(ge=0)
    reason: str = Field(default="Physical stock count reconciliation", min_length=2, max_length=500)


# --- Sales ---
class SaleItemCreate(BaseModel):
    product_id: int
    batch_id: Optional[int] = None
    quantity: Decimal = Field(gt=0)
    unit_price: Optional[Decimal] = Field(default=None, ge=0)
    discount_amount: Decimal = Field(default=Decimal("0"), ge=0)


class SaleCreateRequest(BaseModel):
    customer_name: Optional[str] = None
    customer_email: Optional[str] = None
    sale_date: Optional[datetime] = None
    discount_amount: Decimal = Field(default=Decimal("0"), ge=0)
    payment_method: Optional[str] = "cash"
    notes: Optional[str] = None
    warehouse_id: Optional[int] = None
    items: list[SaleItemCreate] = Field(min_length=1)


class SaleReturnItem(BaseModel):
    sale_item_id: int
    quantity: Decimal = Field(gt=0)


class SaleReturnRequest(BaseModel):
    reason: str = Field(default="Customer return", max_length=500)
    items: list[SaleReturnItem] = Field(min_length=1)


# --- Purchase Orders & Goods Receipts ---
class POItemCreate(BaseModel):
    product_id: int
    quantity_ordered: Decimal = Field(gt=0)
    unit_cost: Optional[Decimal] = Field(default=None, ge=0)
    tax_rate: Optional[Decimal] = Field(default=None, ge=0, le=100)


class POCreateRequest(BaseModel):
    supplier_id: int
    warehouse_id: Optional[int] = None
    expected_delivery_date: Optional[date] = None
    notes: Optional[str] = None
    submit_for_approval: bool = False
    items: list[POItemCreate] = Field(min_length=1)


class POActionRequest(BaseModel):
    notes: Optional[str] = None


class GoodsReceiptItemCreate(BaseModel):
    purchase_order_item_id: int
    quantity_received: Decimal = Field(ge=0)
    damaged_quantity: Decimal = Field(default=Decimal("0"), ge=0)
    batch_number: Optional[str] = None
    manufacturing_date: Optional[date] = None
    expiry_date: Optional[date] = None
    storage_location: Optional[str] = None


class GoodsReceiptCreateRequest(BaseModel):
    warehouse_id: Optional[int] = None
    received_date: Optional[datetime] = None
    notes: Optional[str] = None
    items: list[GoodsReceiptItemCreate] = Field(min_length=1)


# --- Forecasting, Reorder, Anomaly, Assistant ---
class ForecastRunRequest(BaseModel):
    product_id: int
    horizon_days: int = Field(default=30)


class ReorderActionRequest(BaseModel):
    action: str = Field(pattern="^(approve|reject|modify|convert_to_po)$")
    modified_quantity: Optional[Decimal] = Field(default=None, gt=0)
    supplier_id: Optional[int] = None


class AnomalyReviewRequest(BaseModel):
    status: str = Field(pattern="^(open|reviewed|dismissed|resolved)$")
    review_notes: Optional[str] = None


class AssistantQueryRequest(BaseModel):
    question: str = Field(min_length=2, max_length=1000)


class ImportConfirmRequest(BaseModel):
    import_job_id: int
    dataset_type: str = Field(default="sales", pattern="^(sales|products)$")
    column_mapping: dict[str, str]
    auto_create_missing_products: bool = True
    is_demo: bool = False


class SettingUpdateRequest(BaseModel):
    value: Any


class DemoImportRequest(BaseModel):
    confirm: bool = False

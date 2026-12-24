import io
import json
import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Optional

import httpx
import pandas as pd
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy import func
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
from app.database.bootstrap import get_setting_int
from app.database.session import get_db
from app.ml.anomaly import run_anomaly_detection
from app.ml.forecasting import _load_daily_demand_series, generate_product_forecast
from app.models.entities import (
    AnomalyEvent,
    Forecast,
    ImportErrorRecord,
    ImportJob,
    ModelVersion,
    Product,
    ProductBatch,
    PurchaseOrder,
    PurchaseOrderItem,
    ReorderRecommendation,
    Sale,
    SaleItem,
    Supplier,
)
from app.schemas.common import (
    AnomalyReviewRequest,
    AssistantQueryRequest,
    ForecastRunRequest,
    ImportConfirmRequest,
    ReorderActionRequest,
)
from app.services import storage
from app.services.inventory_service import get_or_create_inventory
from app.services.notifications import create_notification
from app.services.reorder_service import generate_reorder_recommendations

router = APIRouter(tags=["AI, ML, Imports, Reorder & Anomalies"])

ALLOWED_IMPORT_EXT = {".csv", ".xlsx", ".xls"}


def _read_df_from_bytes(data: bytes, ext: str) -> pd.DataFrame:
    bio = io.BytesIO(data)
    if ext == ".csv":
        return pd.read_csv(bio)
    return pd.read_excel(bio)


@router.get("/imports/template")
def download_sales_template():
    headers = "date,sku,product_name,quantity,unit_price,invoice_number,customer_name\n"
    return StreamingResponse(
        io.BytesIO(headers.encode("utf-8")),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="inventra_ai_sales_template.csv"'},
    )


@router.get("/imports")
def list_import_jobs(db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    jobs = (
        db.query(ImportJob)
        .filter(ImportJob.organization_id == ctx.org_id)
        .order_by(ImportJob.created_at.desc())
        .limit(50)
        .all()
    )
    return [
        {
            "id": j.id,
            "filename": j.filename,
            "file_type": j.file_type,
            "dataset_type": j.dataset_type,
            "status": j.status,
            "total_rows": j.total_rows,
            "valid_rows": j.valid_rows,
            "imported_rows": j.imported_rows,
            "duplicate_rows": j.duplicate_rows,
            "error_rows": j.error_rows,
            "created_at": j.created_at.isoformat() if j.created_at else None,
            "completed_at": j.completed_at.isoformat() if j.completed_at else None,
        }
        for j in jobs
    ]


@router.get("/imports/{job_id}/errors")
def get_import_errors(job_id: int, db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    job = db.query(ImportJob).filter(ImportJob.id == job_id, ImportJob.organization_id == ctx.org_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Import job not found.")
    errors = (
        db.query(ImportErrorRecord)
        .filter(ImportErrorRecord.organization_id == ctx.org_id, ImportErrorRecord.import_job_id == job_id)
        .order_by(ImportErrorRecord.row_number.asc())
        .limit(200)
        .all()
    )
    return [
        {
            "row_number": e.row_number,
            "field_name": e.field_name,
            "error_message": e.error_message,
            "raw_data_json": e.raw_data_json,
        }
        for e in errors
    ]


@router.post("/imports/preview")
async def preview_import_file(
    file: UploadFile = File(...),
    dataset_type: str = Query(default="sales"),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMPORT_EXT:
        raise HTTPException(status_code=400, detail="Unsupported file type. Upload .csv, .xlsx, or .xls.")
    raw = await file.read()
    if len(raw) > settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024:
        raise HTTPException(status_code=400, detail=f"File exceeds {settings.MAX_UPLOAD_SIZE_MB} MB limit.")

    try:
        df = _read_df_from_bytes(raw, ext)
    except Exception:
        raise HTTPException(status_code=400, detail="Failed to parse uploaded file. Check file format and encoding.")

    key = storage.save_bytes(
        organization_id=ctx.org_id,
        category="imports",
        original_filename=file.filename or f"import{ext}",
        data=raw,
        content_type=file.content_type or "text/csv",
    )

    columns = [str(c).strip() for c in df.columns.tolist()]
    preview_rows = df.head(10).fillna("").astype(str).to_dict(orient="records")

    suggested_mapping: dict[str, str] = {}
    lower_map = {c.lower(): c for c in columns}
    aliases = {
        "date": ["date", "sale_date", "order_date", "transaction_date", "ds", "timestamp"],
        "sku": ["sku", "product_sku", "item_code", "code"],
        "product_name": ["product_name", "product", "item_name", "item", "name", "title"],
        "quantity": ["quantity", "qty", "units", "units_sold", "demand", "sales_qty", "count"],
        "unit_price": ["unit_price", "price", "selling_price", "rate", "amount"],
        "invoice_number": ["invoice_number", "invoice", "order_id", "ref", "reference"],
        "customer_name": ["customer_name", "customer", "client"],
    }
    for target, candidates in aliases.items():
        for cand in candidates:
            if cand in lower_map:
                suggested_mapping[target] = lower_map[cand]
                break

    job = ImportJob(
        organization_id=ctx.org_id,
        filename=Path(file.filename or "dataset").name[:250],
        file_type=ext.lstrip("."),
        dataset_type=dataset_type,
        status="previewed",
        storage_key=key,
        total_rows=int(len(df)),
        user_id=ctx.user_id,
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    return {
        "import_job_id": job.id,
        "filename": job.filename,
        "total_rows": job.total_rows,
        "columns": columns,
        "preview_rows": preview_rows,
        "suggested_mapping": suggested_mapping,
    }


@router.post("/imports/confirm")
async def confirm_import(
    payload: ImportConfirmRequest,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    job = db.query(ImportJob).filter(ImportJob.id == payload.import_job_id, ImportJob.organization_id == ctx.org_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Import job not found.")
    if job.status in ("completed", "completed_with_errors"):
        raise HTTPException(status_code=400, detail="This import job has already been processed.")

    try:
        raw = storage.read_bytes(job.storage_key, organization_id=ctx.org_id)
        df = _read_df_from_bytes(raw, f".{job.file_type}")
    except (FileNotFoundError, PermissionError):
        raise HTTPException(status_code=404, detail="Uploaded dataset file is no longer accessible.")

    mapping = payload.column_mapping
    job.column_mapping_json = json.dumps(mapping)
    job.dataset_type = payload.dataset_type
    job.is_demo = payload.is_demo
    job.status = "processing"

    if payload.dataset_type == "sales":
        if not mapping.get("date") or not mapping.get("quantity"):
            raise HTTPException(status_code=400, detail="Map both 'date' and 'quantity' columns.")
        if not (mapping.get("sku") or mapping.get("product_name")):
            raise HTTPException(status_code=400, detail="Map either 'sku' or 'product_name'.")

    errors: list[ImportErrorRecord] = []
    seen_keys: set[tuple] = set()
    imported = 0
    duplicates = 0
    valid = 0

    for idx, row in df.iterrows():
        row_num = int(idx) + 2
        raw_dict = {str(k): ("" if pd.isna(v) else str(v)) for k, v in row.to_dict().items()}

        if payload.dataset_type == "sales":
            raw_date = row.get(mapping["date"])
            if pd.isna(raw_date) or str(raw_date).strip() == "":
                errors.append(ImportErrorRecord(organization_id=ctx.org_id, import_job_id=job.id, row_number=row_num, field_name="date", error_message="Missing sale date", raw_data_json=json.dumps(raw_dict)))
                continue
            try:
                sale_dt = pd.to_datetime(raw_date).to_pydatetime()
                if sale_dt.tzinfo is None:
                    sale_dt = sale_dt.replace(tzinfo=timezone.utc)
            except Exception:
                errors.append(ImportErrorRecord(organization_id=ctx.org_id, import_job_id=job.id, row_number=row_num, field_name="date", error_message=f"Invalid date: {raw_date}", raw_data_json=json.dumps(raw_dict)))
                continue

            raw_qty = row.get(mapping["quantity"])
            try:
                qty_val = float(raw_qty)
                if qty_val <= 0 or pd.isna(qty_val):
                    raise ValueError("non-positive")
            except Exception:
                errors.append(ImportErrorRecord(organization_id=ctx.org_id, import_job_id=job.id, row_number=row_num, field_name="quantity", error_message=f"Invalid quantity: {raw_qty}", raw_data_json=json.dumps(raw_dict)))
                continue

            sku_col = mapping.get("sku")
            name_col = mapping.get("product_name")
            price_col = mapping.get("unit_price")
            inv_col = mapping.get("invoice_number")
            cust_col = mapping.get("customer_name")

            sku_val = str(row.get(sku_col)).strip().upper() if (sku_col and not pd.isna(row.get(sku_col))) else ""
            name_val = str(row.get(name_col)).strip() if (name_col and not pd.isna(row.get(name_col))) else ""
            if not sku_val and not name_val:
                errors.append(ImportErrorRecord(organization_id=ctx.org_id, import_job_id=job.id, row_number=row_num, field_name="sku/product_name", error_message="Missing product identifier", raw_data_json=json.dumps(raw_dict)))
                continue

            inv_num = str(row.get(inv_col)).strip() if (inv_col and not pd.isna(row.get(inv_col))) else ""
            dedup_sig = (sale_dt.strftime("%Y-%m-%d"), sku_val or name_val.lower(), round(qty_val, 3), inv_num)
            if dedup_sig in seen_keys:
                duplicates += 1
                continue
            seen_keys.add(dedup_sig)

            product = None
            if sku_val:
                product = db.query(Product).filter(Product.organization_id == ctx.org_id, Product.sku == sku_val).first()
            if not product and name_val:
                product = db.query(Product).filter(Product.organization_id == ctx.org_id, func.lower(Product.name) == name_val.lower()).first()

            try:
                unit_price = Decimal(str(row.get(price_col))) if (price_col and not pd.isna(row.get(price_col)) and str(row.get(price_col)).strip() != "") else (product.selling_price if product else Decimal("0.00"))
            except Exception:
                unit_price = product.selling_price if product else Decimal("0.00")

            if not product:
                if not payload.auto_create_missing_products:
                    errors.append(ImportErrorRecord(organization_id=ctx.org_id, import_job_id=job.id, row_number=row_num, field_name="product", error_message=f"Product not found: {sku_val or name_val}", raw_data_json=json.dumps(raw_dict)))
                    continue
                new_sku = sku_val or f"IMP-{uuid.uuid4().hex[:6].upper()}"
                product = Product(
                    organization_id=ctx.org_id,
                    sku=new_sku,
                    name=name_val or new_sku,
                    selling_price=unit_price,
                    purchase_price=Decimal("0.00"),
                    is_demo=payload.is_demo,
                )
                db.add(product)
                db.flush()
                get_or_create_inventory(db, ctx.org_id, product.id)

            valid += 1
            qty_dec = Decimal(f"{qty_val:.3f}")
            line_total = (qty_dec * unit_price).quantize(Decimal("0.01"))
            final_inv = inv_num or f"IMP-{sale_dt.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
            if db.query(Sale).filter(Sale.organization_id == ctx.org_id, Sale.invoice_number == final_inv).first():
                final_inv = f"{final_inv}-{uuid.uuid4().hex[:4].upper()}"

            sale = Sale(
                organization_id=ctx.org_id,
                invoice_number=final_inv,
                sale_date=sale_dt,
                customer_name=str(row.get(cust_col)).strip() if (cust_col and not pd.isna(row.get(cust_col))) else None,
                status="completed",
                subtotal=line_total,
                total_amount=line_total,
                total_cost=(qty_dec * Decimal(product.purchase_price or 0)).quantize(Decimal("0.01")),
                user_id=ctx.user_id,
                source="csv_import",
                is_demo=payload.is_demo,
            )
            db.add(sale)
            db.flush()
            db.add(
                SaleItem(
                    organization_id=ctx.org_id,
                    sale_id=sale.id,
                    product_id=product.id,
                    quantity=qty_dec,
                    unit_price=unit_price,
                    unit_cost=Decimal(product.purchase_price or 0),
                    line_total=line_total,
                )
            )
            imported += 1

    for e in errors:
        db.add(e)

    job.valid_rows = valid
    job.imported_rows = imported
    job.duplicate_rows = duplicates
    job.error_rows = len(errors)
    job.status = "completed" if len(errors) == 0 else "completed_with_errors" if imported > 0 else "failed"
    job.completed_at = datetime.now(timezone.utc)

    create_notification(
        db,
        organization_id=ctx.org_id,
        category="import",
        severity="info" if len(errors) == 0 else "warning",
        title=f"Import finished: {job.filename}",
        message=f"Imported {imported} row(s), {duplicates} duplicate(s) skipped, {len(errors)} error(s).",
        entity_type="import_job",
        entity_id=job.id,
        dedup_key=f"import:done:{job.id}",
    )
    log_audit(db, organization_id=ctx.org_id, user_id=ctx.user_id, action="dataset_imported", entity_type="import_job", entity_id=job.id, details={"imported": imported, "errors": len(errors)})
    db.commit()
    await ws_manager.broadcast_org(ctx.org_id, "import_completed", {"job_id": job.id, "imported_rows": imported})
    return {
        "import_job_id": job.id,
        "status": job.status,
        "total_rows": job.total_rows,
        "valid_rows": valid,
        "imported_rows": imported,
        "duplicate_rows": duplicates,
        "error_rows": len(errors),
    }


# ---------------- AI DEMAND FORECASTING ----------------
@router.post("/forecast/run")
async def run_forecast(
    payload: ForecastRunRequest,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    if payload.horizon_days not in (7, 15, 30, 60):
        raise HTTPException(status_code=400, detail="Horizon must be 7, 15, 30, or 60 days.")
    try:
        res = generate_product_forecast(db, organization_id=ctx.org_id, product_id=payload.product_id, horizon_days=payload.horizon_days)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))

    if res.status == "success":
        await ws_manager.broadcast_org(ctx.org_id, "forecast_completed", {"product_id": payload.product_id})

    mv = res.model_version
    return {
        "status": res.status,
        "message": res.message,
        "product_id": res.product_id,
        "product_name": res.product_name,
        "horizon_days": res.horizon_days,
        "data_points": res.data_points,
        "train_start_date": res.train_start_date.isoformat() if res.train_start_date else None,
        "train_end_date": res.train_end_date.isoformat() if res.train_end_date else None,
        "model": (
            {
                "id": mv.id,
                "model_name": mv.model_name,
                "algorithm": mv.algorithm,
                "mae": float(mv.mae) if mv.mae is not None else None,
                "rmse": float(mv.rmse) if mv.rmse is not None else None,
                "mape": float(mv.mape) if mv.mape is not None else None,
                "notes": mv.notes,
                "created_at": mv.created_at.isoformat() if mv.created_at else None,
            }
            if mv
            else None
        ),
        "candidate_metrics": res.candidate_metrics or [],
        "historical_series": res.historical_series or [],
        "forecast_series": res.forecast_series or [],
        "expected_total_demand": (
            round(sum(x["predicted_demand"] for x in res.forecast_series), 2)
            if res.forecast_series
            else None
        ),
    }


@router.get("/forecast/product/{product_id}")
def get_product_forecast(
    product_id: int,
    horizon_days: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    product = db.query(Product).filter(Product.id == product_id, Product.organization_id == ctx.org_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found.")
    df = _load_daily_demand_series(db, ctx.org_id, product_id)
    hist = [{"date": r["ds"].strftime("%Y-%m-%d"), "demand": round(float(r["y"]), 3)} for _, r in df.iterrows()]
    q = db.query(ModelVersion).filter(ModelVersion.organization_id == ctx.org_id, ModelVersion.product_id == product_id, ModelVersion.is_active.is_(True))
    if horizon_days:
        q = q.filter(ModelVersion.horizon_days == horizon_days)
    mv = q.order_by(ModelVersion.created_at.desc()).first()
    if not mv:
        return {"status": "no_forecast", "product_id": product.id, "product_name": product.name, "data_points": len(df), "historical_series": hist, "forecast_series": [], "model": None, "candidate_metrics": []}
    f_rows = db.query(Forecast).filter(Forecast.organization_id == ctx.org_id, Forecast.model_version_id == mv.id).order_by(Forecast.forecast_date.asc()).all()
    f_series = [
        {"date": f.forecast_date.isoformat(), "predicted_demand": float(f.predicted_demand), "lower_bound": float(f.lower_bound) if f.lower_bound is not None else None, "upper_bound": float(f.upper_bound) if f.upper_bound is not None else None}
        for f in f_rows
    ]
    meta = json.loads(mv.metrics_json) if mv.metrics_json else {}
    return {
        "status": "success",
        "product_id": product.id,
        "product_name": product.name,
        "horizon_days": mv.horizon_days,
        "data_points": mv.data_points,
        "train_start_date": mv.train_start_date.isoformat() if mv.train_start_date else None,
        "train_end_date": mv.train_end_date.isoformat() if mv.train_end_date else None,
        "model": {"id": mv.id, "model_name": mv.model_name, "algorithm": mv.algorithm, "mae": float(mv.mae) if mv.mae is not None else None, "rmse": float(mv.rmse) if mv.rmse is not None else None, "mape": float(mv.mape) if mv.mape is not None else None, "notes": mv.notes, "created_at": mv.created_at.isoformat() if mv.created_at else None},
        "candidate_metrics": meta.get("candidates", []),
        "historical_series": hist,
        "forecast_series": f_series,
        "expected_total_demand": round(sum(x["predicted_demand"] for x in f_series), 2),
    }


@router.get("/forecast/models")
def list_model_versions(db: Session = Depends(get_db), ctx: AuthContext = Depends(get_auth_context)):
    rows = (
        db.query(ModelVersion)
        .options(joinedload(ModelVersion.product))
        .filter(ModelVersion.organization_id == ctx.org_id)
        .order_by(ModelVersion.created_at.desc())
        .limit(50)
        .all()
    )
    return [
        {
            "id": m.id,
            "product_id": m.product_id,
            "product_name": m.product.name if m.product else None,
            "model_name": m.model_name,
            "algorithm": m.algorithm,
            "horizon_days": m.horizon_days,
            "data_points": m.data_points,
            "mae": float(m.mae) if m.mae is not None else None,
            "rmse": float(m.rmse) if m.rmse is not None else None,
            "mape": float(m.mape) if m.mape is not None else None,
            "is_active": m.is_active,
            "train_start_date": m.train_start_date.isoformat() if m.train_start_date else None,
            "train_end_date": m.train_end_date.isoformat() if m.train_end_date else None,
            "created_at": m.created_at.isoformat() if m.created_at else None,
        }
        for m in rows
    ]


# ---------------- REORDER RECOMMENDATIONS ----------------
@router.post("/reorder/generate")
def run_reorder_engine(
    review_horizon_days: int = Query(default=30, ge=7, le=120),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    recs = generate_reorder_recommendations(db, organization_id=ctx.org_id, review_horizon_days=review_horizon_days)
    return {"generated_count": len(recs)}


@router.get("/reorder")
def list_reorders(
    status_filter: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = (
        db.query(ReorderRecommendation)
        .options(joinedload(ReorderRecommendation.product), joinedload(ReorderRecommendation.supplier))
        .filter(ReorderRecommendation.organization_id == ctx.org_id)
    )
    if status_filter:
        q = q.filter(ReorderRecommendation.status == status_filter)
    rows = q.order_by(ReorderRecommendation.created_at.desc()).all()
    return [
        {
            "id": r.id,
            "product_id": r.product_id,
            "product_name": r.product.name if r.product else None,
            "sku": r.product.sku if r.product else None,
            "supplier_id": r.supplier_id,
            "supplier_name": r.supplier.name if r.supplier else None,
            "current_stock": float(r.current_stock),
            "available_stock": float(r.available_stock),
            "reserved_stock": float(r.reserved_stock),
            "incoming_stock": float(r.incoming_stock),
            "avg_daily_demand": float(r.avg_daily_demand),
            "lead_time_days": r.lead_time_days,
            "safety_stock": float(r.safety_stock),
            "reorder_point": float(r.reorder_point),
            "expected_demand_horizon": float(r.expected_demand_horizon),
            "recommended_quantity": float(r.recommended_quantity),
            "demand_source": r.demand_source,
            "reason": r.reason,
            "status": r.status,
            "purchase_order_id": r.purchase_order_id,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]


@router.post("/reorder/{rec_id}/action")
async def act_on_reorder(
    rec_id: int,
    payload: ReorderActionRequest,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    rec = (
        db.query(ReorderRecommendation)
        .options(joinedload(ReorderRecommendation.product))
        .filter(ReorderRecommendation.id == rec_id, ReorderRecommendation.organization_id == ctx.org_id)
        .first()
    )
    if not rec:
        raise HTTPException(status_code=404, detail="Recommendation not found.")

    if payload.action == "reject":
        rec.status = "rejected"
    elif payload.action == "modify":
        if payload.modified_quantity is None:
            raise HTTPException(status_code=400, detail="modified_quantity is required.")
        rec.recommended_quantity = payload.modified_quantity
    elif payload.action == "approve":
        if payload.modified_quantity is not None:
            rec.recommended_quantity = payload.modified_quantity
        rec.status = "approved"
    elif payload.action == "convert_to_po":
        supplier_id = payload.supplier_id or rec.supplier_id
        if not supplier_id:
            raise HTTPException(status_code=400, detail="Select a supplier before converting to a Purchase Order.")
        supplier = db.query(Supplier).filter(Supplier.id == supplier_id, Supplier.organization_id == ctx.org_id).first()
        if not supplier:
            raise HTTPException(status_code=404, detail="Supplier not found.")
        qty = payload.modified_quantity or rec.recommended_quantity
        unit_cost = Decimal(rec.product.purchase_price or 0) if rec.product else Decimal("0.00")
        tax_rate = Decimal(rec.product.tax_rate or 0) if rec.product else Decimal("0.00")
        line_sub = qty * unit_cost
        tax_amt = (line_sub * tax_rate / Decimal("100")).quantize(Decimal("0.01"))
        po = PurchaseOrder(
            organization_id=ctx.org_id,
            po_number=f"PO-{datetime.now(timezone.utc).strftime('%Y%m%d')}-{uuid.uuid4().hex[:5].upper()}",
            supplier_id=supplier.id,
            status="pending_approval",
            subtotal=line_sub.quantize(Decimal("0.01")),
            tax_amount=tax_amt,
            total_amount=(line_sub + tax_amt).quantize(Decimal("0.01")),
            notes=f"Generated from Smart Reorder Recommendation #{rec.id}.",
            created_by=ctx.user_id,
        )
        db.add(po)
        db.flush()
        db.add(
            PurchaseOrderItem(
                organization_id=ctx.org_id,
                purchase_order_id=po.id,
                product_id=rec.product_id,
                quantity_ordered=qty,
                unit_cost=unit_cost,
                tax_rate=tax_rate,
                line_total=(line_sub + tax_amt).quantize(Decimal("0.01")),
            )
        )
        rec.purchase_order_id = po.id
        rec.recommended_quantity = qty
        rec.supplier_id = supplier.id
        rec.status = "converted_to_po"
        rec.reviewed_by = ctx.user_id
        rec.reviewed_at = datetime.now(timezone.utc)
        db.commit()
        await ws_manager.broadcast_org(ctx.org_id, "po_updated", {"po_id": po.id})
        return {"status": rec.status, "purchase_order_id": po.id, "po_number": po.po_number}

    rec.reviewed_by = ctx.user_id
    rec.reviewed_at = datetime.now(timezone.utc)
    db.commit()
    return {"status": rec.status, "recommended_quantity": float(rec.recommended_quantity)}


# ---------------- ANOMALY DETECTION ----------------
@router.post("/anomalies/run")
async def trigger_anomaly_detection(
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    result = run_anomaly_detection(db, organization_id=ctx.org_id)
    if result["new_rule_based_alerts"] > 0 or result["new_ml_anomalies"] > 0:
        await ws_manager.broadcast_org(ctx.org_id, "anomaly_detected", result)
    return result


@router.get("/anomalies")
def list_anomalies(
    status_filter: Optional[str] = Query(default=None),
    source_filter: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q = (
        db.query(AnomalyEvent)
        .options(joinedload(AnomalyEvent.product))
        .filter(AnomalyEvent.organization_id == ctx.org_id)
    )
    if status_filter:
        q = q.filter(AnomalyEvent.status == status_filter)
    if source_filter:
        q = q.filter(AnomalyEvent.detection_source == source_filter)
    rows = q.order_by(AnomalyEvent.created_at.desc()).limit(200).all()
    return [
        {
            "id": a.id,
            "product_id": a.product_id,
            "product_name": a.product.name if a.product else None,
            "movement_id": a.movement_id,
            "detection_source": a.detection_source,
            "anomaly_type": a.anomaly_type,
            "severity": a.severity,
            "title": a.title,
            "description": a.description,
            "metric_value": float(a.metric_value) if a.metric_value is not None else None,
            "threshold_value": float(a.threshold_value) if a.threshold_value is not None else None,
            "status": a.status,
            "review_notes": a.review_notes,
            "created_at": a.created_at.isoformat() if a.created_at else None,
        }
        for a in rows
    ]


@router.patch("/anomalies/{anomaly_id}")
def review_anomaly(
    anomaly_id: int,
    payload: AnomalyReviewRequest,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_INVENTORY_MANAGER)),
):
    a = db.query(AnomalyEvent).filter(AnomalyEvent.id == anomaly_id, AnomalyEvent.organization_id == ctx.org_id).first()
    if not a:
        raise HTTPException(status_code=404, detail="Anomaly event not found.")
    a.status = payload.status
    if payload.review_notes is not None:
        a.review_notes = payload.review_notes
    a.reviewed_by = ctx.user_id
    db.commit()
    return {"id": a.id, "status": a.status}


# ---------------- AI INVENTORY ASSISTANT ----------------
@router.post("/assistant/query")
async def query_assistant(
    payload: AssistantQueryRequest,
    db: Session = Depends(get_db),
    ctx: AuthContext = Depends(get_auth_context),
):
    q_text = payload.question.lower().strip()
    org_id = ctx.org_id

    products = db.query(Product).options(joinedload(Product.inventory)).filter(Product.organization_id == org_id, Product.is_active.is_(True)).all()
    total_value = sum(float(p.inventory.current_stock if p.inventory else 0) * float(p.purchase_price or 0) for p in products)
    low_stock = [
        {"name": p.name, "sku": p.sku, "available": float(p.inventory.available_stock if p.inventory else 0), "min_level": float(p.min_stock_level or 0)}
        for p in products
        if (p.inventory is None or float(p.inventory.current_stock) <= 0 or (float(p.min_stock_level) > 0 and float(p.inventory.available_stock) <= float(p.min_stock_level)))
    ]
    top_sellers_rows = (
        db.query(Product.name, Product.sku, func.sum(SaleItem.quantity - SaleItem.returned_quantity).label("qty"))
        .join(SaleItem, SaleItem.product_id == Product.id)
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(Sale.organization_id == org_id, Sale.status.in_(["completed", "partially_returned"]))
        .group_by(Product.id, Product.name, Product.sku)
        .order_by(func.sum(SaleItem.quantity - SaleItem.returned_quantity).desc())
        .limit(5)
        .all()
    )
    top_sellers = [{"name": r.name, "sku": r.sku, "units_sold": float(r.qty or 0)} for r in top_sellers_rows]
    sold_ids = {r[0] for r in db.query(SaleItem.product_id).filter(SaleItem.organization_id == org_id).distinct().all()}
    non_selling = [{"name": p.name, "sku": p.sku, "stock": float(p.inventory.current_stock if p.inventory else 0)} for p in products if p.id not in sold_ids]
    pending_reorders = db.query(ReorderRecommendation).options(joinedload(ReorderRecommendation.product)).filter(ReorderRecommendation.organization_id == org_id, ReorderRecommendation.status == "pending").all()
    warn_days = get_setting_int(db, org_id, "expiry_warning_days", 30)
    today = date.today()
    expiring_batches = [
        {"product": b.product.name if b.product else f"#{b.product_id}", "batch": b.batch_number, "expiry_date": b.expiry_date.isoformat(), "days_left": (b.expiry_date - today).days, "quantity": float(b.quantity)}
        for b in db.query(ProductBatch).options(joinedload(ProductBatch.product)).filter(ProductBatch.organization_id == org_id, ProductBatch.quantity > 0, ProductBatch.expiry_date.isnot(None)).all()
        if (b.expiry_date - today).days <= warn_days
    ]

    if settings.LLM_API_KEY and settings.LLM_BASE_URL and settings.LLM_MODEL:
        snapshot = {
            "organization": ctx.organization.name,
            "total_products": len(products),
            "inventory_value": round(total_value, 2),
            "low_or_out_of_stock": low_stock[:15],
            "top_sellers": top_sellers,
            "non_selling_products": non_selling[:15],
            "pending_reorders": [{"product": r.product.name if r.product else f"#{r.product_id}", "recommended_qty": float(r.recommended_quantity)} for r in pending_reorders[:15]],
            "expiring_batches": expiring_batches[:15],
        }
        try:
            async with httpx.AsyncClient(timeout=settings.EXTERNAL_WEBHOOK_TIMEOUT_SECONDS) as client:
                resp = await client.post(
                    f"{settings.LLM_BASE_URL.rstrip('/')}/chat/completions",
                    headers={"Authorization": f"Bearer {settings.LLM_API_KEY}"},
                    json={
                        "model": settings.LLM_MODEL,
                        "messages": [
                            {"role": "system", "content": "You are INVENTRA AI Assistant. Answer strictly using the provided organisation snapshot JSON. Never invent numbers."},
                            {"role": "user", "content": f"Snapshot:\n{json.dumps(snapshot)}\n\nQuestion: {payload.question}"},
                        ],
                        "temperature": 0.1,
                    },
                )
                if resp.status_code == 200:
                    return {"mode": "llm_grounded", "answer": resp.json()["choices"][0]["message"]["content"], "data": snapshot}
        except Exception:
            pass

    if any(k in q_text for k in ["low", "out of stock", "running out", "shortage"]):
        ans = "No products are currently at or below their minimum stock level." if not low_stock else f"Found {len(low_stock)} low/out-of-stock product(s):\n" + "\n".join(f"- {x['name']} ({x['sku']}): {x['available']:g} available (min: {x['min_level']:g})" for x in low_stock[:10])
        return {"mode": "rule_based_db", "answer": ans, "data": low_stock}
    if any(k in q_text for k in ["reorder", "buy", "replenish"]):
        ans = "No pending reorder recommendations." if not pending_reorders else f"Pending reorder recommendations ({len(pending_reorders)}):\n" + "\n".join(f"- {r.product.name if r.product else r.product_id}: order {float(r.recommended_quantity):g} units (ROP: {float(r.reorder_point):.1f})" for r in pending_reorders[:10])
        return {"mode": "rule_based_db", "answer": ans, "data": len(pending_reorders)}
    if any(k in q_text for k in ["expir", "batch"]):
        ans = f"No batches expiring within {warn_days} day(s)." if not expiring_batches else f"Found {len(expiring_batches)} expiring/expired batch(es):\n" + "\n".join(f"- {b['product']} (Batch {b['batch']}): {b['quantity']:g} units, expires {b['expiry_date']} ({b['days_left']}d)" for b in expiring_batches[:10])
        return {"mode": "rule_based_db", "answer": ans, "data": expiring_batches}
    if any(k in q_text for k in ["top", "best", "highest", "most sold"]):
        ans = "No completed sales recorded yet." if not top_sellers else "Top-selling products:\n" + "\n".join(f"- {x['name']} ({x['sku']}): {x['units_sold']:g} units sold" for x in top_sellers)
        return {"mode": "rule_based_db", "answer": ans, "data": top_sellers}
    if any(k in q_text for k in ["value", "worth", "valuation"]):
        return {"mode": "rule_based_db", "answer": f"Live inventory valuation for {ctx.organization.name} across {len(products)} active product(s) is {total_value:,.2f}.", "data": {"total_products": len(products), "inventory_value": round(total_value, 2)}}
    if any(k in q_text for k in ["forecast", "predict", "demand"]):
        active_mvs = db.query(ModelVersion).options(joinedload(ModelVersion.product)).filter(ModelVersion.organization_id == org_id, ModelVersion.is_active.is_(True)).order_by(ModelVersion.created_at.desc()).limit(5).all()
        if not active_mvs:
            return {"mode": "rule_based_db", "answer": "No active forecasts yet for your organisation. Run a forecast under AI Forecasting.", "data": 0}
        lines = [f"- {mv.product.name if mv.product else mv.product_id}: {float(db.query(func.sum(Forecast.predicted_demand)).filter(Forecast.model_version_id == mv.id).scalar() or 0):.1f} units over {mv.horizon_days}d ({mv.model_name})" for mv in active_mvs]
        return {"mode": "rule_based_db", "answer": "Latest active forecasts:\n" + "\n".join(lines), "data": len(active_mvs)}

    return {
        "mode": "rule_based_db",
        "answer": f"Organisation: {ctx.organization.name} — {len(products)} active product(s), inventory value {total_value:,.2f}, {len(low_stock)} low/out-of-stock, {len(pending_reorders)} pending reorder(s), {len(expiring_batches)} expiring batch(es). Ask about low stock, reorders, top sellers, valuation, expiry, or forecasts.",
        "data": {"total_products": len(products), "inventory_value": round(total_value, 2)},
    }

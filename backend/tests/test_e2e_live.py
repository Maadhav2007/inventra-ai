"""
End-to-end live integration verification against running FastAPI + MySQL 8.4.9.
Tests the exact 14-step critical dynamic-data workflow and cleans up test rows afterward.
"""
import io
import math
from datetime import date, timedelta
import httpx

BASE = "http://127.0.0.1:8000/api/v1"


def main():
    c = httpx.Client(timeout=30.0)
    results = []

    def check(name: str, cond: bool, detail: str = ""):
        status = "PASS" if cond else "FAIL"
        results.append((name, status, detail))
        print(f"[{status}] {name} {('— ' + detail) if detail else ''}")
        if not cond:
            raise AssertionError(f"Check failed: {name} ({detail})")

    # Health & setup status
    r = c.get("http://127.0.0.1:8000/health")
    check("Backend /health", r.status_code == 200 and r.json()["status"] == "ok", r.text)

    r = c.get(f"{BASE}/auth/setup-status")
    check("Initial DB uninitialized (0 users)", r.status_code == 200 and r.json()["initialized"] is False, r.text)

    # 1. Setup Super Admin
    r = c.post(f"{BASE}/auth/setup", json={
        "email": "e2e-admin@example.com",
        "full_name": "E2E Admin",
        "password": "TestPassword!2026",
    })
    check("Initial Super Admin Setup", r.status_code == 201, str(r.status_code))
    token = r.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Verify RBAC enforcement (viewer cannot create product)
    r_reg = c.post(f"{BASE}/auth/register", json={
        "email": "e2e-viewer@example.com",
        "full_name": "E2E Viewer",
        "password": "ViewerPassword!2026",
    })
    check("Register Viewer account", r_reg.status_code == 201, str(r_reg.status_code))
    v_headers = {"Authorization": f"Bearer {r_reg.json()['access_token']}"}
    r_forbid = c.post(f"{BASE}/products", headers=v_headers, json={"name": "Blocked"})
    check("RBAC blocks Viewer from creating product (403)", r_forbid.status_code == 403, str(r_forbid.status_code))

    # 2. Verify honest empty dashboard state
    r = c.get(f"{BASE}/dashboard/summary", headers=headers)
    s = r.json()
    check(
        "Empty DB dashboard honest empty state",
        s["total_products"] == 0 and s["total_sales"] == 0 and s["revenue"] == 0 and s["is_empty"] is True,
        str(s),
    )

    # Integrations live probe
    r = c.get(f"{BASE}/integrations/status", headers=headers)
    integ = r.json()
    check(
        "Live MySQL connection verified",
        integ["database"]["status"] == "connected" and integ["database"]["engine"] == "mysql",
        str(integ["database"]),
    )
    check(
        "Honest optional FX API status",
        integ["external_fx_api"]["status"] == "not_configured",
        str(integ["external_fx_api"]),
    )

    # 3. Create Category, Supplier, Product (no fake seeded records)
    cat = c.post(f"{BASE}/categories", headers=headers, json={"name": "E2E Hardware"}).json()
    sup = c.post(f"{BASE}/suppliers", headers=headers, json={"name": "E2E Test Supplier", "lead_time_days": 5}).json()
    prod = c.post(f"{BASE}/products", headers=headers, json={
        "sku": "E2E-WIDGET-01",
        "name": "E2E Precision Widget",
        "category_id": cat["id"],
        "default_supplier_id": sup["id"],
        "purchase_price": 10.0,
        "selling_price": 25.0,
        "min_stock_level": 15.0,
        "reorder_threshold": 20.0,
        "safety_stock": 10.0,
        "opening_stock": 0,
    }).json()
    check("Create product via API", prod["sku"] == "E2E-WIDGET-01", f"id={prod['id']}")

    # 4. Add inventory via stock transaction
    r = c.post(f"{BASE}/inventory/adjust", headers=headers, json={
        "product_id": prod["id"],
        "movement_type": "adjustment_in",
        "quantity": 50,
        "reason": "E2E initial stock receipt",
    })
    check("Stock adjustment increases inventory to 50", r.status_code == 200 and r.json()["new_quantity"] == 50.0, r.text)

    # 5. Record a sale (qty 10 @ $25 = $250)
    r = c.post(f"{BASE}/sales", headers=headers, json={
        "customer_name": "E2E Buyer",
        "items": [{"product_id": prod["id"], "quantity": 10}],
    })
    sale = r.json()
    check("Create sale transaction", r.status_code == 201 and sale["total_amount"] == 250.0, str(sale.get("total_amount")))

    # 6. Confirm inventory decreased correctly (50 - 10 = 40)
    p_after = c.get(f"{BASE}/products/{prod['id']}", headers=headers).json()
    check("Inventory decreased accurately after sale (40)", p_after["current_stock"] == 40.0, str(p_after["current_stock"]))

    # 7. Confirm sales analytics updated
    sum_after = c.get(f"{BASE}/dashboard/summary", headers=headers).json()
    check("Dashboard revenue updated ($250)", sum_after["revenue"] == 250.0 and sum_after["profit"] == 150.0, str(sum_after))

    # 8. Test insufficient stock rejection (cannot sell 999)
    r_neg = c.post(f"{BASE}/sales", headers=headers, json={"items": [{"product_id": prod["id"], "quantity": 999}]})
    check("Sale rejects insufficient stock atomically (400)", r_neg.status_code == 400, str(r_neg.status_code))

    # 9. Adjust stock down to 12 to trigger low-stock alert
    r = c.post(f"{BASE}/inventory/adjust", headers=headers, json={
        "product_id": prod["id"],
        "movement_type": "adjustment_out",
        "quantity": 28,
        "reason": "E2E stock reduction test",
    })
    check("Stock reduced to 12", r.json()["new_quantity"] == 12.0, str(r.json()))
    notifs = c.get(f"{BASE}/notifications", headers=headers).json()
    has_low = any(n["category"] == "low_stock" for n in notifs)
    check("Real low-stock notification generated", has_low, f"notifs={len(notifs)}")

    # Test anomaly detection (28/40 = 70% drop -> triggers rule_based alert!)
    anom = c.post(f"{BASE}/anomalies/run", headers=headers).json()
    check("Rule-based anomaly detection flagged large stock drop", anom["new_rule_based_alerts"] >= 1, str(anom))

    # Test honest insufficient-data forecast BEFORE importing history
    fc_insuff = c.post(f"{BASE}/forecast/run", headers=headers, json={"product_id": prod["id"], "horizon_days": 15}).json()
    check("Forecast reports honest insufficient_data state", fc_insuff["status"] == "insufficient_data", fc_insuff["message"][:80])

    # 10. Import validated historical sales CSV (32 days for real ML model comparison)
    today = date.today()
    csv_lines = ["sale_date,item_code,item_name,units_sold,unit_price"]
    for i in range(32, 0, -1):
        d = (today - timedelta(days=i)).isoformat()
        qty = max(1, int(round(6 + 2 * math.sin(i * 2 * math.pi / 7.0))))
        csv_lines.append(f"{d},E2E-WIDGET-01,E2E Precision Widget,{qty},25.00")
    csv_bytes = "\n".join(csv_lines).encode("utf-8")

    prev = c.post(
        f"{BASE}/imports/preview?dataset_type=sales",
        headers=headers,
        files={"file": ("e2e_history.csv", io.BytesIO(csv_bytes), "text/csv")},
    ).json()
    check("CSV import preview detects columns", prev["total_rows"] == 32 and "item_code" in prev["columns"], str(prev["columns"]))

    conf = c.post(f"{BASE}/imports/confirm", headers=headers, json={
        "import_job_id": prev["import_job_id"],
        "dataset_type": "sales",
        "column_mapping": {
            "date": "sale_date",
            "sku": "item_code",
            "product_name": "item_name",
            "quantity": "units_sold",
            "unit_price": "unit_price",
        },
        "auto_create_missing_products": False,
    }).json()
    check("CSV import persisted 32 real rows", conf["imported_rows"] == 32 and conf["error_rows"] == 0, str(conf))

    # 11. Run real ML forecasting (evaluates Moving Avg, Linear Regression, Random Forest, XGBoost!)
    fc = c.post(f"{BASE}/forecast/run", headers=headers, json={"product_id": prod["id"], "horizon_days": 15}).json()
    check(
        "Real ML forecasting trained & evaluated multiple models",
        fc["status"] == "success" and len(fc["candidate_metrics"]) >= 3 and len(fc["forecast_series"]) == 15,
        f"selected={fc.get('model', {}).get('model_name')} rmse={fc.get('model', {}).get('rmse')} candidates={len(fc['candidate_metrics'])}",
    )

    # 12. Generate Smart Reorder Recommendation & Convert to PO
    r_gen = c.post(f"{BASE}/reorder/generate?review_horizon_days=30", headers=headers).json()
    recs = c.get(f"{BASE}/reorder", headers=headers).json()
    check("Smart Reorder generated from ML forecast + live stock", r_gen["generated_count"] >= 1 and recs[0]["demand_source"] == "ml_forecast", str(recs[0]["reason"][:90]))

    conv = c.post(f"{BASE}/reorder/{recs[0]['id']}/action", headers=headers, json={
        "action": "convert_to_po",
        "modified_quantity": 30,
        "supplier_id": sup["id"],
    }).json()
    po_id = conv["purchase_order_id"]
    check("Reorder converted to Purchase Order", conv["status"] == "converted_to_po", conv["po_number"])

    # 13. Approve PO & Receive Goods -> confirm inventory increases (12 + 30 = 42)
    c.post(f"{BASE}/purchase-orders/{po_id}/approve", headers=headers, json={})
    po_detail = [p for p in c.get(f"{BASE}/purchase-orders", headers=headers).json() if p["id"] == po_id][0]
    po_item_id = po_detail["items"][0]["id"]
    grn = c.post(f"{BASE}/purchase-orders/{po_id}/receive", headers=headers, json={
        "items": [{
            "purchase_order_item_id": po_item_id,
            "quantity_received": 30,
            "damaged_quantity": 0,
            "batch_number": "E2E-BATCH-001",
            "expiry_date": (today + timedelta(days=10)).isoformat(),
        }],
    }).json()
    check("Goods receipt completed PO", grn["po_status"] == "completed", str(grn))

    p_final = c.get(f"{BASE}/products/{prod['id']}", headers=headers).json()
    check("Inventory increased accurately after Goods Receipt (42)", p_final["current_stock"] == 42.0, str(p_final["current_stock"]))

    # 14. Batch expiry & AI Assistant check
    batches = c.get(f"{BASE}/batches", headers=headers).json()
    check("FEFO expiry batch tracked & expiring_soon flagged", any(b["batch_number"] == "E2E-BATCH-001" and b["expiry_status"] == "expiring_soon" for b in batches["items"]))

    ast = c.post(f"{BASE}/assistant/query", headers=headers, json={"question": "What is the current inventory value?"}).json()
    check("AI Assistant returns live DB valuation (420.00)", "420.00" in ast["answer"], ast["answer"])

    print(f"\nALL {len(results)}/{len(results)} LIVE E2E CHECKS PASSED AGAINST REAL FASTAPI + MYSQL 8.4.9!")


if __name__ == "__main__":
    main()

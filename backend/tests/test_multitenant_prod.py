"""
Comprehensive multi-tenant security & production verification suite.
Tests two completely isolated organisations (Org A & Org B) against live FastAPI + MySQL 8.4.9.
"""
import io
import math
import time
from datetime import date, timedelta
import httpx

ROOT = "http://127.0.0.1:8000"
BASE = f"{ROOT}/api/v1"

# Minimal valid 1x1 PNG bytes
PNG_1X1 = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc\x00\x01\x00"
    b"\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82"
)


def wait_for_backend(c: httpx.Client):
    for _ in range(30):
        try:
            r = c.get(f"{ROOT}/health", timeout=2)
            if r.status_code == 200:
                return
        except Exception:
            time.sleep(0.5)
    raise RuntimeError("Backend did not start in time")


def main():
    c = httpx.Client(timeout=30.0)
    wait_for_backend(c)
    passed = 0

    def check(name: str, cond: bool, detail: str = ""):
        nonlocal passed
        if not cond:
            print(f"[FAIL] {name} — {detail}")
            raise AssertionError(f"Failed: {name} ({detail})")
        passed += 1
        print(f"[PASS] {name}" + (f" — {detail}" if detail else ""))

    # 1. Health, Readiness & Security Headers
    rh = c.get(f"{ROOT}/health")
    check("/health OK + version 2.1.0 + INVENTRA AI", rh.status_code == 200 and rh.json()["version"] == "2.1.0" and rh.json()["app"] == "INVENTRA AI", str(rh.json()))
    check(
        "Security headers present (incl. camera=(self))",
        rh.headers.get("x-content-type-options") == "nosniff"
        and rh.headers.get("x-frame-options") == "DENY"
        and "camera=(self)" in rh.headers.get("permissions-policy", "")
        and bool(rh.headers.get("x-request-id")),
        str(dict(rh.headers)),
    )
    rr = c.get(f"{ROOT}/ready")
    check("/ready verifies live MySQL", rr.status_code == 200 and rr.json()["database"] == "connected")

    # 2. Public static /uploads removed
    check("Public /uploads disabled (404)", c.get(f"{ROOT}/uploads/test.png").status_code == 404)
    check("Unauthenticated /products denied (401)", c.get(f"{BASE}/products").status_code == 401)

    # 3. Register Org A (Alpha Logistics)
    ra = c.post(f"{BASE}/auth/register", json={
        "full_name": "Alice Admin",
        "email": "alice-alpha@example.com",
        "password": "StrongAlphaPassword!2026",
        "organization_name": "Alpha Logistics",
        "currency_code": "USD",
    })
    check("Register User A + Org A", ra.status_code == 201, str(ra.status_code))
    a_data = ra.json()
    org_a_id = a_data["active_organization"]["id"]
    a_headers = {"Authorization": f"Bearer {a_data['access_token']}"}
    a_refresh_1 = a_data["refresh_token"]

    # 3b. Duplicate registration and invalid login rejected cleanly
    ra_dup = c.post(f"{BASE}/auth/register", json={
        "full_name": "Alice Dup",
        "email": "alice-alpha@example.com",
        "password": "StrongAlphaPassword!2026",
        "organization_name": "Dup Org",
        "currency_code": "USD",
    })
    check("Duplicate email registration rejected (400)", ra_dup.status_code == 400, str(ra_dup.status_code))
    ra_bad = c.post(f"{BASE}/auth/login", json={"email": "alice-alpha@example.com", "password": "WrongPassword123!"})
    check("Invalid password login rejected (401)", ra_bad.status_code == 401, str(ra_bad.status_code))

    # 4. Refresh token rotation & reuse detection
    rr1 = c.post(f"{BASE}/auth/refresh", json={"refresh_token": a_refresh_1})
    check("Refresh token rotation succeeds", rr1.status_code == 200 and rr1.json()["refresh_token"] != a_refresh_1)
    a_refresh_2 = rr1.json()["refresh_token"]
    a_headers = {"Authorization": f"Bearer {rr1.json()['access_token']}"}

    r_reuse = c.post(f"{BASE}/auth/refresh", json={"refresh_token": a_refresh_1})
    check("Revoked refresh token reuse rejected (401)", r_reuse.status_code == 401, str(r_reuse.status_code))
    # Family revoked after reuse -> login fresh for Alice
    ra_login = c.post(f"{BASE}/auth/login", json={"email": "alice-alpha@example.com", "password": "StrongAlphaPassword!2026"})
    check("Fresh login after reuse detection", ra_login.status_code == 200)
    a_headers = {"Authorization": f"Bearer {ra_login.json()['access_token']}"}
    a_refresh_live = ra_login.json()["refresh_token"]

    # 5. Register Org B (Beta Mart)
    rb = c.post(f"{BASE}/auth/register", json={
        "full_name": "Bob Owner",
        "email": "bob-beta@example.com",
        "password": "StrongBetaPassword!2026",
        "organization_name": "Beta Mart",
        "currency_code": "INR",
    })
    check("Register User B + Org B", rb.status_code == 201, str(rb.status_code))
    b_data = rb.json()
    org_b_id = b_data["active_organization"]["id"]
    b_headers = {"Authorization": f"Bearer {b_data['access_token']}"}
    check("Org A and Org B have distinct IDs", org_a_id != org_b_id, f"A={org_a_id}, B={org_b_id}")

    # 6. Org A creates full operational dataset + private image + CSV import + ML forecast
    cat_a = c.post(f"{BASE}/categories", headers=a_headers, json={"name": "Alpha Electronics"}).json()
    sup_a = c.post(f"{BASE}/suppliers", headers=a_headers, json={"name": "Alpha Vendor", "lead_time_days": 5}).json()
    prod_a = c.post(f"{BASE}/products", headers=a_headers, json={
        "sku": "SHARED-SKU-01",
        "barcode": "8901234567890",
        "name": "Alpha Secret Sensor",
        "category_id": cat_a["id"],
        "default_supplier_id": sup_a["id"],
        "purchase_price": 20.0,
        "selling_price": 50.0,
        "min_stock_level": 15,
        "reorder_threshold": 20,
        "opening_stock": 60,
    }).json()
    check("Org A creates product SHARED-SKU-01 with barcode", prod_a["sku"] == "SHARED-SKU-01" and prod_a["barcode"] == "8901234567890" and prod_a["current_stock"] == 60.0)
    lu_bc = c.get(f"{BASE}/products/lookup/8901234567890", headers=a_headers)
    check("Org A barcode lookup succeeds (200)", lu_bc.status_code == 200 and lu_bc.json()["id"] == prod_a["id"], str(lu_bc.status_code))
    lu_sku = c.get(f"{BASE}/products/lookup/shared-sku-01", headers=a_headers)
    check("Org A case-insensitive SKU lookup succeeds (200)", lu_sku.status_code == 200 and lu_sku.json()["id"] == prod_a["id"], str(lu_sku.status_code))

    # Same SKU in Org B must succeed (per-org uniqueness)
    prod_b = c.post(f"{BASE}/products", headers=b_headers, json={
        "sku": "SHARED-SKU-01",
        "name": "Beta Own Item",
        "purchase_price": 5.0,
        "selling_price": 12.0,
        "opening_stock": 0,
    })
    check("Org B creates same SKU independently", prod_b.status_code == 201, str(prod_b.status_code))

    # Org A uploads private product image
    r_img = c.post(
        f"{BASE}/products/{prod_a['id']}/image",
        headers=a_headers,
        files={"file": ("secret_sensor.png", io.BytesIO(PNG_1X1), "image/png")},
    )
    check("Org A uploads private product image", r_img.status_code == 200)
    r_img_a = c.get(f"{BASE}/products/{prod_a['id']}/image", headers=a_headers)
    check("Org A reads own private image (200)", r_img_a.status_code == 200 and r_img_a.content.startswith(b"\x89PNG"))
    check("Unauthenticated image read blocked (401)", c.get(f"{BASE}/products/{prod_a['id']}/image").status_code == 401)

    # Org A records sale ($500)
    sale_a = c.post(f"{BASE}/sales", headers=a_headers, json={
        "customer_name": "Alpha Client",
        "items": [{"product_id": prod_a["id"], "quantity": 10}],
    }).json()
    check("Org A records sale ($500)", sale_a["total_amount"] == 500.0)

    # Org A creates PO
    po_a = c.post(f"{BASE}/purchase-orders", headers=a_headers, json={
        "supplier_id": sup_a["id"],
        "submit_for_approval": True,
        "items": [{"product_id": prod_a["id"], "quantity_ordered": 25}],
    }).json()
    check("Org A creates PO", po_a["po_number"].startswith("PO-"))

    # Org A imports 30 days of historical sales CSV (stored privately)
    today = date.today()
    csv_lines = ["date,sku,product_name,quantity,unit_price"]
    for i in range(30, 0, -1):
        d = (today - timedelta(days=i)).isoformat()
        qty = max(1, int(round(5 + 2 * math.sin(i * 2 * math.pi / 7.0))))
        csv_lines.append(f"{d},SHARED-SKU-01,Alpha Secret Sensor,{qty},50.00")
    prev = c.post(
        f"{BASE}/imports/preview?dataset_type=sales",
        headers=a_headers,
        files={"file": ("alpha_sales.csv", io.BytesIO("\n".join(csv_lines).encode()), "text/csv")},
    ).json()
    conf = c.post(f"{BASE}/imports/confirm", headers=a_headers, json={
        "import_job_id": prev["import_job_id"],
        "dataset_type": "sales",
        "column_mapping": {"date": "date", "sku": "sku", "product_name": "product_name", "quantity": "quantity", "unit_price": "unit_price"},
        "auto_create_missing_products": False,
    }).json()
    check("Org A imports 30 historical rows", conf["imported_rows"] == 30)

    fc_a = c.post(f"{BASE}/forecast/run", headers=a_headers, json={"product_id": prod_a["id"], "horizon_days": 15}).json()
    check("Org A ML forecast generated", fc_a["status"] == "success" and len(fc_a["forecast_series"]) == 15)

    # 7. STRICT CROSS-ORGANISATION ISOLATION (IDOR) CHECKS FROM ORG B
    b_sum = c.get(f"{BASE}/dashboard/summary", headers=b_headers).json()
    check("Org B sees 0 revenue & 0 sales (isolated)", b_sum["revenue"] == 0 and b_sum["total_sales"] == 0 and b_sum["total_products"] == 1, str(b_sum))

    check("Org B cannot GET Org A product (404)", c.get(f"{BASE}/products/{prod_a['id']}", headers=b_headers).status_code == 404)
    check("Org B cannot lookup Org A barcode (404)", c.get(f"{BASE}/products/lookup/8901234567890", headers=b_headers).status_code == 404)
    check("Org B cannot GET Org A private image (404)", c.get(f"{BASE}/products/{prod_a['id']}/image", headers=b_headers).status_code == 404)
    check("Org B cannot PATCH Org A product (404)", c.patch(f"{BASE}/products/{prod_a['id']}", headers=b_headers, json={"name": "Hacked"}).status_code == 404)
    check("Org B cannot DELETE Org A product (404)", c.delete(f"{BASE}/products/{prod_a['id']}", headers=b_headers).status_code == 404)
    check("Org B cannot GET Org A sale (404)", c.get(f"{BASE}/sales/{sale_a['id']}", headers=b_headers).status_code == 404)
    check("Org B cannot sell Org A product (404)", c.post(f"{BASE}/sales", headers=b_headers, json={"items": [{"product_id": prod_a["id"], "quantity": 1}]}).status_code == 404)
    check("Org B cannot approve Org A PO (404)", c.post(f"{BASE}/purchase-orders/{po_a['id']}/approve", headers=b_headers, json={}).status_code == 404)
    check("Org B cannot view Org A forecast (404)", c.get(f"{BASE}/forecast/product/{prod_a['id']}", headers=b_headers).status_code == 404)
    check("Org B cannot view Org A import errors (404)", c.get(f"{BASE}/imports/{prev['import_job_id']}/errors", headers=b_headers).status_code == 404)
    check("Org B cannot switch into Org A (403)", c.post(f"{BASE}/auth/switch-organization", headers=b_headers, json={"organization_id": org_a_id}).status_code == 403)

    b_ast = c.post(f"{BASE}/assistant/query", headers=b_headers, json={"question": "What is the current inventory value?"}).json()
    check("Org B AI Assistant reports ONLY Org B value (0.00)", "0.00" in b_ast["answer"] and "Alpha" not in b_ast["answer"], b_ast["answer"])

    # 8. Forgot password does not leak token
    fp = c.post(f"{BASE}/auth/forgot-password", json={"email": "alice-alpha@example.com"}).json()
    check("Forgot-password generic & no token leaked", "token" not in str(fp).lower() or "token flow" in str(fp).lower(), str(fp))

    # 9. Logout revokes session & Login again restores access
    lo = c.post(f"{BASE}/auth/logout", json={"refresh_token": a_refresh_live})
    check("Logout succeeds", lo.status_code == 200)
    check("Refresh after logout fails (401)", c.post(f"{BASE}/auth/refresh", json={"refresh_token": a_refresh_live}).status_code == 401)
    ra_relogin = c.post(f"{BASE}/auth/login", json={"email": "alice-alpha@example.com", "password": "StrongAlphaPassword!2026"})
    check("Login again after logout succeeds (200)", ra_relogin.status_code == 200 and ra_relogin.json()["active_organization"]["id"] == org_a_id)
    re_me = c.get(f"{BASE}/auth/me", headers={"Authorization": f"Bearer {ra_relogin.json()['access_token']}"})
    check("Session /auth/me restored with Org A", re_me.status_code == 200 and re_me.json()["user"]["email"] == "alice-alpha@example.com")

    print(f"\nALL {passed}/{passed} MULTI-TENANT PRODUCTION & SECURITY CHECKS PASSED!")


if __name__ == "__main__":
    main()

# INVENTRA AI — Database Schema & AI/ML Methodology

## 1. Relational MySQL 8+ Database Schema (26 Tables)

All tables use InnoDB with `utf8mb4_unicode_ci` collation, explicit foreign keys, indexes, and unique constraints.

| Domain | Tables |
|---|---|
| Auth & Security | `roles`, `users`, `audit_logs`, `system_settings` |
| Catalog | `categories`, `suppliers`, `warehouses`, `products`, `supplier_products` |
| Live Inventory & Expiry | `inventory`, `warehouse_inventory`, `inventory_movements`, `product_batches` |
| Transactions | `sales`, `sale_items`, `purchase_orders`, `purchase_order_items`, `goods_receipts`, `goods_receipt_items` |
| AI / ML | `model_versions`, `forecasts`, `reorder_recommendations`, `anomaly_events` |
| Operations & Imports | `notifications`, `import_jobs`, `import_errors` |

### Consistency Guarantees
- Sales creation executes inside one SQL transaction: validates stock availability, inserts `sales` and `sale_items`, deducts `inventory` (and `warehouse_inventory`/`product_batches` where applicable), appends `inventory_movements`, and evaluates deduplicated stock alerts. Any failure rolls back cleanly.
- Returns and cancellations reverse the ledger accurately.
- Purchase Order approval increments `incoming_stock`; Goods Receipts atomically decrement `incoming_stock`, increment `current_stock` (and `damaged_stock` if reported), optionally create `product_batches`, and update PO status (`partially_received` / `completed`).

## 2. AI Demand Forecasting Pipeline (`app/ml/forecasting.py`)

1. **Data Source:** Aggregates actual `completed` and `partially_returned` `sale_items` quantities per calendar day. Zero-fills gaps strictly between the product's earliest and latest recorded sale date.
2. **Minimum Data Gates (Honest Insufficient-Data Handling):**
   - `< 7` days span or `< 3` non-zero sale days → returns `status="insufficient_data"` with explicit guidance. No forecast is fabricated.
   - `7–13` days → Moving Average baseline evaluated chronologically.
   - `14–20` days → Moving Average + OLS Linear Regression + L2 Ridge Regression (+ Random Forest when `sklearn.ensemble` is loadable).
   - `21+` days → Adds **XGBoost Regressor** (`xgb.XGBRegressor`).
3. **Feature Engineering:** `t` (trend index), `dow` (day of week), `dom` (day of month), `is_weekend`, `lag_1`, `lag_7`, `roll_7` (strictly shifted to prevent target leakage).
4. **Evaluation:** Chronological holdout split (`test_size = clamp(n // 5, 2, 14)`). Reports **MAE**, **RMSE**, and **safe MAPE** (computed exclusively across days where actual > 0, returning `null` if all test actuals are zero).
5. **Model Selection & Persistence:** Selects lowest-RMSE model, saves serialized artifact via `joblib` under `ml_artifacts/`, deactivates prior active model versions for the same `(product_id, horizon_days)`, and writes predictions to `forecasts`.
6. **Empirical Prediction Interval:** When `RMSE > 0` and `test_size >= 2`, outputs a symmetric 90% empirical band (`predicted ± 1.645 × test_rmse`, lower-clamped at 0).

## 3. Smart Reorder Engine (`app/services/reorder_service.py`)

```text
Reorder Point (ROP) = (Average Daily Demand × Supplier Lead Time) + Safety Stock
Inventory Position  = Available Stock + Incoming PO Stock
```
Average daily demand priority:
1. Active ML Forecast mean daily demand (`demand_source = "ml_forecast"`)
2. Last 30 days actual completed sales rate (`demand_source = "historical_average"`)
3. Product configured thresholds (`demand_source = "threshold_rule"`)

## 4. Anomaly Detection (`app/ml/anomaly.py`)

- **Rule-Based Warnings (`rule_based`):** Large percentage stock reductions (`>= configured %`) and unusually frequent manual adjustments within 24 hours (`>= configured count`).
- **Statistical / ML Outliers:** Triggered when `>= 20` real inventory movements exist. Uses **Isolation Forest** when `sklearn.ensemble` is available, or **Modified Z-Score (MAD)** (`|z| > 3.5`) when host OS policy blocks `sklearn`'s compiled extensions. Alerts are phrased neutrally for operational review — never accusing individuals of misconduct.

## 5. Verification

Live E2E suite `backend/tests/test_e2e_live.py` verified **27/27 passing checks** directly against running FastAPI + MySQL 8.4.9.

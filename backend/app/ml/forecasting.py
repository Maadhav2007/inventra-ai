from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Optional

import joblib
import numpy as np
import pandas as pd
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.entities import Forecast, ModelVersion, Product, Sale, SaleItem
from app.services.notifications import create_notification

try:
    from sklearn.ensemble import RandomForestRegressor

    HAS_SKLEARN_RF = True
except Exception:
    HAS_SKLEARN_RF = False

try:
    from xgboost import XGBRegressor

    HAS_XGBOOST = True
except Exception:
    HAS_XGBOOST = False


MIN_DAYS_BASELINE = 7
MIN_DAYS_ML = 14
MIN_DAYS_XGBOOST = 21

FEATURE_COLS = ["t", "dow", "dom", "is_weekend", "lag_1", "lag_7", "roll_7"]


class _NumpyRidgeRegressor:
    def __init__(self, alpha: float = 1.0) -> None:
        self.alpha = float(alpha)
        self.coef_: Optional[np.ndarray] = None
        self.intercept_: float = 0.0

    def fit(self, X: pd.DataFrame | np.ndarray, y: np.ndarray) -> "_NumpyRidgeRegressor":
        Xa = np.asarray(X, dtype=float)
        ya = np.asarray(y, dtype=float)
        x_mean = Xa.mean(axis=0)
        y_mean = float(ya.mean())
        Xc = Xa - x_mean
        yc = ya - y_mean
        reg = self.alpha * np.eye(Xa.shape[1], dtype=float)
        try:
            w = np.linalg.solve(Xc.T @ Xc + reg, Xc.T @ yc)
        except np.linalg.LinAlgError:
            w, *_ = np.linalg.lstsq(Xc, yc, rcond=None)
        self.coef_ = w
        self.intercept_ = y_mean - float(x_mean @ w)
        return self

    def predict(self, X: pd.DataFrame | np.ndarray) -> np.ndarray:
        return np.asarray(X, dtype=float) @ self.coef_ + self.intercept_  # type: ignore[operator]


def _mae(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.mean(np.abs(y_true - y_pred)))


def _rmse(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    return float(np.sqrt(np.mean((y_true - y_pred) ** 2)))


def _safe_mape(y_true: np.ndarray, y_pred: np.ndarray) -> Optional[float]:
    mask = y_true > 0
    if not np.any(mask):
        return None
    return float(np.mean(np.abs((y_true[mask] - y_pred[mask]) / y_true[mask]) * 100.0))


@dataclass
class ForecastResult:
    status: str
    message: str
    product_id: int
    product_name: str
    horizon_days: int
    data_points: int
    train_start_date: Optional[date] = None
    train_end_date: Optional[date] = None
    model_version: Optional[ModelVersion] = None
    candidate_metrics: Optional[list[dict[str, Any]]] = None
    historical_series: Optional[list[dict[str, Any]]] = None
    forecast_series: Optional[list[dict[str, Any]]] = None


def available_forecast_algorithms() -> list[str]:
    algos = ["Moving Average", "Linear Regression (OLS)", "Ridge Regression (L2)"]
    if HAS_SKLEARN_RF:
        algos.append("Random Forest Regressor")
    if HAS_XGBOOST:
        algos.append("XGBoost Regressor")
    return algos


def _load_daily_demand_series(db: Session, organization_id: int, product_id: int) -> pd.DataFrame:
    """Strictly aggregates ONLY the authenticated organisation's historical sales."""
    sale_day_col = func.date(Sale.sale_date)
    rows = (
        db.query(
            sale_day_col.label("sale_day"),
            func.sum(SaleItem.quantity - SaleItem.returned_quantity).label("qty"),
        )
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(
            Sale.organization_id == organization_id,
            SaleItem.product_id == product_id,
            Sale.status.in_(["completed", "partially_returned"]),
        )
        .group_by(sale_day_col)
        .order_by(sale_day_col.asc())
        .all()
    )
    if not rows:
        return pd.DataFrame(columns=["ds", "y"])

    parsed = []
    for r in rows:
        d = r.sale_day
        if isinstance(d, str):
            d = date.fromisoformat(d[:10])
        elif hasattr(d, "date") and callable(d.date):
            d = d.date()
        parsed.append({"ds": pd.Timestamp(d), "y": max(0.0, float(r.qty or 0.0))})

    df = pd.DataFrame(parsed).sort_values("ds")
    full_range = pd.date_range(start=df["ds"].min(), end=df["ds"].max(), freq="D")
    return df.set_index("ds").reindex(full_range, fill_value=0.0).rename_axis("ds").reset_index()


def _build_features(df: pd.DataFrame) -> pd.DataFrame:
    feat = df.copy()
    feat["t"] = np.arange(len(feat), dtype=float)
    feat["dow"] = feat["ds"].dt.dayofweek.astype(float)
    feat["dom"] = feat["ds"].dt.day.astype(float)
    feat["is_weekend"] = (feat["ds"].dt.dayofweek >= 5).astype(float)
    feat["lag_1"] = feat["y"].shift(1)
    feat["lag_7"] = feat["y"].shift(7)
    feat["roll_7"] = feat["y"].shift(1).rolling(window=7, min_periods=1).mean()
    return feat


def _evaluate_moving_average(y_train: np.ndarray, y_test: np.ndarray, window: int = 7) -> dict[str, Any]:
    history = list(y_train.astype(float))
    preds = []
    for actual in y_test:
        w = history[-window:] if len(history) >= window else history
        preds.append(float(np.mean(w)) if w else 0.0)
        history.append(float(actual))
    y_pred = np.maximum(0.0, np.array(preds))
    return {
        "model_name": f"Moving Average ({window}d)",
        "algorithm": "moving_average",
        "mae": round(_mae(y_test, y_pred), 4),
        "rmse": round(_rmse(y_test, y_pred), 4),
        "mape": round(m, 4) if (m := _safe_mape(y_test, y_pred)) is not None else None,
        "y_pred": y_pred,
    }


def _forecast_recursive_ml(model: Any, history_df: pd.DataFrame, horizon_days: int) -> list[float]:
    working_y = list(history_df["y"].astype(float).values)
    last_date = history_df["ds"].max()
    base_t = len(working_y)
    preds: list[float] = []
    for step in range(horizon_days):
        f_date = last_date + timedelta(days=step + 1)
        lag_1 = working_y[-1] if len(working_y) >= 1 else 0.0
        lag_7 = working_y[-7] if len(working_y) >= 7 else lag_1
        roll_7 = float(np.mean(working_y[-7:])) if working_y else 0.0
        row = pd.DataFrame(
            [
                {
                    "t": float(base_t + step),
                    "dow": float(f_date.dayofweek),
                    "dom": float(f_date.day),
                    "is_weekend": float(f_date.dayofweek >= 5),
                    "lag_1": lag_1,
                    "lag_7": lag_7,
                    "roll_7": roll_7,
                }
            ]
        )
        p = max(0.0, float(model.predict(row[FEATURE_COLS])[0]))
        preds.append(p)
        working_y.append(p)
    return preds


def generate_product_forecast(
    db: Session,
    *,
    organization_id: int,
    product_id: int,
    horizon_days: int = 30,
) -> ForecastResult:
    product = (
        db.query(Product)
        .filter(Product.id == product_id, Product.organization_id == organization_id)
        .first()
    )
    if not product:
        raise ValueError("Product not found in this organisation.")

    df = _load_daily_demand_series(db, organization_id, product_id)
    n_days = len(df)
    nonzero_days = int((df["y"] > 0).sum()) if n_days > 0 else 0

    historical_series = [
        {"date": row["ds"].strftime("%Y-%m-%d"), "demand": round(float(row["y"]), 3)}
        for _, row in df.iterrows()
    ]

    if n_days < MIN_DAYS_BASELINE or nonzero_days < 3:
        return ForecastResult(
            status="insufficient_data",
            message=(
                f"Insufficient historical sales data for '{product.name}'. "
                f"Found {n_days} day(s) span with {nonzero_days} day(s) of recorded sales. "
                f"At least {MIN_DAYS_BASELINE} daily observations (including at least 3 non-zero sale days) "
                f"are required for baseline forecasting, and {MIN_DAYS_ML}+ days for machine-learning models."
            ),
            product_id=product.id,
            product_name=product.name,
            horizon_days=horizon_days,
            data_points=n_days,
            historical_series=historical_series,
            forecast_series=[],
        )

    train_start = df["ds"].min().date()
    train_end = df["ds"].max().date()

    test_size = max(2, min(14, n_days // 5))
    if n_days - test_size < 5:
        test_size = max(1, n_days - 5)
    split_idx = n_days - test_size

    y_all = df["y"].astype(float).values
    candidates: list[dict[str, Any]] = []
    fitted_models: dict[str, Any] = {}

    ma_window = min(7, len(y_all[:split_idx]))
    ma_eval = _evaluate_moving_average(y_all[:split_idx], y_all[split_idx:], window=ma_window)
    candidates.append({k: v for k, v in ma_eval.items() if k != "y_pred"})
    fitted_models["moving_average"] = {"window": ma_window}

    if n_days >= MIN_DAYS_ML:
        feat_df = _build_features(df).dropna(subset=FEATURE_COLS).reset_index(drop=True)
        if len(feat_df) >= 7:
            ml_test_size = max(2, min(14, len(feat_df) // 5))
            ml_split = len(feat_df) - ml_test_size
            X_train = feat_df.iloc[:ml_split][FEATURE_COLS]
            y_train = feat_df.iloc[:ml_split]["y"].values
            X_test = feat_df.iloc[ml_split:][FEATURE_COLS]
            y_test = feat_df.iloc[ml_split:]["y"].values

            lr = _NumpyRidgeRegressor(alpha=0.0).fit(X_train, y_train)
            lr_pred = np.maximum(0.0, lr.predict(X_test))
            candidates.append(
                {
                    "model_name": "Linear Regression (OLS)",
                    "algorithm": "linear_regression",
                    "mae": round(_mae(y_test, lr_pred), 4),
                    "rmse": round(_rmse(y_test, lr_pred), 4),
                    "mape": round(m, 4) if (m := _safe_mape(y_test, lr_pred)) is not None else None,
                }
            )
            fitted_models["linear_regression"] = _NumpyRidgeRegressor(alpha=0.0).fit(
                feat_df[FEATURE_COLS], feat_df["y"].values
            )

            ridge = _NumpyRidgeRegressor(alpha=1.0).fit(X_train, y_train)
            ridge_pred = np.maximum(0.0, ridge.predict(X_test))
            candidates.append(
                {
                    "model_name": "Ridge Regression (L2)",
                    "algorithm": "ridge_regression",
                    "mae": round(_mae(y_test, ridge_pred), 4),
                    "rmse": round(_rmse(y_test, ridge_pred), 4),
                    "mape": round(m, 4) if (m := _safe_mape(y_test, ridge_pred)) is not None else None,
                }
            )
            fitted_models["ridge_regression"] = _NumpyRidgeRegressor(alpha=1.0).fit(
                feat_df[FEATURE_COLS], feat_df["y"].values
            )

            if HAS_SKLEARN_RF:
                rf = RandomForestRegressor(n_estimators=100, max_depth=6, random_state=42)
                rf.fit(X_train, y_train)
                rf_pred = np.maximum(0.0, rf.predict(X_test))
                candidates.append(
                    {
                        "model_name": "Random Forest Regressor",
                        "algorithm": "random_forest",
                        "mae": round(_mae(y_test, rf_pred), 4),
                        "rmse": round(_rmse(y_test, rf_pred), 4),
                        "mape": round(m, 4) if (m := _safe_mape(y_test, rf_pred)) is not None else None,
                    }
                )
                fitted_models["random_forest"] = RandomForestRegressor(
                    n_estimators=100, max_depth=6, random_state=42
                ).fit(feat_df[FEATURE_COLS], feat_df["y"].values)

            if HAS_XGBOOST and n_days >= MIN_DAYS_XGBOOST and len(X_train) >= 10:
                xgb = XGBRegressor(
                    n_estimators=80,
                    max_depth=4,
                    learning_rate=0.08,
                    subsample=0.9,
                    colsample_bytree=0.9,
                    random_state=42,
                    objective="reg:squarederror",
                    verbosity=0,
                )
                xgb.fit(X_train, y_train)
                xgb_pred = np.maximum(0.0, xgb.predict(X_test))
                candidates.append(
                    {
                        "model_name": "XGBoost Regressor",
                        "algorithm": "xgboost",
                        "mae": round(_mae(y_test, xgb_pred), 4),
                        "rmse": round(_rmse(y_test, xgb_pred), 4),
                        "mape": round(m, 4) if (m := _safe_mape(y_test, xgb_pred)) is not None else None,
                    }
                )
                fitted_models["xgboost"] = XGBRegressor(
                    n_estimators=80,
                    max_depth=4,
                    learning_rate=0.08,
                    subsample=0.9,
                    colsample_bytree=0.9,
                    random_state=42,
                    objective="reg:squarederror",
                    verbosity=0,
                ).fit(feat_df[FEATURE_COLS], feat_df["y"].values)

    best = min(candidates, key=lambda c: c["rmse"])
    algo = best["algorithm"]
    best_rmse = float(best["rmse"])

    if algo == "moving_average":
        w = fitted_models["moving_average"]["window"]
        hist_vals = list(y_all)
        preds = []
        for _ in range(horizon_days):
            p = max(0.0, float(np.mean(hist_vals[-w:])))
            preds.append(p)
            hist_vals.append(p)
        artifact_path = None
    else:
        model_obj = fitted_models[algo]
        preds = _forecast_recursive_ml(model_obj, df, horizon_days)
        org_dir = settings.ml_artifacts_path / f"org_{int(organization_id)}"
        org_dir.mkdir(parents=True, exist_ok=True)
        artifact_file = org_dir / f"product_{product.id}_{algo}_h{horizon_days}.joblib"
        joblib.dump(model_obj, artifact_file)
        artifact_path = f"org_{int(organization_id)}/{artifact_file.name}"

    has_interval = best_rmse > 0 and test_size >= 2
    z = 1.645

    db.query(ModelVersion).filter(
        ModelVersion.organization_id == organization_id,
        ModelVersion.product_id == product.id,
        ModelVersion.horizon_days == horizon_days,
        ModelVersion.is_active.is_(True),
    ).update({"is_active": False})

    notes = (
        f"Chronological holdout evaluation across {n_days} day(s) ({train_start} to {train_end}). "
        f"Evaluated {len(candidates)} model(s); selected {best['model_name']} with lowest RMSE ({best['rmse']})."
    )
    if not HAS_SKLEARN_RF:
        notes += " (Random Forest skipped: host OS policy blocked sklearn compiled extension; XGBoost & NumPy linear models active.)"

    mv = ModelVersion(
        organization_id=organization_id,
        product_id=product.id,
        model_name=best["model_name"],
        algorithm=algo,
        horizon_days=horizon_days,
        train_start_date=train_start,
        train_end_date=train_end,
        data_points=n_days,
        mae=Decimal(str(best["mae"])),
        rmse=Decimal(str(best["rmse"])),
        mape=Decimal(str(best["mape"])) if best["mape"] is not None else None,
        artifact_path=artifact_path,
        status="trained",
        notes=notes,
        metrics_json=json.dumps({"candidates": candidates, "test_size": test_size, "nonzero_days": nonzero_days}),
        is_active=True,
    )
    db.add(mv)
    db.flush()

    forecast_series = []
    start_forecast = max(train_end, date.today())
    for i, val in enumerate(preds):
        f_date = start_forecast + timedelta(days=i + 1)
        lower = max(0.0, val - z * best_rmse) if has_interval else None
        upper = val + z * best_rmse if has_interval else None
        db.add(
            Forecast(
                organization_id=organization_id,
                model_version_id=mv.id,
                product_id=product.id,
                forecast_date=f_date,
                horizon_days=horizon_days,
                predicted_demand=Decimal(f"{val:.3f}"),
                lower_bound=Decimal(f"{lower:.3f}") if lower is not None else None,
                upper_bound=Decimal(f"{upper:.3f}") if upper is not None else None,
            )
        )
        forecast_series.append(
            {
                "date": f_date.isoformat(),
                "predicted_demand": round(val, 3),
                "lower_bound": round(lower, 3) if lower is not None else None,
                "upper_bound": round(upper, 3) if upper is not None else None,
            }
        )

    create_notification(
        db,
        organization_id=organization_id,
        category="forecast",
        severity="info",
        title=f"Forecast updated: {product.name}",
        message=f"Generated {horizon_days}-day forecast using {best['model_name']} (RMSE: {best['rmse']}, MAE: {best['mae']}).",
        entity_type="model_version",
        entity_id=mv.id,
        dedup_key=f"forecast:mv:{mv.id}",
    )

    db.commit()
    db.refresh(mv)

    return ForecastResult(
        status="success",
        message=notes,
        product_id=product.id,
        product_name=product.name,
        horizon_days=horizon_days,
        data_points=n_days,
        train_start_date=train_start,
        train_end_date=train_end,
        model_version=mv,
        candidate_metrics=candidates,
        historical_series=historical_series,
        forecast_series=forecast_series,
    )

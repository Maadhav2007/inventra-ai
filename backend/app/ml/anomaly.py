from datetime import datetime, timedelta, timezone
from decimal import Decimal

import numpy as np
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database.bootstrap import get_setting_float, get_setting_int
from app.models.entities import AnomalyEvent, InventoryMovement, Product
from app.services.notifications import create_notification

try:
    from sklearn.ensemble import IsolationForest

    HAS_IFOREST = True
except Exception:
    HAS_IFOREST = False


def _add_anomaly_if_new(db: Session, *, organization_id: int, dedup_key: str, **kwargs) -> bool:
    existing = (
        db.query(AnomalyEvent)
        .filter(
            AnomalyEvent.organization_id == organization_id,
            AnomalyEvent.dedup_key == dedup_key,
        )
        .first()
    )
    if existing:
        return False
    ev = AnomalyEvent(organization_id=organization_id, dedup_key=dedup_key, **kwargs)
    db.add(ev)
    db.flush()
    create_notification(
        db,
        organization_id=organization_id,
        category="anomaly",
        severity="critical" if ev.severity in ("high", "critical") else "warning",
        title=f"Inventory review alert: {ev.title}",
        message=ev.description,
        entity_type="anomaly_event",
        entity_id=ev.id,
        dedup_key=f"anomaly_notif:{ev.id}",
    )
    return True


def run_anomaly_detection(db: Session, *, organization_id: int) -> dict:
    pct_threshold = get_setting_float(db, organization_id, "anomaly_adjustment_pct_threshold", 30.0)
    freq_threshold = get_setting_int(db, organization_id, "anomaly_frequent_adj_count", 5)

    new_rule_count = 0
    new_ml_count = 0

    movements = (
        db.query(InventoryMovement)
        .filter(InventoryMovement.organization_id == organization_id)
        .order_by(InventoryMovement.created_at.desc())
        .limit(500)
        .all()
    )
    product_map = {
        p.id: p
        for p in db.query(Product).filter(Product.organization_id == organization_id).all()
    }

    for m in movements:
        prev_q = float(m.previous_quantity or 0)
        chg = float(m.quantity_changed or 0)
        if prev_q >= 5 and chg < 0 and m.movement_type in ("adjustment_out", "damaged", "expiry_writeoff"):
            pct_drop = abs(chg) / prev_q * 100.0
            if pct_drop >= pct_threshold:
                p = product_map.get(m.product_id)
                pname = p.name if p else f"Product #{m.product_id}"
                severity = "high" if pct_drop >= 60 else "medium"
                added = _add_anomaly_if_new(
                    db,
                    organization_id=organization_id,
                    dedup_key=f"rule:large_drop:mov:{m.id}",
                    product_id=m.product_id,
                    movement_id=m.id,
                    detection_source="rule_based",
                    anomaly_type="large_stock_reduction",
                    severity=severity,
                    title=f"Large stock reduction ({pct_drop:.1f}%) on {pname}",
                    description=(
                        f"Movement #{m.id} ({m.movement_type}) reduced stock from {prev_q:g} "
                        f"to {float(m.new_quantity):g} ({chg:g} units, {pct_drop:.1f}%). "
                        f"Reason: {m.reason or 'Not provided'}. Review recommended."
                    ),
                    metric_value=Decimal(f"{pct_drop:.4f}"),
                    threshold_value=Decimal(f"{pct_threshold:.4f}"),
                )
                if added:
                    new_rule_count += 1

    since_24h = datetime.now(timezone.utc) - timedelta(hours=24)
    freq_rows = (
        db.query(InventoryMovement.product_id, func.count(InventoryMovement.id).label("cnt"))
        .filter(
            InventoryMovement.organization_id == organization_id,
            InventoryMovement.created_at >= since_24h,
            InventoryMovement.movement_type.in_(["adjustment_in", "adjustment_out", "damaged"]),
        )
        .group_by(InventoryMovement.product_id)
        .all()
    )
    today_tag = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    for row in freq_rows:
        if row.cnt >= freq_threshold:
            p = product_map.get(row.product_id)
            pname = p.name if p else f"Product #{row.product_id}"
            added = _add_anomaly_if_new(
                db,
                organization_id=organization_id,
                dedup_key=f"rule:freq_adj:prod:{row.product_id}:day:{today_tag}",
                product_id=row.product_id,
                detection_source="rule_based",
                anomaly_type="frequent_adjustments",
                severity="medium",
                title=f"Frequent stock adjustments on {pname}",
                description=(
                    f"{row.cnt} manual/damaged adjustments were recorded in the past 24 hours "
                    f"(threshold: {freq_threshold}). Operational reconciliation suggested."
                ),
                metric_value=Decimal(str(row.cnt)),
                threshold_value=Decimal(str(freq_threshold)),
            )
            if added:
                new_rule_count += 1

    ml_status = "insufficient_data"
    ml_message = (
        f"Need at least 20 recorded inventory movements to run statistical/ML outlier detection "
        f"(currently {len(movements)})."
    )
    if len(movements) >= 20:
        if HAS_IFOREST:
            ml_status = "executed_isolation_forest"
            features = [
                [
                    float(m.quantity_changed or 0),
                    abs(float(m.quantity_changed or 0)),
                    abs(float(m.quantity_changed or 0)) / max(float(m.previous_quantity or 0), 1.0),
                    float(m.previous_quantity or 0),
                    float(m.created_at.hour if m.created_at else 0),
                ]
                for m in movements
            ]
            clf = IsolationForest(n_estimators=100, contamination=0.05, random_state=42)
            preds = clf.fit_predict(np.array(features, dtype=float))
            scores = clf.decision_function(np.array(features, dtype=float))
            for idx, pred in enumerate(preds):
                if pred == -1:
                    m = movements[idx]
                    p = product_map.get(m.product_id)
                    pname = p.name if p else f"Product #{m.product_id}"
                    score = float(scores[idx])
                    added = _add_anomaly_if_new(
                        db,
                        organization_id=organization_id,
                        dedup_key=f"iforest:mov:{m.id}",
                        product_id=m.product_id,
                        movement_id=m.id,
                        detection_source="isolation_forest",
                        anomaly_type="statistical_outlier_movement",
                        severity="medium" if score > -0.15 else "high",
                        title=f"Unusual movement pattern on {pname}",
                        description=(
                            f"Isolation Forest flagged movement #{m.id} ({m.movement_type}, "
                            f"delta {float(m.quantity_changed):g}, previous {float(m.previous_quantity):g}) "
                            f"as a statistical outlier (score: {score:.4f})."
                        ),
                        metric_value=Decimal(f"{score:.4f}"),
                        threshold_value=Decimal("0.0000"),
                    )
                    if added:
                        new_ml_count += 1
            ml_message = f"Isolation Forest evaluated {len(movements)} movements."
        else:
            ml_status = "executed_statistical_mad"
            deltas = np.array([abs(float(m.quantity_changed or 0)) for m in movements], dtype=float)
            median = float(np.median(deltas))
            mad = float(np.median(np.abs(deltas - median)))
            if mad > 0:
                mod_z = 0.6745 * (deltas - median) / mad
                for idx, z_val in enumerate(mod_z):
                    if z_val > 3.5:
                        m = movements[idx]
                        p = product_map.get(m.product_id)
                        pname = p.name if p else f"Product #{m.product_id}"
                        added = _add_anomaly_if_new(
                            db,
                            organization_id=organization_id,
                            dedup_key=f"mad:mov:{m.id}",
                            product_id=m.product_id,
                            movement_id=m.id,
                            detection_source="isolation_forest",
                            anomaly_type="statistical_outlier_mad",
                            severity="high" if z_val > 5.0 else "medium",
                            title=f"Statistical outlier movement on {pname}",
                            description=(
                                f"Modified Z-Score (MAD) flagged movement #{m.id} ({m.movement_type}, "
                                f"abs delta {deltas[idx]:g}) with z={z_val:.2f} (threshold > 3.5)."
                            ),
                            metric_value=Decimal(f"{z_val:.4f}"),
                            threshold_value=Decimal("3.5000"),
                        )
                        if added:
                            new_ml_count += 1
            ml_message = f"Modified Z-Score (MAD) evaluated {len(movements)} movements."

    db.commit()
    return {
        "movements_analyzed": len(movements),
        "new_rule_based_alerts": new_rule_count,
        "new_ml_anomalies": new_ml_count,
        "ml_status": ml_status,
        "ml_message": ml_message,
    }

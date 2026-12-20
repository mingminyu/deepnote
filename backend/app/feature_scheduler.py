"""Background scheduler for feature builds.

A single daemon thread wakes up periodically, claims every scheduled feature
whose ``next_run_at`` is due, advances its next run to avoid double execution,
and triggers a build on behalf of the feature owner. The thread is started and
stopped by the FastAPI lifespan in ``main.py``.
"""

from __future__ import annotations

import threading
from datetime import date, datetime
from typing import Any

from .api import USER_SELECT, public_user
from .db import connect, now_iso

_tick_seconds = 20
_stop = threading.Event()
_thread: threading.Thread | None = None


def _system_user_for_feature(conn, owner_id: int) -> dict[str, Any] | None:
    """Build a user context for scheduled builds (feature owner or an admin)."""
    row = conn.execute(USER_SELECT + "WHERE u.id = ?", (owner_id,)).fetchone()
    if row is not None and row["is_active"]:
        return public_user(row)
    admin = conn.execute(
        USER_SELECT + "WHERE r.code = 'admin' AND u.is_active = 1 ORDER BY u.id LIMIT 1"
    ).fetchone()
    return public_user(admin) if admin is not None else None


def _tick() -> None:
    # Imported lazily so the router/API helpers are fully initialised first.
    from .feature_api import compute_next_run, run_feature_build

    with connect() as conn:
        due = conn.execute(
            "SELECT * FROM feature_definitions "
            "WHERE schedule_enabled = 1 AND is_active = 1 AND group_id = 0 "
            "AND next_run_at IS NOT NULL AND next_run_at <= ? "
            "ORDER BY next_run_at LIMIT 50",
            (now_iso(),),
        ).fetchall()
    if not due:
        _tick_groups()
        return

    for row in due:
        # Claim atomically: only the updater whose old next_run_at still matches
        # wins, so a restart or a slow previous run cannot build twice.
        with connect() as conn:
            claimed = conn.execute(
                "UPDATE feature_definitions SET next_run_at = ?, updated_at = ? "
                "WHERE id = ? AND next_run_at = ?",
                (
                    compute_next_run(row["schedule_type"], row["schedule_time"],
                                     row["schedule_weekday"], row["schedule_interval_minutes"]),
                    now_iso(), row["id"], row["next_run_at"],
                ),
            )
            if claimed.rowcount == 0:
                continue
            user = _system_user_for_feature(conn, row["owner_id"])
        if user is None:
            continue
        # Scheduled builds use today's date as the batch partition.
        try:
            run_feature_build(row["id"], date.today().isoformat(), user, trigger="schedule")
        except Exception:
            # Never let one bad feature kill the scheduler loop.
            continue
    _tick_groups()


def _tick_groups() -> None:
    """Claim due feature groups and build every variable in one pass."""
    from .feature_api import build_feature_group, compute_next_run
    from .schemas import FeatureGroupBuildRequest

    with connect() as conn:
        due = conn.execute(
            "SELECT * FROM feature_groups "
            "WHERE schedule_enabled = 1 AND is_active = 1 "
            "AND next_run_at IS NOT NULL AND next_run_at <= ? "
            "ORDER BY next_run_at LIMIT 50",
            (now_iso(),),
        ).fetchall()
    for row in due:
        with connect() as conn:
            claimed = conn.execute(
                "UPDATE feature_groups SET next_run_at = ?, updated_at = ? "
                "WHERE id = ? AND next_run_at = ?",
                (
                    compute_next_run(row["schedule_type"], row["schedule_time"],
                                     row["schedule_weekday"], row["schedule_interval_minutes"]),
                    now_iso(), row["id"], row["next_run_at"],
                ),
            )
            if claimed.rowcount == 0:
                continue
            user = _system_user_for_feature(conn, row["owner_id"])
        if user is None:
            continue
        try:
            # Build all variables of the group with today's batch date.
            build_feature_group(
                row["id"],
                FeatureGroupBuildRequest(batch_date=date.today().isoformat()),
                user,
            )
        except Exception:
            continue


def _loop() -> None:
    while not _stop.wait(_tick_seconds):
        try:
            _tick()
        except Exception:
            continue


def start_scheduler(tick_seconds: int = 20) -> None:
    """Start the daemon scheduler thread (idempotent)."""
    global _thread, _tick_seconds
    _tick_seconds = max(5, tick_seconds)
    if _thread is not None and _thread.is_alive():
        return
    _stop.clear()
    _thread = threading.Thread(target=_loop, name="feature-scheduler", daemon=True)
    _thread.start()


def stop_scheduler() -> None:
    """Signal the scheduler thread to stop (joined with a short timeout)."""
    _stop.set()
    if _thread is not None and _thread.is_alive():
        _thread.join(timeout=2)

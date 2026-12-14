"""Observed visits in the existing SQLite schema; no synthetic loop departures."""
from contextlib import closing
from datetime import datetime, timezone
import sqlite3
import time

from backend.state import activity_log
from backend.state.violations import VIOLATION_TYPES


class OccupancyHistory:
    def __init__(self, database):
        self.database = database
        # Serialized by OccupancyState.lock. Old rows stay incomplete on restart.
        self.active = {}
        self.alerted = set()  # log_ids with at least one alert recorded in this run

    @staticmethod
    def _timestamp(now):
        return datetime.fromtimestamp(time.time() - max(0, time.monotonic() - now), timezone.utc).isoformat()

    def __call__(self, event, bay, session, now, limit_minutes=None, allowed_vehicle_type=None):
        key = session['id']
        if event == 'interrupted':
            # A loop/feed restart is not a departure: the visit row stays open, its alerts stop.
            log_id = self.active.pop(key, None)
            if log_id in self.alerted:
                with closing(sqlite3.connect(self.database, timeout=.2)) as conn, conn:
                    self._resolve(conn, log_id, 'Interrupted', self._timestamp(now))
                self.alerted.discard(log_id)
            return
        if event in VIOLATION_TYPES and key not in self.active:
            return  # Baseline visit after a loop: no Occupancy_Log row to attach an alert to.
        if event == 'departure' and key not in self.active:
            return
        timestamp = self._timestamp(now)
        with closing(sqlite3.connect(self.database, timeout=.2)) as conn, conn:
            if event == 'arrival':
                row = conn.execute('INSERT INTO Occupancy_Log (slot_id, vehicle_type_class, arrival_timestamp) VALUES (?, ?, ?)',
                                   (bay, session['vehicle_type'], timestamp))
                conn.commit()
                self.active[key] = row.lastrowid
            elif event == 'departure':
                conn.execute('UPDATE Occupancy_Log SET departure_timestamp=?, calculated_duration_minutes=? WHERE log_id=? AND departure_timestamp IS NULL',
                             (timestamp, max(0, now - session['started']) / 60, self.active[key]))
                if self.active[key] in self.alerted:
                    self._resolve(conn, self.active[key], 'Resolved', timestamp)
                conn.commit()
                self.alerted.discard(self.active.pop(key))
            elif event in VIOLATION_TYPES:
                # The unique (log_id, violation_type) index makes a retry harmless.
                inserted = conn.execute('INSERT OR IGNORE INTO Violation_Alert (log_id, violation_timestamp, violation_type, '
                                        'limit_minutes, allowed_vehicle_type) VALUES (?, ?, ?, ?, ?)',
                                        (self.active[key], timestamp, event,
                                         limit_minutes if event == 'overstay' else None,
                                         allowed_vehicle_type if event == 'wrong_vehicle_type' else None)).rowcount
                conn.commit()
                self.alerted.add(self.active[key])
            if event in VIOLATION_TYPES and inserted:
                # Only a newly created alert is logged; record() never raises and waits at most 0.2 s.
                detail = (f'limit {limit_minutes} min' if event == 'overstay' else f'allowed {allowed_vehicle_type}')
                activity_log.record(self.database, 'Violation alert created', 'Violations',
                                    f"{event.replace('_', ' ').capitalize()} at {bay} ({session['vehicle_type']}, {detail}), "
                                    f"visit {self.active[key]}.", timeout=.2)

    @staticmethod
    def _resolve(conn, log_id, status, timestamp):
        # Called for alerted visits only; old databases without Violation_Alert keep working.
        conn.execute("UPDATE Violation_Alert SET resolved_status=?, resolved_timestamp=? WHERE log_id=? AND resolved_status='Active'",
                     (status, timestamp, log_id))

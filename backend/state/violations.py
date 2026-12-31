"""Stay limits, bay profiles and Violation_Alert records (SQLite, local only)."""
from contextlib import closing
from datetime import datetime, timezone
import sqlite3

from backend.state.alert_messages import render

VEHICLE_TYPES = ('Bus', 'UV Express')
DIRECTIONS = ('Northbound', 'Southbound')
VIOLATION_TYPES = ('overstay', 'wrong_vehicle_type')
ALERT_STATUSES = ('Active', 'Resolved', 'Interrupted')

# Maximum stay per vehicle type, in whole minutes, editable from Settings.
STAY_LIMIT_KEYS = {'Bus': 'max_stay_minutes_bus', 'UV Express': 'max_stay_minutes_uv_express'}
DEFAULT_STAY_MINUTES = 15
STAY_MINUTES_RANGE = (1, 120)

# Wrong vehicle type is confirmed only when ALL of these hold for one visit. The
# 10 s window is twice the 5 s departure check, so a misread first frame ends its
# own visit before it can raise an alert.
WRONG_TYPE_CONFIRM_SECONDS = 10
WRONG_TYPE_MIN_RESULTS = 5
WRONG_TYPE_MIN_SHARE = 0.8

# A failed alert write is retried at most this often (the unique index keeps it safe).
ALERT_RETRY_SECONDS = 5

VIOLATION_LIST_DEFAULT = 500
VIOLATION_LIST_MAX = 2000


def default_profile(number):
    """Terminal rules confirmed 14 Dec 2026: Bays 1 and 10 UV Express, 2-9 Bus."""
    return {'allowed': 'UV Express' if number in (1, 10) else 'Bus',
            'direction': 'Northbound' if number <= 5 else 'Southbound'}


def utc_now():
    return datetime.now(timezone.utc).isoformat()


def migrate(conn):
    """Add the new tables/columns without touching existing rows. Safe to repeat."""
    conn.execute('''
        CREATE TABLE IF NOT EXISTS System_Setting (
            setting_key TEXT PRIMARY KEY,
            setting_value TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            updated_by TEXT
        )
    ''')
    now = utc_now()
    conn.executemany(
        'INSERT OR IGNORE INTO System_Setting (setting_key, setting_value, updated_at, updated_by) VALUES (?, ?, ?, NULL)',
        [(key, str(DEFAULT_STAY_MINUTES), now) for key in STAY_LIMIT_KEYS.values()])

    columns = {row[1] for row in conn.execute('PRAGMA table_info(Parking_Slot)')}
    if 'allowed_vehicle_type' not in columns:
        conn.execute('ALTER TABLE Parking_Slot ADD COLUMN allowed_vehicle_type TEXT')
    if 'direction' not in columns:
        conn.execute('ALTER TABLE Parking_Slot ADD COLUMN direction TEXT')
    # Fill only empty values, so a later edit is never overwritten on restart.
    for (slot_id, number) in conn.execute('SELECT slot_id, slot_number FROM Parking_Slot').fetchall():
        profile = default_profile(number)
        conn.execute('UPDATE Parking_Slot SET allowed_vehicle_type = ? WHERE slot_id = ? AND allowed_vehicle_type IS NULL',
                     (profile['allowed'], slot_id))
        conn.execute('UPDATE Parking_Slot SET direction = ? WHERE slot_id = ? AND direction IS NULL',
                     (profile['direction'], slot_id))

    conn.execute('''
        CREATE TABLE IF NOT EXISTS Violation_Alert (
            alert_id INTEGER PRIMARY KEY AUTOINCREMENT,
            log_id INTEGER NOT NULL REFERENCES Occupancy_Log(log_id),
            violation_timestamp TEXT NOT NULL,
            audio_warning_triggered INTEGER NOT NULL DEFAULT 0,
            resolved_status TEXT NOT NULL DEFAULT 'Active',
            violation_type TEXT NOT NULL,
            limit_minutes INTEGER,
            allowed_vehicle_type TEXT,
            resolved_timestamp TEXT
        )
    ''')
    conn.execute('CREATE UNIQUE INDEX IF NOT EXISTS idx_violation_alert_visit ON Violation_Alert (log_id, violation_type)')


def load_stay_limits(database):
    """Return {'Bus': minutes, 'UV Express': minutes}; invalid stored values fall back to the default."""
    with closing(sqlite3.connect(database, timeout=2)) as conn:
        stored = dict(conn.execute('SELECT setting_key, setting_value FROM System_Setting').fetchall())
    limits = {}
    low, high = STAY_MINUTES_RANGE
    for vehicle, key in STAY_LIMIT_KEYS.items():
        try:
            value = int(stored.get(key, DEFAULT_STAY_MINUTES))
        except (TypeError, ValueError):
            value = DEFAULT_STAY_MINUTES
        limits[vehicle] = value if low <= value <= high else DEFAULT_STAY_MINUTES
    return limits


def validate_stay_limits(data):
    """Accept exactly {'maxStayMinutes': {'Bus': int, 'UV Express': int}} within the allowed range."""
    low, high = STAY_MINUTES_RANGE
    if not isinstance(data, dict) or set(data) != {'maxStayMinutes'} or not isinstance(data['maxStayMinutes'], dict):
        raise ValueError('Send maxStayMinutes for Bus and UV Express.')
    values = data['maxStayMinutes']
    if set(values) != set(VEHICLE_TYPES):
        raise ValueError('Send maxStayMinutes for Bus and UV Express.')
    for vehicle, value in values.items():
        if type(value) is not int or not low <= value <= high:
            raise ValueError(f'{vehicle} maximum stay must be a whole number from {low} to {high} minutes.')
    return {vehicle: values[vehicle] for vehicle in VEHICLE_TYPES}


def save_stay_limits(database, limits, username):
    now = utc_now()
    with closing(sqlite3.connect(database, timeout=2)) as conn, conn:
        conn.executemany(
            'INSERT INTO System_Setting (setting_key, setting_value, updated_at, updated_by) VALUES (?, ?, ?, ?) '
            'ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, '
            'updated_at = excluded.updated_at, updated_by = excluded.updated_by',
            [(STAY_LIMIT_KEYS[vehicle], str(minutes), now, username) for vehicle, minutes in limits.items()])


def load_bay_profiles(database):
    """Return {'Bay_N': {'allowed': ..., 'direction': ...}}; invalid values use the defaults."""
    with closing(sqlite3.connect(database, timeout=2)) as conn:
        rows = conn.execute('SELECT slot_id, slot_number, allowed_vehicle_type, direction FROM Parking_Slot').fetchall()
    profiles = {}
    for slot_id, number, allowed, direction in rows:
        default = default_profile(number)
        profiles[slot_id] = {'allowed': allowed if allowed in VEHICLE_TYPES else default['allowed'],
                             'direction': direction if direction in DIRECTIONS else default['direction']}
    return profiles


def interrupt_active_alerts(database):
    """At startup no visit from the previous run can continue; close its open alerts."""
    with closing(sqlite3.connect(database, timeout=2)) as conn, conn:
        return conn.execute("UPDATE Violation_Alert SET resolved_status = 'Interrupted', resolved_timestamp = ? "
                            "WHERE resolved_status = 'Active'", (utc_now(),)).rowcount


def _parse(value):
    try:
        return datetime.fromisoformat(value) if value else None
    except ValueError:
        return None


def parse_filters(args):
    """Validate query-string filters for /api/violations; raise ValueError on bad input."""
    allowed = {'type': VIOLATION_TYPES, 'direction': DIRECTIONS, 'vehicle_type': VEHICLE_TYPES, 'status': ALERT_STATUSES}
    filters = {}
    for name, choices in allowed.items():
        value = args.get(name)
        if value in (None, ''):
            continue
        if value not in choices:
            raise ValueError(f'Unknown {name}: choose one of {", ".join(choices)}.')
        filters[name] = value
    raw = args.get('limit')
    if raw in (None, ''):
        filters['limit'] = VIOLATION_LIST_DEFAULT
    else:
        if not str(raw).isdigit() or not 1 <= int(raw) <= VIOLATION_LIST_MAX:
            raise ValueError(f'limit must be a whole number from 1 to {VIOLATION_LIST_MAX}.')
        filters['limit'] = int(raw)
    return filters


def list_violations(database, filters, now=None):
    """Newest first. Bay, vehicle type and arrival come from Occupancy_Log; text is built now."""
    now = now or datetime.now(timezone.utc)
    limit = filters.get('limit', VIOLATION_LIST_DEFAULT)
    with closing(sqlite3.connect(database, timeout=2)) as conn:
        rows = conn.execute('''
            SELECT v.alert_id, v.log_id, v.violation_type, v.violation_timestamp, v.audio_warning_triggered,
                   v.resolved_status, v.limit_minutes, v.allowed_vehicle_type, v.resolved_timestamp,
                   o.slot_id, o.vehicle_type_class, o.arrival_timestamp, o.departure_timestamp,
                   p.slot_number, p.direction
            FROM Violation_Alert AS v
            JOIN Occupancy_Log AS o ON o.log_id = v.log_id
            LEFT JOIN Parking_Slot AS p ON p.slot_id = o.slot_id
            WHERE (:type IS NULL OR v.violation_type = :type)
              AND (:direction IS NULL OR p.direction = :direction)
              AND (:vehicle_type IS NULL OR o.vehicle_type_class = :vehicle_type)
              AND (:status IS NULL OR v.resolved_status = :status)
            ORDER BY v.violation_timestamp DESC, v.alert_id DESC
            LIMIT :limit
        ''', {'type': filters.get('type'), 'direction': filters.get('direction'),
              'vehicle_type': filters.get('vehicle_type'), 'status': filters.get('status'),
              'limit': limit + 1}).fetchall()
    result = []
    for (alert_id, log_id, kind, timestamp, audio, status, limit_minutes, allowed, resolved_at,
         slot_id, vehicle, arrival, departure, number, direction) in rows[:limit]:
        overstay = None
        if kind == 'overstay' and limit_minutes is not None:
            start, end = _parse(arrival), _parse(departure) or _parse(resolved_at) or (now if status == 'Active' else None)
            if start and end:
                overstay = max(0, int((end - start).total_seconds() - limit_minutes * 60))
        text = render(kind, bay=number, vehicle_type=vehicle, allowed_type=allowed, limit_minutes=limit_minutes)
        result.append(dict(alertId=alert_id, logId=log_id, violationType=kind, title=text['title'], message=text['message'],
                           timestamp=timestamp, slotId=slot_id, bay=number, direction=direction, vehicleType=vehicle,
                           allowedVehicleType=allowed, limitMinutes=limit_minutes, arrival=arrival, departure=departure,
                           overstaySeconds=overstay, status=status, resolvedAt=resolved_at,
                           audioWarningTriggered=bool(audio)))
    return {'violations': result, 'truncated': len(rows) > limit}

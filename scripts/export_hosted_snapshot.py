"""Export recorded terminal data to a JSON snapshot for the hosted (Vercel) build.

The database is opened READ-ONLY (SQLite URI mode=ro); nothing is written to it.
Only occupancy visits, violation alerts, bay rules and stay limits are exported.
Accounts (admin_users) and the Activity_Log are never read, so the snapshot holds
no usernames, emails, phone numbers or password data.

    .\\.venv\\Scripts\\python.exe -B scripts\\export_hosted_snapshot.py
    .\\.venv\\Scripts\\python.exe -B scripts\\export_hosted_snapshot.py --db path\\to\\copy.db --out tmp\\snap.json
"""
import argparse
from collections import defaultdict
from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sqlite3
from statistics import median
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.paths import DATABASE_PATH  # noqa: E402
from backend.state import violations  # noqa: E402
from backend.state.alert_messages import render  # noqa: E402

SCHEMA_VERSION = 1
DEFAULT_OUT = ROOT / 'src' / 'hosted' / 'hosted-snapshot.json'
# The Philippines has no daylight saving time, so a fixed offset is exact.
TERMINAL_TZ = timezone(timedelta(hours=8), 'Asia/Manila')


def open_read_only(path):
    path = Path(path).resolve()
    if not path.is_file():
        raise SystemExit(f'Database not found: {path}')
    return sqlite3.connect(f'{path.as_uri()}?mode=ro', uri=True, timeout=5)


def parse_time(value):
    try:
        parsed = datetime.fromisoformat(value) if value else None
    except ValueError:
        return None
    if parsed and parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def stay_limits(conn):
    stored = dict(conn.execute('SELECT setting_key, setting_value FROM System_Setting').fetchall())
    low, high = violations.STAY_MINUTES_RANGE
    limits = {}
    for vehicle, key in violations.STAY_LIMIT_KEYS.items():
        try:
            value = int(stored.get(key, violations.DEFAULT_STAY_MINUTES))
        except (TypeError, ValueError):
            value = violations.DEFAULT_STAY_MINUTES
        limits[vehicle] = value if low <= value <= high else violations.DEFAULT_STAY_MINUTES
    return limits


def bay_profiles(conn):
    rows = conn.execute('SELECT slot_id, slot_number, allowed_vehicle_type, direction '
                        'FROM Parking_Slot ORDER BY slot_number').fetchall()
    result = []
    for slot_id, number, allowed, direction in rows:
        default = violations.default_profile(number)
        result.append({'slotId': slot_id, 'bay': number,
                       'allowedVehicleType': allowed if allowed in violations.VEHICLE_TYPES else default['allowed'],
                       'direction': direction if direction in violations.DIRECTIONS else default['direction']})
    return result


def occupancy_logs(conn):
    rows = conn.execute('''
        SELECT o.log_id, o.slot_id, p.slot_number, o.vehicle_type_class,
               o.arrival_timestamp, o.departure_timestamp, o.calculated_duration_minutes
        FROM Occupancy_Log AS o
        LEFT JOIN Parking_Slot AS p ON p.slot_id = o.slot_id
        ORDER BY o.arrival_timestamp DESC, o.log_id DESC
    ''').fetchall()
    return [{'logId': log_id, 'slotId': slot_id, 'bay': number, 'vehicleType': vehicle,
             'arrival': arrival, 'departure': departure,
             'durationMinutes': round(duration, 4) if duration is not None else None}
            for log_id, slot_id, number, vehicle, arrival, departure, duration in rows]


def violation_alerts(conn, taken_at):
    """Same fields as GET /api/violations, so the hosted page and CSV reuse the local code."""
    rows = conn.execute('''
        SELECT v.alert_id, v.log_id, v.violation_type, v.violation_timestamp, v.audio_warning_triggered,
               v.resolved_status, v.limit_minutes, v.allowed_vehicle_type, v.resolved_timestamp,
               o.slot_id, o.vehicle_type_class, o.arrival_timestamp, o.departure_timestamp,
               p.slot_number, p.direction
        FROM Violation_Alert AS v
        JOIN Occupancy_Log AS o ON o.log_id = v.log_id
        LEFT JOIN Parking_Slot AS p ON p.slot_id = o.slot_id
        ORDER BY v.violation_timestamp DESC, v.alert_id DESC
    ''').fetchall()
    result = []
    for (alert_id, log_id, kind, timestamp, audio, status, limit_minutes, allowed, resolved_at,
         slot_id, vehicle, arrival, departure, number, direction) in rows:
        overstay = None
        if kind == 'overstay' and limit_minutes is not None:
            start = parse_time(arrival)
            end = parse_time(departure) or parse_time(resolved_at) or (taken_at if status == 'Active' else None)
            if start and end:
                overstay = max(0, int((end - start).total_seconds() - limit_minutes * 60))
        text = render(kind, bay=number, vehicle_type=vehicle, allowed_type=allowed, limit_minutes=limit_minutes)
        result.append({'alertId': alert_id, 'logId': log_id, 'violationType': kind, 'title': text['title'],
                       'message': text['message'], 'timestamp': timestamp, 'slotId': slot_id, 'bay': number,
                       'direction': direction, 'vehicleType': vehicle, 'allowedVehicleType': allowed,
                       'limitMinutes': limit_minutes, 'arrival': arrival, 'departure': departure,
                       'overstaySeconds': overstay, 'status': status, 'resolvedAt': resolved_at,
                       'audioWarningTriggered': bool(audio)})
    return result


def minutes_stats(values):
    if not values:
        return {'average': None, 'median': None}
    return {'average': round(sum(values) / len(values), 2), 'median': round(median(values), 2)}


def summarize(logs, alerts, limits):
    completed = [row for row in logs if row['durationMinutes'] is not None]
    by_vehicle = {}
    for vehicle in violations.VEHICLE_TYPES:
        rows = [row for row in logs if row['vehicleType'] == vehicle]
        durations = [row['durationMinutes'] for row in rows if row['durationMinutes'] is not None]
        over = sum(1 for value in durations if value > limits[vehicle])
        by_vehicle[vehicle] = {'visits': len(rows), 'completedVisits': len(durations),
                               'durationMinutes': minutes_stats(durations), 'completedOverLimit': over}
    by_bay = defaultdict(int)
    for row in logs:
        by_bay[row['bay'] if row['bay'] is not None else row['slotId']] += 1
    # Visits per hour of day and average completed duration per hour, terminal local time.
    hourly = {hour: {'hour': hour, 'arrivals': 0, 'Bus': [], 'UV Express': []} for hour in range(24)}
    for row in logs:
        arrival = parse_time(row['arrival'])
        if not arrival:
            continue
        bucket = hourly[arrival.astimezone(TERMINAL_TZ).hour]
        bucket['arrivals'] += 1
        if row['durationMinutes'] is not None and row['vehicleType'] in violations.VEHICLE_TYPES:
            bucket[row['vehicleType']].append(row['durationMinutes'])
    hours = [{'hour': b['hour'], 'arrivals': b['arrivals'],
              'avgBusMinutes': minutes_stats(b['Bus'])['average'],
              'avgUvMinutes': minutes_stats(b['UV Express'])['average']} for b in hourly.values()]
    arrivals = sorted(row['arrival'] for row in logs if row['arrival'])
    count = lambda key, value: sum(1 for alert in alerts if alert[key] == value)  # noqa: E731
    return {
        'firstArrival': arrivals[0] if arrivals else None,
        'lastArrival': arrivals[-1] if arrivals else None,
        'totalVisits': len(logs),
        'completedVisits': len(completed),
        'openVisits': len(logs) - len(completed),
        'durationMinutes': minutes_stats([row['durationMinutes'] for row in completed]),
        'byVehicle': by_vehicle,
        'visitsByBay': [{'bay': key, 'visits': value} for key, value in
                        sorted(by_bay.items(), key=lambda item: (isinstance(item[0], str), item[0]))],
        'hourly': hours,
        'violations': {'total': len(alerts),
                       'byType': {kind: count('violationType', kind) for kind in violations.VIOLATION_TYPES},
                       'byStatus': {status: count('status', status) for status in violations.ALERT_STATUSES}},
    }


def build_snapshot(database, taken_at=None):
    taken_at = taken_at or datetime.now(timezone.utc)
    with closing(open_read_only(database)) as conn:
        conn.execute('PRAGMA query_only = ON')
        limits = stay_limits(conn)
        bays = bay_profiles(conn)
        logs = occupancy_logs(conn)
        alerts = violation_alerts(conn, taken_at)
    return {
        'schemaVersion': SCHEMA_VERSION,
        'takenAt': taken_at.isoformat(),
        'timeZone': 'Asia/Manila',
        'source': 'Recorded data from the TerminalSight terminal system (Occupancy_Log, Violation_Alert, Parking_Slot, System_Setting).',
        'stayLimitsMinutes': limits,
        'bays': bays,
        'summary': summarize(logs, alerts, limits),
        'occupancy': logs,
        'violations': alerts,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--db', default=str(DATABASE_PATH), help='SQLite database (opened read-only)')
    parser.add_argument('--out', default=str(DEFAULT_OUT), help='JSON file to write')
    args = parser.parse_args()
    snapshot = build_snapshot(args.db)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    temporary = out.with_suffix(out.suffix + '.tmp')
    temporary.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    os.replace(temporary, out)
    summary = snapshot['summary']
    print(f"Wrote {out} ({out.stat().st_size // 1024} KiB): {summary['totalVisits']} visits, "
          f"{summary['openVisits']} without departure, {summary['violations']['total']} violation alerts, "
          f"taken {snapshot['takenAt']}")


if __name__ == '__main__':
    main()

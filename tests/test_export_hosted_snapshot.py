"""Hosted recorded-data snapshot export. Temporary databases only."""
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


exporter = load('export_hosted_snapshot', ROOT / 'scripts' / 'export_hosted_snapshot.py')


class HostedSnapshotTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / 'terminalsight.db'
        api = load('terminal_api_snapshot', ROOT / 'backend' / 'server.py')
        api.DB_FILE = self.db
        api.init_db()  # real schema, including the default administrator with an email address
        with closing(sqlite3.connect(self.db)) as conn, conn:
            conn.execute("UPDATE admin_users SET phone_number = '09170000000'")
            conn.executemany('INSERT INTO Occupancy_Log (slot_id, vehicle_type_class, arrival_timestamp, departure_timestamp, '
                             'calculated_duration_minutes) VALUES (?, ?, ?, ?, ?)', [
                                 ('Bay_2', 'Bus', '2026-12-12T00:00:00+00:00', '2026-12-12T00:20:00+00:00', 20.0),
                                 ('Bay_1', 'UV Express', '2026-12-12T01:00:00+00:00', '2026-12-12T01:05:00+00:00', 5.0),
                                 ('Bay_3', 'Bus', '2026-12-12T02:00:00+00:00', None, None)])
            conn.execute("INSERT INTO Violation_Alert (log_id, violation_timestamp, resolved_status, violation_type, limit_minutes, "
                         "resolved_timestamp) VALUES (1, '2026-12-12T00:15:00+00:00', 'Resolved', 'overstay', 15, '2026-12-12T00:20:00+00:00')")
            conn.execute('INSERT INTO Activity_Log (user, user_role, action, module, description, status, created_at) '
                         "VALUES ('operator', 'Admin', 'Login', 'Authentication', 'secret note', 'Success', '2026-12-12T00:00:00+00:00')")

    def digest(self):
        return hashlib.sha256(self.db.read_bytes()).hexdigest()

    def test_snapshot_is_read_only_and_has_no_personal_data(self):
        before = self.digest()
        snapshot = exporter.build_snapshot(self.db, datetime(2026, 12, 13, tzinfo=timezone.utc))
        self.assertEqual(before, self.digest())
        text = json.dumps(snapshot)
        with closing(sqlite3.connect(self.db)) as conn:
            username, email = conn.execute('SELECT username, email FROM admin_users').fetchone()
        for secret in (username, email, '09170000000', 'secret note', 'password', 'salt'):
            if secret:
                self.assertNotIn(secret, text)
        self.assertNotRegex(text, r'[\w.+-]+@[\w-]+\.[\w.]+')

    def test_snapshot_contents_and_summary(self):
        snapshot = exporter.build_snapshot(self.db, datetime(2026, 12, 13, tzinfo=timezone.utc))
        self.assertEqual(snapshot['takenAt'], '2026-12-13T00:00:00+00:00')
        self.assertEqual([row['logId'] for row in snapshot['occupancy']], [3, 2, 1])
        self.assertEqual(snapshot['occupancy'][2], {'logId': 1, 'slotId': 'Bay_2', 'bay': 2, 'vehicleType': 'Bus',
                                                    'arrival': '2026-12-12T00:00:00+00:00',
                                                    'departure': '2026-12-12T00:20:00+00:00', 'durationMinutes': 20.0})
        alert = snapshot['violations'][0]
        self.assertEqual((alert['bay'], alert['violationType'], alert['status'], alert['limitMinutes'], alert['overstaySeconds']),
                         (2, 'overstay', 'Resolved', 15, 300))
        summary = snapshot['summary']
        self.assertEqual((summary['totalVisits'], summary['completedVisits'], summary['openVisits']), (3, 2, 1))
        self.assertEqual(summary['byVehicle']['Bus']['completedOverLimit'], 1)
        self.assertEqual(summary['violations']['byType'], {'overstay': 1, 'wrong_vehicle_type': 0})
        # 00:00 UTC is 8:00 AM at the terminal (Asia/Manila, UTC+8).
        self.assertEqual(summary['hourly'][8]['arrivals'], 1)
        self.assertEqual(len(snapshot['bays']), 10)

    def test_missing_database_is_not_created(self):
        missing = self.db.with_name('missing.db')
        with self.assertRaises(SystemExit):
            exporter.build_snapshot(missing)
        self.assertFalse(missing.exists())


if __name__ == '__main__':
    unittest.main()

"""Append-only Activity_Log (audit trail). Temporary databases only."""
from contextlib import closing
from datetime import datetime, timedelta, timezone
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import time
import unittest

from backend.state import activity_log
from backend.state.occupancy_history import OccupancyHistory

ROOT = Path(__file__).resolve().parents[1]
STRONG = 'Str0ng@Passw0rd'  # meets the policy: 12+ chars, upper, lower, digit, symbol from PASSWORD_SYMBOLS


def load_api(database, temp):
    spec = importlib.util.spec_from_file_location('terminal_api_activity', ROOT / 'backend' / 'server.py')
    api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)
    api.DB_FILE = database
    api.app.config['CAMERA_FEEDS_DATABASE'] = Path(temp) / 'camera-feeds.sqlite3'
    return api


class ActivityTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = temp.name
        self.db = Path(temp.name) / 'terminalsight.db'

    def rows(self, sql='SELECT user, user_role, action, module, description, status FROM Activity_Log ORDER BY log_id', *args):
        with closing(sqlite3.connect(self.db)) as conn:
            return conn.execute(sql, args).fetchall()

    def start_api(self):
        self.api = load_api(self.db, self.temp)
        self.api.init_db()
        self.client = self.api.app.test_client()

    def sign_in(self):
        token = self.client.post('/api/login', json={'username': 'admin', 'password': 'password123'}).json['export_token']
        self.headers = {'Authorization': 'Bearer ' + token}


class MigrationAndTriggerTests(ActivityTest):
    def test_migration_keeps_existing_rows_and_is_repeatable(self):
        with closing(sqlite3.connect(self.db)) as conn, conn:
            conn.execute('CREATE TABLE admin_users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, '
                         'password_hash TEXT NOT NULL, salt TEXT NOT NULL, phone_number TEXT, email TEXT)')
            conn.execute("INSERT INTO admin_users (username, password_hash, salt) VALUES ('operator', 'hash', 'salt')")
            conn.execute('CREATE TABLE Occupancy_Log (log_id INTEGER PRIMARY KEY AUTOINCREMENT, slot_id TEXT NOT NULL, '
                         'vehicle_type_class TEXT NOT NULL, arrival_timestamp TEXT NOT NULL, departure_timestamp TEXT, '
                         'calculated_duration_minutes REAL)')
            conn.execute("INSERT INTO Occupancy_Log (slot_id, vehicle_type_class, arrival_timestamp) VALUES ('Bay_1', 'Bus', 'x')")
        api = load_api(self.db, self.temp)
        api.init_db()
        activity_log.record(self.db, 'Login', 'Authentication', 'first', user='operator')
        api.init_db()  # second start: no error, nothing lost
        self.assertEqual(self.rows('SELECT username FROM admin_users'), [('operator',)])
        self.assertEqual(self.rows('SELECT slot_id FROM Occupancy_Log'), [('Bay_1',)])
        self.assertEqual(self.rows('SELECT action, description FROM Activity_Log'), [('Login', 'first')])
        columns = [row[1] for row in self.rows('PRAGMA table_info(Activity_Log)')]
        self.assertEqual(columns, ['log_id', 'user', 'user_role', 'action', 'module', 'description', 'status', 'created_at'])

    def test_entries_cannot_be_updated_or_deleted(self):
        with closing(sqlite3.connect(self.db)) as conn, conn:
            activity_log.migrate(conn)
        self.assertTrue(activity_log.record(self.db, 'Login', 'Authentication', 'kept', user='admin'))
        with closing(sqlite3.connect(self.db)) as conn:
            for sql in ("UPDATE Activity_Log SET status = 'Failed'", 'DELETE FROM Activity_Log'):
                with self.subTest(sql=sql), self.assertRaisesRegex(sqlite3.DatabaseError, 'append-only'):
                    conn.execute(sql)
        self.assertEqual(self.rows(), [('admin', 'Administrator', 'Login', 'Authentication', 'kept', 'Success')])

    def test_record_never_raises_and_system_events_use_system_role(self):
        self.assertFalse(activity_log.record(self.db, 'Login', 'Authentication'))  # table missing
        self.assertFalse(activity_log.record(Path(self.temp) / 'missing' / 'x.db', 'Login', 'Authentication'))
        with closing(sqlite3.connect(self.db)) as conn, conn:
            activity_log.migrate(conn)
        activity_log.record(self.db, 'Violation alert created', 'Violations', 'x' * 900)
        user, role, *_rest, description, status = self.rows()[0]
        self.assertEqual((user, role, status, len(description)), ('system', 'System', 'Success', activity_log.TEXT_MAX))
        created = self.rows('SELECT created_at FROM Activity_Log')[0][0]
        self.assertEqual(datetime.fromisoformat(created).utcoffset(), timedelta(0))

    def test_new_violation_alert_is_logged_once_as_system(self):
        self.start_api()
        history = OccupancyHistory(self.db)
        session = {'id': 'visit-1', 'vehicle_type': 'Bus', 'started': time.monotonic()}
        history('arrival', 'Bay_2', session, time.monotonic())
        for _ in range(2):  # a retry for the same visit must not create a second entry
            history('overstay', 'Bay_2', session, time.monotonic(), limit_minutes=15)
        logged = [row for row in self.rows() if row[2] == 'Violation alert created']
        self.assertEqual(len(logged), 1)
        self.assertEqual(logged[0][:2], ('system', 'System'))
        self.assertIn('Bay_2', logged[0][4])


class ApiTests(ActivityTest):
    def setUp(self):
        super().setUp()
        self.start_api()

    def test_requires_local_admin_token(self):
        for headers in ({}, {'Authorization': 'Bearer fake'}):
            with self.subTest(headers=headers):
                self.assertEqual(self.client.get('/api/activity-logs', headers=headers).status_code, 401)
                self.assertEqual(self.client.post('/api/logout', headers=headers).status_code, 401)
                self.assertEqual(self.client.post('/api/activity-logs/events', json={'event': 'violation_export'},
                                                  headers=headers).status_code, 401)
        self.assertEqual(self.rows(), [])

    def test_login_success_failure_and_logout_are_logged_without_passwords(self):
        self.client.post('/api/login', json={'username': 'admin', 'password': 'WrongSecret1!'})
        self.client.post('/api/login', json={'username': 'nobody', 'password': 'OtherSecret2!'})
        self.sign_in()
        self.assertEqual(self.client.post('/api/logout', headers=self.headers).status_code, 200)
        rows = self.rows()
        self.assertEqual([(r[0], r[2], r[5]) for r in rows], [('admin', 'Login', 'Failed'), ('nobody', 'Login', 'Failed'),
                                                              ('admin', 'Login', 'Success'), ('admin', 'Logout', 'Success')])
        dump = json.dumps(rows)
        for secret in ('WrongSecret1!', 'OtherSecret2!', 'password123'):
            self.assertNotIn(secret, dump)

    def test_stay_limit_change_is_logged_with_old_and_new_values(self):
        self.sign_in()
        self.client.put('/api/settings/stay-limit', json={'maxStayMinutes': {'Bus': 20, 'UV Express': 15}}, headers=self.headers)
        self.client.put('/api/settings/stay-limit', json={'maxStayMinutes': {'Bus': 0, 'UV Express': 15}}, headers=self.headers)
        changes = [row for row in self.rows() if row[2] == 'Stay limit change']
        self.assertEqual([(r[0], r[3], r[5]) for r in changes], [('admin', 'Settings', 'Success'), ('admin', 'Settings', 'Failed')])
        self.assertIn('Bus 15 -> 20 min', changes[0][4])

    def test_password_reset_is_logged_without_the_code_or_password(self):
        sent = {}
        self.api.SMTP_APP_PASSWORD = 'configured-for-test'
        self.api.SMTP_SENDER_EMAIL = 'sender@example.test'
        self.api.send_otp_email = lambda email, otp: sent.update(otp=otp)
        self.client.post('/api/request_otp', json={'contact': 'unknown@example.com'})
        self.client.post('/api/request_otp', json={'contact': 'janustheq@gmail.com'})
        wrong = '000000' if sent['otp'] != '000000' else '111111'
        self.client.post('/api/reset_password', json={'username': 'admin', 'otp': wrong, 'new_password': STRONG})
        response = self.client.post('/api/reset_password', json={'username': 'admin', 'otp': sent['otp'], 'new_password': STRONG})
        self.assertEqual(response.status_code, 200)
        rows = self.rows()
        self.assertEqual([(r[2], r[5]) for r in rows], [('Password reset requested', 'Failed'), ('Password reset requested', 'Success'),
                                                        ('Password reset', 'Failed'), ('Password reset', 'Success')])
        dump = json.dumps(rows)
        for secret in (sent['otp'], STRONG, 'unknown@example.com'):
            self.assertNotIn(secret, dump)

    def test_session_check_accepts_only_a_current_token(self):
        for headers in ({}, {'Authorization': 'Bearer fake'}):
            self.assertEqual(self.client.get('/api/session', headers=headers).status_code, 401)
        self.sign_in()
        response = self.client.get('/api/session', headers=self.headers)
        self.assertEqual((response.status_code, response.json['username']), (200, 'admin'))
        # A password change invalidates tokens issued before it.
        self.client.post('/api/update_account', json={'current_username': 'admin', 'old_password': 'password123',
                                                      'new_password': STRONG})
        self.assertEqual(self.client.get('/api/session', headers=self.headers).status_code, 401)

    def test_violation_export_event_accepts_only_known_events(self):
        self.sign_in()
        self.assertEqual(self.client.post('/api/activity-logs/events', json={'event': 'anything'}, headers=self.headers).status_code, 400)
        self.assertEqual(self.client.post('/api/activity-logs/events', json={'event': 'violation_export', 'rows': 12},
                                          headers=self.headers).status_code, 200)
        self.assertEqual(self.rows()[-1][2:], ('Violation CSV exported', 'Reports', '12 rows exported', 'Success'))

    def test_camera_feed_delete_is_logged(self):
        self.sign_in()
        with closing(sqlite3.connect(self.api.app.config['CAMERA_FEEDS_DATABASE'])) as conn, conn:
            conn.execute('CREATE TABLE feeds (id TEXT PRIMARY KEY, configuration TEXT NOT NULL)')
            conn.execute('INSERT INTO feeds VALUES (?, ?)', ('feed1', json.dumps({'name': 'North gate', 'kind': 'sample'})))
        self.assertEqual(self.client.delete('/api/camera-feeds/feed1', headers=self.headers).status_code, 200)
        self.assertEqual(self.client.delete('/api/camera-feeds/feed1', headers=self.headers).status_code, 404)
        self.client.delete('/api/camera-feeds/feed1')  # no token: not logged
        deletes = [row for row in self.rows() if row[2] == 'Camera feed deleted']
        self.assertEqual([(r[3], r[5]) for r in deletes], [('Cameras', 'Success'), ('Cameras', 'Failed')])
        self.assertIn("'North gate'", deletes[0][4])

    def test_filters_search_dates_and_limit(self):
        self.sign_in()
        get = lambda query='': self.client.get('/api/activity-logs' + query, headers=self.headers)
        self.client.post('/api/login', json={'username': 'admin', 'password': 'bad'})
        activity_log.record(self.db, 'Violation alert created', 'Violations', 'Overstay at Bay_7')
        logs = get().json['logs']
        self.assertEqual([log['action'] for log in logs], ['Violation alert created', 'Login', 'Login'])  # newest first
        self.assertEqual(set(logs[0]), {'logId', 'user', 'userRole', 'action', 'module', 'description', 'status', 'createdAt'})
        self.assertEqual(len(get('?status=Failed').json['logs']), 1)
        self.assertEqual(len(get('?module=Violations').json['logs']), 1)
        self.assertEqual(len(get('?action=Login').json['logs']), 2)
        self.assertEqual([l['description'] for l in get('?search=bay_7').json['logs']], ['Overstay at Bay_7'])
        self.assertEqual(get('?search=100%25').json['logs'], [])  # % is matched literally
        now = datetime.now(timezone.utc)
        self.assertEqual(len(get('?from=' + (now - timedelta(hours=1)).isoformat().replace('+00:00', 'Z')).json['logs']), 3)
        self.assertEqual(get('?to=' + (now - timedelta(hours=1)).isoformat().replace('+00:00', 'Z')).json['logs'], [])
        limited = get('?limit=1').json
        self.assertEqual((len(limited['logs']), limited['truncated']), (1, True))
        self.assertIn('Violation alert created', limited['actions'])
        newest = logs[0]['logId']
        self.assertEqual(get(f'?after_id={newest}').json['logs'], [])  # the bell asks only for newer entries
        self.assertEqual([l['logId'] for l in get(f'?after_id={newest - 1}').json['logs']], [newest])
        for bad in ('?after_id=-1', '?after_id=x', '?module=Nope', '?status=ok', '?limit=0', '?limit=x', '?from=yesterday', '?from=2026-12-14T00:00:00',
                    '?from=2026-12-15T00:00:00Z&to=2026-12-14T00:00:00Z'):
            with self.subTest(query=bad):
                self.assertEqual(get(bad).status_code, 400)


if __name__ == '__main__':
    unittest.main()

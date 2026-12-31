"""Stay limits, bay profiles and Violation_Alert records. Temporary databases only."""
from contextlib import closing
import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import unittest

from backend.state import violations
from backend.state.occupancy import OccupancyState
from backend.state.occupancy_history import OccupancyHistory

ROOT = Path(__file__).resolve().parents[1]
BUS = {'vehicle_type': 'Bus', 'bbox': [0, 0, 100, 100]}
UV = {'vehicle_type': 'UV Express', 'bbox': [0, 0, 100, 100]}


def load_api(database):
    spec = importlib.util.spec_from_file_location('terminal_api_violations', ROOT / 'backend' / 'server.py')
    api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)
    api.DB_FILE = database
    return api


def ticks(start, stop, step=.25):
    """Detection times at about four results per second, like the live camera loop."""
    count = round((stop - start) / step)
    return [start + i * step for i in range(count + 1)]


class DatabaseTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / 'terminalsight.db'

    def rows(self, sql, *args):
        with closing(sqlite3.connect(self.db)) as conn:
            return conn.execute(sql, args).fetchall()

    def alerts(self):
        return self.rows('SELECT log_id, violation_type, resolved_status, limit_minutes, allowed_vehicle_type, '
                         'resolved_timestamp, audio_warning_triggered FROM Violation_Alert ORDER BY alert_id')


class MigrationTests(DatabaseTest):
    def create_old_database(self):
        """The schema and data as they were before this change (14 Dec 2026)."""
        with closing(sqlite3.connect(self.db)) as conn, conn:
            conn.execute('CREATE TABLE admin_users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL, '
                         'password_hash TEXT NOT NULL, salt TEXT NOT NULL, phone_number TEXT, email TEXT)')
            conn.execute("INSERT INTO admin_users (username, password_hash, salt) VALUES ('operator', 'hash', 'salt')")
            conn.execute('CREATE TABLE Occupancy_Log (log_id INTEGER PRIMARY KEY AUTOINCREMENT, slot_id TEXT NOT NULL, '
                         'vehicle_type_class TEXT NOT NULL, arrival_timestamp TEXT NOT NULL, departure_timestamp TEXT, '
                         'calculated_duration_minutes REAL)')
            conn.executemany('INSERT INTO Occupancy_Log (slot_id, vehicle_type_class, arrival_timestamp, departure_timestamp, '
                             'calculated_duration_minutes) VALUES (?, ?, ?, ?, ?)',
                             [('Bay_1', 'UV Express', '2026-12-12T07:00:00+00:00', '2026-12-12T07:10:00+00:00', 10.0),
                              ('Bay_5', 'Bus', '2026-12-12T07:56:00+00:00', None, None)])
            conn.execute("CREATE TABLE Parking_Slot (slot_id TEXT PRIMARY KEY, zone_id INTEGER, slot_number INTEGER NOT NULL UNIQUE, "
                         "current_status_state TEXT NOT NULL DEFAULT 'Available')")
            conn.executemany('INSERT INTO Parking_Slot (slot_id, zone_id, slot_number, current_status_state) VALUES (?, ?, ?, ?)',
                             [(f'Bay_{n}', 7 if n == 3 else None, n, 'Occupied' if n == 3 else 'Available') for n in range(1, 11)])

    def test_existing_database_keeps_data_and_gains_profiles(self):
        self.create_old_database()
        before_logs = self.rows('SELECT * FROM Occupancy_Log ORDER BY log_id')
        api = load_api(self.db)
        api.init_db()
        self.assertEqual(self.rows('SELECT * FROM Occupancy_Log ORDER BY log_id'), before_logs)
        self.assertEqual(self.rows('SELECT username FROM admin_users'), [('operator',)])  # no default admin added
        slots = {row[0]: row[1:] for row in self.rows(
            'SELECT slot_id, zone_id, current_status_state, allowed_vehicle_type, direction FROM Parking_Slot')}
        self.assertEqual(len(slots), 10)
        self.assertEqual(slots['Bay_3'], (7, 'Occupied', 'Bus', 'Northbound'))  # old values kept, Bay 3 Northbound
        self.assertEqual(slots['Bay_1'][2:], ('UV Express', 'Northbound'))
        self.assertEqual(slots['Bay_10'][2:], ('UV Express', 'Southbound'))
        self.assertEqual({slots[f'Bay_{n}'][2] for n in range(2, 10)}, {'Bus'})
        self.assertEqual({slots[f'Bay_{n}'][3] for n in range(6, 11)}, {'Southbound'})
        self.assertEqual(dict(self.rows('SELECT setting_key, setting_value FROM System_Setting')),
                         {'max_stay_minutes_bus': '15', 'max_stay_minutes_uv_express': '15'})
        self.assertEqual(self.alerts(), [])

        # A later edit survives the next startup; nothing is duplicated.
        with closing(sqlite3.connect(self.db)) as conn, conn:
            conn.execute("UPDATE Parking_Slot SET allowed_vehicle_type = 'UV Express' WHERE slot_id = 'Bay_2'")
            conn.execute("UPDATE System_Setting SET setting_value = '20' WHERE setting_key = 'max_stay_minutes_bus'")
        api.init_db()
        self.assertEqual(self.rows("SELECT allowed_vehicle_type FROM Parking_Slot WHERE slot_id = 'Bay_2'"), [('UV Express',)])
        self.assertEqual(self.rows('SELECT COUNT(*) FROM Parking_Slot'), [(10,)])
        self.assertEqual(self.rows('SELECT * FROM Occupancy_Log ORDER BY log_id'), before_logs)
        self.assertEqual(api.occupancy.profiles['Bay_2']['allowed'], 'UV Express')
        self.assertEqual(api.occupancy.limits, {'Bus': 1200, 'UV Express': 900})

    def test_startup_interrupts_alerts_left_active_by_a_previous_run(self):
        api = load_api(self.db)
        api.init_db()
        with closing(sqlite3.connect(self.db)) as conn, conn:
            conn.execute("INSERT INTO Occupancy_Log (slot_id, vehicle_type_class, arrival_timestamp) VALUES ('Bay_2', 'Bus', '2026-12-14T01:00:00+00:00')")
            conn.execute("INSERT INTO Violation_Alert (log_id, violation_timestamp, violation_type, limit_minutes) VALUES (1, '2026-12-14T01:16:00+00:00', 'overstay', 15)")
            conn.execute("INSERT INTO Violation_Alert (log_id, violation_timestamp, violation_type, resolved_status, resolved_timestamp) "
                         "VALUES (1, '2026-12-14T01:00:11+00:00', 'wrong_vehicle_type', 'Resolved', '2026-12-14T01:20:00+00:00')")
        api.init_db()
        rows = self.alerts()
        self.assertEqual([row[2] for row in rows], ['Interrupted', 'Resolved'])
        self.assertIsNotNone(rows[0][5])
        self.assertEqual(rows[1][5], '2026-12-14T01:20:00+00:00')  # already resolved: untouched


class StayLimitApiTests(DatabaseTest):
    def setUp(self):
        super().setUp()
        self.api = load_api(self.db)
        self.api.init_db()
        self.client = self.api.app.test_client()
        token = self.client.post('/api/login', json={'username': 'admin', 'password': 'password123'}).json['export_token']
        self.headers = {'Authorization': 'Bearer ' + token}

    def put(self, body, headers=None):
        return self.client.put('/api/settings/stay-limit', json=body, headers=self.headers if headers is None else headers)

    def test_requires_local_admin_token(self):
        body = {'maxStayMinutes': {'Bus': 10, 'UV Express': 10}}
        for headers in ({}, {'Authorization': 'Bearer fake'}):
            self.assertEqual(self.client.get('/api/settings/stay-limit', headers=headers).status_code, 401)
            self.assertEqual(self.put(body, headers).status_code, 401)
        self.assertEqual(violations.load_stay_limits(self.db), {'Bus': 15, 'UV Express': 15})

    def test_read_update_and_use_without_restart(self):
        response = self.client.get('/api/settings/stay-limit', headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['maxStayMinutes'], {'Bus': 15, 'UV Express': 15})
        self.assertEqual((response.json['minMinutes'], response.json['maxMinutes']), (1, 120))

        self.api.occupancy.update('Bay_2', BUS, now=0)
        self.assertEqual(self.api.occupancy.snapshot(now=400)[1]['status'], 'Occupied')
        response = self.put({'maxStayMinutes': {'Bus': 5, 'UV Express': 20}})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json['maxStayMinutes'], {'Bus': 5, 'UV Express': 20})
        bay = self.api.occupancy.snapshot(now=400)[1]
        self.assertEqual((bay['status'], bay['limitSeconds'], bay['timeRemaining']), ('Overstaying', 300, -100))
        self.assertEqual(bay['alerts'][0]['type'], 'overstay')
        self.assertEqual(self.client.get('/api/settings/stay-limit', headers=self.headers).json['maxStayMinutes'],
                         {'Bus': 5, 'UV Express': 20})
        self.assertEqual(self.rows("SELECT setting_value, updated_by FROM System_Setting WHERE setting_key = 'max_stay_minutes_bus'"),
                         [('5', 'admin')])

    def test_invalid_values_are_rejected_and_nothing_is_saved(self):
        bad = [None, [], {}, {'maxStayMinutes': {'Bus': 10}},
               {'maxStayMinutes': {'Bus': 10, 'UV Express': 10, 'Jeep': 10}},
               {'maxStayMinutes': {'Bus': 10, 'UV Express': 10}, 'extra': 1},
               {'maxStayMinutes': {'Bus': 0, 'UV Express': 10}}, {'maxStayMinutes': {'Bus': 121, 'UV Express': 10}},
               {'maxStayMinutes': {'Bus': 10.5, 'UV Express': 10}}, {'maxStayMinutes': {'Bus': '10', 'UV Express': 10}},
               {'maxStayMinutes': {'Bus': True, 'UV Express': 10}}, {'maxStayMinutes': {'Bus': -5, 'UV Express': 10}}]
        for body in bad:
            with self.subTest(body=body):
                self.assertEqual(self.put(body).status_code, 400)
        self.assertEqual(violations.load_stay_limits(self.db), {'Bus': 15, 'UV Express': 15})
        self.assertEqual(self.api.occupancy.limits, {'Bus': 900, 'UV Express': 900})
        for edge in (1, 120):
            self.assertEqual(self.put({'maxStayMinutes': {'Bus': edge, 'UV Express': edge}}).status_code, 200)


class AlertRuleTests(DatabaseTest):
    def setUp(self):
        super().setUp()
        load_api(self.db).init_db()

    def state(self, loading_seconds=900):
        return OccupancyState(loading_seconds=loading_seconds, history=OccupancyHistory(self.db),
                              profiles=violations.load_bay_profiles(self.db))

    def test_overstay_alert_is_created_once_and_resolved_on_departure(self):
        state = self.state(loading_seconds=60)
        for now in ticks(0, 60):
            state.update('Bay_2', BUS, now=now)
        self.assertEqual(self.alerts(), [])  # exactly at the limit is not yet an overstay
        for now in ticks(60.25, 90):
            state.update('Bay_2', BUS, now=now)
        alerts = self.alerts()
        self.assertEqual(len(alerts), 1)
        self.assertEqual(alerts[0][1:5], ('overstay', 'Active', 1, None))
        self.assertEqual(alerts[0][6], 0)  # audio_warning_triggered stays 0 until the audio task
        bay = state.snapshot(now=90)[1]
        self.assertEqual(bay['status'], 'Overstaying')
        self.assertTrue(bay['alerts'][0]['title'].startswith('[DRAFT]'))
        self.assertFalse(bay['wrongVehicleType'])  # a bus in a bus bay

        state.update('Bay_2', None, now=91)
        state.update('Bay_2', None, now=96)  # departure confirmed after 5 s
        alerts = self.alerts()
        self.assertEqual(len(alerts), 1)
        self.assertEqual(alerts[0][2], 'Resolved')
        self.assertIsNotNone(alerts[0][5])
        self.assertIsNotNone(self.rows('SELECT departure_timestamp FROM Occupancy_Log')[0][0])

    def test_wrong_type_needs_ten_seconds_of_consistent_results(self):
        state = self.state()
        for now in ticks(0, 9.75):
            state.update('Bay_2', UV, now=now)  # Bay 2 is a bus bay
        self.assertEqual(self.alerts(), [])
        self.assertFalse(state.snapshot(now=9.75)[1]['wrongVehicleType'])
        for now in ticks(10, 30):
            state.update('Bay_2', UV, now=now)
        self.assertEqual([row[1:5] for row in self.alerts()], [('wrong_vehicle_type', 'Active', None, 'Bus')])
        bay = state.snapshot(now=30)[1]
        self.assertTrue(bay['wrongVehicleType'])
        self.assertEqual(bay['allowedVehicleType'], 'Bus')
        self.assertIn('Bay 2', bay['alerts'][0]['message'])

    def test_allowed_type_raises_nothing(self):
        state = self.state()
        for now in ticks(0, 30):
            state.update('Bay_1', UV, now=now)   # UV Express bay
            state.update('Bay_7', BUS, now=now)  # bus bay
        self.assertEqual(self.alerts(), [])

    def test_single_misread_frame_never_alerts(self):
        state = self.state()
        state.update('Bay_2', UV, now=0)  # first frame misread as UV Express
        for now in ticks(.25, 30):
            state.update('Bay_2', BUS, now=now)
        self.assertEqual(self.alerts(), [])
        self.assertFalse(state.snapshot(now=30)[1]['wrongVehicleType'])

    def test_short_burst_of_misreads_never_alerts(self):
        state = self.state()
        for now in ticks(0, 2):
            state.update('Bay_2', UV, now=now)  # 2 s of consistent misreads: 100% UV, 9 results
        for now in ticks(2.25, 30):
            state.update('Bay_2', BUS, now=now)  # the UV visit ends 5 s later, before the 10 s window
        self.assertEqual(self.alerts(), [])
        self.assertEqual([row[0] for row in self.rows('SELECT vehicle_type_class FROM Occupancy_Log ORDER BY log_id')],
                         ['UV Express', 'Bus'])

    def test_mixed_results_below_eighty_percent_never_alert(self):
        state = self.state()
        for index, now in enumerate(ticks(0, 30)):
            state.update('Bay_2', UV if index % 2 == 0 else BUS, now=now)
        self.assertEqual(self.alerts(), [])

    def test_too_few_results_wait_for_the_fifth(self):
        state = self.state()
        for now in (0, 11, 12, 13):
            state.update('Bay_2', UV, now=now)
        self.assertEqual(self.alerts(), [])
        state.update('Bay_2', UV, now=14)
        self.assertEqual(len(self.alerts()), 1)

    def test_video_loop_does_not_duplicate_alerts(self):
        state = self.state()
        for now in ticks(0, 12):
            state.update('Bay_2', UV, now=now)
        state.rebase(['Bay_2'], {'Bay_2': UV}, now=12.25)  # recording restarts with the vehicle still there
        self.assertEqual([row[2] for row in self.alerts()], ['Interrupted'])
        for now in ticks(12.5, 40):
            state.update('Bay_2', UV, now=now)
        self.assertEqual(len(self.alerts()), 1)  # the baseline visit has no Occupancy_Log row
        self.assertEqual(self.rows('SELECT COUNT(*) FROM Occupancy_Log'), [(1,)])
        self.assertTrue(state.snapshot(now=40)[1]['wrongVehicleType'])  # the dashboard still shows it

    def test_backend_restart_does_not_duplicate_alerts(self):
        state = self.state()
        for now in ticks(0, 12):
            state.update('Bay_2', UV, now=now)
        # Restart: startup closes the old visit's alert; the same vehicle is a new visit.
        violations.interrupt_active_alerts(self.db)
        state = self.state()
        for now in ticks(100, 115):
            state.update('Bay_2', UV, now=now)
        alerts = self.alerts()
        self.assertEqual([(row[1], row[2]) for row in alerts],
                         [('wrong_vehicle_type', 'Interrupted'), ('wrong_vehicle_type', 'Active')])
        self.assertNotEqual(alerts[0][0], alerts[1][0])  # one alert per visit (log_id)

    def test_repeated_write_for_one_visit_is_ignored(self):
        history = OccupancyHistory(self.db)
        session = {'id': 'visit', 'vehicle_type': 'UV Express', 'started': 0}
        history('arrival', 'Bay_2', session, 0)
        for _ in range(3):
            history('wrong_vehicle_type', 'Bay_2', session, 11, allowed_vehicle_type='Bus')
        self.assertEqual(len(self.alerts()), 1)

    def test_failed_write_is_retried_without_duplicates(self):
        state = self.state()
        history, calls = state.history, []
        def flaky(event, *args, **kwargs):
            calls.append(event)
            if event == 'wrong_vehicle_type' and calls.count(event) == 1:
                raise sqlite3.OperationalError('database is locked')
            return history(event, *args, **kwargs)
        state.history = flaky
        for now in ticks(0, 14.75):
            state.update('Bay_2', UV, now=now)
        self.assertEqual(self.alerts(), [])  # first write failed at 10 s; retry not before 15 s
        self.assertIsNotNone(state.history_error)
        for now in ticks(15, 30):
            state.update('Bay_2', UV, now=now)
        self.assertEqual(len(self.alerts()), 1)
        self.assertEqual(calls.count('wrong_vehicle_type'), 2)
        self.assertIsNone(state.history_error)


class ViolationLogApiTests(DatabaseTest):
    def setUp(self):
        super().setUp()
        self.api = load_api(self.db)
        self.api.init_db()
        self.client = self.api.app.test_client()
        token = self.client.post('/api/login', json={'username': 'admin', 'password': 'password123'}).json['export_token']
        self.headers = {'Authorization': 'Bearer ' + token}
        state = OccupancyState(loading_seconds=60, history=OccupancyHistory(self.db),
                               profiles=violations.load_bay_profiles(self.db))
        for now in ticks(0, 68):
            state.update('Bay_2', BUS, now=now)  # overstay from 61 s
        state.update('Bay_2', None, now=74)  # departs; last seen at 68 s -> 8 s over
        for now in ticks(100, 115):
            state.update('Bay_7', UV, now=now)  # wrong type in a Southbound bus bay, still parked

    def get(self, query=''):
        return self.client.get('/api/violations' + query, headers=self.headers)

    def test_requires_local_admin_token(self):
        self.assertEqual(self.client.get('/api/violations').status_code, 401)
        self.assertEqual(self.client.get('/api/violations', headers={'Authorization': 'Bearer fake'}).status_code, 401)

    def test_newest_first_with_built_text(self):
        response = self.get()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
        newest, older = response.json['violations']
        self.assertFalse(response.json['truncated'])
        self.assertEqual((newest['violationType'], newest['bay'], newest['direction'], newest['vehicleType'],
                          newest['allowedVehicleType'], newest['status'], newest['limitMinutes'], newest['overstaySeconds']),
                         ('wrong_vehicle_type', 7, 'Southbound', 'UV Express', 'Bus', 'Active', None, None))
        self.assertTrue(newest['message'].startswith('[DRAFT]'))
        self.assertIn('Bay 7', newest['message'])
        self.assertFalse(newest['audioWarningTriggered'])
        self.assertEqual((older['violationType'], older['bay'], older['direction'], older['vehicleType'],
                          older['status'], older['limitMinutes']),
                         ('overstay', 2, 'Northbound', 'Bus', 'Resolved', 1))
        self.assertAlmostEqual(older['overstaySeconds'], 8, delta=1)
        self.assertIn('1-minute', older['message'])
        self.assertIsNotNone(older['departure'])
        self.assertIsNotNone(older['resolvedAt'])
        self.assertGreater(newest['timestamp'], older['timestamp'])

    def test_filters_and_limit(self):
        def kinds(query):
            return [row['violationType'] for row in self.get(query).json['violations']]
        self.assertEqual(kinds('?type=overstay'), ['overstay'])
        self.assertEqual(kinds('?status=Active'), ['wrong_vehicle_type'])
        self.assertEqual(kinds('?status=Interrupted'), [])
        self.assertEqual(kinds('?direction=Northbound'), ['overstay'])
        self.assertEqual(kinds('?vehicle_type=UV%20Express'), ['wrong_vehicle_type'])
        limited = self.get('?limit=1').json
        self.assertEqual(len(limited['violations']), 1)
        self.assertTrue(limited['truncated'])
        for query in ('?type=fine', '?status=Open', '?direction=East', '?limit=0', '?limit=2001', '?limit=abc'):
            with self.subTest(query=query):
                self.assertEqual(self.get(query).status_code, 400)


if __name__ == '__main__':
    unittest.main()

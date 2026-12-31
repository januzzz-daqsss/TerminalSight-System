"""OTP password reset and offline recovery tests: temporary database, email always mocked."""
from contextlib import closing
import importlib.util
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
EMAIL = 'admin@example.test'
STRONG = 'N3w-Terminal#Pass'


def load_api(temp_dir):
    spec = importlib.util.spec_from_file_location('terminal_api', ROOT / 'backend' / 'server.py')
    api = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(api)
    api.DB_FILE = Path(temp_dir) / 'terminalsight.db'
    api.init_db()
    with closing(sqlite3.connect(api.DB_FILE)) as conn, conn:
        conn.execute('UPDATE admin_users SET email = ? WHERE username = ?', (EMAIL, 'admin'))
    return api


class OtpEndpointTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.api = load_api(self.temp.name)
        self.api.SMTP_APP_PASSWORD = 'test-app-password'
        self.api.SMTP_SENDER_EMAIL = 'sender@example.test'
        self.client = self.api.app.test_client()
        self.sent = []
        sender = patch.object(self.api, 'send_otp_email', side_effect=lambda to, otp: self.sent.append((to, otp)))
        self.send = sender.start()
        self.addCleanup(sender.stop)

    def request_code(self):
        response = self.client.post('/api/request_otp', json={'contact': EMAIL})
        self.assertEqual(response.status_code, 200, response.json)
        return self.sent[-1][1]

    def reset(self, otp, password=STRONG):
        return self.client.post('/api/reset_password', json={'username': 'admin', 'otp': otp, 'new_password': password})

    def login(self, password):
        return self.client.post('/api/login', json={'username': 'admin', 'password': password})

    def test_code_is_emailed_and_never_returned(self):
        response = self.client.post('/api/request_otp', json={'contact': EMAIL})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json['success'])
        self.assertNotIn('demo_otp', response.json)
        self.assertEqual(len(self.sent), 1)
        to, otp = self.sent[0]
        self.assertEqual(to, EMAIL)
        self.assertRegex(otp, r'^\d{6}$')
        self.assertNotIn(otp, response.get_data(as_text=True))

    def test_unconfigured_email_returns_503_without_sending_or_storing(self):
        self.api.SMTP_APP_PASSWORD = ''
        response = self.client.post('/api/request_otp', json={'contact': EMAIL})
        self.assertEqual(response.status_code, 503)
        self.assertFalse(response.json['success'])
        self.assertIn('terminal PC', response.json['message'])
        self.send.assert_not_called()
        self.assertEqual(self.api.active_otps, {})

    def test_offline_send_failure_returns_503_and_stores_nothing(self):
        self.send.side_effect = OSError('Network is unreachable')
        response = self.client.post('/api/request_otp', json={'contact': EMAIL})
        self.assertEqual(response.status_code, 503)
        self.assertFalse(response.json['success'])
        self.assertIn('internet connection', response.json['message'])
        self.assertNotIn('demo_otp', response.json)
        self.assertEqual(self.api.active_otps, {})

    def test_unknown_email_is_still_rejected(self):
        response = self.client.post('/api/request_otp', json={'contact': 'nobody@example.test'})
        self.assertEqual(response.status_code, 404)
        self.send.assert_not_called()

    def test_correct_code_resets_password_once(self):
        otp = self.request_code()
        response = self.reset(otp)
        self.assertEqual(response.status_code, 200, response.json)
        self.assertEqual(self.login(STRONG).status_code, 200)
        self.assertEqual(self.login('password123').status_code, 401)
        again = self.reset(otp, 'An0ther-Strong#Pass')
        self.assertEqual(again.status_code, 400)
        self.assertEqual(again.json['message'], 'No active OTP request found.')

    def test_wrong_code_is_rejected_and_fifth_wrong_try_cancels_code(self):
        otp = self.request_code()
        wrong = '000000' if otp != '000000' else '111111'
        for _ in range(4):
            response = self.reset(wrong)
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.json['message'], 'Invalid OTP code.')
        fifth = self.reset(wrong)
        self.assertEqual(fifth.json['message'], 'Too many incorrect codes. Request a new code.')
        cancelled = self.reset(otp)
        self.assertEqual(cancelled.status_code, 400)
        self.assertEqual(cancelled.json['message'], 'No active OTP request found.')
        self.assertEqual(self.login('password123').status_code, 200)

    def test_new_request_replaces_code_and_resets_attempts(self):
        first = self.request_code()
        for _ in range(4):
            self.reset('000000' if first != '000000' else '111111')
        second = self.request_code()
        self.assertEqual(self.api.active_otps['admin']['attempts'], 0)
        self.assertEqual(self.reset(second).status_code, 200)

    def test_weak_password_keeps_code_for_retry(self):
        otp = self.request_code()
        weak = self.reset(otp, 'short')
        self.assertEqual(weak.status_code, 400)
        self.assertEqual(weak.json['message'], 'Password does not meet strict criteria.')
        self.assertEqual(self.reset(otp).status_code, 200)

    def test_concurrent_correct_codes_reset_password_only_once(self):
        otp = self.request_code()
        policy = self.api.password_meets_policy

        def slow_policy(password):
            time.sleep(0.3)  # widen the window between checking and consuming the code
            return policy(password)

        results = {}

        def attempt(password):
            client = self.api.app.test_client()
            results[password] = client.post('/api/reset_password', json={'username': 'admin', 'otp': otp, 'new_password': password})

        passwords = ['First-Racer#1234', 'Second-Racer#5678']
        with patch.object(self.api, 'password_meets_policy', side_effect=slow_policy):
            threads = [threading.Thread(target=attempt, args=(password,)) for password in passwords]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join(10)
        self.assertEqual(sorted(response.status_code for response in results.values()), [200, 400])
        winner = next(password for password, response in results.items() if response.status_code == 200)
        loser = next(password for password in passwords if password != winner)
        self.assertEqual(results[loser].json['message'], 'No active OTP request found.')
        self.assertEqual(self.login(winner).status_code, 200)
        self.assertEqual(self.login(loser).status_code, 401)
        self.assertNotIn('admin', self.api.active_otps)

    def test_non_string_code_is_rejected_without_server_error(self):
        otp = self.request_code()
        response = self.reset(int(otp) + 1 if otp != '999999' else 100000)
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json['message'], 'Invalid OTP code.')

    def test_expired_code_is_rejected(self):
        otp = self.request_code()
        self.api.active_otps['admin']['expires'] = 0
        response = self.reset(otp)
        self.assertEqual(response.json['message'], 'OTP has expired.')
        self.assertNotIn('admin', self.api.active_otps)


class FakeSMTP:
    """Stands in for smtplib.SMTP: records the connection and the message, sends nothing."""
    instances = []
    fail_login = False

    def __init__(self, host, port, timeout=None):
        self.host, self.port, self.timeout = host, port, timeout
        self.calls, self.messages = [], []
        FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.calls.append('quit')
        return False

    def starttls(self):
        self.calls.append('starttls')

    def login(self, user, password):
        self.calls.append(('login', user, password))
        if FakeSMTP.fail_login:
            raise OSError('simulated authentication failure')

    def send_message(self, message):
        self.calls.append('send')
        self.messages.append(message)


class BrandedEmailTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.api = load_api(self.temp.name)
        self.api.SMTP_APP_PASSWORD = 'test-app-password'
        self.api.SMTP_SENDER_EMAIL = 'sender@example.test'
        FakeSMTP.instances, FakeSMTP.fail_login = [], False
        smtp = patch.object(self.api.smtplib, 'SMTP', FakeSMTP)
        smtp.start()
        self.addCleanup(smtp.stop)
        self.client = self.api.app.test_client()

    def test_sends_branded_html_with_plain_text_fallback_using_existing_connection(self):
        response = self.client.post('/api/request_otp', json={'contact': EMAIL})
        self.assertEqual(response.status_code, 200, response.json)
        server = FakeSMTP.instances[0]
        # Sending logic unchanged: Gmail, STARTTLS before login, the same timeout, env sender.
        self.assertEqual((server.host, server.port, server.timeout), ('smtp.gmail.com', 587, self.api.SMTP_TIMEOUT_SECONDS))
        self.assertEqual(server.calls, ['starttls', ('login', 'sender@example.test', 'test-app-password'), 'send', 'quit'])
        message = server.messages[0]
        self.assertEqual(message.get_content_type(), 'multipart/alternative')
        self.assertEqual(message['To'], EMAIL)
        self.assertIn('sender@example.test', message['From'])
        self.assertIn('TerminalSight', message['From'])
        text, html = message.get_payload()
        self.assertEqual((text.get_content_type(), html.get_content_type()), ('text/plain', 'text/html'))
        code = self.api.active_otps['admin']['otp']
        text_body = text.get_payload(decode=True).decode()
        html_body = html.get_payload(decode=True).decode()
        for body in (text_body, html_body):
            self.assertIn(code, body)
            self.assertIn('5 minutes', body)
            self.assertIn('TerminalSight', body)
        for part in ('#059669', '#f59e0b', 'name="viewport"', 'max-width:520px', 'Did not request this?'):
            self.assertIn(part, html_body)
        self.assertNotIn('<img', html_body)  # text logo: nothing is fetched when the email opens
        self.assertNotIn(code, response.get_data(as_text=True))

    def test_send_failure_keeps_existing_503_and_stores_no_code(self):
        FakeSMTP.fail_login = True
        response = self.client.post('/api/request_otp', json={'contact': EMAIL})
        self.assertEqual(response.status_code, 503)
        self.assertNotIn('admin', self.api.active_otps)

    def test_missing_sender_address_is_reported_as_not_configured(self):
        self.api.SMTP_SENDER_EMAIL = ''
        response = self.client.post('/api/request_otp', json={'contact': EMAIL})
        self.assertEqual(response.status_code, 503)
        self.assertIn('not configured', response.json['message'])
        self.assertEqual(FakeSMTP.instances, [])

    def test_sender_comes_from_environment_not_source(self):
        source = (ROOT / 'backend' / 'server.py').read_text(encoding='utf-8')
        self.assertIn('TERMINALSIGHT_SMTP_USER', source)
        self.assertNotRegex(source.split('SMTP_SENDER_EMAIL =', 1)[1].splitlines()[0], r'@')


class RecoveryCommandTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.api = load_api(self.temp.name)
        self.client = self.api.app.test_client()
        from backend import reset_admin_password as command
        self.command = command

    def stored_hash(self):
        with closing(sqlite3.connect(self.api.DB_FILE)) as conn:
            return conn.execute("SELECT password_hash FROM admin_users WHERE username = 'admin'").fetchone()[0]

    def test_reset_works_offline_and_signs_out_existing_sessions(self):
        login = self.client.post('/api/login', json={'username': 'admin', 'password': 'password123'})
        old_headers = {'Authorization': 'Bearer ' + login.json['export_token']}
        self.command.reset_admin_password('admin', STRONG, db_file=self.api.DB_FILE)
        self.assertEqual(self.client.post('/api/login', json={'username': 'admin', 'password': STRONG}).status_code, 200)
        self.assertEqual(self.client.post('/api/login', json={'username': 'admin', 'password': 'password123'}).status_code, 401)
        self.assertEqual(self.client.get('/api/export/occupancy-csv', headers=old_headers).status_code, 401)

    def test_weak_password_and_unknown_user_change_nothing(self):
        before = self.stored_hash()
        with self.assertRaisesRegex(ValueError, 'policy'):
            self.command.reset_admin_password('admin', 'weakpassword', db_file=self.api.DB_FILE)
        with self.assertRaisesRegex(ValueError, 'No administrator'):
            self.command.reset_admin_password('ghost', STRONG, db_file=self.api.DB_FILE)
        self.assertEqual(self.stored_hash(), before)

    def test_missing_database_is_not_created(self):
        missing = Path(self.temp.name) / 'missing.db'
        with self.assertRaisesRegex(ValueError, 'Database not found'):
            self.command.reset_admin_password('admin', STRONG, db_file=missing)
        self.assertFalse(missing.exists())

    def test_command_requires_matching_passwords(self):
        with patch.object(self.command, 'reset_admin_password') as reset:
            answers = iter([STRONG, 'Different#Pass1'])
            self.assertEqual(self.command.main(['admin'], prompt=lambda _: next(answers)), 1)
            reset.assert_not_called()
            answers = iter([STRONG, STRONG])
            self.assertEqual(self.command.main(['admin'], prompt=lambda _: next(answers)), 0)
            reset.assert_called_once_with('admin', STRONG)


if __name__ == '__main__':
    unittest.main()

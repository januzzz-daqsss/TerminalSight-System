"""TerminalSight Flask API and local camera startup."""
import time
import threading
import math
import csv
import io
import json
from flask import Flask, jsonify, Response, request, g
from flask_cors import CORS
from contextlib import closing
from itsdangerous import URLSafeTimedSerializer, BadSignature
import sqlite3
import os
import hashlib
import secrets
import smtplib
from backend.reset_email import build_reset_email

from backend.state.system_status import camera_state, snapshot
from backend.state.occupancy import OccupancyState
from backend.state import violations
from backend.state import activity_log
from backend.ocr.ocr_worker import OCRWorker, draw_sign_region

from backend.paths import DATABASE_PATH, ROOT, SAMPLE_VIDEO_DIR

app = Flask(__name__, root_path=str(ROOT))
CORS(app)

# --- SECURITY & DATABASE CONFIGURATION ---
DB_FILE = DATABASE_PATH
export_tokens = URLSafeTimedSerializer(secrets.token_hex(32), salt="occupancy-export")
# The PEPPER is a global secret key hardcoded into the backend.
# It is NEVER stored in the database.
PEPPER = "TerminalSight_Secret_Capstone_Pepper_2026!"

def hash_password(password, salt):
    """Combines password, salt, and pepper, then hashes them securely."""
    combined = password + salt + PEPPER
    return hashlib.sha256(combined.encode('utf-8')).hexdigest()

def init_db():
    """Initializes the database and creates a default admin if it doesn't exist."""
    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()

    # We include phone_number and email for the OTP feature
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS admin_users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            salt TEXT NOT NULL,
            phone_number TEXT,
            email TEXT
        )
    ''')

    cursor.execute('''
        CREATE TABLE IF NOT EXISTS Occupancy_Log (
            log_id INTEGER PRIMARY KEY AUTOINCREMENT,
            slot_id TEXT NOT NULL,
            vehicle_type_class TEXT NOT NULL,
            arrival_timestamp TEXT NOT NULL,
            departure_timestamp TEXT,
            calculated_duration_minutes REAL
        )
    ''')

    # Preserve the existing Bay_N identifiers used by the detector and logs.
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS Parking_Slot (
            slot_id TEXT PRIMARY KEY,
            zone_id INTEGER,
            slot_number INTEGER NOT NULL UNIQUE,
            current_status_state TEXT NOT NULL DEFAULT 'Available'
        )
    ''')
    cursor.executemany(
        "INSERT OR IGNORE INTO Parking_Slot (slot_id, slot_number) VALUES (?, ?)",
        [(f"Bay_{number}", number) for number in range(1, 11)],
    )

    # Check if we need to insert the default admin
    cursor.execute("SELECT COUNT(*) FROM admin_users")
    if cursor.fetchone()[0] == 0:
        default_username = "admin"
        default_password = "password123"
        default_phone = "+639696078993" # Placeholder PH format
        default_email = "janustheq@gmail.com"

        # Generate a secure random salt specific to this user
        salt = secrets.token_hex(16)
        password_hash = hash_password(default_password, salt)

        cursor.execute(
            "INSERT INTO admin_users (username, password_hash, salt, phone_number, email) VALUES (?, ?, ?, ?, ?)",
            (default_username, password_hash, salt, default_phone, default_email)
        )

    # Stay limits, bay profiles and Violation_Alert: adds only, existing rows are kept.
    violations.migrate(conn)
    # Append-only audit trail: adds a table and triggers only.
    activity_log.migrate(conn)

    conn.commit()
    conn.close()
    load_runtime_settings()


def audit(action, module, description='', status='Success', user=None):
    """Append to Activity_Log; never raises. user=None records an automatic system event."""
    activity_log.record(DB_FILE, action, module, description, status, user)


def load_runtime_settings():
    """Apply saved limits/profiles to occupancy; alerts of visits from a previous run cannot continue."""
    occupancy.set_limits({vehicle: minutes * 60 for vehicle, minutes in violations.load_stay_limits(DB_FILE).items()})
    occupancy.set_profiles(violations.load_bay_profiles(DB_FILE))
    violations.interrupt_active_alerts(DB_FILE)

# Initialize the database immediately when the app starts
# Database initialization is explicit in main() and isolated API tests.

# --- FUNCTIONAL OTP SENDERS ---
# Both come from the environment; nothing is hard-coded. Missing values disable email reset (503).
SMTP_SENDER_EMAIL = os.environ.get("TERMINALSIGHT_SMTP_USER", "").strip()
SMTP_APP_PASSWORD = os.environ.get("TERMINALSIGHT_SMTP_PASSWORD", "")

OTP_TTL_SECONDS = 300
OTP_MAX_ATTEMPTS = 5
SMTP_TIMEOUT_SECONDS = 10
PASSWORD_SYMBOLS = "@#$%^&*()_+-=[]{}|;:',.<>/?"

def password_meets_policy(password):
    """Strict policy shared by the reset endpoint and the terminal recovery command."""
    return (len(password) >= 12 and any(c.islower() for c in password) and any(c.isupper() for c in password)
            and any(c.isdigit() for c in password) and any(c in PASSWORD_SYMBOLS for c in password))

def send_otp_email(to_email, otp):
    """Send the reset code synchronously; raises if email is unavailable (for example offline)."""
    msg = build_reset_email(SMTP_SENDER_EMAIL, to_email, otp, OTP_TTL_SECONDS // 60)
    with smtplib.SMTP('smtp.gmail.com', 587, timeout=SMTP_TIMEOUT_SECONDS) as server:
        server.starttls()
        server.login(SMTP_SENDER_EMAIL, SMTP_APP_PASSWORD)
        server.send_message(msg)

# --- GLOBAL STATE VARIABLES ---
live_status = {"Bay_1": "AVAILABLE", "Bay_2": "AVAILABLE", "Bay_3": "AVAILABLE", "Bay_4": "AVAILABLE", "Bay_5": "AVAILABLE", "Bay_6": "AVAILABLE", "Bay_7": "AVAILABLE", "Bay_8": "AVAILABLE", "Bay_9": "AVAILABLE", "Bay_10": "AVAILABLE"}
timers = {f'Bay_{n}': {'start_time': None, 'is_active': False} for n in range(1, 11)}

# OTP Storage (In-memory dict: {username: {"otp": "123456", "expires": time, "attempts": 0}})
active_otps = {}
otp_lock = threading.Lock()
latest_frame_sb = None # Holds the most recent image for Southbound
latest_frame_nb = None # Holds the most recent image for Northbound
occupancy = OccupancyState()
ocr_worker = None
camera_manager = None

def run_ai_background(video_path, camera_name, stop_event=None, *, roi=None, operational=None, executor=None):
    global live_status, timers, latest_frame_sb, latest_frame_nb
    import cv2
    from backend.detection.detector import analyze_frame, draw_slots, slot_arrays_nb, slot_arrays_sb
    from backend.cameras.overlay_state import OverlayState, route_labels
    from backend.cameras.camera_inference import CameraInference
    worker = CameraInference(analyze_frame, executor=executor)
    cap = None
    bays = (
        list(roi.polygons)
        if roi is not None
        else (["Bay_1"] if camera_name == "northbound" else ["Bay_6"])
    )
    sessions = {}
    baseline = False
    submitted_at = result_at = observation_at = 0
    submitted_position = 0
    overlays = OverlayState(occupancy.departure_confirm_seconds)
    legacy = operational is None or operational.spec['legacy']
    try:
        if legacy:
            camera_state(camera_name, "Starting", frame=True)
        cap = cv2.VideoCapture(video_path)
        if not cap.isOpened():
            raise RuntimeError(f"Cannot open {camera_name} video: {video_path}")
        fps = cap.get(cv2.CAP_PROP_FPS)
        fps = fps if math.isfinite(fps) and 1 <= fps <= 120 else 30
        count = cap.get(cv2.CAP_PROP_FRAME_COUNT)
        origin = time.monotonic()
        frame_index = 0
        next_detection = 0
        while stop_event is None or not stop_event.is_set():
            # Pace sample playback against its source clock. Skip obsolete frames
            # after a delay instead of accumulating latency or playing in slow motion.
            target = int((time.monotonic() - origin) * fps)
            if math.isfinite(count) and count > 0:
                target = min(target, int(count))
            while frame_index < target:
                if stop_event is not None and stop_event.is_set():
                    break
                if not cap.grab():
                    break
                frame_index += 1
            success, frame = cap.read()
            if not success:
                if frame_index < max(1, count - 2):
                    raise RuntimeError('Recording decoding failed before its end.')
                worker.reset()  # Discard any result from the previous sample loop.
                if operational:
                    operational.rewind(occupancy, ocr_worker)
                else:
                    occupancy.clear(bays)
                    if ocr_worker:
                        ocr_worker.discard(bays)
                baseline = True
                sessions.clear()
                overlays.clear()
                result_at = observation_at = 0
                for bay in bays:
                    live_status[bay] = "AVAILABLE"
                    timers[bay].update(is_active=False, start_time=None)
                if not cap.set(cv2.CAP_PROP_POS_FRAMES, 0):
                    raise RuntimeError('Recording cannot restart.')
                origin, frame_index = time.monotonic(), 0
                time.sleep(.03)
                continue
            frame_index += 1
            if stop_event is not None and stop_event.is_set():
                break
            if roi is not None and frame.shape[:2] != (roi.height, roi.width):
                raise ValueError('Decoded dimensions changed from the validated ROI.')
            if legacy:
                camera_state(camera_name, "Live", frame=True)
            try:
                result = worker.poll()
            except Exception:
                result = None
                if operational:
                    with operational.condition:
                        operational.state, operational.error = 'Unstable', 'Detection failed; playback continues while retrying.'
                        operational.last_result = None
                app.logger.exception('Camera inference failed; retrying with the shared runtime')
                next_detection = time.monotonic() + 1
            if result is not None and time.monotonic() - submitted_at < 15:
                raw_frame, (current_data, assignments) = result
                result_at = time.monotonic()
                observation_at = submitted_at
                if baseline:
                    sessions = occupancy.rebase(bays, assignments, now=submitted_at)
                for bay in current_data:
                    detection = assignments.get(bay)
                    session = sessions.get(bay) if baseline else occupancy.update(bay, detection, now=submitted_at)
                    sessions[bay] = session
                    live_status[bay] = "OCCUPIED" if session else "AVAILABLE"
                    if bay in timers:
                        timers[bay]["is_active"] = session is not None
                        timers[bay]["start_time"] = (time.time() - (time.monotonic() - session["started"])) if session else None
                    if detection and session and session['ocr_eligible'] and ocr_worker:
                        try:
                            ocr_worker.submit(bay, session["id"], raw_frame, detection)
                        except Exception:
                            app.logger.exception("OCR submission failed; detection continues")
                overlays.observe(assignments, sessions, submitted_at, result_at, submitted_position / fps)
                baseline = False
                if operational:
                    with operational.condition:
                        operational.last_result = submitted_at
                        operational.completions.append(result_at)
                        operational.state, operational.error = 'Live', None
            if time.monotonic() >= next_detection and worker.submit(frame, camera_name, roi=roi):
                submitted_at, submitted_position = time.monotonic(), frame_index
                next_detection = submitted_at + .25  # Fair shared FIFO, at most four requests/sec/camera.
            rows = occupancy.snapshot()
            healthy = bool(observation_at and time.monotonic() - observation_at < 15)
            visible = overlays.visible(rows, time.monotonic(), frame_index / fps)
            for bay, (detection, age) in visible.items():
                x1, y1, x2, y2 = map(int, detection['bbox'])
                cv2.rectangle(frame, (x1, y1), (x2, y2), (246, 130, 59), 3)
                label = f"{detection['vehicle_type']} - observed {age:.1f}s ago"
                cv2.putText(frame, label, (max(0, x1), max(25, y1 - 10)), cv2.FONT_HERSHEY_SIMPLEX, .75, (246, 130, 59), 2)
                if ocr_worker and ocr_worker.state != 'Failed':
                    try:
                        held = age > .75 or not sessions.get(bay, {}).get('ocr_eligible', False)
                        draw_sign_region(frame, detection, occupancy.config, held=held, held_color=(212, 182, 6))
                    except Exception:
                        app.logger.exception("OCR region overlay failed; detection continues")
            draw_slots(
                frame,
                camera_name,
                {bay: live_status[bay] if observation_at and time.monotonic() - observation_at < 15 else 'UNKNOWN' for bay in bays},
                roi=roi
            )
            arrays = roi.arrays if roi is not None else (slot_arrays_nb if camera_name == 'northbound' else slot_arrays_sb)
            for bay, label in route_labels(rows, bays, healthy, ocr_worker is not None and ocr_worker.state != 'Failed').items():
                anchor = arrays[bay][0]
                label = f"{bay}: {label}"
                (width, _), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, .65, 2)
                x = max(0, min(int(anchor[0]), frame.shape[1] - width - 5))
                y = max(25, min(frame.shape[0] - 10, int(anchor[1]) + 25))
                cv2.putText(frame, label, (x, y), cv2.FONT_HERSHEY_SIMPLEX, .65, (212, 182, 6), 2)
            # Keep full resolution for detection/OCR, reduce only the browser preview.
            if frame.shape[1] > 960:
                frame = cv2.resize(frame, (960, round(frame.shape[0] * 960 / frame.shape[1])))
            ret, buffer = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
            if ret:
                if operational:
                    with operational.condition:
                        operational.jpeg = buffer.tobytes()
                        operational.sequence += 1
                        operational.last_frame = time.monotonic()
                        operational.condition.notify_all()
                if legacy and camera_name == "southbound":
                    latest_frame_sb = buffer.tobytes()
                elif legacy:
                    latest_frame_nb = buffer.tobytes()
            time.sleep(max(0, min(1 / fps, origin + frame_index / fps - time.monotonic())))
    except Exception:
        if legacy:
            camera_state(camera_name, "Disconnected")
        if operational:
            with operational.condition:
                operational.state, operational.error = 'Disconnected', 'Recording cannot be processed. Check local video, ROI and runtime, then restart this feed.'
                operational.last_result = None
        app.logger.exception("Camera worker failed: %s", camera_name)
    finally:
        overlays.clear()
        worker.close()
        if cap is not None:
            cap.release()
        if operational:
            with operational.condition:
                operational.jpeg = None
                operational.last_frame = operational.last_result = None
                operational.condition.notify_all()

# AI workers are started in the main entry point, not when importing API routes.

def stream_video(camera_name):
    """Simply serves whatever the latest frame is to the browser"""
    global latest_frame_sb, latest_frame_nb
    if camera_manager is not None:
        try:
            yield from camera_manager.stream(camera_name)
        except KeyError:
            return
        return
    while True:
        frame = latest_frame_sb if camera_name == "southbound" else latest_frame_nb
        if frame is not None:
            yield (b'--frame\r\n'
                   b'Content-Type: image/jpeg\r\n\r\n' + frame + b'\r\n')
        time.sleep(0.03)

# --- FLASK API ROUTES ---
@app.route('/video_feed/southbound_cam1')
def video_feed_sb():
    return Response(stream_video("southbound"), mimetype='multipart/x-mixed-replace; boundary=frame')

@app.route('/video_feed/northbound_cam1')
def video_feed_nb():
    return Response(stream_video("northbound"), mimetype='multipart/x-mixed-replace; boundary=frame')

@app.route('/api/system/status')
def get_system_status():
    health = snapshot()
    if camera_manager:
        status = camera_manager.status()
        health['cameras'] = [dict(id=f['notificationId'], name=f['name'],
            state=f['state'] if f['state'] in ('Starting', 'Live', 'Unstable', 'Disconnected') else 'Disabled') for f in status['feeds']]
        health['monitoring'] = dict(message=status['message'], historyError=status['historyError'])
    health["ocr"] = ocr_worker.health() if ocr_worker else {"state": "Disabled", "message": None}
    response = jsonify(health)
    response.headers['Cache-Control'] = 'no-store'
    return response

@app.route('/api/bays')
def get_bays():
    response = jsonify({"bays": operational_bays(), "generated_at": time.time()})
    response.headers['Cache-Control'] = 'no-store'
    return response

@app.route('/api/ocr/debug')
def get_ocr_debug():
    if os.environ.get("TERMINALSIGHT_OCR_DEBUG") != "1":
        return jsonify(message="OCR debugging is disabled"), 404
    authorization = request.headers.get("Authorization", "")
    try:
        if not authorization.startswith("Bearer "):
            raise BadSignature("Missing token")
        identity = export_tokens.loads(authorization[7:], max_age=8 * 60 * 60)
        with closing(sqlite3.connect(DB_FILE)) as conn:
            user = conn.execute("SELECT password_hash FROM admin_users WHERE username = ?", (identity["username"],)).fetchone()
        if not user or not secrets.compare_digest(hashlib.sha256(user[0].encode()).hexdigest(), identity["credential_version"]):
            raise BadSignature("Credentials changed")
    except BadSignature:
        return jsonify(message="Administrator login required"), 401
    return jsonify(bays=occupancy.snapshot(debug=True), ocr=ocr_worker.health() if ocr_worker else {"state": "Disabled"},
                   led=ocr_worker.diagnostics() if ocr_worker else {})

@app.route('/api/status')
def get_status():
    return jsonify({f"Bay_{bay['id']}": bay["status"].upper() for bay in operational_bays()})


def operational_bays():
    if camera_manager:
        return camera_manager.bay_snapshot()
    return [{**bay, 'monitored': False, 'status': 'Unmonitored', 'timeRemaining': None,
             'route': None, 'routeDetails': [], 'sessionId': None, 'wrongVehicleType': False, 'alerts': []}
            for bay in occupancy.snapshot()]


def current_admin():
    """Username of a valid local administrator token, otherwise None."""
    authorization = request.headers.get('Authorization', '')
    try:
        if not authorization.startswith('Bearer '):
            raise BadSignature('Missing token')
        identity = export_tokens.loads(authorization[7:], max_age=8 * 60 * 60)
        with closing(sqlite3.connect(DB_FILE)) as conn:
            user = conn.execute('SELECT password_hash FROM admin_users WHERE username = ?', (identity['username'],)).fetchone()
        if not user or not secrets.compare_digest(hashlib.sha256(user[0].encode()).hexdigest(), identity['credential_version']):
            raise BadSignature('Credentials changed')
        return identity['username']
    except (BadSignature, KeyError, TypeError, sqlite3.Error):
        return None


@app.route('/api/settings/stay-limit', methods=['GET', 'PUT'])
def stay_limit_settings():
    username = current_admin()
    if not username:
        return jsonify(message='Please sign in again to change the maximum stay.'), 401
    low, high = violations.STAY_MINUTES_RANGE
    try:
        if request.method == 'GET':
            return jsonify(maxStayMinutes=violations.load_stay_limits(DB_FILE), minMinutes=low, maxMinutes=high)
        try:
            limits = violations.validate_stay_limits(request.get_json(silent=True))
        except ValueError as error:
            audit('Stay limit change', 'Settings', f'Rejected: {error}', 'Failed', username)
            return jsonify(message=str(error)), 400
        previous = violations.load_stay_limits(DB_FILE)
        violations.save_stay_limits(DB_FILE, limits, username)
    except sqlite3.Error:
        app.logger.exception('Stay limit settings failed')
        if request.method == 'PUT':
            audit('Stay limit change', 'Settings', 'Could not save to local storage.', 'Failed', username)
        return jsonify(message='Unable to read or save the maximum stay. Check local storage.'), 503
    audit('Stay limit change', 'Settings', 'Maximum stay: ' + ', '.join(
        f'{vehicle} {previous[vehicle]} -> {minutes} min' for vehicle, minutes in limits.items()), 'Success', username)
    # Takes effect at once for every display, including vehicles already parked.
    occupancy.set_limits({vehicle: minutes * 60 for vehicle, minutes in limits.items()})
    return jsonify(maxStayMinutes=limits, minMinutes=low, maxMinutes=high)


@app.route('/api/violations')
def list_violation_alerts():
    if not current_admin():
        return jsonify(message='Please sign in again to view violation logs.'), 401
    try:
        filters = violations.parse_filters(request.args)
    except ValueError as error:
        return jsonify(message=str(error)), 400
    try:
        result = violations.list_violations(DB_FILE, filters)
    except sqlite3.Error:
        app.logger.exception('Violation log query failed')
        return jsonify(message='Unable to load violation logs. Please try again.'), 503
    response = jsonify(result)
    response.headers['Cache-Control'] = 'no-store'
    return response


@app.route('/api/activity-logs')
def list_activity_logs():
    """Read-only audit trail, newest first. There is no route that edits or deletes entries."""
    if not current_admin():
        return jsonify(message='Please sign in again to view activity logs.'), 401
    try:
        filters = activity_log.parse_filters(request.args)
    except ValueError as error:
        return jsonify(message=str(error)), 400
    try:
        result = activity_log.list_logs(DB_FILE, filters)
    except sqlite3.Error:
        app.logger.exception('Activity log query failed')
        return jsonify(message='Unable to load activity logs. Please try again.'), 503
    response = jsonify(result)
    response.headers['Cache-Control'] = 'no-store'
    return response


# Browser-only actions the server cannot see by itself. Fixed wording; nothing free-form is stored.
CLIENT_EVENTS = {'violation_export': ('Violation CSV exported', 'Reports')}


@app.route('/api/activity-logs/events', methods=['POST'])
def record_client_event():
    username = current_admin()
    if not username:
        return jsonify(message='Please sign in again.'), 401
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or data.get('event') not in CLIENT_EVENTS:
        return jsonify(message='Unknown event.'), 400
    rows = data.get('rows')
    action, module = CLIENT_EVENTS[data['event']]
    description = f'{rows} rows exported' if type(rows) is int and 0 <= rows <= 1_000_000 else ''
    audit(action, module, description, 'Success', username)
    return jsonify(success=True)


@app.route('/api/session')
def session_status():
    """Lets the browser keep a signed-in admin across page reloads. Not logged (read-only check)."""
    username = current_admin()
    if not username:
        return jsonify(message='Not signed in.'), 401
    response = jsonify(username=username)
    response.headers['Cache-Control'] = 'no-store'
    return response


@app.route('/api/logout', methods=['POST'])
def logout():
    """Record the sign-out. Tokens are stateless, so the browser discards its token itself."""
    username = current_admin()
    if not username:
        return jsonify(message='Not signed in.'), 401
    audit('Logout', 'Authentication', 'Signed out of the admin console.', 'Success', username)
    return jsonify(success=True)


@app.route('/api/detection', methods=['GET', 'POST'])
def detection_settings():
    authorization = request.headers.get('Authorization', '')
    try:
        if not authorization.startswith('Bearer '):
            raise BadSignature('Missing token')
        identity = export_tokens.loads(authorization[7:], max_age=8 * 60 * 60)
        with closing(sqlite3.connect(DB_FILE)) as conn:
            user = conn.execute('SELECT password_hash FROM admin_users WHERE username = ?', (identity['username'],)).fetchone()
        if not user or not secrets.compare_digest(hashlib.sha256(user[0].encode()).hexdigest(), identity['credential_version']):
            raise BadSignature('Credentials changed')
    except (BadSignature, KeyError, TypeError):
        return jsonify(message='Please sign in again to change detection settings.'), 401
    from backend.detection.detection_runtime import runtime
    if request.method == 'GET':
        return jsonify(runtime.status())
    if os.environ.get('TERMINALSIGHT_DISABLE_AI') == '1':
        return jsonify(message='AI is disabled on this server.'), 409
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get('model'), str) or not isinstance(data.get('device'), str):
        return jsonify(message='Choose an algorithm and device.'), 400
    choice = f"model {data['model'][:40]} on device {data['device'][:40]}"
    try:
        result = runtime.switch(data['model'], data['device'])
        audit('Detection settings change', 'Detection', f'Switched to {choice}.', 'Success', identity['username'])
        return jsonify(result)
    except ValueError as error:
        audit('Detection settings change', 'Detection', f'Rejected {choice}: {error}', 'Failed', identity['username'])
        return jsonify(message=str(error)), 400
    except Exception:
        app.logger.exception('Detection model switch failed')
        audit('Detection settings change', 'Detection', f'Could not load {choice}.', 'Failed', identity['username'])
        return jsonify(message=runtime.error or 'Unable to load model; check server logs.', status=runtime.status()), 503

@app.route('/api/export/csv', methods=['GET'])
@app.route('/api/export/occupancy-csv', methods=['GET'])
def export_occupancy_csv():
    """Export vehicle turnaround and occupancy history as a CSV download."""
    authorization = request.headers.get("Authorization", "")
    try:
        if not authorization.startswith("Bearer "):
            raise BadSignature("Missing token")
        identity = export_tokens.loads(authorization[7:], max_age=8 * 60 * 60)
    except BadSignature:
        return jsonify(message="Please sign in again to export logs."), 401

    try:
        with closing(sqlite3.connect(DB_FILE)) as conn:
            user = conn.execute(
                "SELECT password_hash FROM admin_users WHERE username = ?",
                (identity["username"],),
            ).fetchone()
            if not user or not secrets.compare_digest(hashlib.sha256(user[0].encode()).hexdigest(), identity["credential_version"]):
                return jsonify(message="Please sign in again to export logs."), 401
            logs = conn.execute('''
                SELECT o.log_id, o.slot_id, o.vehicle_type_class,
                       o.arrival_timestamp, o.departure_timestamp,
                       o.calculated_duration_minutes, p.slot_number
                FROM Occupancy_Log AS o
                LEFT JOIN Parking_Slot AS p ON p.slot_id = o.slot_id
                ORDER BY o.arrival_timestamp DESC, o.log_id DESC
            ''').fetchall()
    except sqlite3.Error:
        app.logger.exception("Occupancy export failed")
        return jsonify(message="Unable to export occupancy logs. Please try again."), 503

    csv_buffer = io.StringIO(newline="")
    writer = csv.writer(csv_buffer)
    writer.writerow([
        "log_id",
        "slot_id",
        "vehicle_type_class",
        "arrival_timestamp",
        "departure_timestamp",
        "calculated_duration_minutes",
        "slot_number",
    ])
    # Quoting alone does not prevent spreadsheet formula execution.
    def safe_cell(value):
        if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
            return "'" + value
        if isinstance(value, str) and value.startswith(("\t", "\r", "\n")):
            return "'" + value
        return value
    writer.writerows([safe_cell(value) for value in row] for row in logs)
    audit('Occupancy CSV exported', 'Reports', f'{len(logs)} rows exported', 'Success', identity['username'])

    response = Response(csv_buffer.getvalue(), mimetype="text/csv")
    response.headers["Content-Disposition"] = (
        "attachment; filename=occupancy_logs.csv"
    )
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response

# Optional: Consolidated timer endpoint
@app.route('/api/timers')
def get_all_timers():
    return jsonify({f"Bay_{bay['id']}": bay['elapsedSeconds'] for bay in occupancy.snapshot()})

# Legacy single bay routes just in case the UI is explicitly calling them
@app.route('/api/login', methods=['POST', 'OPTIONS'])
def login():
    if request.method == 'OPTIONS':
        return jsonify({'success': True}), 200

    data = request.json
    username = data.get("username")
    password = data.get("password")

    if not username or not password:
        return jsonify({"success": False, "message": "Missing credentials"}), 400

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT password_hash, salt, phone_number FROM admin_users WHERE username = ?", (username,))
    user = cursor.fetchone()
    conn.close()

    # Only the typed username is logged, never the password.
    failed = 'Sign-in rejected: unknown username or wrong password.'
    if not user:
        audit('Login', 'Authentication', failed, 'Failed', str(username))
        return jsonify({"success": False, "message": "Invalid username or password"}), 401

    stored_hash, user_salt, phone_number = user

    # Hash the provided password with the user's specific salt and the global pepper
    attempted_hash = hash_password(password, user_salt)

    if attempted_hash == stored_hash:
        audit('Login', 'Authentication', 'Signed in to the admin console.', 'Success', username)
        return jsonify({
            "success": True,
            "message": "Login successful",
            "export_token": export_tokens.dumps({"username": username, "credential_version": hashlib.sha256(stored_hash.encode()).hexdigest()}),
            "user": {
                "username": username,
                "phone_number": phone_number
            }
        })
    else:
        audit('Login', 'Authentication', failed, 'Failed', username)
        return jsonify({"success": False, "message": "Invalid username or password"}), 401

@app.route('/api/update_account', methods=['POST', 'OPTIONS'])
def update_account():
    if request.method == 'OPTIONS':
        return jsonify({'success': True}), 200

    data = request.json
    current_username = data.get("current_username")
    old_password = data.get("old_password")
    new_username = data.get("new_username")
    new_password = data.get("new_password")

    if not current_username or not old_password:
        return jsonify({"success": False, "message": "Missing credentials"}), 400

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT id, password_hash, salt FROM admin_users WHERE username = ?", (current_username,))
    user = cursor.fetchone()

    if not user:
        conn.close()
        return jsonify({"success": False, "message": "User not found"}), 404

    user_id, stored_hash, user_salt = user
    attempted_hash = hash_password(old_password, user_salt)

    action = 'Password change' if new_password else 'Account update'
    if attempted_hash != stored_hash:
        conn.close()
        audit(action, 'Authentication', 'Rejected: incorrect current password.', 'Failed', current_username)
        return jsonify({"success": False, "message": "Incorrect current password"}), 401

    # Validation logic (Server-side defense)
    if new_password:
        if len(new_password) < 12 or not any(c.islower() for c in new_password) or not any(c.isupper() for c in new_password) or not any(c.isdigit() for c in new_password) or not any(c in "@#$%^&*()_+-=[]{}|;:',.<>/?" for c in new_password):
            conn.close()
            audit(action, 'Authentication', 'Rejected: new password does not meet the policy.', 'Failed', current_username)
            return jsonify({"success": False, "message": "Password does not meet strict criteria"}), 400

    # Update logic
    final_username = new_username if new_username else current_username

    try:
        if new_password:
            # Generate a completely NEW salt when changing password
            new_salt = secrets.token_hex(16)
            new_hash = hash_password(new_password, new_salt)
            cursor.execute("UPDATE admin_users SET username = ?, password_hash = ?, salt = ? WHERE id = ?", (final_username, new_hash, new_salt, user_id))
        else:
            cursor.execute("UPDATE admin_users SET username = ? WHERE id = ?", (final_username, user_id))

        conn.commit()
        conn.close()
        changes = (['password changed'] if new_password else []) + (
            [f'username changed from {current_username} to {final_username}'] if final_username != current_username else [])
        audit(action, 'Authentication', ('Account updated: ' + ', '.join(changes) + '.') if changes else 'Account saved with no changes.',
              'Success', final_username)
        return jsonify({"success": True, "message": "Account updated successfully", "new_username": final_username})
    except sqlite3.IntegrityError:
        conn.close()
        audit(action, 'Authentication', 'Rejected: username already taken.', 'Failed', current_username)
        return jsonify({"success": False, "message": "Username already taken"}), 400

@app.route('/api/request_otp', methods=['POST', 'OPTIONS'])
def request_otp():
    if request.method == 'OPTIONS':
        return jsonify({'success': True}), 200

    data = request.json
    contact = data.get("contact") # Now explicitly expects email

    if not contact:
        return jsonify({"success": False, "message": "Email address required."}), 400

    conn = sqlite3.connect(DB_FILE)
    cursor = conn.cursor()
    cursor.execute("SELECT username, email FROM admin_users WHERE email = ?", (contact,))
    user = cursor.fetchone()
    conn.close()

    # The reset code is never logged. An unknown email is logged without storing the address.
    action = 'Password reset requested'
    if not user:
        audit(action, 'Authentication', 'Rejected: no administrator account uses that email address.', 'Failed')
        return jsonify({"success": False, "message": "No administrator found with that email address."}), 404

    username, email = user
    recovery = "Ask the system administrator to reset the password on the terminal PC."

    if not SMTP_APP_PASSWORD or not SMTP_SENDER_EMAIL:
        audit(action, 'Authentication', 'Failed: reset email is not configured on this terminal.', 'Failed', username)
        return jsonify({"success": False, "message": f"Password reset email is not configured on this terminal. {recovery}"}), 503

    # Generate 6-digit OTP. It is only ever sent by email, never returned to the browser.
    otp = str(secrets.randbelow(900000) + 100000)
    try:
        send_otp_email(email, otp)
    except Exception as error:
        app.logger.warning("Password reset email failed: %s: %s", type(error).__name__, error)
        audit(action, 'Authentication', 'Failed: the reset email could not be sent.', 'Failed', username)
        return jsonify({"success": False, "message": f"Could not send the reset email. Email reset needs an internet connection. {recovery}"}), 503

    # Store the OTP only after the email was accepted, with a 5-minute expiration.
    with otp_lock:
        active_otps[username] = {"otp": otp, "expires": time.time() + OTP_TTL_SECONDS, "attempts": 0}
    audit(action, 'Authentication', 'Reset code sent by email (valid for 5 minutes).', 'Success', username)

    return jsonify({"success": True, "message": f"A 6-digit code was sent to {email}.", "username": username})

@app.route('/api/reset_password', methods=['POST', 'OPTIONS'])
def reset_password():
    if request.method == 'OPTIONS':
        return jsonify({'success': True}), 200

    data = request.json
    username = data.get("username")
    otp = data.get("otp")
    new_password = data.get("new_password")

    if not username or not otp or not new_password:
        return jsonify({"success": False, "message": "Missing required fields."}), 400

    # Check the OTP, validate the password, save it and consume the OTP under one lock, so two
    # requests with the same correct code cannot both reset the password. Wrong guesses are
    # limited, then the code is cancelled; a weak password leaves the code valid for a retry.
    # The log entry is written after the lock is released; it never contains the code or password.
    def rejected(message, reason):
        audit('Password reset', 'Authentication', f'Rejected: {reason}.', 'Failed', str(username))
        return jsonify({"success": False, "message": message}), 400

    with otp_lock:
        otp_data = active_otps.get(username)
        outcome = None
        if otp_data is None:
            outcome = ("No active OTP request found.", 'no active reset code')
        elif time.time() > otp_data["expires"]:
            del active_otps[username]
            outcome = ("OTP has expired.", 'reset code expired')
        elif not secrets.compare_digest(otp_data["otp"].encode(), str(otp).encode()):
            otp_data["attempts"] += 1
            if otp_data["attempts"] >= OTP_MAX_ATTEMPTS:
                del active_otps[username]
                outcome = ("Too many incorrect codes. Request a new code.", 'too many incorrect codes, code cancelled')
            else:
                outcome = ("Invalid OTP code.", 'incorrect reset code')
        # Validate strict password criteria (the code stays valid if this fails)
        elif not isinstance(new_password, str) or not password_meets_policy(new_password):
            outcome = ("Password does not meet strict criteria.", 'new password does not meet the policy')
        else:
            # Reset the password, then consume the OTP; a failed write leaves the code usable.
            new_salt = secrets.token_hex(16)
            new_hash = hash_password(new_password, new_salt)
            with closing(sqlite3.connect(DB_FILE)) as conn, conn:
                conn.execute("UPDATE admin_users SET password_hash = ?, salt = ? WHERE username = ?", (new_hash, new_salt, username))
            del active_otps[username]

    if outcome:
        return rejected(*outcome)
    audit('Password reset', 'Authentication', 'Password reset with an emailed code.', 'Success', username)
    return jsonify({"success": True, "message": "Password has been securely reset!"})

@app.route('/api/bay6/timer')
def get_timer_6():
    return jsonify(seconds=occupancy.snapshot()[5]['elapsedSeconds'])

@app.route('/api/bay1/timer')
def get_timer_1():
    return jsonify(seconds=occupancy.snapshot()[0]['elapsedSeconds'])

def authorize_feed_configuration():
    """Use the existing local administrator token, never a hosted Supabase token."""
    authorization = request.headers.get('Authorization', '')
    try:
        if not authorization.startswith('Bearer '):
            raise BadSignature('Missing token')
        identity = export_tokens.loads(authorization[7:], max_age=8 * 60 * 60)
        with closing(sqlite3.connect(DB_FILE)) as conn:
            user = conn.execute('SELECT password_hash FROM admin_users WHERE username = ?',
                                (identity['username'],)).fetchone()
        if not user or not secrets.compare_digest(hashlib.sha256(user[0].encode()).hexdigest(), identity['credential_version']):
            raise BadSignature('Credentials changed')
    except (BadSignature, KeyError, TypeError, sqlite3.Error):
        return jsonify(message='Please sign in locally to manage camera feed configurations.'), 401
    return None


from backend.cameras.feed_config import create_feed_blueprint

app.config['CAMERA_FEEDS_DATABASE'] = ROOT / 'config' / 'camera-feeds.local.sqlite3'
app.config['CAMERA_SAMPLE_ROOT'] = ROOT / 'public'
app.register_blueprint(create_feed_blueprint(authorize_feed_configuration,
    lambda: app.config['CAMERA_FEEDS_DATABASE'], lambda: app.config['CAMERA_SAMPLE_ROOT']))

from backend.cameras.sample_ai import create_sample_ai_blueprint
app.register_blueprint(create_sample_ai_blueprint(authorize_feed_configuration, ROOT, retired=True))

from backend.cameras.synchronized_preview import create_synchronized_blueprint
app.register_blueprint(create_synchronized_blueprint(authorize_feed_configuration, ROOT, retired=True))

from backend.cameras.integrated_preview import IntegratedPreview, create_integrated_blueprint
from backend.detection.detection_runtime import runtime as sample_preview_runtime
integrated_preview = IntegratedPreview(ROOT, sample_preview_runtime)
app.register_blueprint(create_integrated_blueprint(authorize_feed_configuration, ROOT,
    lambda: app.config['CAMERA_FEEDS_DATABASE'], integrated_preview))

from backend.cameras.operational import CameraManager, create_operational_blueprint
app.register_blueprint(create_operational_blueprint(authorize_feed_configuration, lambda: camera_manager))


# --- ACTIVITY LOG FOR CAMERA CONFIGURATION (blueprints stay unchanged) ---
FEED_ENDPOINT = 'camera_feed_config.feeds'
DISPLAY_ENDPOINT = 'camera_feed_config.legacy_display'
CONTROL_ENDPOINT = 'operational_cameras.control'


def _stored_feed(feed_id):
    """The saved configuration of one feed, read-only; None if unavailable."""
    from pathlib import Path
    path = Path(app.config['CAMERA_FEEDS_DATABASE']).resolve()
    if not path.exists():
        return None
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True, timeout=2)) as conn:
        row = conn.execute('SELECT configuration FROM feeds WHERE id = ?', (feed_id,)).fetchone()
    return json.loads(row[0]) if row else None


@app.before_request
def remember_feed_before_change():
    # Keep the old name/ROI so an edit or delete can be described after it happens.
    if request.endpoint == FEED_ENDPOINT and request.method in ('PATCH', 'DELETE'):
        try:
            g.feed_before = _stored_feed((request.view_args or {}).get('feed_id'))
        except Exception:
            g.feed_before = None


@app.after_request
def log_camera_configuration(response):
    try:
        method, endpoint = request.method, request.endpoint
        tracked = (endpoint == FEED_ENDPOINT and method in ('POST', 'PATCH', 'DELETE')) or \
                  (endpoint == DISPLAY_ENDPOINT and method == 'PATCH') or (endpoint == CONTROL_ENDPOINT and method == 'POST')
        if not tracked or response.status_code == 401:
            return response
        username = current_admin()
        if not username:
            return response
        status = 'Success' if response.status_code < 400 else 'Failed'
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        before = getattr(g, 'feed_before', None) or {}

        def name(value):
            return str(value)[:80] if value else 'unnamed'

        suffix = '' if status == 'Success' else f' (HTTP {response.status_code})'
        if endpoint == FEED_ENDPOINT:
            if method == 'POST':
                audit('Camera feed added', 'Cameras', f"Feed '{name(body.get('name'))}' added{suffix}.", status, username)
            elif method == 'DELETE':
                audit('Camera feed deleted', 'Cameras', f"Feed '{name(before.get('name'))}' deleted{suffix}.", status, username)
            else:
                audit('Camera feed edited', 'Cameras', f"Feed '{name(body.get('name') or before.get('name'))}' edited{suffix}.",
                      status, username)
                if status == 'Success' and before and before.get('roiId') != body.get('roiId'):
                    audit('ROI mapping changed', 'Cameras',
                          f"Feed '{name(body.get('name'))}': ROI {name(before.get('roiId'))} -> {name(body.get('roiId'))}.",
                          'Success', username)
        elif endpoint == DISPLAY_ENDPOINT:
            camera = (request.view_args or {}).get('camera_id')
            audit('Camera display edited', 'Cameras', f'Display card {camera} edited{suffix}.', status, username)
        else:
            camera = str((request.view_args or {}).get('identifier'))[:80]
            audit('Camera feed control', 'Cameras', f"{name(body.get('action'))} requested for camera {camera}{suffix}.",
                  status, username)
    except Exception:
        app.logger.exception('Camera activity logging failed; the request itself is unaffected')
    return response


def main():
    """Initialize the database and workers once, then serve the local API."""
    global ocr_worker, camera_manager
    init_db()
    if os.environ.get("TERMINALSIGHT_DISABLE_AI") != "1":
        from backend.detection.detection_runtime import runtime
        runtime.initialize()
        from backend.state.occupancy_history import OccupancyHistory
        occupancy.history = OccupancyHistory(DB_FILE)
        ocr_worker = OCRWorker(occupancy)
        ocr_worker.start()
        camera_manager = CameraManager(ROOT, app.config['CAMERA_FEEDS_DATABASE'], occupancy, run_ai_background, ocr_worker)
        camera_manager.start()
    print("🚀 TerminalSight API Server Running on http://127.0.0.1:5000")
    try:
        app.run(port=5000, debug=False) # Keep debug=False when using threading!
    finally:
        if camera_manager:
            camera_manager.close()
        integrated_preview.close()
        if ocr_worker:
            ocr_worker.stop()

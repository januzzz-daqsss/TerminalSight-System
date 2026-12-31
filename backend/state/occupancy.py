"""Session identity and the shared monotonic loading clock for all three displays."""
import threading
import time
import uuid
import logging
from backend.ocr.route_recognition import TemporalRoute, load_config
from backend.state import violations
from backend.state.alert_messages import render


class OccupancyState:
    def __init__(self, config=None, loading_seconds=900, departure_confirm_seconds=None, history=None, profiles=None):
        self.history = history
        self.history_error = None
        self.config_error = None
        try:
            self.config = config if config is not None else load_config()
        except (OSError, ValueError, KeyError, TypeError) as error:
            # A broken OCR configuration must never prevent bay/timer operation.
            self.config_error = str(error)
            self.config = {'routes': [], 'unknown_after_seconds': 20, 'evidence_window_seconds': 30,
                           'minimum_ocr_score': 0.65, 'minimum_observations': 3,
                           'minimum_route_score': 0.9, 'ambiguity_margin': 0.1}
        self.loading_seconds = loading_seconds
        # Maximum stay per vehicle type (seconds); replaced from System_Setting at startup and on save.
        self.limits = {vehicle: loading_seconds for vehicle in violations.VEHICLE_TYPES}
        # Bay_N -> {'allowed': vehicle type, 'direction': ...}; empty means no wrong-type checks.
        self.profiles = dict(profiles or {})
        self.departure_confirm_seconds = (self.config.get('departure_confirm_seconds', 5)
                                          if departure_confirm_seconds is None else departure_confirm_seconds)
        self.sessions = {}
        self.lock = threading.RLock()

    def set_limits(self, seconds_by_vehicle):
        """Apply new maximum stays immediately, including to vehicles already parked."""
        with self.lock:
            self.limits.update(seconds_by_vehicle)

    def set_profiles(self, profiles):
        with self.lock:
            self.profiles = dict(profiles)

    def limit_for(self, vehicle_type):
        return self.limits.get(vehicle_type, self.loading_seconds)

    def update(self, bay, detection, now=None):
        now = time.monotonic() if now is None else now
        with self.lock:
            current = self.sessions.get(bay)
            if detection is None:
                if current:
                    current.update(missing=True, ocr_eligible=False, replacement=None)
                    if now - current['last_seen'] >= self.departure_confirm_seconds:
                        self._record('departure', bay, current, current['last_seen'])
                        del self.sessions[bay]
                        return None
                    self._check_violations(bay, current, now)  # A stay limit can pass during brief occlusion.
                return current.copy() if current else None
            # A late reacquisition after a confirmed-length gap starts a new session.
            if current and current.get('missing') and now - current['last_seen'] >= self.departure_confirm_seconds:
                self._record('departure', bay, current, current['last_seen'])
                current = None
            if current and not self._same_vehicle(current, detection):
                candidate = current.get('replacement')
                if candidate is None or not self._same_vehicle(candidate, detection):
                    candidate = {**detection, 'since': now}
                current.update(replacement=candidate, ocr_eligible=False, missing=False)
                self._count_result(current, detection)
                # Do not let transient class/box errors reset the clock or feed another vehicle's OCR.
                if now - candidate['since'] >= self.departure_confirm_seconds:
                    self._record('departure', bay, current, candidate['since'])
                    current = None
                else:
                    self._check_violations(bay, current, now)
                    return current.copy()
            if current is None:
                current = {'id': uuid.uuid4().hex, 'started': now, 'route_state': TemporalRoute(self.config, now),
                           'results_total': 0, 'results_match': 0, 'wrong_type': False, 'alerted': set()}
                self.sessions[bay] = current
                current.update(vehicle_type=detection['vehicle_type'])
                self._record('arrival', bay, current, now)
            current.update(last_seen=now, missing=False, replacement=None, ocr_eligible=True,
                           vehicle_type=detection['vehicle_type'], bbox=detection.get('bbox'))
            self._count_result(current, detection)
            self._check_violations(bay, current, now)
            return current.copy()

    @staticmethod
    def _count_result(session, detection):
        """Count, per visit, how many detection results agreed with the visit's vehicle type."""
        session['results_total'] = session.get('results_total', 0) + 1
        if detection['vehicle_type'] == session['vehicle_type']:
            session['results_match'] = session.get('results_match', 0) + 1

    def _wrong_type_confirmed(self, bay, session, now):
        if session.get('wrong_type'):
            return True  # Once confirmed, it stays for the rest of the visit.
        allowed = self.profiles.get(bay, {}).get('allowed')
        total = session.get('results_total', 0)
        confirmed = (allowed is not None and session['vehicle_type'] != allowed
                     and now - session['started'] >= violations.WRONG_TYPE_CONFIRM_SECONDS
                     and total >= violations.WRONG_TYPE_MIN_RESULTS
                     and session.get('results_match', 0) / total >= violations.WRONG_TYPE_MIN_SHARE)
        session['wrong_type'] = confirmed
        return confirmed

    def _check_violations(self, bay, session, now):
        """Record each violation once per visit. Arrival/departure rules are unchanged."""
        due = {}
        limit = self.limit_for(session['vehicle_type'])
        if int(now - session['started']) > limit:  # Same test as the 'Overstaying' status.
            due['overstay'] = {'limit_minutes': round(limit / 60, 2)}
        if self._wrong_type_confirmed(bay, session, now):
            due['wrong_vehicle_type'] = {'allowed_vehicle_type': self.profiles[bay]['allowed']}
        alerted = session.setdefault('alerted', set())
        for kind, details in due.items():
            if kind in alerted or now < session.get('alert_retry_at', float('-inf')):
                continue
            if self.history is None or self._record(kind, bay, session, now, **details):
                alerted.add(kind)  # Nothing to store without history; never retry.
            else:
                session['alert_retry_at'] = now + violations.ALERT_RETRY_SECONDS

    @staticmethod
    def _same_vehicle(first, second):
        if first['vehicle_type'] != second['vehicle_type']:
            return False
        a, b = first.get('bbox'), second.get('bbox')
        if not a or not b:
            return True
        intersection = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
        union = max(1, (a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1]) - intersection)
        return intersection / union >= 0.1

    def clear(self, bays):
        with self.lock:
            for bay in bays:
                current = self.sessions.pop(bay, None)
                if current:
                    self._record('interrupted', bay, current, time.monotonic())

    def rebase(self, bays, assignments, now=None):
        """A recording cycle starts with a baseline, not arrival/departure evidence.

        Invalidate OCR identities. Leave interrupted history incomplete rather than
        manufacturing departure timestamps at a recording boundary.
        """
        now = time.monotonic() if now is None else now
        with self.lock:
            self.clear(bays)
            history, self.history = self.history, None
            try:
                return {bay: self.update(bay, assignments.get(bay), now=now) for bay in bays}
            finally:
                self.history = history

    def _record(self, event, bay, session, now, **details):
        """Return False only when the history write failed."""
        if self.history:
            try:
                self.history(event, bay, session, now, **details)
                self.history_error = None
            except Exception:
                self.history_error = 'Occupancy history could not be saved. Check local storage.'
                logging.getLogger(__name__).exception('Occupancy history write failed')
                return False
        return True

    def apply_ocr(self, bay, session_id, text, score, now=None, lines=None):
        now = time.monotonic() if now is None else now
        with self.lock:
            current = self.sessions.get(bay)
            if not current or current['id'] != session_id:
                return False  # Discard late results belonging to a departed vehicle.
            current['route_state'].observe(text, score, now, lines=lines)
            return True

    def snapshot(self, now=None, debug=False):
        now = time.monotonic() if now is None else now
        with self.lock:
            result = []
            for number in range(1, 11):
                bay = f'Bay_{number}'
                current = self.sessions.get(bay)
                profile = self.profiles.get(bay) or violations.default_profile(number)
                allowed = profile['allowed'] if bay in self.profiles else None
                row = {'id': number, 'type': profile['direction'], 'allowedVehicleType': allowed,
                       'status': 'Available', 'sessionId': None, 'vehicleType': None, 'timeRemaining': None,
                       'limitSeconds': self.limit_for(allowed), 'wrongVehicleType': False, 'alerts': [],
                       'elapsedSeconds': 0, 'route': None, 'routeDetails': [], 'ocrState': None, 'ocrConfidence': None}
                if current:
                    elapsed = max(0, int(now - current['started']))
                    limit = self.limit_for(current['vehicle_type'])
                    route = current['route_state'].public(now)
                    wrong = bool(current.get('wrong_type'))
                    row.update(status='Overstaying' if elapsed > limit else 'Occupied',
                               sessionId=current['id'], vehicleType=current['vehicle_type'],
                               timeRemaining=limit - elapsed, elapsedSeconds=elapsed, limitSeconds=limit,
                               wrongVehicleType=wrong,
                               route=route['route'], routeDetails=route['route_details'],
                               ocrState=route['ocr_state'], ocrConfidence=route['ocr_confidence'])
                    values = dict(bay=number, vehicle_type=current['vehicle_type'], allowed_type=allowed,
                                  limit_minutes=round(limit / 60, 2))
                    if row['status'] == 'Overstaying':
                        row['alerts'].append({'type': 'overstay', **render('overstay', **values)})
                    if wrong:
                        row['alerts'].append({'type': 'wrong_vehicle_type', **render('wrong_vehicle_type', **values)})
                    if debug:
                        row['ocrDebug'] = current['route_state'].debug.copy()
                result.append(row)
            return result

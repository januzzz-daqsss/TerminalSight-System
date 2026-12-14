"""Append-only Activity_Log (audit trail) in the local SQLite database.

record() never raises: a failed log write must not break the action being logged.
Never pass passwords, reset codes or tokens in a description.
"""
from contextlib import closing
from datetime import datetime, timezone
import logging
import sqlite3

LOGGER = logging.getLogger(__name__)

MODULES = ('Authentication', 'Settings', 'Detection', 'Cameras', 'Reports', 'Violations')
STATUSES = ('Success', 'Failed')
ROLES = ('Administrator', 'System')

LIST_DEFAULT = 500
LIST_MAX = 2000
USER_MAX = 64
TEXT_MAX = 500


def utc_now():
    # Fixed width (milliseconds) so string comparison in date filters is chronological.
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds')


def migrate(conn):
    """Add the table, index and append-only triggers. Safe to repeat; touches no other table."""
    conn.execute('''
        CREATE TABLE IF NOT EXISTS Activity_Log (
            log_id INTEGER PRIMARY KEY AUTOINCREMENT,
            user TEXT NOT NULL,
            user_role TEXT NOT NULL,
            action TEXT NOT NULL,
            module TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL,
            created_at TEXT NOT NULL
        )
    ''')
    conn.execute('CREATE INDEX IF NOT EXISTS idx_activity_log_created ON Activity_Log (created_at)')
    conn.execute('''
        CREATE TRIGGER IF NOT EXISTS activity_log_no_update BEFORE UPDATE ON Activity_Log
        BEGIN SELECT RAISE(ABORT, 'Activity_Log is append-only'); END
    ''')
    conn.execute('''
        CREATE TRIGGER IF NOT EXISTS activity_log_no_delete BEFORE DELETE ON Activity_Log
        BEGIN SELECT RAISE(ABORT, 'Activity_Log is append-only'); END
    ''')


def _text(value, limit):
    return ('' if value is None else str(value))[:limit]


def record(database, action, module, description='', status='Success', user=None, timeout=2):
    """Append one entry. user=None means an automatic system event. Returns True if written."""
    try:
        if user is None:
            actor, role = 'system', 'System'
        else:
            actor, role = _text(user, USER_MAX) or 'unknown', 'Administrator'
        with closing(sqlite3.connect(database, timeout=timeout)) as conn, conn:
            conn.execute('INSERT INTO Activity_Log (user, user_role, action, module, description, status, created_at) '
                         'VALUES (?, ?, ?, ?, ?, ?, ?)',
                         (actor, role, _text(action, 100), _text(module, 40), _text(description, TEXT_MAX),
                          status if status in STATUSES else 'Failed', utc_now()))
        return True
    except Exception as error:  # noqa: BLE001 - logging must never break the caller
        LOGGER.warning('Activity log write failed (%s): %s', type(error).__name__, action)
        return False


def _bound(value, name):
    """Parse an ISO-8601 date/time with a time zone into the stored UTC format."""
    try:
        parsed = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
    except ValueError:
        raise ValueError(f'{name} must be an ISO-8601 date and time with a time zone.') from None
    if parsed.tzinfo is None:
        raise ValueError(f'{name} must include a time zone.')
    return parsed.astimezone(timezone.utc).isoformat(timespec='milliseconds')


def parse_filters(args):
    """Validate /api/activity-logs query parameters; raise ValueError on bad input."""
    filters = {}
    for name, choices in (('module', MODULES), ('status', STATUSES)):
        value = args.get(name)
        if value not in (None, ''):
            if value not in choices:
                raise ValueError(f'Unknown {name}: choose one of {", ".join(choices)}.')
            filters[name] = value
    for name in ('action', 'search'):
        value = args.get(name)
        if value not in (None, ''):
            if len(value) > 100:
                raise ValueError(f'{name} is too long.')
            filters[name] = value
    for name in ('from', 'to'):
        value = args.get(name)
        if value not in (None, ''):
            filters[name] = _bound(value, name)
    if 'from' in filters and 'to' in filters and filters['from'] > filters['to']:
        raise ValueError('from must be before to.')
    after = args.get('after_id')
    if after not in (None, ''):
        # Used by the notification bell: only entries newer than the last one it has seen.
        if not str(after).isdigit():
            raise ValueError('after_id must be a whole number.')
        filters['after_id'] = int(after)
    raw = args.get('limit')
    if raw in (None, ''):
        filters['limit'] = LIST_DEFAULT
    else:
        if not str(raw).isdigit() or not 1 <= int(raw) <= LIST_MAX:
            raise ValueError(f'limit must be a whole number from 1 to {LIST_MAX}.')
        filters['limit'] = int(raw)
    return filters


def list_logs(database, filters):
    """Newest first. search matches user, action, module and description (case-insensitive)."""
    limit = filters.get('limit', LIST_DEFAULT)
    search = filters.get('search')
    pattern = None
    if search:
        pattern = '%' + search.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_') + '%'
    with closing(sqlite3.connect(database, timeout=2)) as conn:
        rows = conn.execute('''
            SELECT log_id, user, user_role, action, module, description, status, created_at
            FROM Activity_Log
            WHERE (:module IS NULL OR module = :module)
              AND (:status IS NULL OR status = :status)
              AND (:action IS NULL OR action = :action)
              AND (:after_id IS NULL OR log_id > :after_id)
              AND (:start IS NULL OR created_at >= :start)
              AND (:end IS NULL OR created_at <= :end)
              AND (:pattern IS NULL OR user LIKE :pattern ESCAPE '\\' OR action LIKE :pattern ESCAPE '\\'
                   OR module LIKE :pattern ESCAPE '\\' OR description LIKE :pattern ESCAPE '\\')
            ORDER BY created_at DESC, log_id DESC
            LIMIT :limit
        ''', {'module': filters.get('module'), 'status': filters.get('status'), 'action': filters.get('action'),
              'after_id': filters.get('after_id'),
              'start': filters.get('from'), 'end': filters.get('to'), 'pattern': pattern, 'limit': limit + 1}).fetchall()
        actions = [row[0] for row in conn.execute('SELECT DISTINCT action FROM Activity_Log ORDER BY action')]
    logs = [dict(logId=r[0], user=r[1], userRole=r[2], action=r[3], module=r[4], description=r[5], status=r[6],
                 createdAt=r[7]) for r in rows[:limit]]
    return {'logs': logs, 'truncated': len(rows) > limit, 'actions': actions}

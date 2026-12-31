// Local-only API for the append-only Activity_Log (audit trail). Read-only from the browser,
// except the fixed "violation_export" event, which the server cannot observe by itself.

export const ACTIVITY_MODULES = ['Authentication', 'Settings', 'Detection', 'Cameras', 'Reports', 'Violations'] as const;
export type ActivityModule = typeof ACTIVITY_MODULES[number];
export type ActivityStatus = 'Success' | 'Failed';

export interface ActivityRecord {
    logId: number;
    user: string;
    userRole: 'Administrator' | 'System';
    action: string;
    module: ActivityModule;
    description: string;
    status: ActivityStatus;
    createdAt: string;
}

export interface ActivityFilters {
    search?: string;
    module?: ActivityModule;
    action?: string;
    status?: ActivityStatus;
    /** Local calendar dates (YYYY-MM-DD) from date inputs; converted to UTC instants below. */
    fromDate?: string;
    toDate?: string;
    /** Only entries with a larger logId (used by the notification bell). */
    afterId?: number;
    limit?: number;
}

/** Query string for GET /api/activity-logs. Dates cover whole local days. */
export function activityQuery(filters: ActivityFilters): string {
    const params = new URLSearchParams();
    if (filters.search?.trim()) params.set('search', filters.search.trim());
    if (filters.module) params.set('module', filters.module);
    if (filters.action) params.set('action', filters.action);
    if (filters.status) params.set('status', filters.status);
    const day = (value: string, end: boolean) => {
        const date = new Date(`${value}T${end ? '23:59:59.999' : '00:00:00.000'}`);
        return Number.isNaN(date.getTime()) ? null : date.toISOString();
    };
    if (filters.fromDate) { const v = day(filters.fromDate, false); if (v) params.set('from', v); }
    if (filters.toDate) { const v = day(filters.toDate, true); if (v) params.set('to', v); }
    if (filters.afterId != null && Number.isInteger(filters.afterId) && filters.afterId >= 0) params.set('after_id', String(filters.afterId));
    if (filters.limit != null) params.set('limit', String(filters.limit));
    const query = params.toString();
    return query ? `?${query}` : '';
}

async function call<T>(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
    const token = sessionStorage.getItem('terminalsight-export-token');
    if (!token) throw new Error('Please sign in locally on the terminal PC.');
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = setTimeout(abort, 10000);
    try {
        const response = await fetch(path, {
            ...init, signal: controller.signal, cache: 'no-store', credentials: 'omit',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : 'The local backend did not respond correctly.');
        return data as T;
    } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name !== 'TypeError' && error.name !== 'AbortError')) throw error;
        throw new Error('The local backend is not reachable.');
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
    }
}

export async function fetchActivityLogs(filters: ActivityFilters, signal?: AbortSignal) {
    return call<{ logs: ActivityRecord[]; truncated: boolean; actions: string[] }>(`/api/activity-logs${activityQuery(filters)}`, {}, signal);
}

/** Best effort: a missing log entry must never block the export itself. */
export function logViolationExport(rows: number): void {
    call('/api/activity-logs/events', { method: 'POST', body: JSON.stringify({ event: 'violation_export', rows }) }).catch(() => undefined);
}

/** Best effort: record the sign-out before the token is discarded; never blocks logout. */
export function logLogout(): Promise<void> {
    return call('/api/logout', { method: 'POST' }).then(() => undefined, () => undefined);
}

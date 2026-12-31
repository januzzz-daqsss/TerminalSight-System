import type { Bay, ViolationType } from '../types';
import type { ActivityRecord } from '../activity/api';

export type Priority = 'high' | 'medium' | 'low';
export type Target = { kind: 'bay' | 'camera'; id: number } | { kind: 'system' } | { kind: 'activity' };
export interface Notice {
    id: string;
    key: string;
    title: string;
    message: string;
    priority: Priority;
    target?: Target;
    createdAt: number;
    read: boolean;
}
export interface CloudStatus {
    configured: boolean;
    connection: 'Online' | 'Offline' | 'Not configured';
    state: 'Synced' | 'Syncing' | 'Pending' | 'Offline' | 'Sync Error' | 'Not configured';
    last_successful_sync: string | null;
    pending_records: number | null;
    last_result: string;
    completed_records: number;
    completion_id: string | null;
}
export interface CameraHealth {
    id: number;
    name: string;
    state: 'Disabled' | 'Starting' | 'Live' | 'Unstable' | 'Disconnected';
}
export interface SystemStatus {
    local: 'Online' | 'Offline' | 'Checking';
    cameras: CameraHealth[];
    ocr?: { state: 'Starting' | 'Ready' | 'Failed' | 'Disabled'; message: string | null };
    cloud: CloudStatus;
}
export const initialSystem: SystemStatus = {
    local: 'Checking', cameras: [], cloud: {
        configured: false, connection: 'Not configured', state: 'Not configured',
        last_successful_sync: null, pending_records: null,
        last_result: 'Waiting for local backend status.', completed_records: 0, completion_id: null,
    },
};
export type NoticeInput = Omit<Notice, 'id' | 'createdAt' | 'read'>;

/** At most this many banners show at once; a newer one pushes the oldest out. */
export const BANNER_LIMIT = 3;
/** Length of the exit animation; a leaving banner is removed after it. */
export const BANNER_EXIT_MS = 200;
/** Notices arriving closer together than this count as one burst (one bell wiggle). */
export const BELL_BURST_MS = 1500;

/** A banner on screen. `leaving` banners play their exit animation, then are removed. */
export interface BannerEntry { notice: Notice; leaving: boolean }

/** Adds a banner on top (newest first). Past the limit, the oldest showing banners start leaving. */
export function addBanner(stack: BannerEntry[], notice: Notice, limit = BANNER_LIMIT): BannerEntry[] {
    const next = [{ notice, leaving: false }, ...stack];
    const pushedOut = new Set(next.filter(entry => !entry.leaving).slice(limit).map(entry => entry.notice.id));
    return pushedOut.size ? next.map(entry => pushedOut.has(entry.notice.id) ? { ...entry, leaving: true } : entry) : next;
}
/** Starts the exit of every showing banner that matches. Returns the same array when nothing changes. */
export function leaveBanners(stack: BannerEntry[], match: (notice: Notice) => boolean): BannerEntry[] {
    let changed = false;
    const next = stack.map(entry => {
        if (entry.leaving || !match(entry.notice)) return entry;
        changed = true;
        return { ...entry, leaving: true };
    });
    return changed ? next : stack;
}
export function removeBanner(stack: BannerEntry[], id: string): BannerEntry[] {
    return stack.filter(entry => entry.notice.id !== id);
}
/** True when a notice arriving at `now` starts a new burst (the previous arrival was long enough ago). */
export function startsBurst(lastArrival: number | null, now: number, gap = BELL_BURST_MS): boolean {
    return lastArrival === null || now - lastArrival >= gap;
}

/** One banner per active issue. Resolving an issue rearms its stable key. */
export class EventGate {
    active = new Set<string>();
    accept(key: string) {
        if (this.active.has(key)) return false;
        this.active.add(key);
        return true;
    }
    resolve(key: string) { return this.active.delete(key); }
}

/** Bay alert kinds; the notice key is `${type}:bay:${id}:${sessionId}` (overstay keeps its old prefix). */
export const BAY_ALERT_TYPES: ViolationType[] = ['overstay', 'wrong_vehicle_type'];
export const bayAlertPrefix = (type: ViolationType, bayId: number) => `${type}:bay:${bayId}`;

/** One high-priority notice per active backend alert on a monitored bay. Wording comes from the backend. */
export function bayAlertNotices(bay: Bay): NoticeInput[] {
    if (bay.monitored === false || bay.status === 'Unmonitored') return [];
    return (bay.alerts ?? [])
        .filter(alert => BAY_ALERT_TYPES.includes(alert.type) && alert.title && alert.message)
        .map(alert => ({
            key: `${bayAlertPrefix(alert.type, bay.id)}:${bay.sessionId || 'legacy'}`,
            title: alert.title, message: alert.message, priority: 'high' as const, target: { kind: 'bay' as const, id: bay.id },
        }));
}

/**
 * In-app notification for an important Activity_Log entry, or null for routine entries.
 * New violations and camera outages are NOT mapped here: they already raise live high-priority
 * notices from /api/bays and /api/system/status, so mapping them again would duplicate them.
 */
export function activityNotice(record: ActivityRecord): NoticeInput | null {
    const ok = record.status === 'Success';
    const note = (title: string, priority: Priority, message = record.description): NoticeInput =>
        ({ key: `activity:${record.logId}`, title, message: message || title, priority, target: { kind: 'activity' } });
    switch (record.action) {
        case 'Login':
            return ok ? null : note('Failed Login Attempt', 'high', `Sign-in rejected for username "${record.user}". Check Activity Logs if this was not you.`);
        case 'Password change':
            return note(ok ? 'Password Changed' : 'Password Change Failed', ok ? 'medium' : 'low');
        case 'Password reset':
            return note(ok ? 'Password Reset' : 'Password Reset Attempt Failed', 'medium');
        case 'Stay limit change':
            return ok ? note('Stay Limit Changed', 'medium') : null;
        case 'Detection settings change':
            return ok ? note('Detection Settings Changed', 'low') : null;
        case 'Camera feed added': case 'Camera feed edited': case 'Camera feed deleted': case 'ROI mapping changed':
            return ok ? note(record.action.replace(/\b\w/g, c => c.toUpperCase()).replace('Roi', 'ROI'), 'low') : null;
        default:
            return null;
    }
}

export function cloudEvents(previous: CloudStatus | null, next: CloudStatus): NoticeInput[] {
    if (!next.configured) return [];
    const events: NoticeInput[] = [];
    const add = (key: string, title: string, message: string, priority: Priority) =>
        events.push({ key, title, message, priority, target: { kind: 'system' } });
    if (next.connection === 'Offline' && previous?.connection !== 'Offline')
        add('cloud:offline', 'Cloud Connection Lost', 'TerminalSight is operating locally. New records will synchronize when connectivity is restored.', 'high');
    if (next.connection === 'Online' && previous?.connection === 'Offline')
        add('cloud:restored', 'Cloud Connection Restored', next.pending_records ? `${next.pending_records} locally stored records are awaiting synchronization.` : 'Cloud connection is available again.', 'medium');
    if (next.state === 'Sync Error' && previous?.state !== 'Sync Error')
        add('cloud:error', 'Cloud Sync Failed', next.last_result, 'high');
    if (previous?.state === 'Sync Error' && next.state !== 'Sync Error' && next.connection === 'Online')
        add('cloud:error-resolved', 'Cloud Sync Issue Resolved', 'The sync service has recovered from its previous error.', 'medium');
    if (next.state === 'Syncing' && previous?.state !== 'Syncing')
        add('cloud:syncing', 'Cloud Sync Started', `Synchronizing ${next.pending_records ?? 'pending'} locally stored records.`, 'medium');
    if (next.state === 'Synced' && next.completion_id && next.completion_id !== previous?.completion_id)
        add(`cloud:complete:${next.completion_id}`, 'Cloud Sync Complete', `${next.completed_records} records successfully synchronized.`, 'low');
    return events;
}

// Local-only API for the maximum stay setting and Violation_Alert records.
// Alert wording is NOT defined here: titles/messages come from backend/state/alert_messages.py.
import type { VehicleClass, ViolationType } from '../types';

export type StayLimits = Record<VehicleClass, number>;
export type AlertStatus = 'Active' | 'Resolved' | 'Interrupted';
export const STAY_MINUTES = { min: 1, max: 120, default: 15 } as const;

export interface ViolationRecord {
    alertId: number;
    logId: number;
    violationType: ViolationType;
    title: string;
    message: string;
    timestamp: string;
    slotId: string;
    bay: number | null;
    direction: 'Northbound' | 'Southbound' | null;
    vehicleType: VehicleClass;
    allowedVehicleType: VehicleClass | null;
    limitMinutes: number | null;
    arrival: string;
    departure: string | null;
    overstaySeconds: number | null;
    status: AlertStatus;
    resolvedAt: string | null;
    audioWarningTriggered: boolean;
}

export interface ViolationFilters {
    type?: ViolationType;
    direction?: 'Northbound' | 'Southbound';
    vehicle_type?: VehicleClass;
    status?: AlertStatus;
}

export class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

async function request<T>(path: string, init: RequestInit = {}, signal?: AbortSignal): Promise<T> {
    const token = sessionStorage.getItem('terminalsight-export-token');
    if (!token) throw new ApiError('Please sign in locally on the terminal PC.', 401);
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
        if (!response.ok) throw new ApiError(typeof data.message === 'string' ? data.message : 'The local backend did not respond correctly.', response.status);
        return data as T;
    } catch (error) {
        if (error instanceof ApiError || signal?.aborted) throw error;
        throw new ApiError('The local backend is not reachable.', 0);
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
    }
}

export function validStayMinutes(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= STAY_MINUTES.min && value <= STAY_MINUTES.max;
}

export async function fetchStayLimits(signal?: AbortSignal): Promise<StayLimits> {
    return (await request<{ maxStayMinutes: StayLimits }>('/api/settings/stay-limit', {}, signal)).maxStayMinutes;
}

export async function saveStayLimits(limits: StayLimits): Promise<StayLimits> {
    const body = { maxStayMinutes: { Bus: limits.Bus, 'UV Express': limits['UV Express'] } };
    return (await request<{ maxStayMinutes: StayLimits }>('/api/settings/stay-limit', { method: 'PUT', body: JSON.stringify(body) })).maxStayMinutes;
}

export function violationQuery(filters: ViolationFilters): string {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    const query = params.toString();
    return query ? `?${query}` : '';
}

export async function fetchViolations(filters: ViolationFilters, signal?: AbortSignal) {
    return request<{ violations: ViolationRecord[]; truncated: boolean }>(`/api/violations${violationQuery(filters)}`, {}, signal);
}

export const VIOLATION_LABELS: Record<ViolationType, string> = {
    overstay: 'Overstay',
    wrong_vehicle_type: 'Wrong vehicle type',
};

/** "+07:12 mins", matching the previous table format. */
export function formatOverstay(seconds: number | null): string {
    if (seconds == null) return '—';
    const value = Math.max(0, Math.round(seconds));
    return `+${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')} mins`;
}

export function formatTimestamp(iso: string | null): string {
    if (!iso) return '—';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Quote every cell and neutralize spreadsheet formulas, like the occupancy CSV export. */
export function csvCell(value: unknown): string {
    let text = value == null ? '' : String(value);
    if (/^\s*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
}

export function violationsCsv(rows: ViolationRecord[]): string {
    const header = ['alert_id', 'log_id', 'violation_timestamp', 'bay', 'direction', 'vehicle_type', 'violation_type',
        'limit_minutes', 'overstay_seconds', 'allowed_vehicle_type', 'resolved_status', 'resolved_timestamp',
        'audio_warning_triggered', 'message'];
    const lines = rows.map(row => [row.alertId, row.logId, row.timestamp, row.bay, row.direction, row.vehicleType,
        row.violationType, row.limitMinutes, row.overstaySeconds, row.allowedVehicleType, row.status, row.resolvedAt,
        row.audioWarningTriggered ? 1 : 0, row.message].map(csvCell).join(','));
    return [header.join(','), ...lines].join('\n');
}

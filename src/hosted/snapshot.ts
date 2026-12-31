// Hosted (demo) build only: recorded data exported by scripts/export_hosted_snapshot.py.
// Loaded lazily, so local builds never fetch it. Read-only; nothing here calls Flask.
import type { VehicleClass, ViolationType } from '../types';
import { csvCell, type AlertStatus, type ViolationRecord } from '../violations/api';

export interface OccupancyRecord {
    logId: number;
    slotId: string;
    bay: number | null;
    vehicleType: VehicleClass;
    arrival: string;
    departure: string | null;
    durationMinutes: number | null;
}

interface MinutesStats { average: number | null; median: number | null }

export interface HostedSnapshot {
    schemaVersion: number;
    takenAt: string;
    timeZone: string;
    source: string;
    stayLimitsMinutes: Record<VehicleClass, number>;
    bays: { slotId: string; bay: number; allowedVehicleType: VehicleClass; direction: 'Northbound' | 'Southbound' }[];
    summary: {
        firstArrival: string | null;
        lastArrival: string | null;
        totalVisits: number;
        completedVisits: number;
        openVisits: number;
        durationMinutes: MinutesStats;
        byVehicle: Record<VehicleClass, { visits: number; completedVisits: number; durationMinutes: MinutesStats; completedOverLimit: number }>;
        visitsByBay: { bay: number | string; visits: number }[];
        hourly: { hour: number; arrivals: number; avgBusMinutes: number | null; avgUvMinutes: number | null }[];
        violations: { total: number; byType: Record<ViolationType, number>; byStatus: Record<AlertStatus, number> };
    };
    occupancy: OccupancyRecord[];
    violations: ViolationRecord[];
}

export const loadHostedSnapshot = (): Promise<HostedSnapshot> =>
    import('./hosted-snapshot.json').then(module => module.default as unknown as HostedSnapshot);

export function snapshotDate(snapshot: Pick<HostedSnapshot, 'takenAt'>): string {
    const date = new Date(snapshot.takenAt);
    if (Number.isNaN(date.getTime())) return snapshot.takenAt;
    return date.toLocaleString('en-US', { timeZone: 'Asia/Manila', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' (PHT)';
}

export const snapshotLabel = (snapshot: Pick<HostedSnapshot, 'takenAt'>) =>
    `Recorded data from the terminal system, snapshot taken ${snapshotDate(snapshot)}`;

/** Same columns and formula escaping as the local /api/export/occupancy-csv download. */
export function occupancyCsv(rows: OccupancyRecord[]): string {
    const header = ['log_id', 'slot_id', 'vehicle_type_class', 'arrival_timestamp', 'departure_timestamp',
        'calculated_duration_minutes', 'slot_number'];
    const lines = rows.map(row => [row.logId, row.slotId, row.vehicleType, row.arrival, row.departure,
        row.durationMinutes, row.bay].map(csvCell).join(','));
    return [header.join(','), ...lines].join('\n');
}

export function downloadCsv(content: string, filename: string): void {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    try {
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
    } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
}

export const snapshotFileDate = (snapshot: Pick<HostedSnapshot, 'takenAt'>) => snapshot.takenAt.slice(0, 10);

export function formatMinutes(value: number | null): string {
    if (value == null) return '—';
    if (value < 1) return `${Math.round(value * 60)}s`;
    return `${Math.floor(value)}m ${Math.round((value % 1) * 60)}s`;
}

export const hourLabel = (hour: number) => `${hour % 12 || 12}:00 ${hour < 12 ? 'AM' : 'PM'}`;

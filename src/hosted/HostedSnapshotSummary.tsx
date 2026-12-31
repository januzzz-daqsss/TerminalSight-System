// Hosted (demo) build only: dashboard summary of the recorded-data snapshot.
import { useEffect, useState } from 'react';
import { Database, Download } from 'lucide-react';
import { downloadCsv, formatMinutes, loadHostedSnapshot, occupancyCsv, snapshotFileDate, snapshotLabel, type HostedSnapshot } from './snapshot';

export function HostedSnapshotSummary({ initial }: { initial?: HostedSnapshot }) {
    const [snapshot, setSnapshot] = useState<HostedSnapshot | null>(initial ?? null);
    useEffect(() => {
        if (!initial) loadHostedSnapshot().then(setSnapshot, () => undefined);
    }, [initial]);
    if (!snapshot) return null;
    const { summary } = snapshot;
    const figures = [
        ['Recorded visits', summary.totalVisits],
        ['With departure', summary.completedVisits],
        ['Median stay', formatMinutes(summary.durationMinutes.median)],
        ['Bus / UV Express visits', `${summary.byVehicle.Bus.visits} / ${summary.byVehicle['UV Express'].visits}`],
        ['Violation alerts', summary.violations.total],
    ] as const;
    return (
        <section aria-label="Recorded data summary" className="rounded-xl border border-sky-200 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-100 bg-sky-50 px-5 py-3">
                <p className="flex items-center gap-2 text-sm font-semibold text-sky-900"><Database size={15} /> {snapshotLabel(snapshot)}</p>
                <button type="button" onClick={() => downloadCsv(occupancyCsv(snapshot.occupancy), `TerminalSight_RecordedOccupancy_${snapshotFileDate(snapshot)}.csv`)}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700">
                    <Download size={14} /> Occupancy CSV
                </button>
            </div>
            <dl className="flex flex-wrap gap-px bg-slate-100">
                {figures.map(([label, value]) => (
                    <div key={label} className="min-w-36 flex-1 bg-white px-4 py-3 sm:px-5">
                        <dt className="text-xs font-semibold text-slate-500">{label}</dt>
                        <dd className="text-xl font-extrabold text-slate-800">{value}</dd>
                    </div>
                ))}
            </dl>
        </section>
    );
}

// Hosted (demo) build only: analytics from the recorded-data snapshot, read-only.
import { useEffect, useState } from 'react';
import { Activity, Clock, Database, Download, ShieldAlert } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';
import { PrintableChart, usePrinting } from '../components/ui/PrintableChart';
import { violationsCsv } from '../violations/api';
import { ScrollX, STICKY_FIRST } from '../components/ui/ScrollX';
import { AXIS_TICK, CHART_MIN_WIDTH, PRINT_AXIS_TICK, shortHourLabel } from '../components/ui/chartAxis';
import {
    downloadCsv, formatMinutes, hourLabel, loadHostedSnapshot, occupancyCsv, snapshotDate, snapshotFileDate,
    snapshotLabel, type HostedSnapshot,
} from './snapshot';

export function SnapshotNotice({ snapshot }: { snapshot: HostedSnapshot }) {
    const { firstArrival, lastArrival } = snapshot.summary;
    const period = firstArrival && lastArrival
        ? `${snapshotDate({ takenAt: firstArrival })} to ${snapshotDate({ takenAt: lastArrival })}`
        : 'no visits recorded';
    return (
        <div role="note" className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
            <p className="flex items-center gap-2 font-semibold"><Database size={15} /> {snapshotLabel(snapshot)}</p>
            <p>Read-only copy of saved records (arrivals {period}). It does not update live. Visits without a departure
                time were still open or were interrupted when recording stopped.</p>
        </div>
    );
}

export function HostedAnalyticsView({ initial }: { initial?: HostedSnapshot }) {
    const [snapshot, setSnapshot] = useState<HostedSnapshot | null>(initial ?? null);
    const [error, setError] = useState('');
    const printing = usePrinting();
    useEffect(() => {
        if (initial) return;
        loadHostedSnapshot().then(setSnapshot, () => setError('The recorded-data snapshot could not be loaded.'));
    }, [initial]);

    if (error) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>;
    if (!snapshot) return <p className="text-sm text-slate-500">Loading recorded data...</p>;

    const { summary, stayLimitsMinutes } = snapshot;
    const bus = summary.byVehicle.Bus;
    const uv = summary.byVehicle['UV Express'];
    const hourly = summary.hourly.map(row => ({ ...row, time: hourLabel(row.hour) }));
    const fileDate = snapshotFileDate(snapshot);

    const cards = [
        { icon: <Activity size={18} />, label: 'Recorded visits', value: String(summary.totalVisits),
          detail: `${summary.completedVisits} with departure · ${summary.openVisits} without` },
        { icon: <Clock size={18} />, label: 'Stay duration (completed visits)', value: formatMinutes(summary.durationMinutes.average),
          detail: `Median ${formatMinutes(summary.durationMinutes.median)} · Bus avg ${formatMinutes(bus.durationMinutes.average)} · UV avg ${formatMinutes(uv.durationMinutes.average)}` },
        { icon: <ShieldAlert size={18} />, label: 'Violation alerts', value: String(summary.violations.total),
          detail: `Overstay ${summary.violations.byType.overstay} · Wrong vehicle type ${summary.violations.byType.wrong_vehicle_type}` },
    ];

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-slate-800 font-bold text-lg">Analytics · Recorded Data</h2>
                <p className="text-slate-500 text-sm">Occupancy and violations saved by the terminal system</p>
            </div>
            <SnapshotNotice snapshot={snapshot} />

            <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => downloadCsv(occupancyCsv(snapshot.occupancy), `TerminalSight_RecordedOccupancy_${fileDate}.csv`)}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-4 py-2 max-sm:min-h-11 text-sm font-semibold text-white hover:bg-slate-700">
                    <Download size={16} /> Download Occupancy Logs (CSV, {snapshot.occupancy.length} rows)
                </button>
                <button type="button" onClick={() => downloadCsv(violationsCsv(snapshot.violations), `TerminalSight_RecordedViolations_${fileDate}.csv`)}
                    className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 max-sm:min-h-11 text-sm font-semibold text-emerald-700 hover:bg-emerald-100">
                    <Download size={16} /> Download Violations (CSV, {snapshot.violations.length} rows)
                </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-5">
                {cards.map(card => (
                    <div key={card.label} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col gap-2">
                        <div className="flex items-center gap-2 text-emerald-600">{card.icon}
                            <span className="text-sm font-semibold text-slate-600">{card.label}</span></div>
                        <span className="text-3xl font-extrabold text-slate-800">{card.value}</span>
                        <span className="text-xs text-slate-500 border-t border-slate-100 pt-2">{card.detail}</span>
                    </div>
                ))}
            </div>

            {/* Each chart needs about 640 px, so they sit side by side only from 1536 px (and in print, as before). */}
            <div className="grid grid-cols-1 gap-3 sm:gap-5 2xl:grid-cols-2 print:grid-cols-2">
                <div className="min-w-0 bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
                    <h3 className="text-sm font-bold text-slate-800 mb-4">Arrivals by Hour of Day (PHT)</h3>
                    <ScrollX label="Arrivals by Hour of Day chart"><div className={`h-64 ${CHART_MIN_WIDTH}`}><PrintableChart printing={printing} height={256}>
                        <BarChart data={hourly} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                            <XAxis dataKey="time" tick={printing ? PRINT_AXIS_TICK : AXIS_TICK} interval={2} tickFormatter={shortHourLabel} />
                            <YAxis allowDecimals={false} tick={printing ? PRINT_AXIS_TICK : AXIS_TICK} />
                            <Tooltip />
                            <Bar dataKey="arrivals" name="Arrivals" fill="#6366f1" radius={[4, 4, 0, 0]} isAnimationActive={!printing} />
                        </BarChart>
                    </PrintableChart></div></ScrollX>
                </div>
                <div className="min-w-0 bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                        <h3 className="text-sm font-bold text-slate-800">Avg Stay by Hour (minutes)</h3>
                        <span className="text-[10px] max-sm:text-xs font-semibold text-red-500 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                            Limits: Bus {stayLimitsMinutes.Bus}m · UV {stayLimitsMinutes['UV Express']}m</span>
                    </div>
                    <ScrollX label="Average stay by hour chart"><div className={`h-64 ${CHART_MIN_WIDTH}`}><PrintableChart printing={printing} height={256}>
                        <LineChart data={hourly} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                            <XAxis dataKey="time" tick={printing ? PRINT_AXIS_TICK : AXIS_TICK} interval={2} tickFormatter={shortHourLabel} />
                            <YAxis tick={printing ? PRINT_AXIS_TICK : AXIS_TICK} />
                            <Tooltip />
                            <Legend iconType="circle" wrapperStyle={{ fontSize: '11px' }} />
                            <Line type="monotone" name="Bus" dataKey="avgBusMinutes" stroke="#f59e0b" strokeWidth={2} connectNulls isAnimationActive={!printing} />
                            <Line type="monotone" name="UV Express" dataKey="avgUvMinutes" stroke="#10b981" strokeWidth={2} connectNulls isAnimationActive={!printing} />
                        </LineChart>
                    </PrintableChart></div></ScrollX>
                </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
                <h3 className="px-5 py-4 border-b border-slate-200 text-sm font-bold text-slate-800">Visits by Bay and Vehicle Type</h3>
                <ScrollX label="Visits by bay and vehicle type table"><table className="w-full whitespace-nowrap text-left text-sm">
                    <thead><tr className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                        <th className={`${STICKY_FIRST} bg-slate-50 px-5 py-3`}>Bay</th><th className="px-5 py-3">Direction</th>
                        <th className="px-5 py-3">Allowed vehicle</th><th className="px-5 py-3">Recorded visits</th>
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                        {snapshot.bays.map(bay => (
                            <tr key={bay.slotId}>
                                <td className={`${STICKY_FIRST} bg-white px-5 py-2 font-semibold text-slate-700`}>Bay {bay.bay}</td>
                                <td className="px-5 py-2 text-slate-600">{bay.direction}</td>
                                <td className="px-5 py-2 text-slate-600">{bay.allowedVehicleType}</td>
                                <td className="px-5 py-2 text-slate-700">{summary.visitsByBay.find(row => row.bay === bay.bay)?.visits ?? 0}</td>
                            </tr>
                        ))}
                    </tbody>
                </table></ScrollX>
                {/* A sentence, not a table cell: it wraps on narrow screens instead of widening the table. */}
                <p className="border-t border-slate-100 bg-slate-50 px-5 py-2 text-xs text-slate-600">By vehicle type: Bus {bus.visits} visits ({bus.completedOverLimit} completed over the limit) ·
                    UV Express {uv.visits} visits ({uv.completedOverLimit} completed over the limit)</p>
            </div>
        </div>
    );
}

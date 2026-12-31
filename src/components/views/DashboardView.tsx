import { DEMO_MODE } from '../../demo';
import { Bus, Car, ShieldAlert, CheckCircle2, Activity, Download } from "lucide-react";
import { Bay } from "../../types";
import { DETECTIONS } from "../../mockData";
import { formatTimer } from "../../utils/helpers";
import { BayCard } from "../ui/BayCard";
import { SampleCoverageNotice } from "../ui/SampleCoverageNotice";
import { isSampleMonitoredBay } from "../../utils/monitoringCoverage";
import { lazy, Suspense } from "react";

// Hosted build only: recorded-data summary; local builds never load this chunk.
const HostedSnapshotSummary = lazy(() => import("../../hosted/HostedSnapshotSummary").then(m => ({ default: m.HostedSnapshotSummary })));

// Demonstration entries; these are not a recorded detection history.

export function DetectionFeed() {
    return (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <div className="w-2 h-2 rounded-full bg-slate-400" />
                    <h2 className="text-slate-800 font-semibold text-sm">
                        Sample Detections
                    </h2>
                </div>
                <span className="text-[10px] max-sm:text-xs text-slate-600 font-semibold bg-slate-100 px-2 py-0.5 rounded-full">
                    Sample data
                </span>
            </div>

            <p className="px-5 py-3 text-xs text-slate-500 border-b border-slate-100">Illustrative entries, separate from the current camera results.</p>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-50">
                {DETECTIONS.map((d) => (
                    <div
                        key={d.id}
                        className="flex items-start gap-3 px-5 py-3 hover:bg-slate-50/80 transition-colors"
                    >
                        <div
                            className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${d.action.includes("Overstay") ? "bg-red-100" : "bg-emerald-100"}`}
                        >
                            {d.vehicle === "Bus" ? (
                                <Bus
                                    size={14}
                                    className={
                                        d.action.includes("Overstay")
                                            ? "text-red-600"
                                            : "text-emerald-600"
                                    }
                                />
                            ) : (
                                <Car
                                    size={14}
                                    className={
                                        d.action.includes("Overstay")
                                            ? "text-red-600"
                                            : "text-emerald-600"
                                    }
                                />
                            )}
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="text-slate-700 text-xs font-semibold leading-snug">
                                {d.vehicle} — Slot {d.slot}
                            </p>
                            <p
                                className={`text-[11px] max-sm:text-xs font-medium ${d.action.includes("Overstay")
                                        ? "text-red-500"
                                        : "text-slate-400"
                                    }`}
                            >
                                {d.action}
                            </p>
                        </div>
                        <span className="text-[10px] max-sm:text-xs text-slate-400 font-mono flex-shrink-0">
                            {d.time}
                        </span>
                    </div>
                ))}
            </div>
        </div>
    );
}

// Active overstay alerts

export function ViolationsPanel({ bays }: { bays: Bay[] }) {
    const violations = bays.filter((b) => b.status === "Overstaying");

    return (
        <div className="bg-white rounded-xl border border-red-200 shadow-sm flex flex-col">
            <div className="px-5 py-4 border-b border-red-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                    <ShieldAlert size={15} className="text-red-600" />
                    <h2 className="text-slate-800 font-semibold text-sm">
                        Active Violations
                    </h2>
                </div>
                <span className="text-[10px] text-red-600 font-bold bg-red-50 px-2 py-0.5 rounded-full border border-red-200">
                    {violations.length} Alert{violations.length !== 1 ? "s" : ""}
                </span>
            </div>

            {violations.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-slate-400">
                    <CheckCircle2 size={28} className="text-emerald-400 mb-2" />
                    <p className="text-xs">No active violations</p>
                </div>
            ) : (
                <div className="flex-1 divide-y divide-red-50">
                    {violations.map((bay) => (
                        <div
                            key={bay.id}
                            className="px-5 py-3 flex items-center gap-3 bg-red-50/60 hover:bg-red-50 transition-colors"
                        >
                            <div className="w-8 h-8 rounded-lg bg-red-600 flex items-center justify-center flex-shrink-0 shadow-sm">
                                <span className="text-white text-xs font-bold">{bay.id}</span>
                            </div>
                            <div className="flex-1 min-w-0">
                                <p className="text-red-800 text-xs font-bold leading-snug truncate">
                                    Bay {bay.id} — {bay.vehicleType}
                                </p>
                            </div>
                            <div className="text-right flex-shrink-0">
                                <p className="text-red-700 font-mono text-xs font-bold">
                                    -{formatTimer(bay.timeRemaining!)}
                                </p>
                                <p className="text-[9px] text-red-400">overstayed</p>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {violations.length > 0 && (
                <div className="px-5 py-3 border-t border-red-100 bg-red-50/40">
                    <div className="flex items-center gap-2">
                        <Activity size={12} className="text-red-500 animate-pulse" />
                        <p className="text-[11px] text-red-600 font-semibold">
                            Audio alert system is broadcasting on all channels
                        </p>
                    </div>
                </div>
            )}
        </div>
    );
}

// Top KPI statistics bar

export function StatsBar({ bays }: { bays: Bay[] }) {
    const available = bays.filter((b) => b.status === "Available").length;
    const occupied = bays.filter((b) => b.status === "Occupied").length;
    const overstaying = bays.filter((b) => b.status === "Overstaying").length;

    const stats = [
        {
            label: "Available Slots",
            value: available,
            color: "text-emerald-600",
            bg: "bg-white",
            border: "border-emerald-200",
            icon: <CheckCircle2 size={24} className="text-emerald-400" />
        },
        {
            label: "Occupied Slots",
            value: occupied,
            color: "text-amber-600",
            bg: "bg-white",
            border: "border-amber-200",
            icon: <Car size={24} className="text-amber-400" />
        },
        {
            label: "Active Violations",
            value: overstaying,
            color: "text-red-600",
            bg: "bg-white",
            border: "border-red-200",
            icon: <ShieldAlert size={24} className="text-red-400" />
        },
    ];

    return (
        <div className="grid grid-cols-3 gap-2 sm:gap-5">
            {stats.map(({ label, value, color, bg, border, icon }) => (
                <div key={label} className={`${bg} min-w-0 rounded-2xl p-3 sm:p-5 flex items-center justify-between gap-2 border ${border} shadow-sm transition-all hover:shadow-md`}>
                    <div className="flex flex-col">
                        <span className="text-slate-500 text-xs sm:text-sm font-semibold mb-1">
                            {label}
                        </span>
                        <span className={`text-2xl sm:text-3xl font-extrabold ${color}`}>{value}</span>
                    </div>
                    <div className="hidden sm:flex w-12 h-12 shrink-0 rounded-full bg-slate-50 items-center justify-center border border-slate-100">
                        {icon}
                    </div>
                </div>
            ))}
        </div>
    );
}

export function DashboardView({ bays, focusedBay }: { bays: Bay[]; focusedBay?: number }) {
    const monitoredBays = bays.filter(bay => isSampleMonitoredBay(bay));
    const handleExportCSV = async () => {
        if (DEMO_MODE) return;
        try {
            const response = await fetch("/api/export/occupancy-csv", {
                headers: { Authorization: `Bearer ${sessionStorage.getItem("terminalsight-export-token") || ""}` },
            });

            if (!response.ok) {
                throw new Error("Unable to export occupancy logs.");
            }

            const csvBlob = await response.blob();
            const downloadUrl = URL.createObjectURL(csvBlob);
            const link = document.createElement("a");
            link.href = downloadUrl;
            link.download = "occupancy_logs.csv";
            document.body.appendChild(link);
            link.click();
            window.dispatchEvent(new Event("terminalsight:csv-exported"));
            link.remove();
            URL.revokeObjectURL(downloadUrl);
        } catch (error) {
            console.error("CSV export failed:", error);
            window.alert("Could not export occupancy logs. Please try again.");
        }
    };

    return (
        <div className="flex flex-col gap-5">
            {DEMO_MODE && <Suspense fallback={null}><HostedSnapshotSummary /></Suspense>}
            <SampleCoverageNotice />
            {/* Stats bar */}
            <div className="space-y-2">
                <p className="text-sm font-semibold text-slate-600">Monitored bays only · healthy operational cameras</p>
                <StatsBar bays={monitoredBays} />
            </div>

            {/* Map with the side panel: beside it from 1536 px (2xl), below it on smaller screens */}
            <div className="flex flex-col 2xl:flex-row gap-5 min-h-0">
                {/* 2/3 — Bay Grid */}
                <div className="flex-[2] min-w-0">
                    {/* ── Spatial Map ── */}
                    <div className="bg-slate-800 rounded-2xl p-4 sm:p-6 shadow-xl border border-slate-700 space-y-6">
                        {/* Integrated Header */}
                        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-700 pb-4">
                            <div>
                                <h2 className="text-white font-bold text-lg tracking-wide flex items-center gap-2">
                                    2D Spatial Terminal Map
                                </h2>
                                <p className="text-slate-400 text-xs font-medium mt-1">
                                    {DEMO_MODE ? "Illustrative snapshot · not live camera results" : "Operational results from configured recordings"}
                                </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                                <button
                                    type="button"
                                    onClick={handleExportCSV}
                                    disabled={DEMO_MODE}
                                    title={DEMO_MODE ? "Saved records require the local system" : undefined}
                                    className="flex items-center gap-2 whitespace-nowrap rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-3 py-2 max-sm:min-h-11 text-xs font-bold text-emerald-300 transition-colors hover:bg-emerald-500/25 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                                >
                                    <Download size={15} />
                                    Export Saved Records
                                </button>
                                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-bold text-slate-300 bg-slate-900/50 px-4 py-2 rounded-full border border-slate-700">
                                <span className="flex items-center gap-2">
                                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]" />
                                    Available
                                </span>
                                <span className="flex items-center gap-2">
                                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.5)]" />
                                    Occupied
                                </span>
                                <span className="flex items-center gap-2">
                                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]" />
                                    Overstaying
                                </span>
                                </div>
                            </div>
                        </div>
                        <p className="text-xs text-slate-400">CSV contains saved occupancy records only. Recent camera detections may not appear in this export.</p>
                        {/* Northbound Terminal — Bays 1–5 */}
                        <div>
                            <div className="flex items-center gap-2 mb-3">
                                <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" />
                                <h3 className="text-slate-200 font-extrabold text-xs uppercase tracking-widest">
                                    Northbound Terminal
                                </h3>
                                <span className="text-slate-500 text-[10px] font-medium">
                                    Bays 1–5
                                </span>
                            </div>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                                {bays
                                    .filter((b) => b.type === "Northbound")
                                    .map((bay) => (
                                        <BayCard key={bay.id} bay={bay} highlighted={focusedBay === bay.id} />
                                    ))}
                            </div>
                        </div>

                        {/* Road Lane divider */}
                        <div className="flex items-center gap-2">
                            <div className="flex-1 h-px bg-slate-600" />
                            <span className="text-slate-500 text-[9px] font-bold uppercase tracking-widest px-2">
                                Road Lane
                            </span>
                            <div className="flex-1 h-px bg-slate-600" />
                        </div>

                        {/* Southbound Terminal — Bays 6–10 */}
                        <div>
                            <div className="flex items-center gap-2 mb-3">
                                <span className="w-2 h-2 rounded-full bg-teal-400 inline-block" />
                                <h3 className="text-slate-200 font-extrabold text-xs uppercase tracking-widest">
                                    Southbound Terminal
                                </h3>
                                <span className="text-slate-500 text-[10px] font-medium">
                                    Bays 6–10
                                </span>
                            </div>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                                {bays
                                    .filter((b) => b.type === "Southbound")
                                    .map((bay) => (
                                        <BayCard key={bay.id} bay={bay} highlighted={focusedBay === bay.id} />
                                    ))}
                            </div>
                        </div>
                    </div>
                </div>

                {/* Feed panel: two cards side by side under the map, one column on phones, a 320 px column from 2xl */}
                <div className="grid gap-4 items-start md:grid-cols-2 2xl:flex 2xl:w-80 2xl:flex-shrink-0 2xl:flex-col">
                    <ViolationsPanel bays={monitoredBays} />
                    <DetectionFeed />
                </div>
            </div>
        </div>
    );
}

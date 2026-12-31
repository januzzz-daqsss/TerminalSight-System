import { useState, useEffect, useMemo } from "react";
import {
    Bus,
    Car,
    CheckCircle2,
    Timer,
    ChevronRight,
    Download,
    Calendar,
    Search,
    ChevronLeft,
    ArrowUpDown,
    ArrowUp,
    ArrowDown,
    AlertTriangle,
    CircleSlash,
    RefreshCw,
} from "lucide-react";
import { DEMO_MODE } from "../../demo";
import {
    fetchViolations,
    formatOverstay,
    formatTimestamp,
    VIOLATION_LABELS,
    violationsCsv,
} from "../../violations/api";
import type { AlertStatus, ViolationFilters, ViolationRecord } from "../../violations/api";
import type { ViolationType } from "../../types";
import { logViolationExport } from "../../activity/api";

// Recorded Violation_Alert rows from the local terminal database (GET /api/violations).

const REFRESH_MS = 15000;
type SortKey = "timestamp" | "slot" | "vehicle" | "violation" | "limit" | "overstay" | "status";

const slotLabel = (log: ViolationRecord) =>
    `${log.bay != null ? `Bay ${log.bay}` : log.slotId}${log.direction ? ` - ${log.direction}` : ""}`;

const sortValue = (log: ViolationRecord, key: SortKey): string | number => {
    switch (key) {
        case "timestamp": return new Date(log.timestamp).getTime() || 0;
        case "slot": return log.bay ?? 0;
        case "vehicle": return log.vehicleType;
        case "violation": return VIOLATION_LABELS[log.violationType];
        case "limit": return log.limitMinutes ?? -1;
        case "overstay": return log.overstaySeconds ?? -1;
        case "status": return log.status;
    }
};

// Phones (below 640 px): each row becomes a small card and each cell shows its column name
// (data-label) above the value. Tablets and wider keep the table; printing (A4, about 718 px) too.
const CELL = "px-4 py-3 2xl:px-6 2xl:py-4 max-sm:block max-sm:p-0 max-sm:before:mb-0.5 max-sm:before:block max-sm:before:text-xs max-sm:before:font-bold max-sm:before:uppercase max-sm:before:tracking-wider max-sm:before:text-slate-500 max-sm:before:content-[attr(data-label)]";
const SELECT = "bg-slate-50 border border-slate-200 text-slate-700 font-medium text-sm rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500 max-sm:min-h-11 max-sm:w-full max-sm:px-2 min-w-0";

const STATUS_STYLE: Record<AlertStatus, string> = {
    Active: "text-red-600",
    Resolved: "text-emerald-600",
    Interrupted: "text-slate-500",
};

export function ViolationLogsView() {
    const [searchQuery, setSearchQuery] = useState("");
    const [zoneFilter, setZoneFilter] = useState("All Terminal Zones");
    const [vehicleFilter, setVehicleFilter] = useState("All Vehicle Classes");
    const [statusFilter, setStatusFilter] = useState("All Statuses");
    const [typeFilter, setTypeFilter] = useState("All Violations");
    const [currentPage, setCurrentPage] = useState(1);
    const [sortColumn, setSortColumn] = useState<SortKey | null>(null);
    const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
    const [logs, setLogs] = useState<ViolationRecord[]>([]);
    const [truncated, setTruncated] = useState(false);
    const [loading, setLoading] = useState(!DEMO_MODE);
    const [error, setError] = useState("");
    const [refreshKey, setRefreshKey] = useState(0);
    const [snapshotNote, setSnapshotNote] = useState("");

    const itemsPerPage = 10;

    // Zone, vehicle, status and type are filtered by the backend; search stays in the browser.
    const filters = useMemo<ViolationFilters>(() => ({
        direction: zoneFilter === "Northbound" || zoneFilter === "Southbound" ? zoneFilter : undefined,
        vehicle_type: vehicleFilter === "Bus" || vehicleFilter === "UV Express" ? vehicleFilter : undefined,
        status: ["Active", "Resolved", "Interrupted"].includes(statusFilter) ? statusFilter as AlertStatus : undefined,
        type: typeFilter in VIOLATION_LABELS ? typeFilter as ViolationType : undefined,
    }), [zoneFilter, vehicleFilter, statusFilter, typeFilter]);

    useEffect(() => {
        if (DEMO_MODE) {
            // Hosted build: recorded-data snapshot, filtered in the browser. No backend calls.
            let stopped = false;
            setLoading(true);
            import("../../hosted/snapshot").then(async (hosted) => {
                const snapshot = await hosted.loadHostedSnapshot();
                if (stopped) return;
                setSnapshotNote(hosted.snapshotLabel(snapshot));
                setLogs(snapshot.violations.filter((log) =>
                    (!filters.direction || log.direction === filters.direction)
                    && (!filters.vehicle_type || log.vehicleType === filters.vehicle_type)
                    && (!filters.status || log.status === filters.status)
                    && (!filters.type || log.violationType === filters.type)));
                setError("");
            }).catch(() => {
                if (!stopped) setError("The recorded-data snapshot could not be loaded.");
            }).finally(() => {
                if (!stopped) setLoading(false);
            });
            return () => { stopped = true; };
        }
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        let controller: AbortController;
        const load = async () => {
            controller = new AbortController();
            try {
                const result = await fetchViolations(filters, controller.signal);
                if (stopped) return;
                setLogs(result.violations);
                setTruncated(result.truncated);
                setError("");
            } catch (failure) {
                if (!stopped) setError((failure as Error).message);
            } finally {
                if (!stopped) {
                    setLoading(false);
                    timer = setTimeout(load, REFRESH_MS);
                }
            }
        };
        setLoading(true);
        void load();
        return () => { stopped = true; controller?.abort(); clearTimeout(timer); };
    }, [filters, refreshKey]);

    const handleSort = (column: SortKey) => {
        if (sortColumn === column) {
            setSortDirection(sortDirection === "asc" ? "desc" : "asc");
        } else {
            setSortColumn(column);
            setSortDirection("asc");
        }
    };

    const filteredLogs = logs.filter((log) => {
        const query = searchQuery.toLowerCase();
        return slotLabel(log).toLowerCase().includes(query) || log.status.toLowerCase().includes(query);
    });

    // Reset page to 1 when filters change
    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, zoneFilter, vehicleFilter, statusFilter, typeFilter]);

    // The backend returns newest first; a column click sorts the loaded rows.
    const sortedLogs = sortColumn
        ? [...filteredLogs].sort((a, b) => {
            const valA = sortValue(a, sortColumn);
            const valB = sortValue(b, sortColumn);
            if (valA < valB) return sortDirection === "asc" ? -1 : 1;
            if (valA > valB) return sortDirection === "asc" ? 1 : -1;
            return 0;
        })
        : filteredLogs;

    const totalPages = Math.ceil(sortedLogs.length / itemsPerPage);
    const currentLogs = sortedLogs.slice(
        (currentPage - 1) * itemsPerPage,
        currentPage * itemsPerPage,
    );

    const handleExportCSV = () => {
        if (filteredLogs.length === 0) return;
        const blob = new Blob([violationsCsv(sortedLogs)], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const dateStr = new Date().toISOString().split("T")[0];
        link.href = url;
        link.setAttribute("download", DEMO_MODE ? `TerminalSight_RecordedViolations_${dateStr}.csv` : `TerminalSight_ViolationLogs_${dateStr}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        if (!DEMO_MODE) logViolationExport(sortedLogs.length);
    };

    return (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col md:h-[calc(100vh-120px)]">
            {/* Header & Controls */}
            <div className="p-4 sm:p-5 border-b border-slate-200 space-y-4 flex-shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h2 className="text-slate-800 font-bold text-lg">Violation Logs</h2>
                        <p className="text-slate-500 text-sm">
                            Overstay and wrong-vehicle-type alerts recorded by this terminal
                        </p>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => setRefreshKey((key) => key + 1)}
                            disabled={DEMO_MODE}
                            className="flex items-center gap-2 bg-white text-slate-600 hover:bg-slate-50 px-3 py-2 max-sm:min-h-11 rounded-lg text-sm font-bold transition-colors border border-slate-200 disabled:opacity-50"
                        >
                            <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
                            Refresh
                        </button>
                        <button
                            onClick={handleExportCSV}
                            disabled={filteredLogs.length === 0}
                            className="flex items-center gap-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 px-4 py-2 max-sm:min-h-11 rounded-lg text-sm font-bold transition-colors border border-emerald-100 disabled:opacity-50"
                        >
                            <Download size={16} />
                            Export CSV
                        </button>
                    </div>
                </div>

                {DEMO_MODE && (
                    <div role="note" className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 print:break-inside-avoid">
                        <p className="font-semibold">{snapshotNote || "Recorded data from the terminal system"}</p>
                        <p>Read-only copy of the saved violation alerts. It does not update live; new alerts appear only on the terminal PC.</p>
                    </div>
                )}
                {error && (
                    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
                        {error}
                    </p>
                )}
                {truncated && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
                        Showing the newest {logs.length} records. Narrow the filters to see older ones.
                    </p>
                )}

                {/* Filters */}
                <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-center">
                    <div className="relative col-span-2 sm:flex-1 sm:min-w-[220px] sm:max-w-sm">
                        <Search
                            size={16}
                            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search by Slot ID or Status..."
                            className="w-full pl-9 pr-4 py-2 max-sm:min-h-11 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-shadow"
                        />
                    </div>
                    <select
                        value={zoneFilter}
                        onChange={(e) => setZoneFilter(e.target.value)}
                        className={SELECT}
                    >
                        <option>All Terminal Zones</option>
                        <option>Northbound</option>
                        <option>Southbound</option>
                    </select>
                    <select
                        value={vehicleFilter}
                        onChange={(e) => setVehicleFilter(e.target.value)}
                        className={SELECT}
                    >
                        <option>All Vehicle Classes</option>
                        <option>Bus</option>
                        <option>UV Express</option>
                    </select>
                    <select
                        value={typeFilter}
                        onChange={(e) => setTypeFilter(e.target.value)}
                        className={SELECT}
                    >
                        <option>All Violations</option>
                        {Object.entries(VIOLATION_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                        ))}
                    </select>
                    <select
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        className={SELECT}
                    >
                        <option>All Statuses</option>
                        <option>Active</option>
                        <option>Resolved</option>
                        <option>Interrupted</option>
                    </select>
                </div>
            </div>

            {/* Table */}
            <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse sm:min-w-[760px] max-sm:block">
                    <thead className="sticky top-0 bg-slate-100 shadow-sm z-10 max-sm:sr-only">
                        <tr className="border-b border-slate-200 text-xs text-slate-500 uppercase tracking-wider font-bold">
                            {([
                                { key: "timestamp", label: "Timestamp" },
                                { key: "slot", label: "Slot ID" },
                                { key: "vehicle", label: "Vehicle Type" },
                                { key: "violation", label: "Violation" },
                                { key: "limit", label: "Time Limit" },
                                { key: "overstay", label: "Overstay Duration" },
                                { key: "status", label: "Status" },
                            ] as const).map((col) => (
                                <th
                                    key={col.key}
                                    onClick={() => handleSort(col.key)}
                                    className="px-4 py-3 2xl:px-6 2xl:py-4 cursor-pointer hover:bg-slate-200 hover:text-slate-800 transition-colors group select-none"
                                >
                                    <div className="flex items-center gap-1">
                                        {col.label}
                                        {sortColumn === col.key ? (
                                            sortDirection === "asc" ? <ArrowUp size={14} className="text-emerald-600" /> : <ArrowDown size={14} className="text-emerald-600" />
                                        ) : (
                                            <ArrowUpDown size={14} className="opacity-0 group-hover:opacity-50 transition-opacity" />
                                        )}
                                    </div>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm max-sm:block">
                        {currentLogs.length === 0 && (
                            <tr>
                                <td colSpan={7} className="px-6 py-10 text-center text-slate-500 max-sm:block">
                                    {loading ? "Loading violation records..."
                                        : DEMO_MODE && logs.length === 0 && !filters.direction && !filters.vehicle_type && !filters.status && !filters.type
                                            ? "No violation alerts were recorded when this snapshot was taken."
                                            : "No violation records match these filters."}
                                </td>
                            </tr>
                        )}
                        {currentLogs.map((log, idx) => (
                            <tr
                                key={log.alertId}
                                title={log.message}
                                className={`${idx % 2 === 0 ? "bg-white" : "bg-slate-50/50"} hover:bg-emerald-50/30 transition-colors max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-4 max-sm:gap-y-3 max-sm:px-4 max-sm:py-4`}
                            >
                                <td data-label="Timestamp" className={`${CELL} max-sm:col-span-2`}>
                                    <div className="flex items-center gap-2 text-slate-600">
                                        <Calendar size={14} className="text-slate-400" />
                                        <span className="font-medium whitespace-nowrap">
                                            {formatTimestamp(log.timestamp)}
                                        </span>
                                    </div>
                                </td>
                                <td data-label="Slot ID" className={CELL}>
                                    <span className="font-semibold text-slate-700">
                                        {slotLabel(log)}
                                    </span>
                                </td>
                                <td data-label="Vehicle Type" className={CELL}>
                                    <span
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${log.vehicleType === "Bus"
                                                ? "bg-blue-50 text-blue-700 border-blue-200"
                                                : "bg-purple-50 text-purple-700 border-purple-200"
                                            }`}
                                    >
                                        {log.vehicleType === "Bus" ? (
                                            <Bus size={12} />
                                        ) : (
                                            <Car size={12} />
                                        )}
                                        {log.vehicleType}
                                    </span>
                                </td>
                                <td data-label="Violation" className={CELL}>
                                    <span className="font-semibold text-slate-700 whitespace-nowrap">
                                        {VIOLATION_LABELS[log.violationType]}
                                    </span>
                                </td>
                                <td data-label="Time Limit" className={CELL}>
                                    <span className="text-slate-500 font-medium">
                                        {log.limitMinutes != null ? `${log.limitMinutes} mins` : "—"}
                                    </span>
                                </td>
                                <td data-label="Overstay Duration" className={CELL}>
                                    {log.violationType === "overstay" ? (
                                        <span className="inline-flex items-center gap-1 bg-red-50 text-red-700 font-bold text-xs px-2.5 py-1 rounded-full border border-red-200">
                                            <Timer size={12} />
                                            {formatOverstay(log.overstaySeconds)}
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 font-bold text-xs px-2.5 py-1 rounded-full border border-amber-200 whitespace-nowrap">
                                            Allowed: {log.allowedVehicleType ?? "—"}
                                        </span>
                                    )}
                                </td>
                                <td data-label="Status" className={CELL}>
                                    <span className={`text-xs font-bold flex items-center gap-1.5 ${STATUS_STYLE[log.status]}`}>
                                        {log.status === "Resolved" && <CheckCircle2 size={14} />}
                                        {log.status === "Active" && <AlertTriangle size={14} />}
                                        {log.status === "Interrupted" && <CircleSlash size={14} />}
                                        {log.status}
                                    </span>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* Pagination */}
            <div className="p-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 flex-shrink-0">
                <span className="text-sm text-slate-500 font-medium">
                    Showing{" "}
                    <strong className="text-slate-700">
                        {filteredLogs.length === 0
                            ? 0
                            : (currentPage - 1) * itemsPerPage + 1}
                        -{Math.min(currentPage * itemsPerPage, filteredLogs.length)}
                    </strong>{" "}
                    of <strong className="text-slate-700">{filteredLogs.length}</strong>{" "}
                    records
                </span>
                <div className="flex items-center gap-2">
                    <button
                        disabled={currentPage === 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="flex items-center gap-1 px-3 py-1.5 max-sm:min-h-11 max-sm:px-4 border border-slate-200 bg-white rounded text-sm font-bold text-slate-600 hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50"
                    >
                        <ChevronLeft size={16} />
                        Previous
                    </button>
                    <button
                        disabled={currentPage === totalPages || totalPages === 0}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="flex items-center gap-1 px-3 py-1.5 max-sm:min-h-11 max-sm:px-4 border border-slate-200 bg-white rounded text-sm font-bold text-slate-600 hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50"
                    >
                        Next
                        <ChevronRight size={16} />
                    </button>
                </div>
            </div>
        </div>
    );
}

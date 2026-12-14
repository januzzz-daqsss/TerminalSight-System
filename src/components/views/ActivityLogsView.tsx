import { useEffect, useMemo, useState } from "react";
import { Calendar, CheckCircle2, ChevronLeft, ChevronRight, RefreshCw, Search, ShieldCheck, XCircle } from "lucide-react";
import { DEMO_MODE } from "../../demo";
import { ACTIVITY_MODULES, fetchActivityLogs } from "../../activity/api";
import type { ActivityFilters, ActivityModule, ActivityRecord, ActivityStatus } from "../../activity/api";
import { formatTimestamp } from "../../violations/api";

// Append-only audit trail from the local terminal database (GET /api/activity-logs). Read-only.

const REFRESH_MS = 15000;
const SEARCH_DELAY_MS = 400;
const ITEMS_PER_PAGE = 10;
const SELECT = "bg-slate-50 border border-slate-200 text-slate-700 font-medium text-sm rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500";

export function ActivityLogsView() {
    const [searchInput, setSearchInput] = useState("");
    const [search, setSearch] = useState("");
    const [moduleFilter, setModuleFilter] = useState("");
    const [actionFilter, setActionFilter] = useState("");
    const [statusFilter, setStatusFilter] = useState("");
    const [fromDate, setFromDate] = useState("");
    const [toDate, setToDate] = useState("");
    const [logs, setLogs] = useState<ActivityRecord[]>([]);
    const [actions, setActions] = useState<string[]>([]);
    const [truncated, setTruncated] = useState(false);
    const [loading, setLoading] = useState(!DEMO_MODE);
    const [error, setError] = useState("");
    const [refreshKey, setRefreshKey] = useState(0);
    const [currentPage, setCurrentPage] = useState(1);

    // Wait for typing to pause before asking the backend.
    useEffect(() => {
        const timer = setTimeout(() => setSearch(searchInput), SEARCH_DELAY_MS);
        return () => clearTimeout(timer);
    }, [searchInput]);

    const rangeError = fromDate && toDate && fromDate > toDate ? "The start date must be on or before the end date." : "";

    // All filters run in the backend, so search also covers entries beyond the loaded page.
    const filters = useMemo<ActivityFilters>(() => ({
        search,
        module: (ACTIVITY_MODULES as readonly string[]).includes(moduleFilter) ? moduleFilter as ActivityModule : undefined,
        action: actionFilter || undefined,
        status: statusFilter === "Success" || statusFilter === "Failed" ? statusFilter as ActivityStatus : undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
    }), [search, moduleFilter, actionFilter, statusFilter, fromDate, toDate]);

    useEffect(() => {
        if (DEMO_MODE || rangeError) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        let controller: AbortController;
        const load = async () => {
            controller = new AbortController();
            try {
                const result = await fetchActivityLogs(filters, controller.signal);
                if (stopped) return;
                setLogs(result.logs);
                setActions(result.actions);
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
    }, [filters, refreshKey, rangeError]);

    useEffect(() => { setCurrentPage(1); }, [filters]);

    const totalPages = Math.ceil(logs.length / ITEMS_PER_PAGE);
    const currentLogs = logs.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);
    const clearFilters = () => {
        setSearchInput(""); setSearch(""); setModuleFilter(""); setActionFilter(""); setStatusFilter(""); setFromDate(""); setToDate("");
    };

    return (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col h-[calc(100vh-120px)]">
            <div className="p-5 border-b border-slate-200 space-y-4 flex-shrink-0">
                <div className="flex items-center justify-between">
                    <div>
                        <h2 className="text-slate-800 font-bold text-lg">Activity Logs</h2>
                        <p className="text-slate-500 text-sm">
                            Audit trail of administrator actions and system events. Entries cannot be edited or deleted.
                        </p>
                    </div>
                    <button
                        onClick={() => setRefreshKey((key) => key + 1)}
                        disabled={DEMO_MODE}
                        className="flex items-center gap-2 bg-white text-slate-600 hover:bg-slate-50 px-3 py-2 rounded-lg text-sm font-bold transition-colors border border-slate-200 disabled:opacity-50"
                    >
                        <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
                        Refresh
                    </button>
                </div>

                {DEMO_MODE && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                        <p className="font-semibold text-slate-800">Not available in the hosted demonstration</p>
                        <p>Activity logs are stored only in the local database on the terminal PC.</p>
                    </div>
                )}
                {(rangeError || error) && (
                    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
                        {rangeError || error}
                    </p>
                )}
                {truncated && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
                        Showing the newest {logs.length} entries. Narrow the filters to see older ones.
                    </p>
                )}

                <div className="flex flex-wrap items-center gap-3">
                    <div className="relative flex-1 min-w-[220px] max-w-sm">
                        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            type="text"
                            aria-label="Search activity logs"
                            value={searchInput}
                            onChange={(e) => setSearchInput(e.target.value)}
                            placeholder="Search user, action or description..."
                            className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-shadow"
                        />
                    </div>
                    <select aria-label="Module" value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)} className={SELECT}>
                        <option value="">All Modules</option>
                        {ACTIVITY_MODULES.map((module) => <option key={module}>{module}</option>)}
                    </select>
                    <select aria-label="Action" value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} className={SELECT}>
                        <option value="">All Actions</option>
                        {actions.map((action) => <option key={action}>{action}</option>)}
                    </select>
                    <select aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={SELECT}>
                        <option value="">All Statuses</option>
                        <option>Success</option>
                        <option>Failed</option>
                    </select>
                    <label className="flex items-center gap-2 text-sm text-slate-500 font-medium">
                        From
                        <input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} className={SELECT} />
                    </label>
                    <label className="flex items-center gap-2 text-sm text-slate-500 font-medium">
                        To
                        <input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} className={SELECT} />
                    </label>
                    <button onClick={clearFilters} className="text-sm font-semibold text-emerald-700 hover:underline">Clear</button>
                </div>
            </div>

            <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse min-w-[900px]">
                    <thead className="sticky top-0 bg-slate-100 shadow-sm z-10">
                        <tr className="border-b border-slate-200 text-xs text-slate-500 uppercase tracking-wider font-bold">
                            {["Date & Time", "User", "Role", "Action", "Module", "Description", "Status"].map((label) => (
                                <th key={label} className="px-6 py-4">{label}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                        {currentLogs.length === 0 && (
                            <tr>
                                <td colSpan={7} className="px-6 py-10 text-center text-slate-500">
                                    {loading ? "Loading activity logs..." : "No activity matches these filters."}
                                </td>
                            </tr>
                        )}
                        {currentLogs.map((log, idx) => (
                            <tr key={log.logId} className={`${idx % 2 === 0 ? "bg-white" : "bg-slate-50/50"} hover:bg-emerald-50/30 transition-colors`}>
                                <td className="px-6 py-4">
                                    <div className="flex items-center gap-2 text-slate-600">
                                        <Calendar size={14} className="text-slate-400" />
                                        <span className="font-medium whitespace-nowrap">{formatTimestamp(log.createdAt)}</span>
                                    </div>
                                </td>
                                <td className="px-6 py-4 font-semibold text-slate-700">{log.user}</td>
                                <td className="px-6 py-4">
                                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${log.userRole === "System"
                                        ? "bg-slate-50 text-slate-600 border-slate-200"
                                        : "bg-emerald-50 text-emerald-700 border-emerald-200"}`}>
                                        {log.userRole === "Administrator" && <ShieldCheck size={12} />}
                                        {log.userRole}
                                    </span>
                                </td>
                                <td className="px-6 py-4 font-semibold text-slate-700 whitespace-nowrap">{log.action}</td>
                                <td className="px-6 py-4 text-slate-500 font-medium">{log.module}</td>
                                <td className="px-6 py-4 text-slate-600 max-w-md break-words">{log.description || "—"}</td>
                                <td className="px-6 py-4">
                                    <span className={`text-xs font-bold flex items-center gap-1.5 ${log.status === "Success" ? "text-emerald-600" : "text-red-600"}`}>
                                        {log.status === "Success" ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                                        {log.status}
                                    </span>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            <div className="p-4 border-t border-slate-200 flex items-center justify-between bg-slate-50/80 flex-shrink-0">
                <span className="text-sm text-slate-500 font-medium">
                    Showing{" "}
                    <strong className="text-slate-700">
                        {logs.length === 0 ? 0 : (currentPage - 1) * ITEMS_PER_PAGE + 1}-{Math.min(currentPage * ITEMS_PER_PAGE, logs.length)}
                    </strong>{" "}
                    of <strong className="text-slate-700">{logs.length}</strong> entries
                </span>
                <div className="flex items-center gap-2">
                    <button
                        disabled={currentPage === 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="flex items-center gap-1 px-3 py-1.5 border border-slate-200 bg-white rounded text-sm font-bold text-slate-600 hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50"
                    >
                        <ChevronLeft size={16} />
                        Previous
                    </button>
                    <button
                        disabled={currentPage === totalPages || totalPages === 0}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="flex items-center gap-1 px-3 py-1.5 border border-slate-200 bg-white rounded text-sm font-bold text-slate-600 hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50"
                    >
                        Next
                        <ChevronRight size={16} />
                    </button>
                </div>
            </div>
        </div>
    );
}

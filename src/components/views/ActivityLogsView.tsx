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
const SELECT = "bg-slate-50 border border-slate-200 text-slate-700 font-medium text-sm rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-emerald-500 max-sm:min-h-11 max-sm:w-full max-sm:px-2 min-w-0";
// Phones (below 640 px): each row becomes a small card and each cell shows its column name
// (data-label) above the value. Tablets and wider keep the table.
const CELL = "px-4 py-3 2xl:px-6 2xl:py-4 max-sm:block max-sm:p-0 max-sm:before:mb-0.5 max-sm:before:block max-sm:before:text-xs max-sm:before:font-bold max-sm:before:uppercase max-sm:before:tracking-wider max-sm:before:text-slate-500 max-sm:before:content-[attr(data-label)]";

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
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col md:h-[calc(100vh-120px)]">
            <div className="p-4 sm:p-5 border-b border-slate-200 space-y-4 flex-shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h2 className="text-slate-800 font-bold text-lg">Activity Logs</h2>
                        <p className="text-slate-500 text-sm">
                            Audit trail of administrator actions and system events. Entries cannot be edited or deleted.
                        </p>
                    </div>
                    <button
                        onClick={() => setRefreshKey((key) => key + 1)}
                        disabled={DEMO_MODE}
                        className="flex items-center gap-2 bg-white text-slate-600 hover:bg-slate-50 px-3 py-2 max-sm:min-h-11 rounded-lg text-sm font-bold transition-colors border border-slate-200 disabled:opacity-50"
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

                <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-center">
                    <div className="relative col-span-2 sm:flex-1 sm:min-w-[220px] sm:max-w-sm">
                        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            type="text"
                            aria-label="Search activity logs"
                            value={searchInput}
                            onChange={(e) => setSearchInput(e.target.value)}
                            placeholder="Search user, action or description..."
                            className="w-full pl-9 pr-4 py-2 max-sm:min-h-11 bg-slate-50 border border-slate-200 rounded-lg text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-shadow"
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
                    <select aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${SELECT} max-sm:col-span-2`}>
                        <option value="">All Statuses</option>
                        <option>Success</option>
                        <option>Failed</option>
                    </select>
                    <label className="flex min-w-0 items-center gap-2 text-sm text-slate-500 font-medium max-sm:flex-col max-sm:items-stretch max-sm:gap-1">
                        From
                        <input type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} className={SELECT} />
                    </label>
                    <label className="flex min-w-0 items-center gap-2 text-sm text-slate-500 font-medium max-sm:flex-col max-sm:items-stretch max-sm:gap-1">
                        To
                        <input type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} className={SELECT} />
                    </label>
                    <button onClick={clearFilters} className="text-sm font-semibold text-emerald-700 hover:underline max-sm:col-span-2 max-sm:min-h-11 max-sm:justify-self-start max-sm:px-1">Clear</button>
                </div>
            </div>

            <div className="flex-1 overflow-auto">
                <table className="w-full text-left border-collapse sm:min-w-[860px] max-sm:block">
                    <thead className="sticky top-0 bg-slate-100 shadow-sm z-10 max-sm:sr-only">
                        <tr className="border-b border-slate-200 text-xs text-slate-500 uppercase tracking-wider font-bold">
                            {["Date & Time", "User", "Role", "Action", "Module", "Description", "Status"].map((label) => (
                                <th key={label} className="px-4 py-3 2xl:px-6 2xl:py-4">{label}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm max-sm:block">
                        {currentLogs.length === 0 && (
                            <tr>
                                <td colSpan={7} className="px-6 py-10 text-center text-slate-500 max-sm:block">
                                    {loading ? "Loading activity logs..." : "No activity matches these filters."}
                                </td>
                            </tr>
                        )}
                        {currentLogs.map((log, idx) => (
                            <tr key={log.logId} className={`${idx % 2 === 0 ? "bg-white" : "bg-slate-50/50"} hover:bg-emerald-50/30 transition-colors max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-4 max-sm:gap-y-3 max-sm:px-4 max-sm:py-4`}>
                                <td data-label="Date & Time" className={`${CELL} max-sm:col-span-2`}>
                                    <div className="flex items-center gap-2 text-slate-600">
                                        <Calendar size={14} className="text-slate-400" />
                                        <span className="font-medium whitespace-nowrap">{formatTimestamp(log.createdAt)}</span>
                                    </div>
                                </td>
                                <td data-label="User" className={`${CELL} font-semibold text-slate-700`}>{log.user}</td>
                                <td data-label="Role" className={CELL}>
                                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${log.userRole === "System"
                                        ? "bg-slate-50 text-slate-600 border-slate-200"
                                        : "bg-emerald-50 text-emerald-700 border-emerald-200"}`}>
                                        {log.userRole === "Administrator" && <ShieldCheck size={12} />}
                                        {log.userRole}
                                    </span>
                                </td>
                                <td data-label="Action" className={`${CELL} font-semibold text-slate-700 whitespace-nowrap`}>{log.action}</td>
                                <td data-label="Module" className={`${CELL} text-slate-500 font-medium`}>{log.module}</td>
                                <td data-label="Description" className={`${CELL} text-slate-600 max-w-md break-words max-sm:col-span-2 max-sm:max-w-none`}>{log.description || "—"}</td>
                                <td data-label="Status" className={CELL}>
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

            <div className="p-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 flex-shrink-0">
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

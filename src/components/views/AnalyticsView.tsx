import { DEMO_MODE } from '../../demo';
import { lazy, Suspense, useEffect, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { AnalyticsPrintReport } from "../reports/AnalyticsPrintReport";
import { ScrollX, STICKY_FIRST } from "../ui/ScrollX";
import { AXIS_TICK, CHART_MIN_WIDTH, shortHourLabel } from "../ui/chartAxis";
import {
    Bus,
    Car,
    Clock,
    ShieldAlert,
    Timer,
    Activity,
    Download,
    Calendar,
    Loader2,
} from "lucide-react";
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip as RechartsTooltip,
    ResponsiveContainer,
    LineChart,
    Line,
    Legend,
} from "recharts";

// Demonstration metrics and trends; saved occupancy records are exported separately.

const MOCK_PEAK_DATA = [
    { time: "6:00 AM", volume: 12 },
    { time: "8:00 AM", volume: 45 },
    { time: "10:00 AM", volume: 32 },
    { time: "12:00 PM", volume: 60 },
    { time: "2:00 PM", volume: 38 },
    { time: "4:00 PM", volume: 55 },
    { time: "6:00 PM", volume: 75 },
    { time: "8:00 PM", volume: 20 },
];

const MOCK_DURATION_DATA = [
    { time: "6:00 AM", avgBus: 12, avgUV: 6 },
    { time: "8:00 AM", avgBus: 18, avgUV: 10 },
    { time: "10:00 AM", avgBus: 14, avgUV: 7 },
    { time: "12:00 PM", avgBus: 22, avgUV: 12 },
    { time: "2:00 PM", avgBus: 15, avgUV: 8 },
    { time: "4:00 PM", avgBus: 20, avgUV: 11 },
    { time: "6:00 PM", avgBus: 25, avgUV: 14 },
    { time: "8:00 PM", avgBus: 13, avgUV: 6 },
];

const MOCK_VIOLATION_LOGS = [
    {
        id: "V-1042",
        date: "May 8, 2026",
        time: "10:47 PM",
        slot: 3,
        vehicle: "UV Express",
        overstay: "4m 12s",
    },
    {
        id: "V-1041",
        date: "May 8, 2026",
        time: "10:30 PM",
        slot: 7,
        vehicle: "Bus",
        overstay: "12m 45s",
    },
    {
        id: "V-1040",
        date: "May 8, 2026",
        time: "08:15 PM",
        slot: 2,
        vehicle: "UV Express",
        overstay: "2m 30s",
    },
    {
        id: "V-1039",
        date: "May 8, 2026",
        time: "06:45 PM",
        slot: 9,
        vehicle: "Bus",
        overstay: "18m 20s",
    },
    {
        id: "V-1038",
        date: "May 8, 2026",
        time: "05:10 PM",
        slot: 1,
        vehicle: "Bus",
        overstay: "5m 10s",
    },
];

const MOCK_DATA_SETS = {
    Today: {
        avgOverall: "11m",
        avgBus: "14m",
        avgUV: "8m",
        utilization: 82,
        utilChange: "+4% vs yesterday",
        violations: 14,
        violBus: 9,
        violUV: 5,
        violChange: "-2 vs yesterday",
        peak: MOCK_PEAK_DATA,
        duration: MOCK_DURATION_DATA,
    },
    "Last 7 Days": {
        avgOverall: "13m",
        avgBus: "16m",
        avgUV: "10m",
        utilization: 75,
        utilChange: "+2% vs last week",
        violations: 89,
        violBus: 52,
        violUV: 37,
        violChange: "-5 vs last week",
        peak: [
            { time: "6:00 AM", volume: 80 },
            { time: "8:00 AM", volume: 210 },
            { time: "10:00 AM", volume: 150 },
            { time: "12:00 PM", volume: 300 },
            { time: "2:00 PM", volume: 190 },
            { time: "4:00 PM", volume: 260 },
            { time: "6:00 PM", volume: 350 },
            { time: "8:00 PM", volume: 110 },
        ],
        duration: [
            { time: "6:00 AM", avgBus: 14, avgUV: 8 },
            { time: "8:00 AM", avgBus: 20, avgUV: 12 },
            { time: "10:00 AM", avgBus: 16, avgUV: 9 },
            { time: "12:00 PM", avgBus: 25, avgUV: 14 },
            { time: "2:00 PM", avgBus: 18, avgUV: 10 },
            { time: "4:00 PM", avgBus: 22, avgUV: 13 },
            { time: "6:00 PM", avgBus: 28, avgUV: 16 },
            { time: "8:00 PM", avgBus: 15, avgUV: 8 },
        ],
    },
    "This Month": {
        avgOverall: "12m",
        avgBus: "15m",
        avgUV: "9m",
        utilization: 78,
        utilChange: "+1% vs last month",
        violations: 342,
        violBus: 210,
        violUV: 132,
        violChange: "+12 vs last month",
        peak: [
            { time: "6:00 AM", volume: 320 },
            { time: "8:00 AM", volume: 850 },
            { time: "10:00 AM", volume: 620 },
            { time: "12:00 PM", volume: 1200 },
            { time: "2:00 PM", volume: 750 },
            { time: "4:00 PM", volume: 1050 },
            { time: "6:00 PM", volume: 1400 },
            { time: "8:00 PM", volume: 420 },
        ],
        duration: [
            { time: "6:00 AM", avgBus: 13, avgUV: 7 },
            { time: "8:00 AM", avgBus: 19, avgUV: 11 },
            { time: "10:00 AM", avgBus: 15, avgUV: 8 },
            { time: "12:00 PM", avgBus: 23, avgUV: 13 },
            { time: "2:00 PM", avgBus: 17, avgUV: 9 },
            { time: "4:00 PM", avgBus: 21, avgUV: 12 },
            { time: "6:00 PM", avgBus: 26, avgUV: 15 },
            { time: "8:00 PM", avgBus: 14, avgUV: 7 },
        ],
    },
};

// The hosted build shows the recorded-data snapshot instead; local builds never load that chunk.
// Sample table cell padding. Every size keeps the table; narrow screens scroll it sideways (ScrollX).
const CELL = "px-5 py-3";
const HostedAnalyticsView = lazy(() => import("../../hosted/HostedAnalyticsView").then(m => ({ default: m.HostedAnalyticsView })));

export function AnalyticsView() {
    if (DEMO_MODE) return <Suspense fallback={<p className="text-sm text-slate-500">Loading recorded data...</p>}><HostedAnalyticsView /></Suspense>;
    return <LocalAnalyticsView />;
}

function LocalAnalyticsView() {
    const [dateRange, setDateRange] = useState<
        "Today" | "Last 7 Days" | "This Month"
    >("Today");
    const [showExportMenu, setShowExportMenu] = useState(false);
    const currentData = MOCK_DATA_SETS[dateRange];
    const [isExporting, setIsExporting] = useState(false);
    const [exportError, setExportError] = useState("");
    const [exportStatus, setExportStatus] = useState("");
    const [reportGeneratedAt, setReportGeneratedAt] = useState(() => new Date());

    useEffect(() => {
        const originalTitle = document.title;
        document.body.classList.add("analytics-report-print-active");
        const prepareReport = () => {
            flushSync(() => setReportGeneratedAt(new Date()));
            document.title = `TerminalSight_SAMPLE_Analytics_${dateRange.replace(/ /g, "_")}`;
        };
        const restoreTitle = () => { document.title = originalTitle; };
        window.addEventListener("beforeprint", prepareReport);
        window.addEventListener("afterprint", restoreTitle);
        return () => {
            document.body.classList.remove("analytics-report-print-active");
            window.removeEventListener("beforeprint", prepareReport);
            window.removeEventListener("afterprint", restoreTitle);
            restoreTitle();
        };
    }, [dateRange]);

    const handleExportOccupancy = async () => {
        if (DEMO_MODE || isExporting) return;
        setIsExporting(true);
        setExportError("");
        setExportStatus("");
        try {
            const response = await fetch("/api/export/occupancy-csv", {
                headers: { Authorization: `Bearer ${sessionStorage.getItem("terminalsight-export-token") || ""}` },
                signal: AbortSignal.timeout(60000),
            });
            if (!response.ok) {
                throw new Error(response.status === 401
                    ? "Your export session expired. Sign out and sign in again."
                    : "Unable to export occupancy logs. Please try again.");
            }
            if (!response.headers.get("Content-Type")?.includes("text/csv")) {
                throw new Error("The server did not return a CSV file. Please try again.");
            }
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            try {
                link.href = url;
                link.download = "occupancy_logs.csv";
                document.body.appendChild(link);
                link.click();
                setExportStatus("Download started: occupancy_logs.csv");
                window.dispatchEvent(new Event("terminalsight:csv-exported"));
            } finally {
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
        } catch (error) {
            setExportError(error instanceof Error ? error.message : "Unable to export occupancy logs.");
        } finally {
            setIsExporting(false);
        }
    };


    const handleExportCSV = () => {
        const headers = [
            "Sample Violation ID",
            "Date",
            "Time",
            "Slot ID",
            "Vehicle Type",
            "Overstay Duration",
        ];
        const csvContent = [
            headers.join(","),
            ...MOCK_VIOLATION_LOGS.map(
                (log) =>
                    `"${log.id}","${log.date}","${log.time}","${log.slot}","${log.vehicle}","${log.overstay}"`,
            ),
        ].join("\n");

        const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const dateStr = new Date().toISOString().split("T")[0];
        link.href = url;
        link.setAttribute("download", `TerminalSight_SAMPLE_Analytics_ViolationLogs_${dateStr}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    return (<>
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 className="text-slate-800 font-bold text-lg">
                        Analytics Dashboard · Sample Data
                    </h2>
                    <p className="text-slate-500 text-sm">
                        Demonstration of charts and reporting
                    </p>
                </div>
                <div className="flex items-center gap-2 print:hidden">
                    <div className="relative">
                        <select
                            aria-label="Sample chart period"
                            value={dateRange}
                            onChange={(e) => setDateRange(e.target.value as any)}
                            className="appearance-none flex items-center gap-2 bg-white border border-slate-200 text-slate-600 pl-9 pr-8 py-1.5 max-sm:min-h-11 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                        >
                            <option value="Today">Sample: Today</option>
                            <option value="Last 7 Days">Sample: Last 7 Days</option>
                            <option value="This Month">Sample: This Month</option>
                        </select>
                        <Calendar
                            size={16}
                            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                        />
                    </div>
                </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 print:break-inside-avoid">
                <p className="font-semibold text-slate-800">Sample data — demonstration only</p>
                <p>All statistics, charts, comparisons and violation entries on this page are examples, not recorded terminal activity. The period selector changes the sample chart set only.</p>
            </div>

            <div className="flex flex-wrap items-center gap-3 print:hidden">
                <button
                    onClick={handleExportOccupancy}
                    disabled={DEMO_MODE || isExporting}
                    aria-busy={isExporting}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-4 py-2 max-sm:min-h-11 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-60 disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600"
                >
                    {isExporting ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                    {isExporting ? "Exporting..." : "Export Saved Occupancy Records (CSV)"}
                </button>
                <span className="text-xs text-slate-500">Exports saved occupancy records, separate from the sample charts and selected period. Recent camera detections may not appear; this is not a complete terminal history.</span>
                {exportError && <p role="alert" className="w-full text-sm text-red-600">{exportError}</p>}
                <p role="status" className="w-full text-sm text-emerald-700">{exportStatus}</p>
            </div>

            {/* KPI Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-5">
                <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col gap-2 print:break-inside-avoid">
                    <div className="flex items-center gap-2 text-emerald-600 mb-1">
                        <Clock size={18} />
                        <span className="text-sm font-semibold text-slate-600">
                            Sample Avg Turnaround Time
                        </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                        <span className="text-3xl font-extrabold text-slate-800">
                            {currentData.avgOverall}
                        </span>
                        <span className="text-xs font-semibold text-slate-400 uppercase tracking-widest">
                            Overall
                        </span>
                    </div>
                    <div className="flex items-center gap-3 mt-auto pt-2 border-t border-slate-100">
                        <span className="text-xs text-slate-500">
                            <strong className="text-slate-700">Bus:</strong>{" "}
                            {currentData.avgBus}
                        </span>
                        <span className="text-xs text-slate-500">
                            <strong className="text-slate-700">UV:</strong>{" "}
                            {currentData.avgUV}
                        </span>
                    </div>
                </div>

                <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col gap-2 print:break-inside-avoid">
                    <div className="flex items-center gap-2 text-emerald-600 mb-1">
                        <Activity size={18} />
                        <span className="text-sm font-semibold text-slate-600">
                            Sample Daily Slot Utilization
                        </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                        <span className="text-3xl font-extrabold text-slate-800">
                            {currentData.utilization}%
                        </span>
                        <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded-full ${currentData.utilization >= 80 ? "text-emerald-500 bg-emerald-50" : "text-amber-500 bg-amber-50"}`}
                        >
                            {currentData.utilChange}
                        </span>
                    </div>
                    <div className="mt-auto pt-2 border-t border-slate-100">
                        <div className="w-full bg-slate-100 rounded-full h-1.5 mt-1">
                            <div
                                className={`h-1.5 rounded-full ${currentData.utilization >= 80 ? "bg-emerald-500" : "bg-amber-500"}`}
                                style={{ width: `${currentData.utilization}%` }}
                            ></div>
                        </div>
                    </div>
                </div>

                <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col gap-2 print:break-inside-avoid">
                    <div className="flex items-center gap-2 text-red-600 mb-1">
                        <ShieldAlert size={18} />
                        <span className="text-sm font-semibold text-slate-600">
                            Sample Violations · {dateRange}
                        </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                        <span className="text-3xl font-extrabold text-slate-800">
                            {currentData.violations}
                        </span>
                        <span
                            className={`text-xs font-semibold px-2 py-0.5 rounded-full ${currentData.violChange.includes("-") ? "text-red-500 bg-red-50" : "text-amber-500 bg-amber-50"}`}
                        >
                            {currentData.violChange}
                        </span>
                    </div>
                    <div className="flex items-center gap-3 mt-auto pt-2 border-t border-slate-100">
                        <span className="text-xs text-slate-500">
                            <strong className="text-slate-700">Bus:</strong>{" "}
                            {currentData.violBus}
                        </span>
                        <span className="text-xs text-slate-500">
                            <strong className="text-slate-700">UV:</strong>{" "}
                            {currentData.violUV}
                        </span>
                    </div>
                </div>
            </div>

            {/* Charts */}
            {/* Each chart needs about 640 px, so they sit side by side only from 1536 px. */}
            <div className="grid grid-cols-1 gap-3 sm:gap-5 2xl:grid-cols-2 print:flex print:flex-col print:gap-8">
                <div className="min-w-0 bg-white p-5 rounded-xl border border-slate-200 shadow-sm print:break-inside-avoid overflow-hidden">
                    <h3 className="text-sm font-bold text-slate-800 mb-4">
                        Sample Vehicle Volume by Time
                    </h3>
                    <ScrollX label="Sample vehicle volume chart"><div className={`relative w-full h-64 print:h-64 ${CHART_MIN_WIDTH}`}>
                        <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                                data={currentData.peak}
                                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                            >
                                <CartesianGrid
                                    strokeDasharray="3 3"
                                    vertical={false}
                                    stroke="#e2e8f0"
                                />
                                <XAxis
                                    dataKey="time"
                                    axisLine={false}
                                    tickLine={false}
                                    tick={AXIS_TICK}
                                    tickFormatter={shortHourLabel}
                                    interval={0}
                                    dy={10}
                                />
                                <YAxis
                                    axisLine={false}
                                    tickLine={false}
                                    tick={AXIS_TICK}
                                />
                                <RechartsTooltip
                                    cursor={{ fill: "#f1f5f9" }}
                                    contentStyle={{
                                        borderRadius: "8px",
                                        border: "none",
                                        boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                                    }}
                                />
                                <Bar
                                    dataKey="volume"
                                    fill="#6366f1"
                                    radius={[4, 4, 0, 0]}
                                    barSize={30}
                                />
                            </BarChart>
                        </ResponsiveContainer>
                    </div></ScrollX>
                </div>

                <div className="min-w-0 bg-white p-5 rounded-xl border border-slate-200 shadow-sm print:break-inside-avoid overflow-hidden">
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="text-sm font-bold text-slate-800">
                            Sample Avg Loading Duration vs Limit
                        </h3>
                        <span className="text-[10px] max-sm:text-xs font-semibold text-red-500 bg-red-50 px-2 py-0.5 rounded border border-red-200">
                            Example 15m Limit
                        </span>
                    </div>
                    <ScrollX label="Sample loading duration chart"><div className={`relative w-full h-64 print:h-64 ${CHART_MIN_WIDTH}`}>
                        <ResponsiveContainer width="100%" height="100%">
                            <LineChart
                                data={currentData.duration}
                                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
                            >
                                <CartesianGrid
                                    strokeDasharray="3 3"
                                    vertical={false}
                                    stroke="#e2e8f0"
                                />
                                <XAxis
                                    dataKey="time"
                                    axisLine={false}
                                    tickLine={false}
                                    tick={AXIS_TICK}
                                    tickFormatter={shortHourLabel}
                                    interval={0}
                                    dy={10}
                                />
                                <YAxis
                                    axisLine={false}
                                    tickLine={false}
                                    tick={AXIS_TICK}
                                />
                                <RechartsTooltip
                                    contentStyle={{
                                        borderRadius: "8px",
                                        border: "none",
                                        boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                                    }}
                                />
                                <Legend
                                    iconType="circle"
                                    wrapperStyle={{ fontSize: "11px", paddingTop: "10px" }}
                                />
                                <Line
                                    type="monotone"
                                    name="Bus Avg (m)"
                                    dataKey="avgBus"
                                    stroke="#f59e0b"
                                    strokeWidth={3}
                                    dot={{ r: 4 }}
                                    activeDot={{ r: 6 }}
                                />
                                <Line
                                    type="monotone"
                                    name="UV Avg (m)"
                                    dataKey="avgUV"
                                    stroke="#10b981"
                                    strokeWidth={3}
                                    dot={{ r: 4 }}
                                    activeDot={{ r: 6 }}
                                />
                                {/* 15m threshold line */}
                                <Line
                                    type="monotone"
                                    name="Threshold"
                                    dataKey={() => 15}
                                    stroke="#ef4444"
                                    strokeWidth={1}
                                    strokeDasharray="5 5"
                                    dot={false}
                                    activeDot={false}
                                />
                            </LineChart>
                        </ResponsiveContainer>
                    </div></ScrollX>
                </div>
            </div>

            {/* Table */}
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col print:break-inside-avoid">
                <div className="px-4 py-4 sm:px-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
                    <h3 className="text-sm font-bold text-slate-800">
                        Sample Violation Entries
                    </h3>
                    <div className="relative print:hidden">
                        <button
                            onClick={() => setShowExportMenu(!showExportMenu)}
                            className="flex items-center gap-2 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 px-3 py-1.5 max-sm:min-h-11 rounded-lg text-xs font-bold transition-colors"
                        >
                            <Download size={14} />
                            Export Sample CSV/PDF
                        </button>
                        {showExportMenu && (
                            <div className="absolute right-0 top-full mt-1 w-40 bg-white rounded-lg shadow-lg border border-slate-200 overflow-hidden z-10">
                                <button
                                    onClick={() => {
                                        handleExportCSV();
                                        setShowExportMenu(false);
                                    }}
                                    className="w-full text-left px-4 py-2 max-sm:py-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                    Download Sample CSV
                                </button>
                                <button
                                    onClick={() => {
                                        setShowExportMenu(false);
                                        window.print();
                                    }}
                                    className="w-full text-left px-4 py-2 max-sm:py-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 border-t border-slate-100"
                                >
                                    Print / Save Sample PDF
                                    <span className="mt-1 block text-[10px] max-sm:text-xs font-normal text-slate-500">A4 portrait report · 2 pages</span>
                                </button>
                            </div>
                        )}
                    </div>
                </div>
                <ScrollX label="Sample violation entries table" className="print:h-auto print:max-h-none">
                    <table className="w-full whitespace-nowrap text-left border-collapse print:w-full">
                        <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase tracking-wider font-bold">
                                <th className={`${STICKY_FIRST} bg-slate-50 px-5 py-3`}>Violation ID</th>
                                <th className="px-5 py-3">Date</th>
                                <th className="px-5 py-3">Time</th>
                                <th className="px-5 py-3">Slot ID</th>
                                <th className="px-5 py-3">Vehicle Type</th>
                                <th className="px-5 py-3">Overstay Duration</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-sm">
                            {MOCK_VIOLATION_LOGS.map((log) => (
                                <tr
                                    key={log.id}
                                    className="group/row hover:bg-slate-50/50 transition-colors"
                                >
                                    <td className={`${STICKY_FIRST} bg-white group-hover/row:bg-slate-50 ${CELL} font-mono font-medium text-slate-700`}>
                                        {log.id}
                                    </td>
                                    <td className={`${CELL} text-slate-600`}>{log.date}</td>
                                    <td className={`${CELL} text-slate-600`}>{log.time}</td>
                                    <td className={CELL}>
                                        <span className="inline-flex items-center justify-center w-6 h-6 rounded bg-slate-100 text-slate-700 font-bold text-xs">
                                            {log.slot}
                                        </span>
                                    </td>
                                    <td className={CELL}>
                                        <div className="flex items-center gap-1.5">
                                            {log.vehicle === "Bus" ? (
                                                <Bus size={14} className="text-amber-500" />
                                            ) : (
                                                <Car size={14} className="text-emerald-500" />
                                            )}
                                            <span className="font-medium text-slate-700">
                                                {log.vehicle}
                                            </span>
                                        </div>
                                    </td>
                                    <td className={CELL}>
                                        <span className="inline-flex items-center gap-1.5 bg-red-50 text-red-700 font-semibold text-xs px-2.5 py-1 rounded-full border border-red-100">
                                            <Timer size={12} />
                                            {log.overstay}
                                        </span>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </ScrollX>
            </div>
        </div>
        {typeof document !== "undefined" && createPortal(
            <AnalyticsPrintReport period={dateRange} data={currentData} violations={MOCK_VIOLATION_LOGS} generatedAt={reportGeneratedAt} />,
            document.body,
        )}
    </>);
}


import { routeLabel } from "../../utils/publicDisplay";
import {
    CheckCircle2,
    Timer,
    ShieldAlert,
    Bus,
    Car,
    MapPin,
    Clock,
    Activity,
    AlertTriangle,
} from "lucide-react";
import { Bay } from "../../types";
import { formatTimer } from "../../utils/helpers";
import { isSampleMonitoredBay } from "../../utils/monitoringCoverage";

export function BayCard({ bay, highlighted = false }: { bay: Bay; highlighted?: boolean }) {
    if (!isSampleMonitoredBay(bay)) {
        return <div id={`bay-${bay.id}`} tabIndex={-1} className={`flex min-h-40 flex-col rounded-xl border-2 border-slate-600 bg-slate-900/50 p-4 text-slate-300 ${highlighted ? "ring-4 ring-sky-500 ring-offset-4" : ""}`}>
            <span className="text-xs font-bold tracking-widest uppercase">Bay {bay.id}</span>
            <div className="flex flex-1 flex-col items-center justify-center gap-2 py-3 text-center">
                <p className="text-sm font-semibold">Not monitored</p>
                <p className="text-xs text-slate-400">Camera offline or no current monitoring</p>
            </div>
        </div>;
    }
    const isAvailable = bay.status === "Available";
    const isOccupied = bay.status === "Occupied";
    const isOverstaying = bay.status === "Overstaying";
    // Confirmed by the backend over several seconds; the title text comes from the backend.
    const wrongType = bay.wrongVehicleType ? bay.alerts?.find(alert => alert.type === "wrong_vehicle_type") : undefined;

    const cardBase =
        "relative flex min-w-0 flex-col rounded-xl border-2 p-3 sm:p-4 transition-all duration-300 select-none";

    const cardStyle = isAvailable
        ? `${cardBase} bg-emerald-50 border-emerald-400 shadow-sm`
        : isOccupied
            ? `${cardBase} bg-amber-50 border-amber-400 shadow-md`
            : `${cardBase} bg-red-50 border-red-500 shadow-lg`;

    return (
        <div id={`bay-${bay.id}`} tabIndex={-1} className={`${cardStyle} ${highlighted ? "ring-4 ring-sky-500 ring-offset-4" : ""}`}>
            {/* Overstay pulse ring */}
            {isOverstaying && (
                <span className="absolute inset-0 rounded-xl border-2 border-red-500 animate-ping opacity-30 pointer-events-none motion-reduce:hidden" />
            )}

            {/* Bay header */}
            <div className="flex flex-wrap items-center justify-between gap-1 mb-2">
                <span
                    className={`whitespace-nowrap text-xs font-bold tracking-widest uppercase ${isAvailable
                            ? "text-emerald-700"
                            : isOccupied
                                ? "text-amber-700"
                                : "text-red-700"
                        }`}
                >
                    Bay {bay.id}
                </span>

                {isAvailable && (
                    <span className="flex items-center gap-1 whitespace-nowrap text-[10px] max-sm:text-xs font-semibold bg-emerald-500 text-white px-2 py-0.5 rounded-full">
                        <CheckCircle2 size={10} /> Available
                    </span>
                )}
                {isOccupied && (
                    <span className="flex items-center gap-1 whitespace-nowrap text-[10px] max-sm:text-xs font-semibold bg-amber-500 text-white px-2 py-0.5 rounded-full">
                        <Timer size={10} /> Occupied
                    </span>
                )}
                {isOverstaying && (
                    <span className="flex items-center gap-1 whitespace-nowrap text-[10px] max-sm:text-xs font-semibold bg-red-600 text-white px-2 py-0.5 rounded-full animate-pulse">
                        <ShieldAlert size={10} /> Overstaying
                    </span>
                )}
            </div>

            {/* Available body */}
            {isAvailable && (
                <div className="flex flex-col items-center justify-center flex-1 py-3 gap-1">
                    <div className="w-10 h-10 rounded-full bg-emerald-200 flex items-center justify-center">
                        <CheckCircle2 size={22} className="text-emerald-600" />
                    </div>
                    <p className="text-emerald-700 font-semibold text-sm mt-1">
                        Open Slot
                    </p>
                    <p className="text-emerald-500 text-[11px] max-sm:text-xs">Ready for entry</p>
                </div>
            )}

            {/* Occupied / Overstaying body */}
            {(isOccupied || isOverstaying) && (
                <div className="flex flex-col gap-2 flex-1">
                    <div className="flex items-center gap-2">
                        {bay.vehicleType === "Bus" ? (
                            <Bus
                                size={16}
                                className={isOccupied ? "text-amber-600" : "text-red-600"}
                            />
                        ) : (
                            <Car
                                size={16}
                                className={isOccupied ? "text-amber-600" : "text-red-600"}
                            />
                        )}
                        <span
                            className={`text-sm font-bold ${isOccupied ? "text-amber-800" : "text-red-800"}`}
                        >
                            {bay.vehicleType}
                        </span>
                    </div>

                    <div className="flex items-start gap-1.5" title={routeLabel(bay)}>
                        <MapPin
                            size={12}
                            className={`mt-0.5 shrink-0 ${isOccupied ? "text-amber-500" : "text-red-500"}`}
                        />
                        <span
                            className={`line-clamp-3 min-w-0 break-words text-[11px] max-sm:text-xs ${isOccupied ? "text-amber-700" : "text-red-700"}`}
                        >
                            {routeLabel(bay)}
                        </span>
                    </div>

                    <div
                        className={`mt-auto rounded-lg px-2 py-2 sm:px-3 flex flex-wrap items-center justify-between gap-x-2 ${isOccupied ? "bg-amber-100" : "bg-red-100"
                            }`}
                    >
                        <Clock
                            size={13}
                            className={isOccupied ? "text-amber-600" : "text-red-600"}
                        />
                        <span
                            className={`flex flex-wrap items-baseline justify-end gap-x-1 font-mono text-sm font-bold ${isOccupied ? "text-amber-800" : "text-red-800"}`}
                        >
                            {isOccupied
                                ? <>{formatTimer(bay.timeRemaining!)} <span className="font-sans text-[11px] max-sm:text-xs font-semibold">remaining</span></>
                                : <>-{formatTimer(bay.timeRemaining!)} <span className="font-sans text-[11px] max-sm:text-xs font-semibold">overstayed</span></>}
                        </span>
                    </div>

                    {wrongType && (
                        <div role="status" title={wrongType.message} className="flex flex-col gap-0.5 rounded-lg border-2 border-amber-600 bg-white px-3 py-1.5 text-amber-800">
                            <span className="flex items-center gap-1.5 text-[10px] max-sm:text-xs font-bold tracking-wide uppercase">
                                <AlertTriangle size={12} /> {wrongType.title}
                            </span>
                            {bay.allowedVehicleType && (
                                <span className="text-[11px] max-sm:text-xs font-semibold">Allowed: {bay.allowedVehicleType}</span>
                            )}
                        </div>
                    )}

                    {isOverstaying && (
                        <div className="flex items-center gap-1.5 bg-red-600 text-white rounded-lg px-2 sm:px-3 py-1.5">
                            <Activity size={12} className="shrink-0 animate-pulse" />
                            <span className="min-w-0 text-[10px] max-sm:text-xs font-bold leading-tight tracking-wide uppercase">
                                Audio Alert Triggered
                            </span>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

import { passengerStatus, publicTimer, routeLabel } from "../../utils/publicDisplay";
import { Bay } from "../../types";
import { Bus, Car } from "lucide-react";
import { isSampleMonitoredBay } from "../../utils/monitoringCoverage";

// Card size per screen: phones wrap 3 per row, 640-1279 px show 5 in a row, and from 1280 px
// (laptops and TVs) the card height and text follow the screen so drivers can read it from afar.
// The row container in PublicSignageView pads its sides by the slant's overhang (tan 15° × height / 2 = 0.134 × 40vh ≈ 5.5vh at xl).
const CARD = "relative h-44 w-[calc((100%-1rem)/3)] shrink-0 sm:h-56 sm:w-auto sm:flex-1 xl:h-[40vh] -skew-x-[15deg] border-2 rounded-xl overflow-hidden min-w-0";
// The card is slanted; each line is straightened on its own (skew-x-[15deg]), so every line stays
// centered inside the slanted outline instead of a straight box whose corners would be cut off.
const LINE = "skew-x-[15deg] max-w-full";

export function PublicBayCard({ bay }: { bay: Bay }) {
    if (!isSampleMonitoredBay(bay)) {
        return <div className={`${CARD} border-slate-600 bg-slate-900/60 flex flex-col items-center justify-center gap-3 px-2 text-center text-slate-300`}>
            <h3 className={`${LINE} text-lg font-black sm:text-xl xl:text-[1.5vw]`}>BAY {bay.id}</h3>
            <p className={`${LINE} text-xs font-bold sm:text-sm xl:text-[max(0.75rem,0.9vw)]`}>NOT MONITORED</p>
        </div>;
    }
    const isAvailable = bay.status === "Available";
    const isOccupied = bay.status === "Occupied";
    const isOverstaying = bay.status === "Overstaying";

    // Determine colors based on state
    let cardClass = "";
    let textClass = "";
    const statusText = passengerStatus(bay);

    if (isAvailable) {
        cardClass =
            "bg-emerald-500/10 border-emerald-500 shadow-[inset_0_0_40px_rgba(16,185,129,0.1),0_0_20px_rgba(16,185,129,0.2)]";
        textClass = "text-emerald-400";

    } else if (isOccupied) {
        cardClass =
            "bg-amber-400/10 border-amber-400 shadow-[inset_0_0_40px_rgba(251,191,36,0.1),0_0_20px_rgba(251,191,36,0.2)]";
        textClass = "text-amber-400";

    } else if (isOverstaying) {
        cardClass =
            "bg-red-500/20 border-red-500 shadow-[inset_0_0_60px_rgba(239,68,68,0.2),0_0_30px_rgba(239,68,68,0.4)]";
        textClass = "text-red-500";

    }

    if (statusText === "DEPARTING") {
        cardClass = "bg-orange-500/20 border-orange-400 shadow-lg";
        textClass = "text-orange-200";
    }

    return (
        <div className={`${CARD} transition-all ${cardClass} backdrop-blur-sm`}>
            <div className="absolute inset-0 flex flex-col items-center justify-between gap-1 px-2 py-3 text-center sm:py-4 xl:py-[2vh]">
                <h3 className={`${LINE} text-white font-black text-lg sm:text-xl xl:text-[1.7vw] 2xl:text-[1.9vw] tracking-tighter drop-shadow-md whitespace-nowrap`}>
                    BAY {bay.id}
                </h3>

                {!isAvailable && bay.vehicleType ? (
                    <div className={`${LINE} flex items-center gap-1.5 bg-slate-900/60 px-2 py-1 xl:px-[0.6vw] xl:py-[0.4vh] rounded-full border border-slate-700 whitespace-nowrap`}>
                        {bay.vehicleType === "Bus" ? (
                            <Bus className="max-sm:hidden xl:max-2xl:hidden h-3.5 w-3.5 xl:h-[1vw] xl:w-[1vw] text-emerald-400 flex-shrink-0" />
                        ) : (
                            <Car className="max-sm:hidden xl:max-2xl:hidden h-3.5 w-3.5 xl:h-[1vw] xl:w-[1vw] text-emerald-400 flex-shrink-0" />
                        )}
                        <span className="text-white font-bold text-xs sm:text-sm xl:text-[max(0.75rem,0.85vw)]">
                            {bay.vehicleType}
                        </span>
                    </div>
                ) : (
                    <div className="h-6"></div> // Spacer to keep layout balanced
                )}

                {!isAvailable && <div className={`${LINE} line-clamp-2 xl:line-clamp-3 break-words px-1 text-xs font-bold leading-tight text-white sm:text-sm xl:text-[1.05vw]`}>{routeLabel(bay)}</div>}
                {!isAvailable && <div className={`${LINE} font-mono text-xl font-black text-white sm:text-2xl xl:text-[2vw] 2xl:text-[2.3vw]`}>{publicTimer(bay)}</div>}

                <div className={`${LINE} font-black text-xs sm:text-sm xl:text-[0.95vw] 2xl:text-[1.05vw] tracking-wide ${textClass} drop-shadow-md whitespace-nowrap`}>
                    {statusText}
                </div>

                {isOverstaying && (
                    <div className="absolute inset-0 bg-red-500/20 animate-pulse pointer-events-none"></div>
                )}
            </div>
        </div>
    );
}

import type { Bay } from '../../types';
import { Bus, Users, Clock } from 'lucide-react';
import { formatClock, formatDate } from '../../utils/helpers';
import { passengerStatus, publicStatusClasses, publicTimer, routeLabel } from '../../utils/publicDisplay';
import { isSampleMonitoredBay } from '../../utils/monitoringCoverage';
import { SampleCoverageNotice } from '../ui/SampleCoverageNotice';

// One markup for every screen: a table from 640 px up; below that (max-sm:) each row is
// restyled as a stacked card. Nothing is rendered twice, so text and screen readers see one list.
const ROW = 'bg-slate-900 max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-2 max-sm:rounded-xl max-sm:border-l-4 max-sm:px-4 max-sm:py-3';
const CELL = 'px-3 py-3 lg:px-5 2xl:py-2 max-sm:p-0';
const BAY_CELL = `rounded-l-xl border-l-4 ${CELL} text-2xl font-black xl:text-3xl 2xl:text-4xl max-sm:rounded-none max-sm:border-0`;
const STATUS_CELL = `${CELL} max-sm:col-start-2 max-sm:row-start-1 max-sm:justify-self-end`;
// Long names (over 32 characters) use a smaller, still large, size so a TV row stays one or two lines.
const LONG_ROUTE = 32;
const PhoneLabel = ({ text }: { text: string }) => <span className="mr-2 text-sm font-bold uppercase tracking-widest text-slate-400 sm:hidden">{text}</span>;

export function PublicView({ bays, now, live }: { bays: Bay[]; now: Date; live: boolean }) {
    // From lg the page is exactly one screen tall: the list fills it and scrolls inside only if it must.
    return <div className="flex min-h-screen flex-col bg-slate-950 font-sans text-white lg:h-screen">
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b-4 border-emerald-500 bg-slate-900 px-4 py-4 sm:px-8 sm:py-5 xl:px-12">
            <div className="flex min-w-0 items-center gap-3 sm:gap-5">
                <div className="shrink-0 rounded-2xl bg-emerald-600 p-3 sm:p-4"><Bus size={32} className="h-6 w-6 sm:h-8 sm:w-8" /></div>
                <div className="min-w-0"><p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-400 sm:text-sm">TerminalSight / Public View</p><h1 className="text-xl font-black sm:text-2xl xl:text-4xl">Panabo City Bus Terminal</h1><p className="mt-1 flex items-center gap-2 text-base text-slate-300 sm:text-lg"><Users size={20} className="shrink-0" />Passenger Boarding Information</p></div>
            </div>
            <div className="flex flex-wrap items-baseline gap-x-3 sm:block sm:text-right"><p className="font-mono text-2xl font-bold sm:text-3xl xl:text-4xl">{formatClock(now)}</p><p className="text-sm text-slate-400 sm:mt-1 xl:text-lg">{formatDate(now)}</p></div>
        </header>
        <div className="px-3 pt-3 sm:px-6 xl:px-10"><SampleCoverageNotice dark /></div>
        {!live && <div role="status" className="bg-amber-400/15 px-4 py-3 text-center font-semibold text-amber-200 sm:px-8">Live updates unavailable. Please confirm bay information with terminal staff.</div>}
        <main className="min-h-0 flex-1 px-3 py-4 sm:px-6 lg:overflow-y-auto lg:py-2 xl:px-10">
            <table className="w-full border-separate border-spacing-y-2 text-left max-sm:block lg:h-full">
                <thead className="max-sm:sr-only"><tr className="text-sm uppercase tracking-widest text-slate-400 xl:text-lg">
                    <th className="px-3 pb-2 lg:px-5">Bay</th><th className="px-3 pb-2 lg:px-5">Route / Destination</th><th className="px-3 pb-2 lg:px-5">Vehicle</th><th className="px-3 pb-2 lg:px-5">Status</th><th className="px-3 pb-2 text-right lg:px-5">Time</th>
                </tr></thead>
                <tbody className="max-sm:flex max-sm:flex-col max-sm:gap-2">{bays.map(bay => {
                    const bayNumber = <><PhoneLabel text="Bay" />{String(bay.id).padStart(2, '0')}</>;
                    if (!isSampleMonitoredBay(bay)) return <tr key={bay.id} className={`${ROW} text-slate-400 max-sm:border-slate-600`}>
                        <td className={`${BAY_CELL} border-slate-600`}>{bayNumber}</td>
                        <td className={`${CELL} text-lg max-sm:col-span-2 max-sm:text-base`} colSpan={2}>Camera offline or no current monitoring</td>
                        <td className={`${STATUS_CELL} whitespace-nowrap text-base font-bold xl:text-xl`}>NOT MONITORED</td>
                        <td className={`rounded-r-xl ${CELL} text-right text-2xl max-sm:hidden`}>—</td>
                    </tr>;
                    const status = passengerStatus(bay);
                    // A free bay is one line on phones: its route, vehicle and time cells are only dashes.
                    const phoneHidden = bay.status === 'Available' ? 'max-sm:hidden' : '';
                    return <tr key={bay.id} className={`${ROW} max-sm:border-emerald-600`}>
                        <td className={`${BAY_CELL} border-emerald-600`}>{bayNumber}</td>
                        <td className={`${CELL} ${routeLabel(bay).length > LONG_ROUTE ? 'text-[clamp(1rem,1.25vw,1.7rem)]' : 'text-[clamp(1.1rem,1.7vw,2.3rem)]'} font-bold max-sm:col-span-2 max-sm:text-xl ${bay.route ? 'text-white' : 'text-slate-400'} ${phoneHidden}`}>
                            {routeLabel(bay)}
                            {bay.status !== 'Available' && bay.route && !!bay.routeDetails?.length &&
                                <span className="ml-3 inline-block text-[0.75em] font-semibold text-emerald-300 max-sm:ml-0 max-sm:block">· {bay.routeDetails.join(' · ')}</span>}
                        </td>
                        <td className={`${CELL} whitespace-nowrap text-lg text-slate-300 xl:text-2xl 2xl:text-3xl ${phoneHidden}`}>{bay.status === 'Available' ? '\u2014' : bay.vehicleType || 'Vehicle'}</td>
                        <td className={STATUS_CELL}><span className={`inline-block rounded-lg border px-3 py-2 text-base font-bold tracking-wide xl:text-xl 2xl:text-2xl ${publicStatusClasses[status]}`}>{status}</span></td>
                        <td className={`rounded-r-xl ${CELL} text-right font-mono text-2xl font-bold tabular-nums xl:text-3xl 2xl:text-4xl max-sm:col-start-2 max-sm:row-start-3 ${phoneHidden}`}><PhoneLabel text="Time" />{publicTimer(bay)}</td>
                    </tr>;
                })}</tbody>
            </table>
        </main>
        <footer className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-800 bg-slate-900 px-4 py-3 text-sm text-slate-300 sm:px-8 sm:py-4 xl:text-lg"><span className="flex items-center gap-2"><Clock size={20} className="shrink-0 text-emerald-400" />Please be ready at your bay before the loading timer ends.</span><span className="font-semibold text-emerald-400">Travel safely.</span></footer>
    </div>;
}

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FocusEvent, PointerEvent } from "react";
import { DEMO_MODE } from '../../demo';
import type { SystemStatus } from "../../notifications/model";
import {
    LayoutDashboard,
    Camera,
    AlertTriangle,
    BarChart2,
    Settings,
    Bus,
    Wifi,
    Cloud,
    ChevronRight,
    MonitorUp,
    Users,
    ExternalLink,
    LogOut,
    History,
    X,
} from "lucide-react";
import {
    DRAWER_QUERY, FULL_WIDTH, PEEK_CLOSE_MS, PEEK_OPEN_MS, RAIL_WIDTH, SLIDE_MOTION, forgetOldSidebarPrefs,
} from "./sidebarPrefs";

export const NAV_ITEMS = [
    { id: "dashboard", icon: LayoutDashboard, label: "Dashboard" },
    { id: "camera", icon: Camera, label: "Camera Zones" },
    { id: "violations", icon: AlertTriangle, label: "Violation Logs" },
    { id: "activity", icon: History, label: "Activity Logs" },
    { id: "analytics", icon: BarChart2, label: "Analytics" },
    { id: "settings", icon: Settings, label: "Settings" },
];

const NAV_ID = "admin-sidebar-nav";
// Width and label fades; switched off when the system asks for reduced motion.
const MOTION = SLIDE_MOTION;

// The hosted demo never touches browser storage (memory only).
function sidebarStorage(): Storage | null {
    if (DEMO_MODE) return null;
    try { return window.localStorage; } catch { return null; }
}

/** True on phone-width windows and touch devices (DRAWER_QUERY). Server rendering and tests (no matchMedia) get the rail layout. */
function useDrawerLayout(): boolean {
    const query = () => typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(DRAWER_QUERY) : null;
    const [drawer, setDrawer] = useState(() => query()?.matches ?? false);
    useEffect(() => {
        const media = query();
        if (!media) return;
        const update = () => setDrawer(media.matches);
        update();
        media.addEventListener("change", update);
        return () => media.removeEventListener("change", update);
    }, []);
    return drawer;
}

type Tone = "ok" | "warn" | "bad";
const DOT: Record<Tone, string> = { ok: "bg-emerald-400", warn: "bg-amber-400", bad: "bg-red-400" };
const TEXT: Record<Tone, string> = { ok: "text-emerald-400", warn: "text-amber-400", bad: "text-red-400" };

/** Status box text and colours. Green: online or connected. Yellow: not configured, checking, unknown
 *  or the hosted demo. Red: offline or a sync error. Uses the existing status values only. */
export function systemTones(system: SystemStatus, demo = DEMO_MODE): { local: [string, Tone]; cloud: [string, Tone] } {
    if (demo) return { local: ["Demo only", "warn"], cloud: ["Not connected", "warn"] };
    const local: Tone = system.local === "Online" ? "ok" : system.local === "Offline" ? "bad" : "warn";
    // Without the local backend the cloud state is unknown.
    if (system.local !== "Online") return { local: [system.local, local], cloud: ["Unknown", "warn"] };
    const { connection, state } = system.cloud;
    const cloud: Tone = state === "Sync Error" || connection === "Offline" ? "bad"
        : connection === "Online" ? "ok" : "warn";
    return { local: [system.local, local], cloud: [state, cloud] };
}

function isFocusVisible(element: EventTarget | null): boolean {
    try { return element instanceof Element && element.matches(":focus-visible"); } catch { return false; }
}

export function Sidebar({
    hostedAdmin = false,
    activeTab,
    setActiveTab,
    onLogout,
    system,
    onSystemDetails,
    initialOpen = false,
    onOpenChange,
    drawerOpen = false,
    onDrawerClose,
}: {
    hostedAdmin?: boolean;
    activeTab: string;
    setActiveTab: (tab: string) => void;
    onLogout: () => void;
    system: SystemStatus;
    onSystemDetails: () => void;
    /** Tests only: render the rail already opened. */
    initialOpen?: boolean;
    /** Tablets and up: called when the rail opens or closes, so the header title can move with it. */
    onOpenChange?: (open: boolean) => void;
    /** Phones and touch devices: whether the slide-in drawer is open (opened from the header's menu button). */
    drawerOpen?: boolean;
    onDrawerClose?: () => void;
}) {
    // Tablets and up: the sidebar is always the rail; "peek" shows it at full width over the content.
    const [peek, setPeek] = useState(initialOpen);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const panel = useRef<HTMLElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    // Phones and touch devices: a drawer over the content. Mouse devices from 768 px: the hover rail.
    const drawer = useDrawerLayout();
    const shown = drawer && drawerOpen;
    // Kept in a ref so the clock's once-a-second re-render does not re-run the focus effect below.
    const closeDrawerRef = useRef(onDrawerClose);
    useEffect(() => { closeDrawerRef.current = onDrawerClose; });
    const closeDrawer = () => closeDrawerRef.current?.();

    const railOpen = !drawer && peek;
    const open = drawer || peek; // labels visible
    const clearTimer = () => { clearTimeout(timer.current); timer.current = undefined; };
    useEffect(() => clearTimer, []);
    // The old saved "collapsed / expand on hover" choice is no longer used; remove it once.
    useEffect(() => { forgetOldSidebarPrefs(sidebarStorage()); }, []);
    // Switching to the phone drawer closes the rail.
    useEffect(() => { if (drawer) { clearTimer(); setPeek(false); } }, [drawer]);
    // Tell the header whether the rail is open. A layout effect runs before the browser paints,
    // so the header title starts moving in the same frame as the sidebar.
    const openChangeRef = useRef(onOpenChange);
    useEffect(() => { openChangeRef.current = onOpenChange; });
    useLayoutEffect(() => { openChangeRef.current?.(railOpen); }, [railOpen]);
    // Escape closes the open rail wherever focus is.
    useEffect(() => {
        if (!railOpen) return;
        const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") { clearTimer(); setPeek(false); } };
        document.addEventListener("keydown", escape);
        return () => document.removeEventListener("keydown", escape);
    }, [railOpen]);
    // Turning a phone to a wider layout closes the drawer, so it does not reappear later.
    useEffect(() => { if (!drawer && drawerOpen) closeDrawerRef.current?.(); }, [drawer, drawerOpen]);
    // Open drawer: focus moves in, Tab stays inside, Escape closes, and focus returns afterwards.
    useEffect(() => {
        if (!shown) return;
        const previous = document.activeElement as HTMLElement | null;
        closeButton.current?.focus();
        const keyboard = (event: globalThis.KeyboardEvent) => {
            if (event.key === "Escape") { closeDrawerRef.current?.(); return; }
            if (event.key !== "Tab" || !panel.current) return;
            const items = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input:not([disabled])")];
            if (!items.length) return;
            const first = items[0], last = items[items.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        };
        document.addEventListener("keydown", keyboard);
        return () => {
            document.removeEventListener("keydown", keyboard);
            // Back to the menu button: a tap does not always focus it (iOS), so "previous" may be the page itself.
            const opener = document.querySelector<HTMLElement>('button[aria-controls="admin-drawer"]');
            (opener ?? previous)?.focus();
        };
    }, [shown]);

    const closePeek = () => { clearTimer(); setPeek(false); };

    // Mouse only: a touch or pen tap would open the rail and press a button at the same time.
    const onPointerEnter = (event: PointerEvent) => {
        if (drawer || event.pointerType !== "mouse") return;
        clearTimer();
        timer.current = setTimeout(() => setPeek(true), PEEK_OPEN_MS);
    };
    const onPointerLeave = (event: PointerEvent) => {
        if (drawer || event.pointerType !== "mouse") return;
        clearTimer();
        timer.current = setTimeout(() => setPeek(false), PEEK_CLOSE_MS);
    };
    // Keyboard focus in the rail shows the labels; a mouse click does not (no :focus-visible).
    const onFocus = (event: FocusEvent) => {
        if (!drawer && isFocusVisible(event.target)) { clearTimer(); setPeek(true); }
    };
    const onBlur = (event: FocusEvent) => {
        if (!drawer && !panel.current?.contains(event.relatedTarget as Node | null)) closePeek();
    };

    const label = (text: string) => (
        <span className={`flex-1 text-left whitespace-nowrap transition-opacity ${MOTION} ${open ? "opacity-100" : "opacity-0"}`}>{text}</span>
    );
    const tip = (text: string) => (open ? undefined : text);
    const { local: [localState, localTone], cloud: [cloudState, cloudTone] } = systemTones(system);
    const logoutLabel = hostedAdmin ? "Sign Out" : DEMO_MODE ? "Back to Sign In" : "Log Out";
    const profileLabel = hostedAdmin ? "Hosted administrator" : DEMO_MODE ? "Demo visitor" : "Admin";

    return (
        // The slot reserves the rail's space; opening widens only the panel, so the content never moves.
        // On phones the slot takes no space and the panel slides in over the content.
        <div
            className="relative shrink-0 print-hide"
            style={{ width: drawer ? 0 : RAIL_WIDTH }}
        >
            {shown && <div aria-hidden="true" onClick={closeDrawer} className="fixed inset-0 z-[55] bg-slate-900/50" style={{ animation: "fade-in 200ms ease-out both" }} />}
            <aside
                ref={panel}
                id="admin-drawer"
                aria-label="Admin navigation"
                role={shown ? "dialog" : undefined}
                aria-modal={shown ? true : undefined}
                inert={drawer && !drawerOpen}
                data-open={railOpen}
                data-drawer={drawer || undefined}
                onPointerEnter={onPointerEnter}
                onPointerLeave={onPointerLeave}
                onFocus={onFocus}
                onBlur={onBlur}
                className={drawer
                    ? `fixed inset-y-0 left-0 z-[60] flex flex-col overflow-x-hidden overflow-y-auto bg-slate-900 transition-transform ${MOTION} ${drawerOpen ? "translate-x-0 shadow-2xl shadow-black/40" : "-translate-x-full"}`
                    // Above the header (z-50), so the whole panel, logo block included, opens as one.
                    : `absolute inset-y-0 left-0 z-[51] flex flex-col overflow-x-hidden overflow-y-auto bg-slate-900 transition-[width,box-shadow] ${MOTION} ${peek ? "shadow-2xl shadow-black/40" : ""}`}
                style={{ width: open ? FULL_WIDTH : RAIL_WIDTH }}
            >
                {/* Branding: one row in both states, so the logo stays put while the panel widens. */}
                <div className="border-b border-slate-700/60 px-4 py-6">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 shrink-0 rounded-lg bg-emerald-600 flex items-center justify-center shadow-lg" title={tip("TerminalSight Admin Console")}>
                            <Bus size={18} className="text-white" />
                        </div>
                        <div aria-hidden={!open || undefined} className={`flex-1 min-w-0 whitespace-nowrap transition-opacity ${MOTION} ${open ? "opacity-100" : "opacity-0"}`}>
                            <p className="text-white font-bold text-sm leading-tight">
                                TerminalSight
                            </p>
                            <p className="text-slate-400 text-[10px] tracking-widest uppercase">
                                Admin Console
                            </p>
                        </div>
                        {drawer && <button
                            ref={closeButton}
                            type="button"
                            onClick={closeDrawer}
                            aria-label="Close menu"
                            title="Close menu"
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-emerald-400"
                        >
                            <X size={20} />
                        </button>}
                    </div>
                </div>

                <button
                    // In the drawer, close it first so the status dialog does not open on top of it.
                    onClick={() => { if (drawer) closeDrawer(); onSystemDetails(); }}
                    disabled={DEMO_MODE}
                    aria-label="Open local and cloud system status"
                    title={tip(`Local System: ${localState} · Cloud Sync: ${cloudState}`)}
                    className={`mt-4 rounded-lg bg-slate-800 text-left text-xs hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-emerald-400 ${open ? "mx-4 space-y-2 px-3 py-3" : "mx-3 flex flex-col items-center gap-3 py-3"}`}
                >
                    {open ? (
                        <>
                            <div className="flex items-center justify-between gap-2 whitespace-nowrap"><span className="flex items-center gap-2 text-slate-300"><Wifi size={12} />Local System</span><span data-tone={localTone} className={TEXT[localTone]}>{localState}</span></div>
                            <div className="flex items-center justify-between gap-2 whitespace-nowrap"><span className="flex items-center gap-2 text-slate-300"><Cloud size={12} />Cloud Sync</span><span data-tone={cloudTone} className={TEXT[cloudTone]}>{cloudState}</span></div>
                        </>
                    ) : (
                        <>
                            <span className="relative text-slate-300">
                                <Wifi size={16} />
                                <span aria-hidden="true" data-tone={localTone} className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ${DOT[localTone]}`} />
                            </span>
                            <span className="relative text-slate-300">
                                <Cloud size={16} />
                                <span aria-hidden="true" data-tone={cloudTone} className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ${DOT[cloudTone]}`} />
                            </span>
                        </>
                    )}
                </button>

                {/* Navigation */}
                <nav id={NAV_ID} className="flex-1 px-3 mt-6 flex flex-col gap-1 pb-4">
                    <p className={`text-slate-500 text-[10px] font-bold uppercase tracking-widest px-3 mb-2 whitespace-nowrap transition-opacity ${MOTION} ${open ? "opacity-100" : "opacity-0"}`}>
                        Main Menu
                    </p>
                    {NAV_ITEMS.map(({ id, icon: Icon, label: text }) => {
                        const active = activeTab === id;
                        return (
                            <button
                                key={id}
                                onClick={() => { closePeek(); setActiveTab(id); if (drawer) closeDrawer(); }}
                                title={tip(text)}
                                aria-current={active ? "page" : undefined}
                                className={`w-full flex items-center gap-3 px-3 ${drawer ? "py-3" : "py-2.5"} rounded-lg text-sm font-medium overflow-hidden transition-all duration-150 group ${active
                                        ? "bg-emerald-600 text-white shadow-md shadow-emerald-500/30"
                                        : "text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                                    }`}
                            >
                                <Icon size={17} className="shrink-0" />
                                {label(text)}
                                {active && open && <ChevronRight size={14} className="shrink-0 opacity-60" />}
                            </button>
                        );
                    })}

                    <div className={`mt-auto pt-4 flex flex-col gap-1 ${drawer ? "[&>button]:py-3" : ""}`}>
                        <button
                            onClick={() => window.open("/public-view", "_blank", "noopener,noreferrer")}
                            title={tip("Launch Public View")}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-bold overflow-hidden transition-all duration-150 bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30"
                        >
                            <Users size={17} className="shrink-0" />
                            {label("Launch Public View")}
                            {open && <ExternalLink size={14} className="shrink-0 opacity-70" />}
                        </button>
                        <button
                            onClick={() =>
                                window.open("/signage", "_blank", "noopener,noreferrer")
                            }
                            title={tip("Launch Public Display")}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-bold overflow-hidden transition-all duration-150 bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600/30"
                        >
                            <MonitorUp size={17} className="shrink-0" />
                            {label("Launch Public Display")}
                            {open && <ExternalLink size={14} className="shrink-0 opacity-70" />}
                        </button>

                        <button
                            onClick={onLogout}
                            title={tip(logoutLabel)}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium overflow-hidden transition-all duration-150 text-slate-500 hover:text-red-400 hover:bg-red-900/20"
                        >
                            <LogOut size={17} className="shrink-0" />
                            {label(logoutLabel)}
                        </button>
                    </div>
                </nav>

                {/* Footer */}
                <div className="px-4 py-4 border-t border-slate-700/60">
                    <div className="flex items-center gap-3" title={tip(`${profileLabel} · Panabo City Terminal`)}>
                        <div className="w-8 h-8 shrink-0 rounded-full bg-emerald-500/20 flex items-center justify-center">
                            <span className="text-emerald-300 text-xs font-bold">AD</span>
                        </div>
                        <div className={`whitespace-nowrap transition-opacity ${MOTION} ${open ? "opacity-100" : "opacity-0"}`}>
                            <p className="text-slate-200 text-xs font-semibold">{profileLabel}</p>
                            <p className="text-slate-500 text-[10px]">Panabo City Terminal</p>
                        </div>
                    </div>
                </div>
            </aside>
        </div>
    );
}

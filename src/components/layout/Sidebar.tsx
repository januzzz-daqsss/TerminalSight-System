import { useEffect, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent, PointerEvent } from "react";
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
    ChevronRight,
    MonitorUp,
    Users,
    ExternalLink,
    LogOut,
    History,
    PanelLeftClose,
    PanelLeftOpen,
    X,
} from "lucide-react";
import {
    DRAWER_QUERY, FULL_WIDTH, PEEK_CLOSE_MS, PEEK_OPEN_MS, RAIL_WIDTH, NARROW_WIDTH,
    readSidebarPrefs, writeSidebarPrefs, type SidebarPrefs,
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
const MOTION = "duration-200 ease-out motion-reduce:transition-none";

// The hosted demo never touches browser storage (memory only).
function sidebarStorage(): Storage | null {
    if (DEMO_MODE) return null;
    try { return window.localStorage; } catch { return null; }
}

function viewportWidth(): number {
    return typeof window !== "undefined" && typeof window.innerWidth === "number" ? window.innerWidth : NARROW_WIDTH;
}

/** True on phone-width windows. Server rendering and tests (no matchMedia) get the rail layout. */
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
    initialPrefs,
    drawerOpen = false,
    onDrawerClose,
}: {
    hostedAdmin?: boolean;
    activeTab: string;
    setActiveTab: (tab: string) => void;
    onLogout: () => void;
    system: SystemStatus;
    onSystemDetails: () => void;
    /** Tests only: start from these preferences instead of reading storage. */
    initialPrefs?: SidebarPrefs;
    /** Phones only: whether the slide-in drawer is open (opened from the header's menu button). */
    drawerOpen?: boolean;
    onDrawerClose?: () => void;
}) {
    const [prefs, setPrefs] = useState<SidebarPrefs>(() => initialPrefs ?? readSidebarPrefs(sidebarStorage(), viewportWidth()));
    // Peek: the collapsed rail temporarily shown at full width as an overlay.
    const [peek, setPeek] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const panel = useRef<HTMLElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    // Phones: a drawer over the content. Tablets and up: the rail / expanded sidebar as before.
    const drawer = useDrawerLayout();
    const shown = drawer && drawerOpen;
    // Kept in a ref so the clock's once-a-second re-render does not re-run the focus effect below.
    const closeDrawerRef = useRef(onDrawerClose);
    useEffect(() => { closeDrawerRef.current = onDrawerClose; });
    const closeDrawer = () => closeDrawerRef.current?.();

    const collapsed = prefs.collapsed;
    const open = drawer || !collapsed || peek; // labels visible
    const clearTimer = () => { clearTimeout(timer.current); timer.current = undefined; };
    useEffect(() => clearTimer, []);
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
    const update = (change: Partial<SidebarPrefs>) => {
        const next = { ...prefs, ...change };
        setPrefs(next);
        writeSidebarPrefs(sidebarStorage(), next);
    };
    // Expanding (also from a peek) pins the sidebar open; collapsing returns to the rail.
    const toggle = () => { closePeek(); update({ collapsed: !collapsed }); };

    // Mouse only: touch and pen have no hover, so they use the toggle.
    const onPointerEnter = (event: PointerEvent) => {
        if (drawer || !collapsed || !prefs.hoverPeek || event.pointerType !== "mouse") return;
        clearTimer();
        timer.current = setTimeout(() => setPeek(true), PEEK_OPEN_MS);
    };
    const onPointerLeave = (event: PointerEvent) => {
        if (drawer || !collapsed || event.pointerType !== "mouse") return;
        clearTimer();
        timer.current = setTimeout(() => setPeek(false), PEEK_CLOSE_MS);
    };
    // Keyboard focus in the rail shows the labels; a mouse click does not (no :focus-visible).
    const onFocus = (event: FocusEvent) => {
        if (!drawer && collapsed && isFocusVisible(event.target)) { clearTimer(); setPeek(true); }
    };
    const onBlur = (event: FocusEvent) => {
        if (!drawer && collapsed && !panel.current?.contains(event.relatedTarget as Node | null)) closePeek();
    };
    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape" && peek) closePeek();
    };

    const label = (text: string) => (
        <span className={`flex-1 text-left whitespace-nowrap transition-opacity ${MOTION} ${open ? "opacity-100" : "opacity-0"}`}>{text}</span>
    );
    const tip = (text: string) => (open ? undefined : text);
    const localState = DEMO_MODE ? "Demo only" : system.local;
    const cloudState = DEMO_MODE ? 'Not connected' : system.local === 'Online' ? system.cloud.state : 'Unknown';
    const localOk = system.local === 'Online' && !DEMO_MODE;
    const logoutLabel = hostedAdmin ? "Sign Out" : DEMO_MODE ? "Back to Sign In" : "Log Out";
    const profileLabel = hostedAdmin ? "Hosted administrator" : DEMO_MODE ? "Demo visitor" : "Admin";

    return (
        // The slot reserves layout space; peeking widens only the panel, so the content never moves.
        // On phones the slot takes no space and the panel slides in over the content.
        <div
            className={`relative shrink-0 print-hide transition-[width] ${MOTION}`}
            style={{ width: drawer ? 0 : collapsed ? RAIL_WIDTH : FULL_WIDTH }}
        >
            {shown && <div aria-hidden="true" onClick={closeDrawer} className="fixed inset-0 z-[55] bg-slate-900/50" style={{ animation: "fade-in 200ms ease-out both" }} />}
            <aside
                ref={panel}
                id="admin-drawer"
                aria-label="Admin navigation"
                role={shown ? "dialog" : undefined}
                aria-modal={shown ? true : undefined}
                inert={drawer && !drawerOpen}
                data-collapsed={collapsed}
                data-peek={peek}
                data-drawer={drawer || undefined}
                onPointerEnter={onPointerEnter}
                onPointerLeave={onPointerLeave}
                onFocus={onFocus}
                onBlur={onBlur}
                onKeyDown={onKeyDown}
                className={drawer
                    ? `fixed inset-y-0 left-0 z-[60] flex flex-col overflow-x-hidden overflow-y-auto bg-slate-900 transition-transform ${MOTION} ${drawerOpen ? "translate-x-0 shadow-2xl shadow-black/40" : "-translate-x-full"}`
                    : `absolute inset-y-0 left-0 z-50 flex flex-col overflow-x-hidden overflow-y-auto bg-slate-900 transition-[width,box-shadow] ${MOTION} ${peek ? "shadow-2xl shadow-black/40" : ""}`}
                style={{ width: open ? FULL_WIDTH : RAIL_WIDTH }}
            >
                {/* Branding and collapse toggle */}
                <div className={`border-b border-slate-700/60 py-6 ${open ? "px-6" : "px-4"}`}>
                    <div className={`flex gap-3 ${open ? "items-center" : "flex-col items-center"}`}>
                        <div className="w-9 h-9 shrink-0 rounded-lg bg-emerald-600 flex items-center justify-center shadow-lg" title={tip("TerminalSight Admin Console")}>
                            <Bus size={18} className="text-white" />
                        </div>
                        {open && (
                            <div className="flex-1 min-w-0 whitespace-nowrap">
                                <p className="text-white font-bold text-sm leading-tight">
                                    TerminalSight
                                </p>
                                <p className="text-slate-400 text-[10px] tracking-widest uppercase">
                                    Admin Console
                                </p>
                            </div>
                        )}
                        {drawer ? <button
                            ref={closeButton}
                            type="button"
                            onClick={closeDrawer}
                            aria-label="Close menu"
                            title="Close menu"
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-emerald-400"
                        >
                            <X size={20} />
                        </button> : <button
                            type="button"
                            onClick={toggle}
                            aria-expanded={!collapsed}
                            aria-controls={NAV_ID}
                            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-2 focus-visible:outline-emerald-400"
                        >
                            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
                        </button>}
                    </div>
                </div>

                <button
                    // In the drawer, close it first so the status dialog does not open on top of it.
                    onClick={() => { if (drawer) closeDrawer(); onSystemDetails(); }}
                    disabled={DEMO_MODE}
                    aria-label="Open local and cloud system status"
                    title={tip(`Local System: ${localState} · Cloud Sync: ${cloudState}`)}
                    className={`mt-4 rounded-lg bg-slate-800 text-left text-xs hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-emerald-400 ${open ? "mx-4 space-y-2 px-3 py-3" : "mx-3 flex justify-center py-3"}`}
                >
                    {open ? (
                        <>
                            <div className="flex items-center justify-between gap-2 whitespace-nowrap"><span className="flex items-center gap-2 text-slate-300"><Wifi size={12} />Local System</span><span className={system.local === 'Online' ? 'text-emerald-400' : 'text-amber-400'}>{localState}</span></div>
                            <div className="flex items-center justify-between gap-2 whitespace-nowrap"><span className="text-slate-300">Cloud Sync</span><span className={system.cloud.state === 'Synced' && system.local === 'Online' ? 'text-emerald-400' : 'text-amber-400'}>{cloudState}</span></div>
                        </>
                    ) : (
                        <span className="relative text-slate-300">
                            <Wifi size={16} />
                            <span aria-hidden="true" className={`absolute -right-1 -top-1 h-2 w-2 rounded-full ${localOk ? "bg-emerald-400" : "bg-amber-400"}`} />
                        </span>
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

                {open && !drawer && (
                    <label className="flex items-center justify-between gap-2 px-4 py-2 border-t border-slate-700/60 text-[11px] text-slate-400 whitespace-nowrap cursor-pointer">
                        <span>Expand on hover when collapsed</span>
                        <input
                            type="checkbox"
                            role="switch"
                            checked={prefs.hoverPeek}
                            onChange={(event) => update({ hoverPeek: event.target.checked })}
                            className="h-4 w-4 accent-emerald-500"
                        />
                    </label>
                )}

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

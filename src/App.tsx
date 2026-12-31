import { HostedAuthProvider } from './auth/HostedAuthProvider';
import { HostedAccess } from './auth/HostedAccess';
import { capabilities } from './auth/capabilities';
import { DEMO_MODE, DEMO_DESCRIPTION, demoBays } from './demo';
import { PublicView } from "./components/views/PublicView";
import { useNotifications } from "./notifications/useNotifications";
import { NotificationStack, SystemDetails } from "./notifications/NotificationUI";
import type { Notice, Target } from "./notifications/model";
import { useState, useEffect, useCallback, lazy, Suspense } from "react";
import { Bay } from "./types";
import { initialBays } from "./mockData";
import { formatClock, formatDate } from "./utils/helpers";
import { Sidebar, NAV_ITEMS } from "./components/layout/Sidebar";
import { Header } from "./components/layout/Header";
import { AdminLogin } from "./components/views/AdminLogin";
import { PublicSignageView } from "./components/views/PublicSignageView";
import { DashboardView } from "./components/views/DashboardView";
import { logLogout } from "./activity/api";
import { readStored, savedTab, TAB_KEY, TOKEN_KEY, verifySession } from "./auth/session";

// Heavy secondary views load on first open, keeping login and public screens fast.
const AnalyticsView = lazy(() => import("./components/views/AnalyticsView").then(m => ({ default: m.AnalyticsView })));
const CameraZonesView = lazy(() => import("./components/views/CameraZonesView").then(m => ({ default: m.CameraZonesView })));
const ViolationLogsView = lazy(() => import("./components/views/ViolationLogsView").then(m => ({ default: m.ViolationLogsView })));
const ActivityLogsView = lazy(() => import("./components/views/ActivityLogsView").then(m => ({ default: m.ActivityLogsView })));
const SettingsView = lazy(() => import("./components/views/SettingsView").then(m => ({ default: m.SettingsView })));

export default function App() {
    const path = window.location.pathname;
    // Public hosted routes never mount Supabase; all other hosted entry points
    // share the existing administrator gate, including / and /admin.
    if (DEMO_MODE && !['/demo', '/public-view', '/signage'].includes(path)) {
        return <HostedAuthProvider><HostedAccess>{logout => <TerminalApp hostedLogout={logout} />}</HostedAccess></HostedAuthProvider>;
    }
    return <TerminalApp demoVisitor={DEMO_MODE && path === '/demo'} />;
}

function TerminalApp({ hostedLogout, demoVisitor = false }: { hostedLogout?: () => void; demoVisitor?: boolean }) {
    const isPublic = ['/signage', '/public-view'].includes(window.location.pathname);
    const [isAuthenticated, setIsAuthenticated] = useState(false);
    // After a reload, a saved local token is checked with the backend before showing the login page.
    const [checkingSession, setCheckingSession] = useState(() => !DEMO_MODE && !hostedLogout && !isPublic && !!readStored(TOKEN_KEY));
    const access = capabilities(hostedLogout ? 'hosted-admin' : demoVisitor ? 'demo-visitor' : isAuthenticated ? 'local-admin' : null, DEMO_MODE);
    const [now, setNow] = useState(new Date());
    const [bays, setBays] = useState<Bay[]>(DEMO_MODE ? demoBays : initialBays);
    const [activeTab, setActiveTab] = useState(() => savedTab(readStored(TAB_KEY), NAV_ITEMS.map(item => item.id)));
    useEffect(() => {
        if (!checkingSession) return;
        let stopped = false;
        void verifySession(readStored(TOKEN_KEY) ?? '').then(result => {
            if (stopped) return;
            if (result === 'valid') setIsAuthenticated(true);
            else if (result === 'invalid') { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* optional */ } }
            setCheckingSession(false);
        });
        return () => { stopped = true; };
    }, [checkingSession]);
    useEffect(() => {
        try { sessionStorage.setItem(TAB_KEY, activeTab); } catch { /* Storage is optional. */ }
    }, [activeTab]);
    const [liveDataReady, setLiveDataReady] = useState(false);
    const [showSystem, setShowSystem] = useState(false);
    const closeSystem = useCallback(() => setShowSystem(false), []);
    // Phones and touch devices: the navigation drawer opened from the header's menu button.
    const [drawerOpen, setDrawerOpen] = useState(false);
    const closeDrawer = useCallback(() => setDrawerOpen(false), []);
    // Tablets and up: the rail is open (hover or keyboard focus); the header title moves with it.
    const [railOpen, setRailOpen] = useState(false);
    const [focusTarget, setFocusTarget] = useState<{ target: Target; nonce: number } | null>(null);
    const notifications = useNotifications(bays, access.canOperateTerminal && !isPublic, liveDataReady);
    const inspectNotice = (notice: Notice) => {
        notifications.markRead(notice.id);
        if (notice.target?.kind === 'system') setShowSystem(true);
        else if (notice.target?.kind === 'activity') setActiveTab('activity');
        else if (notice.target) {
            setActiveTab(notice.target.kind === 'bay' ? 'dashboard' : 'camera');
            setFocusTarget({ target: notice.target, nonce: Date.now() });
        }
    };
    useEffect(() => {
        if (!focusTarget || focusTarget.target.kind === 'system' || focusTarget.target.kind === 'activity') return;
        const { target } = focusTarget;
        const frame = requestAnimationFrame(() => {
            const element = document.getElementById(`${target.kind}-${target.id}`);
            element?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            element?.focus({ preventScroll: true });
        });
        const timer = setTimeout(() => setFocusTarget(null), 5000);
        return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
    }, [focusTarget]);

    // Every display polls the same snapshot; no separate browser countdown can drift.
    useEffect(() => {
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        let controller: AbortController;
        const clock = setInterval(() => setNow(new Date()), 1000);
        if (DEMO_MODE) return () => clearInterval(clock);
        const poll = async () => {
            controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 5000);
            try {
                const response = await fetch('/api/bays', { signal: controller.signal, cache: 'no-store' });
                if (!response.ok) throw new Error('Bay data unavailable');
                const data: { bays: Bay[] } = await response.json();
                if (!Array.isArray(data.bays) || data.bays.length !== 10) throw new Error('Invalid bay data');
                if (stopped) return;
                setBays(previous => data.bays.map(bay => ({ ...bay,
                    audioPlayed: bay.status !== 'Available' && previous.find(old => old.id === bay.id)?.sessionId === bay.sessionId
                        ? previous.find(old => old.id === bay.id)?.audioPlayed : false,
                })));
                setLiveDataReady(true);
            } catch {
                if (!stopped) {
                    setLiveDataReady(false);
                    setBays(previous => previous.map(bay => ({ ...bay, monitored: false })));
                }
            } finally {
                clearTimeout(timeout);
                if (!stopped) timer = setTimeout(poll, 1000);
            }
        };
        void poll();
        return () => { stopped = true; controller?.abort(); clearTimeout(timer); clearInterval(clock); };
    }, []);

    // Text-to-Speech (TTS) PA System Logic
    useEffect(() => {
        if (!access.canOperateTerminal || isPublic || !liveDataReady) return;

        const savedSettings = localStorage.getItem("terminalsight-settings");
        const settings = savedSettings ? JSON.parse(savedSettings) : { paVolume: 80, language: "bisaya" };

        let updated = false;
        const nextBays = bays.map((bay) => {
            if (bay.monitored === true && bay.status === "Overstaying" && !bay.audioPlayed) {
                const utterance = new SpeechSynthesisUtterance(
                    `Attention. Bay ${bay.id}, ${bay.vehicleType || "Vehicle"}, you have exceeded the loading limit. Please depart immediately.`,
                );
                
                utterance.volume = settings.paVolume / 100;

                window.speechSynthesis.speak(utterance);
                updated = true;
                return { ...bay, audioPlayed: true };
            }
            return bay;
        });

        if (updated) {
            setBays(nextBays);
        }
    }, [bays, liveDataReady, isPublic, access.canOperateTerminal]);

    if (window.location.pathname === "/signage") {
        return <PublicSignageView bays={bays} now={now} live={liveDataReady || DEMO_MODE} />;
    }

    if (window.location.pathname === "/public-view") {
        return <PublicView bays={bays} now={now} live={liveDataReady || DEMO_MODE} />;
    }

    if (checkingSession) {
        return <p role="status" className="flex h-screen items-center justify-center gap-3 bg-slate-50 text-sm font-semibold text-slate-500">
            <span aria-hidden="true" className="h-5 w-5 rounded-full border-2 border-emerald-500/30 border-t-amber-500 border-r-emerald-500 animate-spin motion-reduce:animate-none" />
            Restoring your session…
        </p>;
    }

    if (!access.canViewDashboard) {
        return <AdminLogin
            onLogin={() => { if (!DEMO_MODE) setIsAuthenticated(true); }}
        />;
    }

    return (
        <div className="flex h-screen print:h-auto bg-slate-50 overflow-hidden print:overflow-visible font-sans">
            <Sidebar
                system={notifications.system}
                hostedAdmin={!!hostedLogout}
                onSystemDetails={() => { if (access.canOperateTerminal) setShowSystem(true); }}
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                drawerOpen={drawerOpen}
                onDrawerClose={closeDrawer}
                onOpenChange={setRailOpen}
                onLogout={() => {
                    if (hostedLogout) { hostedLogout(); return; }
                    if (DEMO_MODE) { window.location.replace('/'); return; }
                    // Record the sign-out first (best effort, at most a few seconds); logout always completes.
                    void logLogout().finally(() => {
                        try { sessionStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TAB_KEY); } catch { /* optional */ }
                        setActiveTab("dashboard");
                        setIsAuthenticated(false);
                    });
                }}
            />

            {/* Right panel */}
            <div className="relative flex flex-col flex-1 min-w-0">
                <Header
                    title={activeTab === "dashboard" ? "Terminal Overview" : NAV_ITEMS.find(item => item.id === activeTab)?.label ?? "Terminal Overview"}
                    clock={formatClock(now)}
                    date={formatDate(now)}
                    notices={notifications.notices}
                    markRead={notifications.markRead}
                    markUnread={notifications.markUnread}
                    markAllRead={notifications.markAllRead}
                    inspect={inspectNotice}
                    onMenu={() => setDrawerOpen(true)}
                    menuOpen={drawerOpen}
                    railOpen={railOpen}
                />

                {hostedLogout && <p role="status" className="px-3 py-2 bg-emerald-50 text-emerald-900 sm:px-5">Hosted administrator · Recorded-data snapshot (read-only) · No live terminal synchronization</p>}
                {/* Dashboard and Camera Zones show the same notice themselves (SampleCoverageNotice); show it once. */}
                {DEMO_MODE && !['dashboard', 'camera'].includes(activeTab) && <aside role="status" className="shrink-0 border-b border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900 sm:px-5"><strong>Hosted demonstration.</strong> {DEMO_DESCRIPTION}</aside>}
                {/* Floating overlay below the header: it never moves or resizes the content. */}
                <NotificationStack banners={notifications.banners} dismiss={notifications.dismiss} inspect={inspectNotice} />
                {showSystem && <SystemDetails system={notifications.system} close={closeSystem} testNotification={notifications.testNotification} />}
                {/* Scrollable content */}
                <main className="flex-1 overflow-y-auto print:overflow-visible print:p-0 p-3 space-y-5 sm:p-5">
                    <Suspense fallback={<p role="status" className="flex items-center gap-3 text-sm font-semibold text-slate-500">
                        <span aria-hidden="true" className="h-5 w-5 rounded-full border-2 border-emerald-500/30 border-t-amber-500 border-r-emerald-500 animate-spin motion-reduce:animate-none" />
                        Loading…
                    </p>}>
                    {activeTab === "dashboard" && <DashboardView bays={bays} focusedBay={focusTarget?.target.kind === "bay" ? focusTarget.target.id : undefined} />}
                    {activeTab === "analytics" && <AnalyticsView />}
                    {activeTab === "camera" && <CameraZonesView canConfigure={access.canOperateTerminal} health={notifications.system.cameras} localOnline={notifications.system.local === "Online"} focusedCamera={focusTarget?.target.kind === "camera" ? focusTarget.target.id : undefined} />}
                    {activeTab === "violations" && <ViolationLogsView />}
                    {activeTab === "activity" && <ActivityLogsView />}
                    {activeTab === "settings" && (DEMO_MODE ? <><p className="text-sm font-semibold text-amber-800">Settings are read-only in this hosted demonstration.</p><fieldset disabled className="min-w-0"><SettingsView /></fieldset></> : <SettingsView />)}
                    </Suspense>
                </main>
            </div>
        </div>
    );
}

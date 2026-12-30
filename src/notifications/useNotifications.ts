import { DEMO_MODE } from '../demo';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bay } from '../types';
import { activityNotice, addBanner, BANNER_EXIT_MS, BAY_ALERT_TYPES, bayAlertNotices, bayAlertPrefix, cloudEvents, EventGate, initialSystem, leaveBanners, removeBanner } from './model';
import type { BannerEntry, Notice, NoticeInput, SystemStatus } from './model';
import { fetchActivityLogs } from '../activity/api';

// Notices and their read/unread state survive reloads and browser restarts (localStorage).
// The "ongoing issue" set stays per tab (sessionStorage), so a new session re-announces open issues.
const STORAGE = 'terminalsight-notifications-v1';
const NOTICES = 'terminalsight-notices-v2';
const ACTIVITY_SEEN = 'terminalsight-activity-seen-v1';
const ACTIVITY_POLL_MS = 5000;

function readJson(storage: Storage, key: string): Record<string, unknown> {
    try { return JSON.parse(storage.getItem(key) || '{}') ?? {}; } catch { return {}; }
}
function validNotice(item: unknown): item is Notice {
    const value = item as Notice;
    return !!value && typeof value.id === 'string' && typeof value.title === 'string' && typeof value.read === 'boolean';
}
function restore(): { notices: Notice[]; active: string[] } {
    if (DEMO_MODE) return { notices: [], active: [] };
    try {
        const saved = readJson(localStorage, NOTICES).notices;
        const legacy = readJson(sessionStorage, STORAGE);  // earlier versions kept everything per tab
        const notices = Array.isArray(saved) ? saved : Array.isArray(legacy.notices) ? legacy.notices : [];
        return { notices: notices.filter(validNotice).slice(0, 100), active: Array.isArray(legacy.active) ? legacy.active : [] };
    } catch { return { notices: [], active: [] }; }
}
function readSeen(): number | null {
    try {
        const value = Number(localStorage.getItem(ACTIVITY_SEEN));
        return localStorage.getItem(ACTIVITY_SEEN) !== null && Number.isInteger(value) && value >= 0 ? value : null;
    } catch { return null; }
}
function writeSeen(value: number) {
    try { localStorage.setItem(ACTIVITY_SEEN, String(value)); } catch { /* Storage is optional. */ }
}

export function useNotifications(bays: Bay[], enabled: boolean, liveDataReady: boolean) {
    const [notices, setNotices] = useState<Notice[]>(() => restore().notices);
    const [banners, setBanners] = useState<BannerEntry[]>([]);
    const exitTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const [system, setSystem] = useState<SystemStatus>(initialSystem);
    const gate = useRef(new EventGate());
    const restored = useRef(false);
    if (!restored.current) {
        gate.current.active = new Set(restore().active);
        restored.current = true;
    }
    const audio = useRef<AudioContext | null>(null);
    const lastSound = useRef(0);
    const previousSystem = useRef<SystemStatus | null>(null);
    const bayEpochs = useRef(new Map<number, string | null | undefined>());
    const sound = useCallback(() => {
        const context = audio.current;
        const now = Date.now();
        if (!context || context.state !== 'running' || now - lastSound.current < 10000) return;
        lastSound.current = now;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.connect(gain); gain.connect(context.destination);
        oscillator.frequency.setValueAtTime(740, context.currentTime);
        gain.gain.setValueAtTime(0.0001, context.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.3);
        oscillator.start(); oscillator.stop(context.currentTime + 0.32);
        oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    }, []);
    useEffect(() => {
        if (DEMO_MODE || !enabled) return;
        const unlock = () => {
            try {
                audio.current ??= new AudioContext();
                void audio.current.resume().catch(() => {});
            } catch { /* Alerts remain visible when browser audio is unavailable. */ }
        };
        window.addEventListener('pointerdown', unlock);
        window.addEventListener('keydown', unlock);
        return () => {
            window.removeEventListener('pointerdown', unlock);
            window.removeEventListener('keydown', unlock);
            void audio.current?.close().catch(() => {}); audio.current = null;
        };
    }, [enabled]);
    const publish = useCallback((input: NoticeInput, ongoing = false) => {
        if (ongoing && !gate.current.accept(input.key)) return;
        const notice: Notice = { ...input, id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`, createdAt: Date.now(), read: false };
        setNotices(items => [notice, ...items].slice(0, 100));
        if (notice.priority === 'high') {
            setBanners(items => addBanner(items, notice));
            sound();
        }
    }, [sound]);
    const resolve = useCallback((key: string) => {
        const existed = gate.current.resolve(key);
        if (existed) setBanners(items => leaveBanners(items, item => item.key === key));
        return existed;
    }, []);
    // Every way out (close, timeout, View details, resolved, pushed out) marks a banner as leaving;
    // it is removed once its exit animation has had time to play.
    useEffect(() => {
        for (const entry of banners) {
            const id = entry.notice.id;
            if (!entry.leaving || exitTimers.current.has(id)) continue;
            exitTimers.current.set(id, setTimeout(() => {
                exitTimers.current.delete(id);
                setBanners(items => removeBanner(items, id));
            }, BANNER_EXIT_MS));
        }
    }, [banners]);
    useEffect(() => {
        const timers = exitTimers.current;
        return () => { for (const timer of timers.values()) clearTimeout(timer); timers.clear(); };
    }, []);
    useEffect(() => {
        if (DEMO_MODE) return;
        try { localStorage.setItem(NOTICES, JSON.stringify({ notices })); } catch { /* Storage is optional. */ }
        try { sessionStorage.setItem(STORAGE, JSON.stringify({ active: [...gate.current.active] })); } catch { /* Storage is optional. */ }
    }, [notices, bays, system]);
    // Important Activity_Log entries (failed sign-in, password and setting changes) become notices.
    // The first poll in a browser only records the newest id, so old history is not replayed.
    useEffect(() => {
        if (DEMO_MODE || !enabled) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout>;
        let controller: AbortController;
        const poll = async () => {
            controller = new AbortController();
            try {
                const seen = readSeen();
                const { logs } = await fetchActivityLogs(seen === null ? { limit: 1 } : { afterId: seen, limit: 50 }, controller.signal);
                if (cancelled) return;
                const newest = logs.reduce((max, log) => Math.max(max, log.logId), seen ?? 0);
                if (seen !== null) {
                    for (const log of [...logs].sort((a, b) => a.logId - b.logId)) {
                        const notice = activityNotice(log);
                        if (notice) publish(notice);
                    }
                }
                writeSeen(newest);
            } catch { /* Signed out or backend unreachable: the status poll already reports outages. */ }
            finally { if (!cancelled) timer = setTimeout(poll, ACTIVITY_POLL_MS); }
        };
        void poll();
        return () => { cancelled = true; controller?.abort(); clearTimeout(timer); };
    }, [enabled, publish]);
    useEffect(() => {
        if (DEMO_MODE || !enabled || !liveDataReady) return;
        for (const bay of bays) {
            const session = bay.sessionId || 'legacy';
            const prefixes = BAY_ALERT_TYPES.map(type => bayAlertPrefix(type, bay.id));
            const changedEpoch = bayEpochs.current.has(bay.id) && bayEpochs.current.get(bay.id) !== bay.observationEpoch;
            bayEpochs.current.set(bay.id, bay.observationEpoch);
            if (changedEpoch) {
                for (const active of gate.current.active) if (prefixes.some(prefix => active.startsWith(`${prefix}:`))) resolve(active);
            }
            if (bay.monitored === false || bay.status === 'Unmonitored') continue;
            for (const active of gate.current.active) {
                for (const prefix of prefixes) {
                    if ((active === prefix || active.startsWith(`${prefix}:`)) && active !== `${prefix}:${session}`) resolve(active);
                }
            }
            // Overstay and wrong vehicle type: text from the backend's alert_messages.py.
            for (const notice of bayAlertNotices(bay)) publish(notice, true);
            // Occupied may fluctuate around a threshold; only departure ends this episode.
            if (!changedEpoch && bay.status === 'Available') {
                let cleared = false;
                for (const prefix of prefixes) cleared = resolve(`${prefix}:${session}`) || cleared;
                if (cleared) publish({ key: `${prefixes[0]}:${session}:resolved`, title: 'Bay Cleared', message: `Bay ${bay.id} is available again.`, priority: 'medium', target: { kind: 'bay', id: bay.id } });
            }
        }
    }, [bays, enabled, liveDataReady, publish, resolve]);
    useEffect(() => {
        if (DEMO_MODE || !enabled) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout>;
        let controller: AbortController;
        const poll = async () => {
            controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 5000);
            try {
                const response = await fetch('/api/system/status', { signal: controller.signal, cache: 'no-store' });
                if (!response.ok) throw new Error('Status unavailable');
                const next: SystemStatus = await response.json();
                if (!next.cloud || !Array.isArray(next.cameras) || next.local !== 'Online') throw new Error('Invalid status');
                if (cancelled) return;
                if (resolve('local:offline')) publish({ key: 'local:restored', title: 'Local System Restored', message: 'The local backend is responding again.', priority: 'medium', target: { kind: 'system' } });
                if (next.ocr?.state === 'Failed') publish({ key: 'ocr:failed', title: 'Route Recognition Unavailable', message: 'The local OCR service needs attention. Vehicle detection, timers and bay monitoring continue. Check the edge server OCR setup.', priority: 'high', target: { kind: 'system' } }, true);
                else if (next.ocr?.state === 'Ready' && resolve('ocr:failed')) publish({ key: 'ocr:restored', title: 'Route Recognition Restored', message: 'The local OCR service is available again.', priority: 'medium', target: { kind: 'system' } });
                for (const camera of next.cameras) {
                    const key = `camera:${camera.id}`;
                    if (camera.state === 'Disconnected' || camera.state === 'Unstable') publish({ key, title: camera.state === 'Disconnected' ? 'Camera Disconnected' : 'Camera Feed Unstable', message: `${camera.name}: ${camera.state.toLowerCase()}. Inspect the camera connection.`, priority: 'high', target: { kind: 'camera', id: camera.id } }, true);
                    else if (camera.state === 'Live' && resolve(key)) publish({ key: `${key}:restored`, title: 'Camera Reconnected', message: `${camera.name} is receiving frames again.`, priority: 'medium', target: { kind: 'camera', id: camera.id } });
                    else if (camera.state === 'Disabled') resolve(key);
                }
                if (next.cloud.connection !== 'Offline') resolve('cloud:offline');
                if (next.cloud.state !== 'Sync Error') resolve('cloud:error');
                for (const event of cloudEvents(previousSystem.current?.cloud ?? null, next.cloud)) publish(event, event.priority === 'high');
                previousSystem.current = next;
                setSystem(next);
            } catch {
                if (cancelled) return;
                setSystem(previous => ({ ...previous, local: 'Offline' }));
                publish({ key: 'local:offline', title: 'Local Backend Unreachable', message: 'Live monitoring cannot be verified. Displayed bay data may be stale. Check the edge server.', priority: 'high', target: { kind: 'system' } }, true);
            } finally {
                clearTimeout(timeout);
                if (!cancelled) timer = setTimeout(poll, 3000);
            }
        };
        void poll();
        return () => { cancelled = true; controller?.abort(); clearTimeout(timer); };
    }, [enabled, publish, resolve]);
    useEffect(() => {
        if (DEMO_MODE || !enabled) return;
        const handler = () => publish({ key: `csv:${Date.now()}`, title: 'CSV Export Ready', message: 'The occupancy CSV download has started.', priority: 'low' });
        window.addEventListener('terminalsight:csv-exported', handler);
        return () => window.removeEventListener('terminalsight:csv-exported', handler);
    }, [enabled, publish]);
    const dismiss = useCallback((id: string) => setBanners(items => leaveBanners(items, item => item.id === id)), []);
    const markRead = (id: string) => setNotices(items => items.map(item => item.id === id ? { ...item, read: true } : item));
    const markUnread = (id: string) => setNotices(items => items.map(item => item.id === id ? { ...item, read: false } : item));
    const markAllRead = () => setNotices(items => items.map(item => ({ ...item, read: true })));
    const testNotification = (scenario: 'overstay' | 'camera' | 'cloud' | 'info' | 'resolve' | 'burst') => {
        if (!import.meta.env.DEV) return;
        if (scenario === 'burst') {
            // Four high-priority test alerts at once, to check the 3-banner limit (the oldest slides out).
            // Fresh keys on every click, so the button can be pressed again without resolving first.
            const run = Date.now();
            for (let index = 1; index <= 4; index++)
                publish({ key: `test:burst:${run}:${index}`, title: `[TEST] Alert ${index} of 4`, message: 'Burst test. Nothing in the terminal changed.', priority: 'high', target: { kind: 'system' } });
            return;
        }
        if (scenario === 'resolve') {
            for (const key of ['test:overstay', 'test:camera', 'test:cloud']) resolve(key);
            publish({ key: 'test:recovery', title: '[TEST] Issues Resolved', message: 'Test alerts are reset. Trigger one again to test a new incident.', priority: 'medium' });
            return;
        }
        const samples: Record<Exclude<typeof scenario, 'resolve' | 'burst'>, NoticeInput> = {
            overstay: { key: 'test:overstay', title: '[TEST] Overstay Violation', message: 'Demo alert for Bay 1. Its actual occupancy and timer are unchanged.', priority: 'high', target: { kind: 'bay', id: 1 } },
            camera: { key: 'test:camera', title: '[TEST] Camera Disconnected', message: 'Demo alert for Northbound Cam 1. The video keeps running.', priority: 'high', target: { kind: 'camera', id: 1 } },
            cloud: { key: 'test:cloud', title: '[TEST] Cloud Connection Lost', message: 'Demo cloud alert. Open system details to inspect the actual connection status.', priority: 'high', target: { kind: 'system' } },
            info: { key: 'test:info', title: '[TEST] CSV Export Complete', message: 'Quiet informational test. No file was downloaded.', priority: 'low' },
        };
        publish(samples[scenario], scenario !== 'info');
    };
    return { notices, banners, system, dismiss, markRead, markUnread, markAllRead, testNotification };
}

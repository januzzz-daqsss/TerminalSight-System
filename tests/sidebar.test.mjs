import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test, before, after } from 'node:test';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    OLD_SIDEBAR_KEY, OPEN_SHIFT, FULL_WIDTH, RAIL_WIDTH, PEEK_OPEN_MS, PEEK_CLOSE_MS, DRAWER_QUERY, forgetOldSidebarPrefs,
} from '../src/components/layout/sidebarPrefs.ts';

let server, Sidebar, Header, systemTones, initialSystem;
before(async () => {
    // Own dependency cache: parallel test files sharing node_modules/.vite can collide (EPERM on rename).
    server = await createServer({ mode: 'production', cacheDir: 'node_modules/.vite-sidebar-test',
        server: { middlewareMode: true, ws: false }, appType: 'custom' });
    ({ Sidebar, systemTones } = await server.ssrLoadModule('/src/components/layout/Sidebar.tsx'));
    ({ Header } = await server.ssrLoadModule('/src/components/layout/Header.tsx'));
    ({ initialSystem } = await server.ssrLoadModule('/src/notifications/model.ts'));
});
after(async () => { await server?.close(); });

const render = (initialOpen = false, activeTab = 'violations', system = initialSystem) => renderToStaticMarkup(createElement(Sidebar, {
    activeTab, setActiveTab() {}, onLogout() {}, onSystemDetails() {}, system, initialOpen,
}));
const online = () => ({ ...initialSystem, local: 'Online' }); // cloud stays "Not configured"
const withCloud = (connection, state) => ({ ...online(), cloud: { ...initialSystem.cloud, configured: true, connection, state } });
const header = railOpen => renderToStaticMarkup(createElement(Header, {
    title: 'Terminal Overview', clock: '09:15:00 PM', date: 'Thursday', notices: [],
    markRead() {}, markUnread() {}, markAllRead() {}, inspect() {}, railOpen, onMenu() {},
}));
const NAV = ['Dashboard', 'Camera Zones', 'Violation Logs', 'Activity Logs', 'Analytics', 'Settings',
    'Launch Public View', 'Launch Public Display', 'Log Out'];

test('old saved sidebar choice is removed once; missing or blocked storage is ignored', () => {
    const saved = new Map([[OLD_SIDEBAR_KEY, '{"collapsed":false,"hoverPeek":false}'], ['other', 'kept']]);
    forgetOldSidebarPrefs({ removeItem: key => saved.delete(key) });
    assert.deepEqual([...saved.keys()], ['other']);
    assert.doesNotThrow(() => forgetOldSidebarPrefs(null));
    assert.doesNotThrow(() => forgetOldSidebarPrefs({ removeItem() { throw new Error('blocked'); } }));
    assert.equal(OPEN_SHIFT, FULL_WIDTH - RAIL_WIDTH);
    assert.deepEqual([PEEK_OPEN_MS, PEEK_CLOSE_MS], [180, 300]);
});

test('closed rail: icons with tooltips, no toggle or hover switch, panel above the header, print-hidden', () => {
    const html = render(false);
    assert.match(html, /^<div class="[^"]*print-hide[^"]*" style="width:68px">/);
    assert.match(html, /<aside[^>]*data-open="false"[^>]*class="[^"]*z-\[51\][^"]*" style="width:68px"/);
    for (const text of NAV) assert.ok(html.includes(`title="${text}"`), `tooltip ${text}`);
    // Labels stay in the markup (screen readers) but are faded out.
    assert.match(html, /opacity-0">Violation Logs<\/span>/);
    assert.match(html, /<button[^>]*title="Violation Logs"[^>]*aria-current="page"[^>]*bg-emerald-600/);
    assert.match(html, /aria-label="Open local and cloud system status" title="Local System: [^"]+ · Cloud Sync: [^"]+"/);
    for (const removed of ['Expand sidebar', 'Collapse sidebar', 'Expand on hover when collapsed', 'role="switch"']) {
        assert.ok(!html.includes(removed), removed);
    }
});

test('open rail widens the whole panel (logo block included) while the reserved slot stays 68 px', () => {
    const html = render(true);
    // The slot keeps the rail width, so the page content does not move.
    assert.match(html, /^<div class="[^"]*print-hide[^"]*" style="width:68px">/);
    assert.match(html, /<aside[^>]*data-open="true"[^>]*shadow-2xl[^"]*" style="width:256px"/);
    // The logo and brand text share one row inside the panel.
    assert.match(html, /flex items-center gap-3"><div class="w-9 h-9[^>]*><svg[\s\S]*?opacity-100"><p[^>]*>TerminalSight<\/p>/);
    for (const text of NAV) assert.ok(html.includes(text) && !html.includes(`title="${text}"`), text);
    assert.match(html, /opacity-100">Violation Logs<\/span>/);
    assert.ok(html.includes('Local System') && html.includes('Cloud Sync'));
});

test('header title moves right with the open rail, same timing, instant with reduced motion', () => {
    const closed = header(false), open = header(true);
    const title = /<div data-testid="header-title" class="([^"]*)" style="margin-left:(\d+)(?:px)?">/;
    const [, closedClass, closedShift] = closed.match(title);
    const [, openClass, openShift] = open.match(title);
    assert.equal(closedShift, '0');
    assert.equal(openShift, String(OPEN_SHIFT));
    for (const cls of [closedClass, openClass]) {
        for (const part of ['transition-[margin]', 'duration-200', 'ease-out', 'motion-reduce:transition-none']) assert.ok(cls.includes(part), part);
    }
    assert.ok(open.includes('Terminal Overview'));
});

test('rail opens on mouse hover with delays, keyboard focus opens it and Escape closes it', async () => {
    const source = await readFile(new URL('../src/components/layout/Sidebar.tsx', import.meta.url), 'utf8');
    assert.match(source, /setTimeout\(\(\) => setPeek\(true\), PEEK_OPEN_MS\)/);
    assert.match(source, /setTimeout\(\(\) => setPeek\(false\), PEEK_CLOSE_MS\)/);
    assert.match(source, /event\.pointerType !== "mouse"/);
    assert.match(source, /isFocusVisible\(event\.target\)\) \{ clearTimer\(\); setPeek\(true\); \}/);
    assert.match(source, /event\.key === "Escape"\) \{ clearTimer\(\); setPeek\(false\); \}/);
    assert.ok(!/localStorage\.(getItem|setItem)/.test(source));
    assert.ok(!source.includes('readSidebarPrefs') && !source.includes('writeSidebarPrefs'));
});

test('touch devices use the drawer at any width; the menu button shows exactly where the drawer is used', async () => {
    assert.equal(DRAWER_QUERY, '(max-width: 767px), (hover: none), (pointer: coarse)');
    const css = await readFile(new URL('../src/index.css', import.meta.url), 'utf8');
    // The rail variant is the opposite of DRAWER_QUERY: wide enough, with hover and a fine pointer.
    assert.match(css, /@custom-variant rail \(@media \(min-width: 768px\) and \(hover: hover\) and \(pointer: fine\)\);/);
    assert.match(header(false), /<button[^>]*aria-label="Open menu" aria-controls="admin-drawer"[^>]*class="[^"]*rail:hidden[^"]*"/);
});

test('status colours: green online/connected, yellow not configured or unknown, red offline or error', () => {
    const tones = system => { const { local, cloud } = systemTones(system, false); return [local[1], cloud[1]]; };
    assert.deepEqual(systemTones(online(), false), { local: ['Online', 'ok'], cloud: ['Not configured', 'warn'] });
    assert.deepEqual(tones(withCloud('Online', 'Synced')), ['ok', 'ok']);
    assert.deepEqual(tones(withCloud('Online', 'Pending')), ['ok', 'ok']);
    assert.deepEqual(tones(withCloud('Online', 'Sync Error')), ['ok', 'bad']);
    assert.deepEqual(tones(withCloud('Offline', 'Offline')), ['ok', 'bad']);
    assert.deepEqual(systemTones({ ...initialSystem, local: 'Offline' }, false), { local: ['Offline', 'bad'], cloud: ['Unknown', 'warn'] });
    assert.deepEqual(tones({ ...initialSystem, local: 'Checking' }), ['warn', 'warn']);
    assert.deepEqual(systemTones(online(), true), { local: ['Demo only', 'warn'], cloud: ['Not connected', 'warn'] });
});

test('status box: Wi-Fi and cloud icons in both states, one button, full text in the rail tooltip', () => {
    const rail = render(false, 'dashboard', online());
    const button = rail.match(/<button[^>]*aria-label="Open local and cloud system status"[\s\S]*?<\/button>/)[0];
    assert.match(button, /title="Local System: Online · Cloud Sync: Not configured"/);
    // Stacked: Wi-Fi with a green dot, then the cloud with a yellow dot.
    assert.match(button, /lucide-wifi[\s\S]*data-tone="ok" class="[^"]*bg-emerald-400[\s\S]*lucide-cloud[\s\S]*data-tone="warn" class="[^"]*bg-amber-400/);
    assert.match(button, /flex flex-col items-center gap-3/);
    assert.equal((rail.match(/aria-label="Open local and cloud system status"/g) || []).length, 1);
    const open = render(true, 'dashboard', withCloud('Offline', 'Offline'));
    const box = open.match(/<button[^>]*aria-label="Open local and cloud system status"[\s\S]*?<\/button>/)[0];
    assert.ok(!/<button[^>]*title=/.test(box));
    assert.match(box, /lucide-wifi[^>]*>[\s\S]*?<\/svg>Local System<\/span><span data-tone="ok" class="text-emerald-400">Online/);
    assert.match(box, /lucide-cloud[^>]*>[\s\S]*?<\/svg>Cloud Sync<\/span><span data-tone="bad" class="text-red-400">Offline/);
});

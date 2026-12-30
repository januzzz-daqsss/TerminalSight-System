import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    SIDEBAR_KEY, NARROW_WIDTH, defaultSidebarPrefs, parseSidebarPrefs, readSidebarPrefs, writeSidebarPrefs,
} from '../src/components/layout/sidebarPrefs.ts';

let server, Sidebar, initialSystem;
before(async () => {
    // Own dependency cache: parallel test files sharing node_modules/.vite can collide (EPERM on rename).
    server = await createServer({ mode: 'production', cacheDir: 'node_modules/.vite-sidebar-test',
        server: { middlewareMode: true, ws: false }, appType: 'custom' });
    ({ Sidebar } = await server.ssrLoadModule('/src/components/layout/Sidebar.tsx'));
    ({ initialSystem } = await server.ssrLoadModule('/src/notifications/model.ts'));
});
after(async () => { await server?.close(); });

const render = (initialPrefs, activeTab = 'violations') => renderToStaticMarkup(createElement(Sidebar, {
    activeTab, setActiveTab() {}, onLogout() {}, onSystemDetails() {}, system: initialSystem, initialPrefs,
}));

test('sidebar starts expanded on wide windows and collapsed on narrow ones, with hover peek off', () => {
    assert.deepEqual(defaultSidebarPrefs(NARROW_WIDTH), { collapsed: false, hoverPeek: false });
    assert.deepEqual(defaultSidebarPrefs(NARROW_WIDTH - 1), { collapsed: true, hoverPeek: false });
    assert.deepEqual(readSidebarPrefs(null, 1920), { collapsed: false, hoverPeek: false });
});

test('a saved choice wins over the window width; invalid or blocked storage falls back safely', () => {
    assert.deepEqual(parseSidebarPrefs('{"collapsed":true,"hoverPeek":true}', 1920), { collapsed: true, hoverPeek: true });
    assert.deepEqual(parseSidebarPrefs('{"collapsed":false}', 800), { collapsed: false, hoverPeek: false });
    assert.deepEqual(parseSidebarPrefs('not json', 800), { collapsed: true, hoverPeek: false });
    assert.deepEqual(parseSidebarPrefs('{"collapsed":"yes","hoverPeek":1}', 1920), { collapsed: false, hoverPeek: false });
    const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } };
    assert.deepEqual(readSidebarPrefs(blocked, 1920), { collapsed: false, hoverPeek: false });
    assert.doesNotThrow(() => writeSidebarPrefs(blocked, { collapsed: true, hoverPeek: false }));
});

test('preferences round-trip through storage under one key; no storage (demo) writes nothing', () => {
    const saved = new Map();
    const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
    writeSidebarPrefs(storage, { collapsed: true, hoverPeek: true });
    assert.deepEqual([...saved.keys()], [SIDEBAR_KEY]);
    assert.deepEqual(readSidebarPrefs(storage, 1920), { collapsed: true, hoverPeek: true });
    assert.doesNotThrow(() => writeSidebarPrefs(null, { collapsed: false, hoverPeek: false }));
});

test('expanded sidebar keeps labels, offers collapse and the hover switch, and stays print-hidden', () => {
    const html = render({ collapsed: false, hoverPeek: false });
    assert.match(html, /^<div class="[^"]*print-hide[^"]*" style="width:256px">/);
    assert.match(html, /aria-expanded="true"[^>]*aria-label="Collapse sidebar"/);
    for (const text of ['Dashboard', 'Camera Zones', 'Violation Logs', 'Activity Logs', 'Analytics', 'Settings',
        'Launch Public View', 'Launch Public Display', 'Log Out', 'Local System', 'Cloud Sync']) assert.ok(html.includes(text), text);
    assert.match(html, /role="switch"/);
    assert.ok(html.includes('Expand on hover when collapsed'));
    assert.ok(!/<input[^>]*role="switch"[^>]*checked/.test(html));
    assert.ok(!html.includes('title="Dashboard"'));
});

test('collapsed rail shows icons with tooltips, keeps the active item, status and logout reachable', () => {
    const html = render({ collapsed: true, hoverPeek: false });
    assert.match(html, /^<div class="[^"]*print-hide[^"]*" style="width:68px">/);
    assert.match(html, /aria-expanded="false"[^>]*aria-label="Expand sidebar"/);
    assert.match(html, /aria-controls="admin-sidebar-nav"/);
    for (const text of ['Dashboard', 'Camera Zones', 'Violation Logs', 'Activity Logs', 'Analytics', 'Settings',
        'Launch Public View', 'Launch Public Display', 'Log Out']) {
        assert.ok(html.includes(`title="${text}"`), `tooltip ${text}`);
    }
    // Labels stay in the markup (screen readers) but are faded out.
    assert.match(html, /opacity-0">Violation Logs<\/span>/);
    assert.match(html, /<button[^>]*title="Violation Logs"[^>]*aria-current="page"[^>]*bg-emerald-600/);
    assert.match(html, /aria-label="Open local and cloud system status" title="Local System: [^"]+ · Cloud Sync: [^"]+"/);
    assert.ok(!html.includes('Expand on hover when collapsed'));
});

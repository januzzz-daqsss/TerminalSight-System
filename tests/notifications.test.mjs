import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
    activityNotice, addBanner, BANNER_LIMIT, BELL_BURST_MS, cloudEvents, EventGate, initialSystem, leaveBanners, removeBanner, startsBurst,
} from '../src/notifications/model.ts';
import { activityQuery } from '../src/activity/api.ts';
import { savedTab, verifySession } from '../src/auth/session.ts';

test('a reload keeps a valid session, drops a rejected token, and survives an offline backend', async () => {
    const calls = [];
    const reply = status => async (url, init) => { calls.push([url, init.headers.Authorization]); return { ok: status === 200, status }; };
    assert.equal(await verifySession('tok', reply(200)), 'valid');
    assert.deepEqual(calls[0], ['/api/session', 'Bearer tok']);
    assert.equal(await verifySession('tok', reply(401)), 'invalid');
    assert.equal(await verifySession('tok', reply(503)), 'offline');
    assert.equal(await verifySession('tok', async () => { throw new TypeError('network'); }), 'offline');
});
test('the saved page is restored only if it still exists', () => {
    const pages = ['dashboard', 'camera', 'activity'];
    assert.equal(savedTab('activity', pages), 'activity');
    assert.equal(savedTab('removed-page', pages), 'dashboard');
    assert.equal(savedTab(null, pages), 'dashboard');
});

const entry = (action, status = 'Success', extra = {}) => ({ logId: 7, user: 'admin', userRole: 'Administrator', action,
    module: 'Settings', description: 'Maximum stay: Bus 15 -> 20 min', status, createdAt: '2026-12-14T10:00:00.000+00:00', ...extra });

test('important activity log entries become notices that open Activity Logs; routine ones do not', () => {
    const failed = activityNotice(entry('Login', 'Failed', { user: 'intruder' }));
    assert.equal(failed.priority, 'high');
    assert.equal(failed.title, 'Failed Login Attempt');
    assert.match(failed.message, /intruder/);
    assert.deepEqual(failed.target, { kind: 'activity' });
    assert.equal(failed.key, 'activity:7');
    assert.equal(activityNotice(entry('Stay limit change')).title, 'Stay Limit Changed');
    assert.match(activityNotice(entry('Stay limit change')).message, /15 -> 20/);
    assert.equal(activityNotice(entry('Password change')).title, 'Password Changed');
    assert.equal(activityNotice(entry('Password reset')).title, 'Password Reset');
    assert.equal(activityNotice(entry('ROI mapping changed')).title, 'ROI Mapping Changed');
    // Routine or already-notified events stay quiet (violations and cameras have live notices).
    for (const action of ['Login', 'Logout', 'Violation alert created', 'Occupancy CSV exported', 'Password reset requested'])
        assert.equal(activityNotice(entry(action)), null, action);
    assert.equal(activityNotice(entry('Stay limit change', 'Failed')), null);
});
test('activity query sends only valid filters', () => {
    assert.equal(activityQuery({}), '');
    assert.equal(activityQuery({ afterId: 12, limit: 50 }), '?after_id=12&limit=50');
    assert.equal(activityQuery({ afterId: -1, search: '  ' }), '');
    assert.match(activityQuery({ module: 'Settings', status: 'Failed', fromDate: '2026-12-14' }), /^\?module=Settings&status=Failed&from=2026-12-1[34]T/);
});

test('one banner per ongoing issue; dismissal/read do not rearm; resolution does', () => {
    const gate = new EventGate();
    assert.equal(gate.accept('overstay:bay:6'), true);
    for (let poll = 0; poll < 100; poll++) assert.equal(gate.accept('overstay:bay:6'), false);
    assert.equal(gate.accept('overstay:bay:1'), true);
    assert.equal(gate.resolve('overstay:bay:6'), true);
    assert.equal(gate.accept('overstay:bay:6'), true);
});
test('cloud outage, recovery, sync and completion have correct priority and no repeated events', () => {
    const online = { ...initialSystem.cloud, configured: true, connection: 'Online', state: 'Synced' };
    const offline = { ...online, connection: 'Offline', state: 'Offline', pending_records: 42 };
    assert.equal(cloudEvents(online, offline)[0].priority, 'high');
    assert.deepEqual(cloudEvents(offline, offline), []);
    const syncing = { ...offline, connection: 'Online', state: 'Syncing' };
    assert.deepEqual(cloudEvents(offline, syncing).map(item => item.priority), ['medium', 'medium']);
    const completed = { ...online, completion_id: 'batch-1', completed_records: 42, pending_records: 0 };
    assert.equal(cloudEvents(syncing, completed)[0].priority, 'low');
    assert.match(cloudEvents(syncing, completed)[0].message, /42/);
    assert.deepEqual(cloudEvents(completed, completed), []);
    assert.equal(cloudEvents(completed, offline)[0].priority, 'high');
});
test('sync errors alert once and recovery remains nonintrusive', () => {
    const syncing = { ...initialSystem.cloud, configured: true, connection: 'Online', state: 'Syncing' };
    const failure = { ...syncing, state: 'Sync Error', last_result: 'Upload rejected' };
    assert.equal(cloudEvents(syncing, failure)[0].priority, 'high');
    assert.deepEqual(cloudEvents(failure, failure), []);
    assert.ok(cloudEvents(failure, syncing).every(item => item.priority === 'medium'));
});
test('unconfigured cloud never produces a fake outage or successful sync', () => {
    assert.deepEqual(cloudEvents(null, initialSystem.cloud), []);
});

const notice = (id, extra = {}) => ({ id, key: `key:${id}`, title: `Notice ${id}`, message: 'Test', priority: 'high', createdAt: 0, read: false, ...extra });
const showing = stack => stack.filter(entry => !entry.leaving).map(entry => entry.notice.id);
const leaving = stack => stack.filter(entry => entry.leaving).map(entry => entry.notice.id);

test('at most three banners show, newest on top', () => {
    assert.equal(BANNER_LIMIT, 3);
    let stack = [];
    for (const id of ['a', 'b', 'c']) stack = addBanner(stack, notice(id));
    assert.deepEqual(showing(stack), ['c', 'b', 'a']);
    assert.deepEqual(leaving(stack), []);
});
test('a fourth banner pushes the oldest out through its exit animation, without touching the others', () => {
    let stack = [];
    for (const id of ['a', 'b', 'c']) stack = addBanner(stack, notice(id));
    const [c, b] = stack;
    stack = addBanner(stack, notice('d'));
    assert.deepEqual(showing(stack), ['d', 'c', 'b']);
    assert.deepEqual(leaving(stack), ['a']);           // still rendered while it fades out
    assert.equal(stack[1], c); assert.equal(stack[2], b);  // same objects: their timers and progress bars keep running
    stack = addBanner(stack, notice('e'));             // a leaving banner does not count toward the limit
    assert.deepEqual(showing(stack), ['e', 'd', 'c']);
    assert.deepEqual(leaving(stack), ['b', 'a']);
    stack = removeBanner(stack, 'a');
    assert.deepEqual(stack.map(entry => entry.notice.id), ['e', 'd', 'c', 'b']);
});
test('close, timeout and resolved issues start the exit instead of removing the banner at once', () => {
    let stack = [];
    for (const id of ['a', 'b']) stack = addBanner(stack, notice(id));
    stack = leaveBanners(stack, item => item.id === 'a');
    assert.deepEqual(leaving(stack), ['a']);
    assert.equal(leaveBanners(stack, item => item.id === 'a'), stack);   // already leaving: no change
    stack = leaveBanners(stack, item => item.key === 'key:b');
    assert.deepEqual(showing(stack), []);
    assert.equal(leaveBanners(stack, () => false), stack);
});
test('the bell wiggles once per burst of arrivals', () => {
    assert.equal(startsBurst(null, 1000), true);
    assert.equal(startsBurst(1000, 1000 + BELL_BURST_MS - 1), false);
    assert.equal(startsBurst(1000, 1000 + BELL_BURST_MS), true);
});

let server;
after(async () => { await server?.close(); });
test('the banner stack floats over the content, is hidden when printing, and marks leaving banners', async () => {
    // Own dependency cache: parallel test files sharing node_modules/.vite can collide (EPERM on rename).
    server = await createServer({ mode: 'production', cacheDir: 'node_modules/.vite-notifications-test',
        server: { middlewareMode: true, ws: false }, appType: 'custom' });
    const { NotificationStack } = await server.ssrLoadModule('/src/notifications/NotificationUI.tsx');
    const render = banners => renderToStaticMarkup(createElement(NotificationStack, { banners, dismiss() {}, inspect() {} }));
    assert.equal(render([]), '');
    const html = render([{ notice: notice('new'), leaving: false }, { notice: notice('old', { priority: 'medium' }), leaving: true }]);
    assert.match(html, /^<div data-testid="notification-stack" class="pointer-events-none absolute [^"]*print:hidden"/);
    assert.equal((html.match(/role="alert"/g) || []).length, 2);
    assert.ok(html.indexOf('Notice new') < html.indexOf('Notice old'), 'newest on top');
    assert.equal((html.match(/data-leaving="true"/g) || []).length, 1);
    assert.match(html, /banner-ring[^"]*border-red-500/);
    assert.match(html, /banner-ring[^"]*border-amber-500/);
    assert.match(html, /banner-card pointer-events-auto/);
});

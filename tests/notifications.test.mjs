import assert from 'node:assert/strict';
import test from 'node:test';
import { activityNotice, cloudEvents, EventGate, initialSystem } from '../src/notifications/model.ts';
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

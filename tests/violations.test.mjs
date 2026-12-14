import assert from 'node:assert/strict';
import test from 'node:test';
import { bayAlertNotices, EventGate } from '../src/notifications/model.ts';
import { csvCell, formatOverstay, validStayMinutes, violationQuery, violationsCsv } from '../src/violations/api.ts';

const overstay = { type: 'overstay', title: '[DRAFT] Overstay Violation', message: '[DRAFT] Bay 2: Bus has stayed longer than the 15-minute limit.' };
const wrongType = { type: 'wrong_vehicle_type', title: '[DRAFT] Wrong Vehicle Type', message: '[DRAFT] Bay 2 is for Bus only, but a UV Express is parked there.' };
const bay = { id: 2, type: 'Northbound', status: 'Overstaying', monitored: true, sessionId: 'visit-1', wrongVehicleType: true, alerts: [overstay, wrongType] };

test('each backend alert becomes one high-priority notice per visit, with backend wording', () => {
    const notices = bayAlertNotices(bay);
    assert.deepEqual(notices.map(notice => notice.key), ['overstay:bay:2:visit-1', 'wrong_vehicle_type:bay:2:visit-1']);
    assert.deepEqual(notices.map(notice => notice.title), [overstay.title, wrongType.title]);
    assert.equal(notices[1].message, wrongType.message);
    assert.ok(notices.every(notice => notice.priority === 'high' && notice.target.kind === 'bay' && notice.target.id === 2));
    // Repeated polls of the same visit publish once; a new visit is a new notice.
    const gate = new EventGate();
    for (let poll = 0; poll < 20; poll++) for (const notice of bayAlertNotices(bay)) gate.accept(notice.key);
    assert.equal(gate.active.size, 2);
    assert.equal(gate.accept(bayAlertNotices({ ...bay, sessionId: 'visit-2' })[1].key), true);
});

test('unmonitored bays, missing text and unknown alert types publish nothing', () => {
    assert.deepEqual(bayAlertNotices({ ...bay, monitored: false }), []);
    assert.deepEqual(bayAlertNotices({ ...bay, status: 'Unmonitored' }), []);
    assert.deepEqual(bayAlertNotices({ ...bay, alerts: undefined }), []);
    assert.deepEqual(bayAlertNotices({ ...bay, alerts: [{ type: 'other', title: 'x', message: 'y' }, { ...overstay, message: '' }] }), []);
});

test('stay limit accepts whole minutes from 1 to 120 only', () => {
    for (const value of [1, 15, 120]) assert.equal(validStayMinutes(value), true);
    for (const value of [0, 121, 10.5, -1, NaN, '15', null, true]) assert.equal(validStayMinutes(value), false);
});

test('violation filters become query parameters; empty filters are left out', () => {
    assert.equal(violationQuery({}), '');
    assert.equal(violationQuery({ type: 'overstay', vehicle_type: 'UV Express', status: undefined }), '?type=overstay&vehicle_type=UV+Express');
});

test('CSV quotes every cell and neutralizes spreadsheet formulas', () => {
    assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
    assert.equal(csvCell(null), '""');
    const csv = violationsCsv([{ alertId: 7, logId: 3, timestamp: '2026-12-14T01:16:00+00:00', bay: 2, direction: 'Northbound',
        vehicleType: 'Bus', violationType: 'overstay', limitMinutes: 15, overstaySeconds: 432, allowedVehicleType: null,
        status: 'Resolved', resolvedAt: '2026-12-14T01:23:12+00:00', audioWarningTriggered: false, message: '-draft' }]);
    const [header, row] = csv.split('\n');
    assert.match(header, /^alert_id,log_id,violation_timestamp,bay,direction,vehicle_type,violation_type,/);
    assert.match(row, /^"7","3","2026-12-14T01:16:00\+00:00","2","Northbound","Bus","overstay","15","432","","Resolved",/);
    assert.match(row, /"0","'-draft"$/);
});

test('overstay duration keeps the previous +mm:ss format', () => {
    assert.equal(formatOverstay(432), '+07:12 mins');
    assert.equal(formatOverstay(0), '+00:00 mins');
    assert.equal(formatOverstay(null), '—');
});

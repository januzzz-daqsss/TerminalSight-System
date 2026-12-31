// Analytics tables and charts: same table layout on every screen, sideways scrolling instead of
// wrapping or stacked cards, readable hour labels, and print styles that undo the scrolling.
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let server, localServer, axis, scroll, hostedHtml, localHtml;
before(async () => {
    globalThis.window = { location: { pathname: '/demo', href: 'https://example.test/demo' } };
    const memory = new Map();
    globalThis.localStorage = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, String(value)), removeItem: key => memory.delete(key) };
    globalThis.sessionStorage = globalThis.localStorage;
    server = await createServer({ mode: 'demo', server: { middlewareMode: true, ws: false }, appType: 'custom' });
    axis = await server.ssrLoadModule('/src/components/ui/chartAxis.ts');
    scroll = await server.ssrLoadModule('/src/components/ui/ScrollX.tsx');
    const hosted = await server.ssrLoadModule('/src/hosted/snapshot.ts');
    const { HostedAnalyticsView } = await server.ssrLoadModule('/src/hosted/HostedAnalyticsView.tsx');
    hostedHtml = renderToStaticMarkup(createElement(HostedAnalyticsView, { initial: await hosted.loadHostedSnapshot() }));
    // In demo mode AnalyticsView shows the hosted view, so the local view needs a normal-mode server.
    localServer = await createServer({ mode: 'development', server: { middlewareMode: true, ws: false }, appType: 'custom' });
    const { AnalyticsView } = await localServer.ssrLoadModule('/src/components/views/AnalyticsView.tsx');
    localHtml = renderToStaticMarkup(createElement(AnalyticsView));
});
after(async () => {
    await server?.close();
    await localServer?.close();
    delete globalThis.window;
    delete globalThis.localStorage;
    delete globalThis.sessionStorage;
});

const tables = html => [...html.matchAll(/<table\b[\s\S]*?<\/table>/g)].map(match => match[0]);
const regions = html => [...html.matchAll(/<div[^>]*role="region"[^>]*>/g)].map(match => match[0]);

test('hour labels are short and charts keep a 12 px minimum font', () => {
    assert.equal(axis.shortHourLabel('12:00 AM'), '12 AM');
    assert.equal(axis.shortHourLabel('3:00 PM'), '3 PM');
    assert.equal(axis.shortHourLabel('6:30 AM'), '6:30 AM');
    assert.equal(axis.shortHourLabel('Bay 1'), 'Bay 1');
    assert.equal(axis.shortHourLabel(undefined), '');
    assert.ok(axis.AXIS_TICK.fontSize >= 12);
    assert.match(axis.CHART_MIN_WIDTH, /min-w-\[640px\]/);
    assert.match(axis.CHART_MIN_WIDTH, /print:min-w-0/);
});

test('sticky first column is undone for print', () => {
    assert.match(scroll.STICKY_FIRST, /\bsticky\b/);
    assert.match(scroll.STICKY_FIRST, /\bleft-0\b/);
    assert.match(scroll.STICKY_FIRST, /print:static/);
    assert.match(scroll.STICKY_FIRST, /print:shadow-none/);
});

for (const [name, html] of [['hosted', () => hostedHtml], ['local', () => localHtml]]) {
    test(`${name} analytics: tables keep the desktop layout and scroll sideways`, () => {
        const found = tables(html());
        assert.ok(found.length >= 1, 'a table is rendered');
        for (const table of found) {
            assert.match(table, /^<table[^>]*whitespace-nowrap/, 'cells never wrap');
            assert.ok(!table.includes('data-label'), 'no stacked phone cards');
            assert.ok(!/max-sm:(block|hidden|grid|flex)/.test(table), 'no phone-only layout changes');
            const firstHeader = table.match(/<th\b[^>]*>/)[0];
            assert.match(firstHeader, /sticky left-0/, 'first header column is sticky');
            for (const row of table.match(/<tbody[\s\S]*<\/tbody>/)[0].matchAll(/<tr\b[^>]*>\s*<td\b([^>]*)>/g)) {
                assert.match(row[1], /sticky left-0/, 'first cell in each row is sticky');
                assert.match(row[1], /bg-white/, 'sticky cell has a background so text does not show through');
            }
        }
        for (const region of regions(html())) {
            assert.match(region, /aria-label="[^"]+"/);
            assert.match(region, /overflow-x-auto/);
            assert.match(region, /print:overflow-visible/);
        }
        assert.match(html(), /data-fade="right"[^>]*print:hidden/, 'edge fade is hidden in print');
    });

    test(`${name} analytics: charts have a 640 px minimum width inside a scroll box`, () => {
        const charts = [...html().matchAll(/<div[^>]*role="region"[^>]*>\s*<div class="([^"]*)"/g)]
            .map(match => match[1]).filter(classes => classes.includes('h-64'));
        assert.equal(charts.length, 2, 'both charts are wrapped');
        for (const classes of charts) {
            assert.match(classes, /min-w-\[640px\]/);
            assert.match(classes, /print:min-w-0/);
        }
        assert.match(html(), /grid-cols-1[^"]*2xl:grid-cols-2/, 'charts sit side by side only when 640 px each fits');
    });
}

test('hosted analytics prints the charts in two columns; local keeps its stacked print', () => {
    assert.match(hostedHtml, /grid grid-cols-1[^"]*print:grid-cols-2/);
    assert.match(localHtml, /grid grid-cols-1[^"]*print:flex print:flex-col/);
});

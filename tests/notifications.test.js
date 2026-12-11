'use strict';
const test = require('node:test');
const assert = require('node:assert');
const n = require('../backend/notifications');
const { COLLECTIONS } = require('../backend/data/schema');
const fs = require('fs');
const path = require('path');

test('stockAlerts: crossing default limit 5 once, out at 0, uncounted skipped', () => {
  const lines = [
    { slug: 'a', colorId: 'black', size: 40, qty: 2, before: 7 },   // 7->5 low
    { slug: 'b', colorId: 'black', size: 42, qty: 1, before: 5 },   // already at limit, no re-alert
    { slug: 'c', colorId: 'white', size: 40, qty: 3, before: 3 },   // ->0 out
    { slug: 'd', colorId: 'white', size: 42, qty: 1, before: null },// uncounted
    { slug: 'e', colorId: 'red', size: 'L', qty: 1, before: 10, lowStockThreshold: 9 } // custom limit
  ];
  const a = n.stockAlerts(lines, {});
  assert.deepStrictEqual(a.map((x) => x.kind + ':' + x.slug), ['low:a', 'out:c', 'low:e']);
  assert.strictEqual(n.defaultLimit({ LOW_STOCK_LIMIT: '3' }), 3);
  assert.strictEqual(n.defaultLimit({}), 5);
});

test('payloads carry no customer data', () => {
  const p = n.orderPayload({ id: 'RL-1', total: 1400, items: [{ qty: 2 }, { qty: 1 }] });
  assert.ok(p.body.includes('RL-1') && p.body.includes('1400') && p.body.includes('3'));
  assert.strictEqual(p.url, '/rl-ops-7k2x9/react');
});

test('validSubscription + schema collections', () => {
  assert.ok(n.validSubscription({ endpoint: 'https://push.example/x', keys: { p256dh: 'a', auth: 'b' } }));
  assert.ok(!n.validSubscription({ endpoint: 'http://x', keys: { p256dh: 'a', auth: 'b' } }));
  assert.ok(COLLECTIONS.push_subscriptions.indexes[0].options.unique);
  assert.ok(COLLECTIONS.notification_claims.indexes[0].options.expireAfterSeconds > 0);
});

test('notifyOrder dedupes, sends order+low, prunes 410, failure safe', async () => {
  const claims = new Set();
  let subs = [{ endpoint: 'https://push.example/1', keys: { p256dh: 'a', auth: 'b' } },
              { endpoint: 'https://push.example/gone', keys: { p256dh: 'a', auth: 'b' } }];
  const db = {
    claimNotification: async (k) => claims.has(k) ? false : (claims.add(k), true),
    listPushSubscriptions: async () => subs,
    deletePushSubscription: async (e) => { subs = subs.filter((s) => s.endpoint !== e); }
  };
  const sent = [];
  const webpush = {
    setVapidDetails() {},
    sendNotification: async (sub, payload) => {
      if (sub.endpoint.endsWith('gone')) { const e = new Error('gone'); e.statusCode = 410; throw e; }
      sent.push(JSON.parse(payload));
    }
  };
  const deps = { webpush, env: { VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' } };
  const order = { id: 'RL-9', total: 500, items: [{ qty: 2 }] };
  const lines = [{ slug: 'a', title: 'T', colorId: 'black', color: 'أسود', size: 40, qty: 2, before: 6 }];
  const r1 = await n.notifyOrder(db, order, lines, deps);
  assert.strictEqual(r1.sent, 2); // order + low, one live sub each
  assert.strictEqual(subs.length, 1); // 410 pruned
  const r2 = await n.notifyOrder(db, order, lines, deps);
  assert.strictEqual(r2.duplicate, true);
  // unconfigured: skipped, no throw
  const r3 = await n.notifyOrder(db, { id: 'RL-10', total: 1, items: [] }, [], { env: {} });
  assert.strictEqual(r3.sent, 0);
});

test('sw handles push + click to admin; admin UI button exists', () => {
  const sw = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  assert.ok(sw.includes("addEventListener('push'"));
  assert.ok(sw.includes("addEventListener('notificationclick'"));
  assert.ok(sw.includes('/rl-ops-7k2x9/react'));
  const ui = fs.readFileSync(path.join(__dirname, '..',
    'app/rl-ops-7k2x9/react/components/NotificationsButton.js'), 'utf8');
  assert.ok(ui.includes('requestPermission') && ui.includes('pushManager.subscribe'));
});

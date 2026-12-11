'use strict';
/* =========================================================
   tests/customer-rate-concurrency.test.js — slice C

   Item 3: customer upsert atomicity (50 parallel same-phone
   updates, first-order upsert race, mixed new/existing).
   Item 5: rolling 60-minute rate window restored exactly as
   the pre-redesign implementation (backend/order.js @700afe2:
   MAX_PER_HOUR=4, count of recorded orders with
   at >= now-60m inclusive, checked before dedupe; duplicates
   and failed orders never consumed quota).

   Memory adapter only. MongoDB paths (pipeline updates,
   upsert-race retry, TTL) are NOT TESTED against real Mongo.
   ========================================================= */

process.env.MONGODB_URI = 'memory://customer-rate-test';

const test = require('node:test');
const assert = require('node:assert/strict');

const memory = require('../backend/data/memory');
const domain = require('../backend/data/domain');
const { RATE_CAP_PER_ROLLING_HOUR, RATE_WINDOW_MS } =
  require('../backend/data/interface');

function freshAdapter() {
  const adapter = memory.create();
  const S = adapter._state;
  S.products = []; S.variants = []; S.categories = []; S.clothingTypes = [];
  S.orders = []; S.dedupe = {}; S.counters = {}; S.customers = {};
  S.settings = null; S.settingsVersion = 0; S.catalogVersion = 0;
  S.media = []; S.audit = [];
  return adapter;
}

let seq = 0;
function orderInput(phone, at, overrides) {
  seq += 1;
  return {
    name: 'عميل تجريبي',
    phone,
    governorate: 'القاهرة',
    governorateLabel: 'القاهرة',
    address: '12 شارع التحرير',
    notes: '',
    items: [{
      slug: 'cargo-pants', colorId: 'black', color: 'أسود', size: 34,
      qty: 1, linePrice: 650, title: 'بنطلون كارجو'
    }],
    itemsKey: 'cargo-pants|black|34|1#' + seq, // distinct: dedupe stays out
    idempotencyKey: null,
    lang: 'ar',
    pageUrl: '',
    at,
    ...(overrides || {})
  };
}

const T0 = new Date('2026-12-10T10:00:00.000Z');
const min = (n) => new Date(T0.getTime() + n * 60 * 1000);

/* ───────────────── Item 3: customer atomicity ───────────────── */

test('customer: 50 parallel first orders same phone — count exact, one doc', async () => {
  const adapter = freshAdapter();
  const phone = '01000000001';
  await Promise.all(Array.from({ length: 50 }, (_, i) =>
    domain.upsertCustomerFromOrder(adapter, {
      phone,
      name: 'عميل ' + i,
      governorate: 'القاهرة',
      address: 'عنوان ' + (i % 5),
      at: T0
    })));
  const customer = await adapter.getCustomer(phone);
  assert.ok(customer);
  assert.equal(customer.ordersCount, 50);
  assert.equal(customer.addresses.length, 5, 'five distinct addresses, none lost');
  assert.equal(new Date(customer.firstOrderAt).getTime(), T0.getTime());
  assert.equal(new Date(customer.lastOrderAt).getTime(), T0.getTime());
  assert.deepEqual(customer.phones, [phone]);
  assert.equal(Object.keys(adapter._state.customers).length, 1);
});

test('customer: mixed race — existing customer + 50 parallel updates', async () => {
  const adapter = freshAdapter();
  const phone = '01000000002';
  await domain.upsertCustomerFromOrder(adapter, {
    phone, name: 'أول', governorate: 'الجيزة', address: 'عنوان قديم', at: min(-1440)
  });
  await Promise.all(Array.from({ length: 50 }, () =>
    domain.upsertCustomerFromOrder(adapter, {
      phone, name: 'محدث', governorate: 'الجيزة', address: 'عنوان قديم', at: T0
    })));
  const customer = await adapter.getCustomer(phone);
  assert.equal(customer.ordersCount, 51);
  assert.equal(customer.addresses.length, 1, 'same address merged, not duplicated');
  assert.equal(new Date(customer.addresses[0].lastUsedAt).getTime(), T0.getTime());
  assert.equal(new Date(customer.firstOrderAt).getTime(), min(-1440).getTime(),
    'firstOrderAt preserved from the first order');
  assert.equal(new Date(customer.createdAt).getTime(), min(-1440).getTime());
  assert.equal(new Date(customer.lastOrderAt).getTime(), T0.getTime());
  assert.equal(customer.name, 'محدث');
});

test('customer: repeat address replaced in place, new address appended', async () => {
  const adapter = freshAdapter();
  const phone = '01000000003';
  const base = { phone, name: 'س', governorate: 'القاهرة' };
  await domain.upsertCustomerFromOrder(adapter, { ...base, address: 'أ', at: min(0) });
  await domain.upsertCustomerFromOrder(adapter, { ...base, address: 'ب', at: min(1) });
  await domain.upsertCustomerFromOrder(adapter, { ...base, address: 'أ', at: min(2) });
  const customer = await adapter.getCustomer(phone);
  assert.deepEqual(customer.addresses.map((a) => a.address), ['أ', 'ب']);
  assert.equal(new Date(customer.addresses[0].lastUsedAt).getTime(), min(2).getTime());
  assert.equal(customer.ordersCount, 3);
});

test('customer money: derived totals exact, received only (semantics unchanged)', async () => {
  const adapter = freshAdapter();
  const phone = '01000000004';
  /* 50 recorded orders through the customer path + report input:
     money is NOT stored on the customer doc; computeReports
     derives it from orders and counts received only. */
  const orders = [];
  for (let i = 0; i < 50; i++) {
    const status = i < 30 ? 'received' : (i < 40 ? 'pending' : 'returned');
    orders.push({
      orderId: 'RL-T-' + i, phone, name: 'عميل', status,
      at: min(i), receivedAt: status === 'received' ? min(i + 60) : null,
      total: 100 + i, items: [{ slug: 'x', title: 'x', qty: 1, linePrice: 100 + i }]
    });
    await domain.upsertCustomerFromOrder(adapter, {
      phone, name: 'عميل', governorate: 'القاهرة', address: 'أ', at: min(i)
    });
  }
  const customer = await adapter.getCustomer(phone);
  assert.equal(customer.ordersCount, 50, 'all statuses count in ordersCount');
  assert.equal(customer.totalSpent, undefined, 'no stored money counter to drift');
  const reports = domain.computeReports(orders, { now: min(10000) });
  const expectedSpent = orders
    .filter((o) => o.status === 'received')
    .reduce((a, o) => a + o.total, 0);
  assert.equal(reports.customerTotals.length, 1);
  assert.equal(reports.customerTotals[0].orders, 30);
  assert.equal(reports.customerTotals[0].spent, expectedSpent);
  assert.equal(reports.customers[0].orders, 50, 'customer list counts all orders');
});

/* ───────────────── Item 5: rolling window ───────────────── */

test('rate: cap 4, boundary t / t+59m / t+60m inclusive / t+61m', async () => {
  const adapter = freshAdapter();
  const phone = '01000000005';
  for (let i = 0; i < RATE_CAP_PER_ROLLING_HOUR; i++) {
    const r = await domain.placeOrder(adapter, orderInput(phone, min(0)));
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  const at59 = await domain.placeOrder(adapter, orderInput(phone, min(59)));
  assert.deepEqual(at59, { ok: false, error: 'rate' });
  /* exactly 60m later the t orders still count: old code used
     at >= now-60m ($gte), so the boundary is inclusive */
  const at60 = await domain.placeOrder(adapter, orderInput(phone, min(60)));
  assert.deepEqual(at60, { ok: false, error: 'rate' });
  const at61 = await domain.placeOrder(adapter, orderInput(phone, min(61)));
  assert.equal(at61.ok, true, JSON.stringify(at61));
  /* a different phone was never affected */
  const other = await domain.placeOrder(adapter, orderInput('01000000006', min(0)));
  assert.equal(other.ok, true);
});

test('rate: window slides per-order, does not reset wholesale', async () => {
  const adapter = freshAdapter();
  const phone = '01000000007';
  for (const at of [min(0), min(20), min(40), min(59)]) {
    assert.equal((await domain.placeOrder(adapter, orderInput(phone, at))).ok, true);
  }
  /* t+61m: only the t order has slid out -> exactly one slot */
  assert.equal((await domain.placeOrder(adapter, orderInput(phone, min(61)))).ok, true);
  assert.deepEqual(
    await domain.placeOrder(adapter, orderInput(phone, min(61))),
    { ok: false, error: 'rate' });
  /* t+81m: the t+20m order has also slid out -> one more slot */
  assert.equal((await domain.placeOrder(adapter, orderInput(phone, min(81)))).ok, true);
  assert.deepEqual(
    await domain.placeOrder(adapter, orderInput(phone, min(81))),
    { ok: false, error: 'rate' });
});

test('rate: burst straddling a Cairo hour boundary is still limited', async () => {
  const adapter = freshAdapter();
  const phone = '01000000008';
  /* Cairo is UTC+2 in December: 21:50Z = 23:50 Cairo,
     22:10Z = 00:10 Cairo next day — a wall-clock hour bucket
     would reset between them; the rolling window must not. */
  const cairoHour = (d) => new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23'
  }).format(d);
  const before = new Date('2026-12-10T21:50:00.000Z');
  const after = new Date('2026-12-10T22:10:00.000Z');
  assert.notEqual(cairoHour(before), cairoHour(after), 'test really straddles the hour');
  for (let i = 0; i < 4; i++) {
    assert.equal((await domain.placeOrder(adapter, orderInput(phone, before))).ok, true);
  }
  assert.deepEqual(
    await domain.placeOrder(adapter, orderInput(phone, after)),
    { ok: false, error: 'rate' });
});

test('rate: concurrent requests at cap — exactly 4 of 20 succeed', async () => {
  const adapter = freshAdapter();
  const phone = '01000000009';
  const results = await Promise.all(Array.from({ length: 20 }, () =>
    domain.placeOrder(adapter, orderInput(phone, min(0)))));
  assert.equal(results.filter((r) => r.ok).length, 4);
  assert.equal(results.filter((r) => !r.ok && r.error === 'rate').length, 16);
  assert.equal(adapter._state.orders.length, 4);
  const customer = await adapter.getCustomer(phone);
  assert.equal(customer.ordersCount, 4);
});

test('rate: duplicate (dedupe) does not consume quota; at cap it gets rate', async () => {
  const adapter = freshAdapter();
  const phone = '01000000010';
  const first = await domain.placeOrder(adapter,
    orderInput(phone, min(0), { itemsKey: 'same-items' }));
  assert.equal(first.ok, true);
  const dup = await domain.placeOrder(adapter,
    orderInput(phone, min(1), { itemsKey: 'same-items' }));
  assert.deepEqual(dup, { ok: true, id: first.id, duplicate: true });
  /* three more distinct orders fit: the duplicate consumed nothing */
  for (let i = 0; i < 3; i++) {
    assert.equal((await domain.placeOrder(adapter, orderInput(phone, min(2)))).ok, true);
  }
  assert.deepEqual(
    await domain.placeOrder(adapter, orderInput(phone, min(3))),
    { ok: false, error: 'rate' });
  /* old precedence: rate was checked before dedupe, so even a
     duplicate is refused with 'rate' once at cap */
  assert.deepEqual(
    await domain.placeOrder(adapter,
      orderInput(phone, min(3), { itemsKey: 'same-items' })),
    { ok: false, error: 'rate' });
});

test('rate: stock rejection and busy dedupe do not consume quota', async () => {
  const adapter = freshAdapter();
  const phone = '01000000011';
  await adapter.upsertVariantDoc({
    productId: 'aaaaaaaaaaaaaaaaaaaaaaaa', productSlug: 'cargo-pants',
    colorId: 'black', size: 34, sku: 'CARGO-34-BLK', stock: 0,
    lowStockThreshold: 1, active: true, needsStockCount: false,
    stockCountedAt: min(-1440), version: 1, createdAt: min(-1440), updatedAt: min(-1440)
  });
  for (let i = 0; i < 6; i++) {
    const rejected = await domain.placeOrder(adapter, orderInput(phone, min(0)));
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error, 'stock');
    assert.ok(rejected.failedLine, 'failed combination detail');
  }
  /* in-flight dedupe claim -> busy, also free */
  await adapter.claimDedupe(phone + '|busy-items', min(0));
  assert.deepEqual(
    await domain.placeOrder(adapter, orderInput(phone, min(0), { itemsKey: 'busy-items' })),
    { ok: false, error: 'busy' });
  await adapter.deleteDedupe(phone + '|busy-items');
  /* remove the counted variant: orders now go through untracked */
  adapter._state.variants = [];
  for (let i = 0; i < 4; i++) {
    assert.equal((await domain.placeOrder(adapter, orderInput(phone, min(1)))).ok, true);
  }
  assert.deepEqual(
    await domain.placeOrder(adapter, orderInput(phone, min(1))),
    { ok: false, error: 'rate' });
});

test('rate primitive: reserve/release/prune semantics at the exact boundary', async () => {
  const adapter = freshAdapter();
  const phone = '01000000012';
  const reserve = (at, token) => adapter.tryReserveRateSlot(
    phone, RATE_CAP_PER_ROLLING_HOUR, RATE_WINDOW_MS, at, token);
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) => reserve(min(0), 'tok-' + i)));
  assert.equal(results.filter((r) => r.ok).length, 4, 'atomic under concurrency');
  const held = results.findIndex((r) => r.ok);
  await adapter.releaseRateSlot(phone, 'tok-' + held);
  assert.equal((await reserve(min(0), 'tok-new')).ok, true, 'released slot reusable');
  assert.equal((await reserve(min(60), 'tok-60')).ok, false,
    't reservations still count at exactly t+60m (inclusive)');
  assert.equal((await reserve(min(61), 'tok-61')).ok, true,
    'and slide out after it');
});

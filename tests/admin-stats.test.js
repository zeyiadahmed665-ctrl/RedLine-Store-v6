'use strict';
/* =========================================================
   admin-stats.test.js — اختبارات دوال التجميع النقية بتاعة
   لوحة React (app/rl-ops-7k2x9/react/lib/stats.js)

   الـ fixtures هنا على نفس شكل حمولة ?action=orders الحقيقية
   (orderJson في backend/admin.js) وهدفها اختبار الحساب بس —
   التطبيق نفسه عمره ما بيعرض غير بيانات الـ API الحقيقية.
   ========================================================= */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

const STATS_URL = pathToFileURL(
  path.join(__dirname, '..', 'app', 'rl-ops-7k2x9', 'react', 'lib', 'stats.js')
).href;

async function loadStats() {
  return import(STATS_URL);
}

/* طلبات تجريبية: 3 طلبات لعميلين، في أيام مختلفة (ديسمبر =
   توقيت القاهرة UTC+2) وبنود بأسعار سطر زي ما السيرفر بيحفظها */
const ORDERS = [
  {
    orderId: 'RL-261205-001', at: '2026-12-05T10:15:00.000Z',
    name: 'أحمد محمد', phone: '01001234567', governorate: 'القاهرة',
    address: 'شارع التحرير', notes: '',
    items: [
      { slug: 'cargo-pants', title: 'بنطلون كارجو', color: 'أسود', size: 34, qty: 2, price: 1200 },
      { slug: 'basic-tee', title: 'تيشيرت أساسي', color: 'أبيض', size: 40, qty: 1, price: 300 }
    ],
    total: 1500
  },
  {
    orderId: 'RL-261205-002', at: '2026-12-05T18:40:00.000Z',
    name: 'سارة علي', phone: '01112345678', governorate: 'الجيزة',
    address: 'الدقي', notes: 'اتصل قبل الوصول',
    items: [
      { slug: 'cargo-pants', title: 'بنطلون كارجو', color: 'بيج', size: 36, qty: 1, price: 650 }
    ],
    total: 650
  },
  {
    orderId: 'RL-261201-003', at: '2026-12-01T09:00:00.000Z',
    name: 'أحمد محمد', phone: '01001234567', governorate: 'القاهرة',
    address: 'شارع التحرير', notes: '',
    items: [
      { slug: 'basic-tee', title: 'تيشيرت أساسي', color: 'أسود', size: 42, qty: 3, price: 800 }
    ],
    total: 800
  }
];

test('totals: sales, items qty, average order value (received only)', async () => {
  const s = await loadStats();
  const received = ORDERS.map((o) => ({ ...o, status: 'received' }));
  assert.equal(s.totalSales(received), 2950);
  assert.equal(s.totalItemsQty(received), 7);
  assert.equal(s.avgOrderValue(received), 983); // 2950/3 = 983.33 → 983
  /* pending (الافتراضي للطلبات القديمة) مش مبيعات */
  assert.equal(s.totalSales(ORDERS), 0);
  assert.equal(s.avgOrderValue([]), 0);
  assert.equal(s.totalSales(null), 0);
});

test('unique customers counted by phone', async () => {
  const s = await loadStats();
  assert.equal(s.uniqueCustomerKeys(ORDERS).size, 2);
  assert.equal(s.uniqueCustomerKeys([]).size, 0);
  assert.equal(s.uniqueCustomerKeys([{ phone: '' }, { name: 'x' }]).size, 0);
});

test('cairoDayKey uses Africa/Cairo (UTC+2 in December)', async () => {
  const s = await loadStats();
  // 22:30 UTC = 00:30 next day in Cairo
  assert.equal(s.cairoDayKey('2026-12-05T22:30:00.000Z'), '2026-12-06');
  assert.equal(s.cairoDayKey('2026-12-05T10:15:00.000Z'), '2026-12-05');
  assert.equal(s.cairoDayKey('not-a-date'), '');
});

test('salesLastNDays zero-fills and sums per Cairo day', async () => {
  const s = await loadStats();
  const now = new Date('2026-12-07T12:00:00.000Z'); // 14:00 Cairo, Dec 7
  const days = s.salesLastNDays(ORDERS.map((o) => ({ ...o, status: 'received' })), 7, now);
  assert.equal(days.length, 7);
  assert.equal(days[6].key, '2026-12-07');
  assert.equal(days[6].total, 0);
  const dec5 = days.find((d) => d.key === '2026-12-05');
  assert.equal(dec5.total, 2150);
  assert.equal(dec5.count, 2);
  const dec1 = days.find((d) => d.key === '2026-12-01');
  assert.equal(dec1.total, 800);
  assert.equal(dec1.count, 1);
  const sum = days.reduce((a, d) => a + d.total, 0);
  assert.equal(sum, 2950);
});

test('latestOrders sorts desc without mutating input', async () => {
  const s = await loadStats();
  const before = ORDERS.map((o) => o.orderId).join(',');
  const latest = s.latestOrders(ORDERS, 2);
  assert.deepEqual(latest.map((o) => o.orderId), ['RL-261205-002', 'RL-261205-001']);
  assert.equal(ORDERS.map((o) => o.orderId).join(','), before);
});

test('topProducts aggregates qty and line revenue by slug', async () => {
  const s = await loadStats();
  const top = s.topProducts(ORDERS.map((o) => ({ ...o, status: 'received' })), 5);
  assert.equal(top.length, 2);
  // basic-tee: qty 1+3=4, revenue 300+800=1100 — cargo: qty 3, revenue 1850
  assert.equal(top[0].slug, 'basic-tee');
  assert.equal(top[0].qty, 4);
  assert.equal(top[0].revenue, 1100);
  assert.equal(top[1].slug, 'cargo-pants');
  assert.equal(top[1].qty, 3);
  assert.equal(top[1].revenue, 1850);
});

test('topProducts falls back to item title when slug is missing', async () => {
  const s = await loadStats();
  const top = s.topProducts([{ status: 'received', items: [{ title: 'منتج قديم', qty: 2, price: 100 }] }], 5);
  assert.equal(top.length, 1);
  assert.equal(top[0].title, 'منتج قديم');
  assert.equal(top[0].qty, 2);
});

test('statusOf/statusCounts: the 3-status model — stored value, pending default for legacy', async () => {
  const s = await loadStats();
  /* التلات حالات بس، بتسمياتهم العربية */
  assert.deepEqual(s.ORDER_STATUSES.map((x) => x.key), ['pending', 'received', 'returned']);
  assert.deepEqual(s.ORDER_STATUSES.map((x) => x.label), ['لم يتم الاستلام', 'تم الاستلام', 'مرتجع']);
  /* اللي معندوش حالة مخزّنة (طلب قديم) بيظهر pending — نفس
     قيمة العرض الافتراضية اللي الـ API بيرجعها */
  assert.equal(s.statusOf(ORDERS[0]), 'pending');
  assert.equal(s.statusOf({ status: 'received' }), 'received');
  assert.equal(s.statusOf({ status: 'returned' }), 'returned');
  /* أي قيمة برّه التلات حالات (نموذج الحالات الست القديم مثلًا)
     بتتعامل كـ pending — مفيش حالة رابعة بتتخترع */
  assert.equal(s.statusOf({ status: 'shipped' }), 'pending');
  assert.equal(s.statusOf({ status: 'bogus' }), 'pending');
  const counts = s.statusCounts(ORDERS);
  assert.equal(counts.pending, 3);
  assert.equal(counts.received, 0);
  assert.equal(counts.returned, 0);
  const mixed = s.statusCounts([{ status: 'received' }, { status: 'returned' }, {}]);
  assert.equal(mixed.received, 1);
  assert.equal(mixed.returned, 1);
  assert.equal(mixed.pending, 1);
});

test('deriveCustomers groups by phone with order history', async () => {
  const s = await loadStats();
  const customers = s.deriveCustomers(ORDERS.map((o) => ({ ...o, status: 'received' })));
  assert.equal(customers.length, 2);
  const ahmed = customers.find((c) => c.phone === '01001234567');
  assert.equal(ahmed.ordersCount, 2);
  assert.equal(ahmed.total, 2300);
  assert.equal(ahmed.history.length, 2);
  assert.equal(ahmed.history[0].orderId, 'RL-261205-001'); // الأحدث الأول
  assert.equal(ahmed.history[0].itemsCount, 3);
  const sara = customers.find((c) => c.phone === '01112345678');
  assert.equal(sara.ordersCount, 1);
  assert.equal(sara.total, 650);
});

test('filterOrders: search, governorate, date range, status', async () => {
  const s = await loadStats();
  assert.equal(s.filterOrders(ORDERS, { q: 'سارة' }).length, 1);
  assert.equal(s.filterOrders(ORDERS, { q: '0100123' }).length, 2);
  assert.equal(s.filterOrders(ORDERS, { q: '261201' }).length, 1);
  assert.equal(s.filterOrders(ORDERS, { governorate: 'القاهرة' }).length, 2);
  assert.equal(s.filterOrders(ORDERS, { from: '2026-12-05', to: '2026-12-05' }).length, 2);
  assert.equal(s.filterOrders(ORDERS, { from: '2026-12-02' }).length, 2);
  assert.equal(s.filterOrders(ORDERS, { status: 'pending' }).length, 3);
  assert.equal(s.filterOrders(ORDERS, { status: 'received' }).length, 0);
  assert.equal(s.filterOrders(ORDERS, {}).length, 3);
});

test('governoratesOf lists distinct governorates', async () => {
  const s = await loadStats();
  assert.deepEqual(s.governoratesOf(ORDERS), ['الجيزة', 'القاهرة'].sort());
});

test('ordersToCsv mirrors the server export shape', async () => {
  const s = await loadStats();
  const csv = s.ordersToCsv(ORDERS);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 4); // header + 3 orders
  assert.ok(lines[0].indexOf('رقم الطلب') !== -1);
  assert.ok(csv.indexOf('RL-261205-001') !== -1);
  assert.ok(csv.indexOf('بنطلون كارجو - مقاس 34') !== -1);
  assert.equal(s.ordersToCsv([]).split('\r\n').length, 1);
});

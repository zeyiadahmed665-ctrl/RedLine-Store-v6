'use strict';
/* =========================================================
   tests/data-layer.test.js — طبقة البيانات الجديدة
   (محوّل الذاكرة فقط؛ مسارات MongoDB الحقيقية NOT TESTED)

   بيغطي: حارس اسم القاعدة، idempotency، مطالبة التكرار،
   خصم/تعويض المخزون، غير المحسوب، انتقالات الحالة وآثارها
   على المخزون وreceivedAt، التقارير (received بس + دلاء
   القاهرة + legacy)، الوسائط، diff حفظ الكتالوج و409 بصفر
   كتابات، دلو المعدل، التصنيف وحارس الحذف، العملاء والتدقيق.
   ========================================================= */

process.env.MONGODB_URI = 'memory://data-layer-test';
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.ADMIN_PASSWORD = 'test-admin-password';
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const db = require('../backend/db');
const orderHandler = require('../backend/order');
const adminHandler = require('../backend/admin');
const mediaHandler = require('../backend/media');
const auth = require('../backend/admin-auth');
const { assertAllowedDbName, setupPlan, setupDatabase, COLLECTIONS } =
  require('../backend/data/schema');
const { computeReports } = require('../backend/data/domain');
const domain = require('../backend/data/domain');
const memory = require('../backend/data/memory');

const ROOT = path.join(__dirname, '..');
const cookie = () => auth.makeCookie().split(';')[0];

function mockReq(url, body, headers) {
  const req = body ? Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]) : Readable.from([]);
  req.method = body ? 'POST' : 'GET';
  req.url = url;
  req.query = Object.fromEntries(new URL(url, 'http://x').searchParams.entries());
  req.headers = { 'content-type': 'application/json', ...(headers || {}) };
  return req;
}
function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '', raw: null,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(c) { if (c) { this.raw = c; this.body += Buffer.isBuffer(c) ? '' : c; } }
  };
}

async function reset() {
  const d = await db.getDb();
  const S = d._state;
  S.products = []; S.variants = []; S.categories = []; S.clothingTypes = [];
  S.orders = []; S.dedupe = {}; S.counters = {}; S.customers = {};
  S.settings = null; S.settingsVersion = 0; S.catalogVersion = 0;
  S.media = []; S.audit = [];
  return d;
}

function product(overrides) {
  return {
    slug: 'cargo-pants', title: 'بنطلون كارجو', price: 650,
    offers: [{ qty: 1, price: 650 }, { qty: 2, price: 1200 }, { qty: 3, price: 1750 }],
    sizes: [32, 34],
    colors: [{ id: 'black', name: 'أسود', hex: '#151515' }],
    variants: [
      { colorId: 'black', size: 32, sku: 'CARGO-32', stock: 3, lowStockThreshold: 1, active: true, needsStockCount: false, stockCountedAt: '2026-12-01T10:00:00.000Z' },
      { colorId: 'black', size: 34, sku: 'CARGO-34', stock: null, lowStockThreshold: null, active: true, needsStockCount: true, stockCountedAt: null }
    ],
    images: ['https://example.test/cargo.jpg'],
    active: true,
    ...(overrides || {})
  };
}

let phoneSeq = 0;
function nextPhone() {
  phoneSeq += 1;
  return '010' + String(20000000 + phoneSeq);
}

async function placeOrder(body) {
  const res = mockRes();
  await orderHandler(mockReq('/api/order', {
    name: 'عميل تجريبي', governorate: 'القاهرة', governorateLabel: 'القاهرة',
    address: '12 شارع التحرير، وسط البلد',
    items: [{ slug: 'cargo-pants', colorId: 'black', size: 32, qty: 1 }],
    ...body
  }), res);
  return { status: res.statusCode, data: JSON.parse(res.body) };
}

async function adminCall(action, body) {
  const res = mockRes();
  await adminHandler(
    mockReq('/api/admin?gate=rl-ops-7k2x9&action=' + action, body, { cookie: cookie() }), res);
  return { status: res.statusCode, data: res.body ? JSON.parse(res.body) : null, raw: res.body, headers: res.headers };
}

async function stockOf(d, size) {
  const v = await d.findVariant('cargo-pants', 'black', size);
  return v ? v.stock : undefined;
}

/* ───────────────── حارس اسم القاعدة والإعداد ───────────────── */

test('setup name-guard refuses legacy and arbitrary database names', async () => {
  for (const bad of ['RedLineStore', 'redline_preview', 'redline', 'test', '', 'redline-store']) {
    assert.throws(() => assertAllowedDbName(bad), /Refusing database name/, bad);
    assert.throws(() => setupPlan(bad), /Refusing database name/, bad);
  }
  assert.equal(assertAllowedDbName('redline_store'), 'redline_store');
  assert.equal(assertAllowedDbName('redline_store_preview'), 'redline_store_preview');
  const dry = await setupDatabase(null, 'redline_store_preview', { dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.deepEqual(
    dry.plan.map((s) => s.collection).sort(),
    Object.keys(COLLECTIONS).sort()
  );
  const skuIndex = COLLECTIONS.variants.indexes.find((i) => i.key.sku === 1);
  assert.equal(skuIndex.options.unique, true);
  assert.ok(skuIndex.options.partialFilterExpression, 'SKU index must be partial');
  const dedupeTtl = COLLECTIONS.order_dedupe.indexes[0];
  assert.equal(dedupeTtl.options.expireAfterSeconds, 1200);
  assert.ok(COLLECTIONS.orders.validator.$jsonSchema.properties.status.enum
    .includes('received'));
});

/* ───────────────── idempotency والتكرار ───────────────── */

test('idempotency key replay returns the original order with a single stock deduction', async () => {
  const d = await reset();
  await d.writeProducts([product()]);
  const phone = nextPhone();
  const first = await placeOrder({ phone, idempotencyKey: 'key-1' });
  assert.equal(first.data.ok, true, JSON.stringify(first.data));
  assert.equal(await stockOf(d, 32), 2);

  const replay = await placeOrder({ phone, idempotencyKey: 'key-1' });
  assert.equal(replay.data.ok, true);
  assert.equal(replay.data.id, first.data.id);
  assert.equal(replay.data.duplicate, true);
  assert.equal(await stockOf(d, 32), 2, 'no second deduction');
  assert.equal((await d.recentOrders(10)).length, 1);
});

test('dedupe claim: second identical order returns the original; raw claim race has one winner', async () => {
  const d = await reset();
  await d.writeProducts([product()]);
  const phone = nextPhone();
  const first = await placeOrder({ phone });
  assert.equal(first.data.ok, true);
  const second = await placeOrder({ phone });
  assert.equal(second.data.ok, true);
  assert.equal(second.data.id, first.data.id);
  assert.equal(second.data.duplicate, true);
  assert.equal(await stockOf(d, 32), 2);
  assert.equal((await d.recentOrders(10)).length, 1);

  const c1 = await d.claimDedupe('race|key', new Date());
  const c2 = await d.claimDedupe('race|key', new Date());
  assert.equal(c1.claimed, true);
  assert.equal(c2.claimed, false);
  await d.deleteDedupe('race|key');
  const c3 = await d.claimDedupe('race|key', new Date());
  assert.equal(c3.claimed, true);
});

/* ───────────────── المخزون ───────────────── */

test('insufficient counted stock rejects with error stock and compensates earlier lines', async () => {
  const d = await reset();
  const p = product();
  p.variants[1] = { ...p.variants[1], stock: 0, needsStockCount: false, stockCountedAt: '2026-12-01T10:00:00.000Z' };
  await d.writeProducts([p]);
  const phone = nextPhone();
  const r = await placeOrder({
    phone,
    items: [
      { slug: 'cargo-pants', colorId: 'black', size: 32, qty: 1 },
      { slug: 'cargo-pants', colorId: 'black', size: 34, qty: 1 }
    ]
  });
  assert.equal(r.data.ok, false);
  assert.equal(r.data.error, 'stock');
  assert.equal(await stockOf(d, 32), 3, 'first line deduction must be compensated');
  assert.equal((await d.recentOrders(10)).length, 0);

  /* مطالبة التكرار اتمسحت في التعويض: إعادة المحاولة بعد
     توفر المخزون بتنجح بدل ما ترجع duplicate وهمي */
  const v = await d.findVariant('cargo-pants', 'black', 34);
  await d.restockStock(String(v._id), 2);
  const retry = await placeOrder({
    phone,
    items: [
      { slug: 'cargo-pants', colorId: 'black', size: 32, qty: 1 },
      { slug: 'cargo-pants', colorId: 'black', size: 34, qty: 1 }
    ]
  });
  assert.equal(retry.data.ok, true, JSON.stringify(retry.data));
});

test('uncounted variant order is allowed and untracked', async () => {
  const d = await reset();
  await d.writeProducts([product()]);
  const r = await placeOrder({
    phone: nextPhone(),
    items: [{ slug: 'cargo-pants', colorId: 'black', size: 34, qty: 2 }]
  });
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  const order = await d.findOrderById(r.data.id);
  assert.equal(order.stockState, 'untracked');
  assert.equal(order.items[0].stockTracked, false);
  assert.equal(order.items[0].linePrice, 1200);
  assert.equal(order.items[0].unitPrice, 600);
  assert.equal(order.items[0].price, 1200, 'legacy price compat');
  assert.equal(order.receivedAt, null);
  assert.equal(order.status, 'pending');
});

test('letter-size variant order works end-to-end', async () => {
  const d = await reset();
  await d.writeProducts([product({
    slug: 'letter-tee', sizes: ['M', 'L'],
    variants: [
      { colorId: 'black', size: 'M', sku: 'TEE-M', stock: 2, lowStockThreshold: null, active: true, needsStockCount: false, stockCountedAt: '2026-12-01T10:00:00.000Z' }
    ]
  })]);
  const r = await placeOrder({
    phone: nextPhone(),
    items: [{ slug: 'letter-tee', colorId: 'black', size: 'M', qty: 1 }]
  });
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  const v = await d.findVariant('letter-tee', 'black', 'M');
  assert.equal(v.stock, 1);
});

/* ───────────────── انتقالات الحالة ───────────────── */

test('status transitions: returned restocks once, re-receive re-deducts, receivedAt rules', async () => {
  const d = await reset();
  await d.writeProducts([product()]);
  const placed = await placeOrder({ phone: nextPhone() });
  const id = placed.data.id;
  assert.equal(await stockOf(d, 32), 2);

  let r = await adminCall('order-status', { orderId: id, status: 'received' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let order = await d.findOrderById(id);
  assert.ok(order.receivedAt, 'pending->received stamps receivedAt');
  const firstReceivedAt = new Date(order.receivedAt).getTime();
  assert.equal(await stockOf(d, 32), 2, 'receipt does not move stock');

  r = await adminCall('order-status', { orderId: id, status: 'pending' });
  assert.equal(r.status, 200);
  order = await d.findOrderById(id);
  assert.equal(new Date(order.receivedAt).getTime(), firstReceivedAt,
    'received->pending preserves receivedAt');

  r = await adminCall('order-status', { orderId: id, status: 'returned' });
  assert.equal(r.status, 200);
  assert.equal(await stockOf(d, 32), 3, 'returned restocks');
  order = await d.findOrderById(id);
  assert.equal(order.stockState, 'restocked');
  assert.equal(new Date(order.receivedAt).getTime(), firstReceivedAt);

  r = await adminCall('order-status', { orderId: id, status: 'returned' });
  assert.equal(r.status, 200, 'same-status is a no-op success');
  assert.equal(await stockOf(d, 32), 3, 'double return must not double-restock');

  await new Promise((resolve) => setTimeout(resolve, 5));
  r = await adminCall('order-status', { orderId: id, status: 'received' });
  assert.equal(r.status, 200);
  assert.equal(await stockOf(d, 32), 2, 'returned->received re-deducts');
  order = await d.findOrderById(id);
  assert.equal(order.stockState, 'deducted');
  assert.ok(new Date(order.receivedAt).getTime() >= firstReceivedAt,
    'returned->received replaces receivedAt');
  assert.ok(order.statusHistory.length >= 4);
  const audit = await d.listAudit(10);
  assert.ok(audit.some((a) => a.action === 'order-status' && a.entityId === id));
});

test('returned->pending re-deducts; insufficient stock rejects transition with stock and changes nothing', async () => {
  const d = await reset();
  const p = product();
  p.variants[0] = { ...p.variants[0], stock: 1 };
  await d.writeProducts([p]);
  const a = await placeOrder({ phone: nextPhone() });
  assert.equal(await stockOf(d, 32), 0);
  await adminCall('order-status', { orderId: a.data.id, status: 'returned' });
  assert.equal(await stockOf(d, 32), 1);
  /* عميل تاني بياخد القطعة المرجعة */
  const b = await placeOrder({ phone: nextPhone() });
  assert.equal(b.data.ok, true);
  assert.equal(await stockOf(d, 32), 0);

  const r = await adminCall('order-status', { orderId: a.data.id, status: 'pending' });
  assert.equal(r.status, 409);
  assert.equal(r.data.error, 'stock');
  const order = await d.findOrderById(a.data.id);
  assert.equal(order.status, 'returned', 'failed re-deduct changes nothing');
  assert.equal(order.stockState, 'restocked');
  assert.equal(await stockOf(d, 32), 0);
});

test('legacy orders: receivedAt is never fabricated', async () => {
  const d = await reset();
  await d.insertOrder({
    orderId: 'RL-LEGACY-R', at: new Date('2026-11-01T10:00:00Z'), status: 'received',
    name: 'قديم', phone: '01112345678', governorate: 'الجيزة', governorateLabel: 'الجيزة',
    address: 'الدقي', notes: '', items: [], itemsKey: 'x', total: 650, lang: 'ar', pageUrl: ''
  });
  const r = await adminCall('order-status', { orderId: 'RL-LEGACY-R', status: 'received' });
  assert.equal(r.status, 200);
  const after = await d.findOrderById('RL-LEGACY-R');
  assert.ok(!after.receivedAt, 'same-status no-op must not fabricate receivedAt');
});

/* ───────────────── التقارير ───────────────── */

test('reports: received-only money, Cairo daily buckets, legacy received without date', async () => {
  const orders = [
    { /* 2026-12-10 23:30 UTC = 2026-12-11 01:30 Cairo */
      orderId: 'A', at: new Date('2026-12-09T10:00:00Z'), status: 'received',
      receivedAt: new Date('2026-12-10T23:30:00Z'), phone: '0101', name: 'أ',
      total: 1200, items: [{ slug: 'cargo-pants', title: 'كارجو', qty: 2, linePrice: 1200 }]
    },
    {
      orderId: 'B', at: new Date('2026-12-10T10:00:00Z'), status: 'pending',
      receivedAt: null, phone: '0102', name: 'ب',
      total: 650, items: [{ slug: 'cargo-pants', title: 'كارجو', qty: 1, linePrice: 650 }]
    },
    {
      orderId: 'C', at: new Date('2026-12-10T11:00:00Z'), status: 'returned',
      receivedAt: new Date('2026-12-10T12:00:00Z'), phone: '0101', name: 'أ',
      total: 650, items: [{ slug: 'cargo-pants', title: 'كارجو', qty: 1, linePrice: 650 }]
    },
    { /* legacy received, no receivedAt */
      orderId: 'D', at: new Date('2026-11-01T10:00:00Z'), status: 'received',
      phone: '0103', name: 'ج',
      total: 650, items: [{ slug: 'cargo-pants', title: 'كارجو', qty: 1, price: 650 }]
    }
  ];
  const r = computeReports(orders, { days: 3, now: new Date('2026-12-11T10:00:00Z') });
  assert.equal(r.totalOrders, 4);
  assert.deepEqual(r.statusDistribution, { pending: 1, received: 2, returned: 1 });
  assert.equal(r.netSales, 1850, 'received only, legacy included in all-time');
  assert.equal(r.units, 3);
  assert.equal(r.averageOrderValue, 925);
  assert.deepEqual(r.legacyReceivedNoDate, { orders: 1, sales: 650 });
  const dec11 = r.daily.find((b) => b.date === '2026-12-11');
  assert.ok(dec11, 'Cairo bucket for 2026-12-11 must exist');
  assert.equal(dec11.sales, 1200, 'bucketed by Cairo day of receivedAt');
  assert.equal(r.daily.reduce((a, b) => a + b.sales, 0), 1200,
    'legacy excluded from dated buckets');
  assert.equal(r.topProducts[0].qty, 3);
  assert.equal(r.customerTotals.find((c) => c.phone === '0101').spent, 1200);
  assert.equal(r.customers.length, 3, 'customers list counts all orders');
  assert.equal(r.latestOrders.length, 4);
});

test('admin action=reports serves server-side reports', async () => {
  const d = await reset();
  await d.writeProducts([product()]);
  const placed = await placeOrder({ phone: nextPhone() });
  await adminCall('order-status', { orderId: placed.data.id, status: 'received' });
  const r = await adminCall('reports', null);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.reports.netSales, 650);
  assert.equal(r.data.reports.receivedOrders, 1);
});

/* ───────────────── الوسائط ───────────────── */

const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

test('media upload dedupes by sha256 and serves immutable with ETag/304', async () => {
  const d = await reset();
  const dataUrl = 'data:image/png;base64,' + PNG_1PX.toString('base64');
  const up1 = await adminCall('upload', { data: dataUrl });
  assert.equal(up1.status, 200, JSON.stringify(up1.data));
  assert.match(up1.data.url, /^\/api\/media\/[0-9a-f]{24}$/);
  assert.ok(up1.data.mediaId);
  const up2 = await adminCall('upload', { data: dataUrl });
  assert.equal(up2.data.mediaId, up1.data.mediaId, 'same bytes -> same media doc');
  assert.equal(d._state.media.length, 1);

  const req = mockReq(up1.data.url, null);
  req.query = { id: up1.data.mediaId };
  const res = mockRes();
  await mediaHandler(req, res);
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['cache-control'], /immutable/);
  assert.ok(res.headers.etag);
  assert.ok(Buffer.isBuffer(res.raw) && res.raw.equals(PNG_1PX));

  const req2 = mockReq(up1.data.url, null, { 'if-none-match': res.headers.etag });
  req2.query = { id: up1.data.mediaId };
  const res2 = mockRes();
  await mediaHandler(req2, res2);
  assert.equal(res2.statusCode, 304);

  await assert.rejects(
    () => d.putMedia(Buffer.alloc(4 * 1024 * 1024 + 1), { contentType: 'image/png' }),
    /4MiB/
  );
});

/* ───────────────── حفظ الكتالوج ───────────────── */

test('catalog save diffs per product/variant and 409 conflict writes nothing', async () => {
  const d = await reset();
  const other = product({ slug: 'slim-jeans', title: 'جينز' });
  other.variants = [{ colorId: 'black', size: 32, sku: 'JEANS-32', stock: 9, lowStockThreshold: null, active: true, needsStockCount: false, stockCountedAt: '2026-12-01T10:00:00.000Z' }];
  await d.writeProducts([product(), other]);
  const before = await d.readCatalog();
  const jeansBefore = before.list.find((p) => p.slug === 'slim-jeans');
  const cargoBefore = before.list.find((p) => p.slug === 'cargo-pants');

  const edited = before.list.map((p) =>
    p.slug === 'cargo-pants' ? { ...p, title: 'بنطلون كارجو معدل' } : p);
  const save = await d.saveCatalog(edited, { expectedVersion: before.version });
  assert.equal(save.ok, true);
  assert.equal(save.version, before.version + 1);
  const after = await d.readCatalog();
  assert.equal(after.list.find((p) => p.slug === 'cargo-pants').title, 'بنطلون كارجو معدل');
  assert.equal(after.list.find((p) => p.slug === 'cargo-pants').version, cargoBefore.version + 1);
  assert.equal(after.list.find((p) => p.slug === 'slim-jeans').version, jeansBefore.version,
    'unchanged product must not be rewritten');

  const stale = await d.saveCatalog(
    after.list.map((p) => ({ ...p, title: 'كتابة قديمة' })),
    { expectedVersion: before.version }
  );
  assert.equal(stale.ok, false);
  assert.equal(stale.conflict, true);
  const final = await d.readCatalog();
  assert.equal(final.version, after.version);
  assert.notEqual(final.list[0].title, 'كتابة قديمة', 'conflict = zero writes');

  /* حذف منتج محذوف من الحمولة مع variants بتاعته */
  const pruned = await d.saveCatalog(
    final.list.filter((p) => p.slug === 'cargo-pants'),
    { expectedVersion: final.version }
  );
  assert.equal(pruned.ok, true);
  assert.equal(await d.findVariant('slim-jeans', 'black', 32), null);
  assert.equal((await d.readCatalog()).list.length, 1);

  /* SKU مكرر غير فاضي مرفوض قبل أي كتابة */
  const dupList = (await d.readCatalog()).list;
  dupList[0].variants[1] = { ...dupList[0].variants[1], sku: 'CARGO-32' };
  const dupVersion = (await d.readCatalog()).version;
  await assert.rejects(
    () => d.saveCatalog(dupList, { expectedVersion: dupVersion }),
    /Duplicate SKU/
  );
});

/* ───────────────── دلو المعدل ───────────────── */

test('rate limit caps at 4 orders per rolling 60-minute window per phone', async () => {
  const d = await reset();
  await d.writeProducts([product()]);
  const phone = nextPhone();
  /* بنود مختلفة كل مرة عشان dedupe ما يتدخلش، ومقاس غير محسوب */
  const combos = [
    [{ slug: 'cargo-pants', colorId: 'black', size: 34, qty: 1 }],
    [{ slug: 'cargo-pants', colorId: 'black', size: 34, qty: 2 }],
    [{ slug: 'cargo-pants', colorId: 'black', size: 34, qty: 3 }],
    [{ slug: 'cargo-pants', colorId: 'black', size: 32, qty: 1 }]
  ];
  for (const items of combos) {
    const r = await placeOrder({ phone, items });
    assert.equal(r.data.ok, true, JSON.stringify(r.data));
  }
  const fifth = await placeOrder({
    phone,
    items: [{ slug: 'cargo-pants', colorId: 'black', size: 32, qty: 2 }]
  });
  assert.equal(fifth.data.ok, false);
  assert.equal(fifth.data.error, 'rate');
  /* رقم تاني مش متأثر */
  const other = await placeOrder({ phone: nextPhone() });
  assert.equal(other.data.ok, true);
});

/* ───────────────── التصنيف والعملاء والتدقيق ───────────────── */

test('taxonomy: reads work while save/delete editing is explicitly frozen without partial writes', async () => {
  const d = await reset();
  const now = new Date();
  const categoryDoc = await d.upsertCategory({
    slug: 'trousers', name: 'بناطيل', nameEn: 'Trousers', active: true,
    sortOrder: 0, createdAt: now, updatedAt: now
  });
  const typeDoc = await d.upsertClothingType({
    categoryId: String(categoryDoc._id), slug: 'cargo', name: 'كارجو',
    nameEn: 'Cargo', active: true, sortOrder: 0, createdAt: now, updatedAt: now
  });
  const category = { id: String(categoryDoc._id) };
  const type = { id: String(typeDoc._id) };
  await d.writeProducts([product({ categoryId: category.id, typeId: type.id })]);

  const read = await adminCall('taxonomy');
  assert.equal(read.status, 200);
  assert.equal(read.data.ok, true);
  assert.equal(read.data.categories[0].slug, 'trousers');
  assert.equal(read.data.clothingTypes[0].slug, 'cargo');
  assert.deepEqual((await d.readTaxonomy()).clothingTypes[0].id, type.id);

  const taxonomyState = () => JSON.stringify({
    categories: d._state.categories,
    clothingTypes: d._state.clothingTypes
  });
  const before = taxonomyState();
  const attempts = [
    {
      categories: [
        { slug: 'trousers', name: 'اسم متغير', active: false },
        { slug: 'shirts', name: 'قمصان', active: true }
      ],
      clothingTypes: [
        { slug: 'cargo', categorySlug: 'trousers', name: 'اسم متغير', active: false },
        { slug: 'slim', categorySlug: 'trousers', name: 'سليم', active: true }
      ]
    },
    {},
    { categories: [], clothingTypes: [] },
    {
      categories: [{ slug: 'trousers', name: 'بناطيل', active: true }],
      clothingTypes: []
    }
  ];
  for (const payload of attempts) {
    const refused = await adminCall('taxonomy-save', payload);
    assert.equal(refused.status, 503);
    assert.equal(refused.data.ok, false);
    assert.equal(refused.data.error, 'taxonomy-unavailable');
    assert.match(refused.data.message, /temporarily unavailable/);
    assert.equal(taxonomyState(), before, 'taxonomy state must be byte-identical');
  }

  for (const refused of [
    await d.saveTaxonomy(attempts[0]),
    await d.deleteClothingType(type.id)
  ]) {
    assert.equal(refused.ok, false);
    assert.equal(refused.error, 'taxonomy-unavailable');
    assert.match(refused.message, /temporarily unavailable/);
    assert.equal(taxonomyState(), before, 'domain taxonomy state must be byte-identical');
  }

  const catalog = await d.readCatalog();
  assert.equal(catalog.list[0].categoryId, category.id);
  assert.equal(catalog.list[0].typeId, type.id);
});

test('placeOrder: catalog meta read failure is busy with zero partial state; retry can succeed', async () => {
  delete global.__rlMemoryDb;
  const adapter = memory.create();
  const seeded = await domain.saveCatalog(adapter, [product()], {});
  assert.equal(seeded.ok, true);
  const input = {
    name: 'عميل اختبار', phone: nextPhone(), governorate: 'cairo',
    governorateLabel: 'القاهرة', address: 'شارع الاختبار رقم 1', notes: '',
    items: [{
      productId: null, slug: 'cargo-pants', title: 'بنطلون كارجو',
      colorId: 'black', color: 'أسود', size: 32, sku: 'CARGO-32',
      qty: 1, linePrice: 650, imageMediaId: null, imageUrl: ''
    }],
    itemsKey: 'cargo-pants|black|32|1',
    idempotencyKey: 'phase1-meta-failure-' + phoneSeq,
    at: new Date()
  };
  const relevantState = () => JSON.stringify({
    orders: adapter._state.orders,
    variants: adapter._state.variants,
    movements: adapter._state.movements,
    dedupe: adapter._state.dedupe,
    counters: adapter._state.counters,
    customers: adapter._state.customers
  });
  const before = relevantState();
  const failingAdapter = {
    ...adapter,
    getCatalogMeta: async () => { throw new Error('simulated meta read failure'); }
  };
  const refused = await domain.placeOrder(
    failingAdapter, input, { skipRecovery: true });
  assert.deepEqual(refused, { ok: false, error: 'busy' });
  assert.equal(relevantState(), before,
    'meta failure must not create order/stock/movement/dedupe/counter/customer state');

  const placed = await domain.placeOrder(adapter, input, { skipRecovery: true });
  assert.equal(placed.ok, true, JSON.stringify(placed));
  assert.equal(adapter._state.orders.length, 1);
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 2);
});

test('placeOrder: confirmed missing initial committed snapshot keeps legacy direct-seed behavior', async () => {
  delete global.__rlMemoryDb;
  const adapter = memory.create();
  const now = new Date();
  const productDoc = await adapter.upsertProductDoc({
    slug: 'cargo-pants', title: 'بنطلون كارجو', titleEn: '', subtitle: '',
    subtitleEn: '', description: '', descriptionEn: '', badge: '', price: 650,
    offers: [{ qty: 1, price: 650 }], sizes: [32],
    colors: [{ id: 'black', name: 'أسود', hex: '#151515' }],
    images: [], active: true, sortOrder: 0, categoryId: null, typeId: null,
    version: 1, createdAt: now, updatedAt: now
  });
  await adapter.upsertVariantDoc({
    productId: String(productDoc._id), productSlug: 'cargo-pants',
    colorId: 'black', size: 32, sku: 'CARGO-32', stock: 3,
    lowStockThreshold: 1, active: true, needsStockCount: false,
    stockCountedAt: now, version: 1, createdAt: now, updatedAt: now
  });
  assert.equal((await adapter.getCatalogMeta()).committed, null);

  const placed = await domain.placeOrder(adapter, {
    name: 'عميل اختبار', phone: nextPhone(), governorate: 'cairo',
    governorateLabel: 'القاهرة', address: 'شارع الاختبار رقم 1', notes: '',
    items: [{
      productId: null, slug: 'cargo-pants', title: 'بنطلون كارجو',
      colorId: 'black', color: 'أسود', size: 32, sku: 'CARGO-32',
      qty: 1, linePrice: 650, imageMediaId: null, imageUrl: ''
    }],
    itemsKey: 'cargo-pants|black|32|1',
    idempotencyKey: 'phase1-missing-snapshot-' + phoneSeq,
    at: new Date()
  }, { skipRecovery: true });
  assert.equal(placed.ok, true, JSON.stringify(placed));
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 2);
});

test('customer upsert and audit entries on order + catalog save', async () => {
  const d = await reset();
  await d.writeProducts([product()]);
  const phone = nextPhone();
  await placeOrder({ phone });
  const customer = await d.getCustomer(phone);
  assert.ok(customer);
  assert.equal(customer.ordersCount, 1);
  assert.equal(customer.addresses.length, 1);
  assert.equal(customer.addresses[0].governorate, 'القاهرة');
  const audit = await d.listAudit(10);
  assert.ok(audit.some((a) => a.action === 'catalog-save'));
});

test('orders.csv appends status and receivedAt columns after the legacy columns', async () => {
  const d = await reset();
  await d.writeProducts([product()]);
  const placed = await placeOrder({ phone: nextPhone() });
  await adminCall('order-status', { orderId: placed.data.id, status: 'received' });
  const res = mockRes();
  await adminHandler(
    mockReq('/api/admin?gate=rl-ops-7k2x9&action=orders.csv', null, { cookie: cookie() }), res);
  assert.equal(res.statusCode, 200);
  const lines = res.body.replace(/^\uFEFF/, '').split('\r\n');
  assert.ok(lines[0].endsWith('"الحالة","تاريخ الاستلام"'), lines[0]);
  assert.ok(lines[1].includes('"received"'), lines[1]);
});

test('checkout client no longer coerces sizes with Number()', () => {
  for (const rel of ['app/components/StoreProvider.js', 'app/components/OrderForm.js', 'app/components/ProductControls.js']) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(!/Number\([^)]*\.size\)/.test(src), rel + ' must preserve letter sizes');
    assert.ok(!/Number\(s\)/.test(src), rel + ' must preserve letter sizes');
  }
});

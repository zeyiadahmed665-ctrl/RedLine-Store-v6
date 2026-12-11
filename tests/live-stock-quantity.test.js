'use strict';
/* Live Stock & Quantity Selector — محوّل الذاكرة فقط محليًا.
   الخصم الذري على MongoDB الحقيقي (شرط stock>={qty} في تحديث
   واحد، backend/data/mongo.js) لا يُختبر هنا ضد Atlas. */

process.env.MONGODB_URI = 'memory://live-stock-test';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const quantity = require('../backend/quantity');
const { publicStockOf } = require('../backend/store');
const db = require('../backend/db');
const orderHandler = require('../backend/order');

const ROOT = path.join(__dirname, '..');

/* عروض حقيقية فيها كمية 5 — fixture اختبار فقط، مش منتج فعلي */
const OFFERS5 = [
  { qty: 1, price: 1000 }, { qty: 2, price: 1800 },
  { qty: 3, price: 2550 }, { qty: 5, price: 4000 }
];

test('quantity: 1 then 5 selectable only with a real qty-5 offer tier', () => {
  assert.deepEqual(quantity.selectableQtys(OFFERS5, 9), [1, 2, 3, 5]);
  assert.equal(quantity.stepQty(OFFERS5, 9, 3, 1), 5);
  assert.equal(quantity.stepQty(OFFERS5, 9, 5, -1), 3);
  assert.equal(quantity.clampQty(OFFERS5, 9, 1), 1);
  assert.equal(quantity.clampQty(OFFERS5, 9, 5), 5);
  // من غير عرض 5 مفيش كمية 5 — مفيش سعر مخترع
  const offers3 = OFFERS5.slice(0, 3);
  assert.equal(quantity.maxSelectable(offers3, 99), 3);
  assert.equal(quantity.clampQty(offers3, 99, 5), 3);
  // سعر قطعة فقط = كمية 1 فقط
  assert.deepEqual(quantity.selectableQtys([{ qty: 1, price: 650 }], 50), [1]);
});

test('quantity: stock bounds selection; max available boundary exact', () => {
  assert.equal(quantity.maxSelectable(OFFERS5, 5), 5, 'stock=5 allows qty 5');
  assert.equal(quantity.maxSelectable(OFFERS5, 4), 3, 'stock=4 caps at tier 3');
  assert.equal(quantity.maxSelectable(OFFERS5, 1), 1);
  assert.equal(quantity.maxSelectable(OFFERS5, 0), 0, 'out of stock: nothing selectable');
  assert.equal(quantity.clampQty(OFFERS5, 2, 5), 2, 'clamp down to stock');
  assert.equal(quantity.stepQty(OFFERS5, 3, 3, 1), 3, 'plus stops at stock bound');
  // مخزون غير معروف = لا قيد واجهة، الخادم يحسم
  assert.equal(quantity.maxSelectable(OFFERS5, null), 5);
});

test('publicStockOf exposes only colorId/size/available/state; uncounted = null', () => {
  const out = publicStockOf({
    variants: [
      { colorId: 'black', size: 132, sku: 'SECRET-SKU', stock: 4, lowStockThreshold: 1, active: true, needsStockCount: false },
      { colorId: 'black', size: 'L', sku: 'X', stock: null, active: true, needsStockCount: true },
      { colorId: 'white', size: 'L', sku: 'Y', stock: 7, active: false, needsStockCount: false }
    ]
  });
  assert.deepEqual(out, [
    { colorId: 'black', size: 132, available: 4, state: 'in' },
    { colorId: 'black', size: 'L', available: null, state: 'uncounted' },
    { colorId: 'white', size: 'L', available: null, state: 'inactive' }
  ]);
  assert.ok(!JSON.stringify(out).includes('SECRET-SKU'), 'no SKU leaks publicly');
});

/* ── تكامل الطلبات على محوّل الذاكرة ── */

function mockReq(url, body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
  req.method = 'POST'; req.url = url; req.query = {};
  req.headers = { 'content-type': 'application/json' };
  return req;
}
function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(c) { if (c && !Buffer.isBuffer(c)) this.body += c; }
  };
}

async function reset() {
  const d = await db.getDb();
  const S = d._state;
  S.products = []; S.variants = []; S.categories = []; S.clothingTypes = [];
  S.orders = []; S.dedupe = {}; S.counters = {}; S.customers = {};
  S.settings = null; S.settingsVersion = 0; S.catalogVersion = 0;
  S.media = []; S.audit = [];
  if (S.catalogMeta) S.catalogMeta = null;
  return d;
}

function fixture(stock132, stockL) {
  return {
    slug: 'test-live-stock', title: 'TEST Live Stock', price: 1000,
    offers: OFFERS5,
    sizes: [132, 'L'],
    colors: [{ id: 'black', name: 'أسود', hex: '#151515' }],
    variants: [
      { colorId: 'black', size: 132, sku: 'TEST-LS-132', stock: stock132, lowStockThreshold: 1, active: true, needsStockCount: false, stockCountedAt: '2026-12-10T10:00:00.000Z' },
      { colorId: 'black', size: 'L', sku: 'TEST-LS-L', stock: stockL, lowStockThreshold: 1, active: true, needsStockCount: false, stockCountedAt: '2026-12-10T10:00:00.000Z' }
    ],
    images: [], active: true
  };
}

let phoneSeq = 0;
async function placeOrder(items, overrides) {
  phoneSeq += 1;
  const res = mockRes();
  await orderHandler(mockReq('/api/order', {
    name: 'عميل تجريبي', phone: '010' + String(30000000 + phoneSeq),
    governorate: 'cairo', governorateLabel: 'القاهرة',
    address: '12 شارع التحرير، وسط البلد', notes: 'TEST',
    items, lang: 'ar', ...(overrides || {})
  }), res);
  return { status: res.statusCode, data: JSON.parse(res.body) };
}
const item = (size, qty) => [{ slug: 'test-live-stock', colorId: 'black', size, qty }];

test('order qty 5 at real tier price; numeric + letter sizes; stock deducted', async () => {
  const d = await reset();
  await d.writeProducts([fixture(6, 5)]);
  const r5 = await placeOrder(item(132, 5));
  assert.equal(r5.data.ok, true, JSON.stringify(r5.data));
  assert.equal((await d.findVariant('test-live-stock', 'black', 132)).stock, 1);
  const orders = d._state.orders;
  assert.equal(orders[0].total, 4000, 'qty-5 tier price, not invented');
  const rL = await placeOrder(item('L', 5));
  assert.equal(rL.data.ok, true, JSON.stringify(rL.data));
  assert.equal((await d.findVariant('test-live-stock', 'black', 'L')).stock, 0);
});

test('quantity greater than stock rejected by server, no order, stock intact', async () => {
  const d = await reset();
  await d.writeProducts([fixture(4, 4)]);
  const r = await placeOrder(item(132, 5));
  assert.equal(r.data.ok, false);
  assert.equal(r.data.error, 'stock');
  assert.equal(d._state.orders.length, 0);
  assert.equal((await d.findVariant('test-live-stock', 'black', 132)).stock, 4);
});

test('stock changed between page open and checkout: clear stock error, no invalid order', async () => {
  const d = await reset();
  await d.writeProducts([fixture(3, 3)]);
  // عميل تاني اشترى الأول وخلّص المخزون بعد ما الصفحة فتحت
  const first = await placeOrder(item(132, 3));
  assert.equal(first.data.ok, true);
  const stale = await placeOrder(item(132, 2));
  assert.equal(stale.data.ok, false);
  assert.equal(stale.data.error, 'stock', 'distinct code the UI maps to a clear message');
  assert.equal(d._state.orders.length, 1, 'only the valid order exists');
  assert.equal((await d.findVariant('test-live-stock', 'black', 132)).stock, 0);
});

test('two concurrent orders on last quantity: exactly one succeeds, never negative', async () => {
  const d = await reset();
  await d.writeProducts([fixture(2, 2)]);
  const [a, b] = await Promise.all([
    placeOrder(item(132, 2)),
    placeOrder(item(132, 2))
  ]);
  const oks = [a, b].filter((r) => r.data.ok);
  const stocks = [a, b].filter((r) => !r.data.ok && r.data.error === 'stock');
  assert.equal(oks.length, 1, JSON.stringify([a.data, b.data]));
  assert.equal(stocks.length, 1);
  assert.equal((await d.findVariant('test-live-stock', 'black', 132)).stock, 0);
  assert.equal(d._state.orders.length, 1);
});

test('checkout UI maps stock error to its own message and refreshes stock from server', () => {
  const form = fs.readFileSync(path.join(ROOT, 'app/components/OrderForm.js'), 'utf8');
  assert.match(form, /code === 'stock'/);
  assert.match(form, /order\.errStock/);
  assert.ok((form.match(/refreshStock\(\)/g) || []).length >= 2,
    'refresh after success and after stock rejection');
  const i18n = fs.readFileSync(path.join(ROOT, 'backend/i18n.js'), 'utf8');
  assert.match(i18n, /'order\.errStock': 'المخزون اتغيّر/);
  const controls = fs.readFileSync(path.join(ROOT, 'app/components/ProductControls.js'), 'utf8');
  assert.match(controls, /QuantityBlock/);
  assert.match(controls, /stepSelQty\(-1\)/);
  assert.match(controls, /stepSelQty\(1\)/);
  assert.match(controls, /product\.stockAvailable/);
});

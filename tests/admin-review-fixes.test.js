'use strict';
/* =========================================================
   admin-review-fixes.test.js — إصلاحات مراجعة الأدمن:
   مبيعات received بس، عروض qty>3 تتحفظ، مقاسات غير صالحة
   تتسمّى، رفض >60 منتج والكتالوج الفاضي، إلغاء اختيار بانر
   متوقف، حارس منتج تالف، ومسارات صور نسبية.
   الخادم بيشتغل على محوّل الذاكرة بس — مفيش قاعدة حقيقية.
   ========================================================= */

process.env.MONGODB_URI = 'memory://admin-review-fixes-test';
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.ADMIN_PASSWORD = 'throwaway-review-test-password';
delete process.env.VERCEL;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { Readable } = require('node:stream');

const libUrl = (name) => pathToFileURL(
  path.join(__dirname, '..', 'app', 'rl-ops-7k2x9', 'react', 'lib', name)
).href;

const handler = require('../backend/admin');
const auth = require('../backend/admin-auth');
const { renderPanel } = require('../backend/admin-render');

const MIXED = [
  { orderId: 'A', at: '2026-12-10T10:00:00.000Z', phone: '0100', status: 'received', total: 1000,
    items: [{ slug: 'p1', title: 'منتج 1', qty: 2, price: 1000 }] },
  { orderId: 'B', at: '2026-12-10T11:00:00.000Z', phone: '0100', status: 'pending', total: 500,
    items: [{ slug: 'p1', title: 'منتج 1', qty: 1, price: 500 }] },
  { orderId: 'C', at: '2026-12-10T12:00:00.000Z', phone: '0111', status: 'returned', total: 700,
    items: [{ slug: 'p2', title: 'منتج 2', qty: 3, price: 700 }] },
  { orderId: 'D', at: '2026-12-10T13:00:00.000Z', phone: '0122', total: 300,
    items: [{ slug: 'p2', title: 'منتج 2', qty: 1, price: 300 }] }
];

test('stats: sales/items/avg/top/customer-total count received only', async () => {
  const s = await import(libUrl('stats.js'));
  assert.equal(s.totalSales(MIXED), 1000);
  assert.equal(s.totalItemsQty(MIXED), 2);
  assert.equal(s.avgOrderValue(MIXED), 1000);
  const top = s.topProducts(MIXED, 5);
  assert.equal(top.length, 1);
  assert.equal(top[0].slug, 'p1');
  assert.equal(top[0].qty, 2);
  const days = s.salesLastNDays(MIXED, 7, new Date('2026-12-10T20:00:00.000Z'));
  const today = days[days.length - 1];
  assert.equal(today.total, 1000);
  assert.equal(today.count, 1); // مستلم بس
  assert.equal(today.allCount, 4); // كل الطلبات
  const customers = s.deriveCustomers(MIXED);
  const c1 = customers.find((c) => c.phone === '0100');
  assert.equal(c1.total, 1000); // المستلم بس
  assert.equal(c1.ordersCount, 2); // السجل بكل الحالات
  assert.deepEqual(c1.history.map((h) => h.status).sort(), ['pending', 'received']);
  const returnedOnly = customers.find((c) => c.phone === '0111');
  assert.equal(returnedOnly.total, 0);
});

test('offers: qty>3 preserved untouched; invalid qty2/3 rejected, empty clears', async () => {
  const v = await import(libUrl('variantUtils.js'));
  const existing = [
    { qty: 1, price: 650 }, { qty: 2, price: 1200 },
    { qty: 5, price: 2600 }, { qty: 4, price: 2200 }
  ];
  const built = v.buildEditorOffers({
    price: 700, price2Raw: '1300', price3Raw: '', existingOffers: existing
  });
  assert.deepEqual(built.offers, [
    { qty: 1, price: 700 }, { qty: 2, price: 1300 },
    { qty: 5, price: 2600 }, { qty: 4, price: 2200 }
  ]);
  for (const bad of ['-100', '0', 'abc', '12x']) {
    const r = v.buildEditorOffers({ price: 700, price2Raw: bad, price3Raw: '', existingOffers: existing });
    assert.ok(r.error && r.error.includes('سعر قطعتين'), bad);
    assert.equal(r.offers, undefined);
  }
  const r3 = v.buildEditorOffers({ price: 700, price2Raw: '', price3Raw: '-1', existingOffers: [] });
  assert.ok(r3.error.includes('سعر 3 قطع'));
});

test('sizes: invalid tokens named, valid parsing unchanged', async () => {
  const v = await import(libUrl('variantUtils.js'));
  assert.deepEqual(v.parseSizesDetailed('32,34,M,L,2XL'), { sizes: [32, 34, 'M', 'L', '2XL'], invalid: [] });
  assert.deepEqual(v.parseSizes('32-38'), [32, 34, 36, 38]);
  assert.deepEqual(v.parseSizesDetailed('32,abc,7XL,0,1000,32.5'), {
    sizes: [32], invalid: ['abc', '7XL', '0', '1000', '32.5']
  });
  assert.deepEqual(v.parseSizesDetailed('990-1005').invalid, ['990-1005']);
  assert.deepEqual(v.parseSizesDetailed(''), { sizes: [], invalid: [] });
});

test('hero: selected inactive can uncheck; unselected inactive/full blocked', async () => {
  const v = await import(libUrl('variantUtils.js'));
  assert.equal(v.heroToggleBlocked({ active: false, selected: true, selectedCount: 4 }), false);
  assert.equal(v.heroToggleBlocked({ active: false, selected: false, selectedCount: 1 }), true);
  assert.equal(v.heroToggleBlocked({ active: true, selected: false, selectedCount: 4 }), true);
  assert.equal(v.heroToggleBlocked({ active: true, selected: false, selectedCount: 3 }), false);
  assert.equal(v.heroToggleBlocked({ active: true, selected: true, selectedCount: 4 }), false);
});

test('corrupt product guard + relative image path', async () => {
  const v = await import(libUrl('variantUtils.js'));
  assert.equal(v.isProductObject(null), false);
  assert.equal(v.isProductObject('x'), false);
  assert.equal(v.isProductObject([1]), false);
  assert.equal(v.isProductObject({ slug: 'a' }), true);
  assert.equal(v.adminImageSrc('assets/img/p1.jpg'), '/assets/img/p1.jpg');
  assert.equal(v.adminImageSrc('./assets/img/p1.jpg'), '/assets/img/p1.jpg');
  assert.equal(v.adminImageSrc('/assets/img/p1.jpg'), '/assets/img/p1.jpg');
  assert.equal(v.adminImageSrc('https://example.test/a.jpg'), 'https://example.test/a.jpg');
  assert.equal(v.adminImageSrc('/api/media/abc'), '/api/media/abc');
});

function mockReq(action, body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
  req.method = 'POST';
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=' + action;
  req.query = { gate: 'rl-ops-7k2x9', action };
  req.headers = {
    'content-type': 'application/json',
    cookie: auth.makeCookie().split(';')[0]
  };
  return req;
}
function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, val) { this.headers[String(k).toLowerCase()] = val; },
    end(chunk) { if (chunk) this.body += chunk; }
  };
}
async function postSave(body) {
  const res = mockRes();
  await handler(mockReq('save', body), res);
  return { status: res.statusCode, data: JSON.parse(res.body) };
}
const mkProduct = (i) => ({
  slug: 'p' + i, title: 'منتج ' + i, price: 100,
  offers: [{ qty: 1, price: 100 }], sizes: [32],
  colors: [{ id: 'c', name: 'أسود', hex: '#111111' }],
  variants: [], images: ['/assets/img/p1.jpg'], active: true
});

test('server: >60 products explicit reject (no truncation), empty catalog code', async () => {
  const many = Array.from({ length: 61 }, (_, i) => mkProduct(i));
  const r = await postSave({ products: many, catalogVersion: 0 });
  assert.equal(r.status, 400);
  assert.equal(r.data.error, 'too-many-products');
  assert.ok(String(r.data.message).includes('61'));
  assert.ok(String(r.data.message).includes('60'));

  const empty = await postSave({ products: [], catalogVersion: 0 });
  assert.equal(empty.status, 400);
  assert.equal(empty.data.error, 'empty');
  assert.ok(empty.data.message);
});

test('legacy panel script: parses, corrupt warning, hero order, imgSrc present', () => {
  const html = renderPanel({
    products: [null, { ...mkProduct(1), images: ['assets/img/p1.jpg'], active: false }],
    heroProductSlugs: ['p1'], catalogVersion: 1, settingsVersion: 1,
    storeName: 'Test', storageMode: 'mongodb', ordersDb: true
  });
  const script = html.slice(html.indexOf('<script>') + 8, html.indexOf('</script>'));
  assert.doesNotThrow(() => new Function(script)); // eslint-disable-line no-new-func
  assert.ok(script.includes('منتج تالف في البيانات'));
  assert.ok(script.includes('hero-order'));
  assert.ok(script.includes('parseSizesDetailed'));
  assert.ok(html.includes('آخر 1000 طلب'));
});

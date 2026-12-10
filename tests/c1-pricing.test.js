'use strict';
/* اختبارات C1: السعر بالكمية لازم يكون من عرض مطابق بالظبط، وإلا الطلب يترفض.
   التشغيل:  node --test tests/
   بيستخدم قاعدة في الذاكرة (memory://local) — مفيش اتصال بـ MongoDB ولا Vercel. */
process.env.MONGODB_URI = 'memory://local';
process.env.MONGODB_DB = 'redline-test';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const order = require('../backend/order.js');
const { normalizeFallback } = require('../backend/store.js');

const product = normalizeFallback(require('../data/products.json'))[0];

/* ---------- linePrice على السيرفر ---------- */
test('server linePrice: 1=650, 2=1200, 3=1750', () => {
  assert.equal(order.linePrice(product, 1), 650);
  assert.equal(order.linePrice(product, 2), 1200);
  assert.equal(order.linePrice(product, 3), 1750);
});

test('server linePrice: 4 و10 و0 و-1 و1.5 و NaN ملهمش سعر (0)', () => {
  for (const q of [4, 10, 0, -1, -3, 1.5, NaN, undefined, null, 'abc']) {
    assert.equal(order.linePrice(product, q), 0, 'qty=' + String(q));
  }
});

test('server linePrice: منتج من غير عروض أو null بيرجع 0', () => {
  assert.equal(order.linePrice({ offers: [] }, 1), 0);
  assert.equal(order.linePrice({}, 1), 0);
  assert.equal(order.linePrice(null, 1), 0);
});

/* ---------- الـ handler نفسه (طلب حقيقي على قاعدة الذاكرة) ---------- */
function call(body, method) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = method || 'POST';
    req.headers = { 'content-type': 'application/json' };
    req.destroy = () => {};
    const res = {
      statusCode: 0, headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      end(txt) { resolve({ status: this.statusCode, json: JSON.parse(txt) }); }
    };
    order(req, res);
    setImmediate(() => { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
  });
}
let n = 0;
function payload(qty) {
  n++; // رقم تليفون مختلف لكل طلب عشان حد الـ 4/ساعة مايأثرش
  return {
    name: 'Test User', phone: '01012' + String(300000 + n), governorate: 'cairo', address: 'Test address 123',
    items: [{ slug: 'cargo-pants', colorId: product.colors[0].id, color: product.colors[0].name, size: product.sizes[0], qty }]
  };
}
async function lastOrderTotal() {
  const d = await require('../backend/db.js').getDb();
  const [o] = await d.recentOrders(1);
  return o;
}

for (const [qty, price] of [[1, 650], [2, 1200], [3, 1750]]) {
  test('handler: qty=' + qty + ' مقبول والإجمالي ' + price, async () => {
    const r = await call(payload(qty));
    assert.equal(r.json.ok, true);
    const o = await lastOrderTotal();
    assert.equal(o.orderId, r.json.id);
    assert.equal(o.total, price);
    assert.equal(o.items[0].qty, qty);
    assert.equal(o.items[0].price, price);
  });
}

for (const qty of [4, 10, 0, -1, -5]) {
  test('handler: qty=' + qty + ' مرفوض ومفيش طلب بيتسجل', async () => {
    const d = await require('../backend/db.js').getDb();
    const before = (await d.recentOrders(1000)).length;
    const r = await call(payload(qty));
    assert.equal(r.json.ok, false); assert.equal(r.json.error, 'invalid'); assert.ok(r.json.failedLine, 'failed combination detail');
    assert.equal((await d.recentOrders(1000)).length, before);
  });
}

test('handler: سطر مقبول + سطر كمية 4 = الطلب كله مرفوض', async () => {
  const p = payload(1);
  p.items.push({ slug: 'cargo-pants', colorId: product.colors[1].id, color: product.colors[1].name, size: product.sizes[1], qty: 4 });
  const r = await call(p);
  assert.equal(r.json.ok, false); assert.equal(r.json.error, 'invalid'); assert.ok(r.json.failedLine, 'failed combination detail');
});

/* ---------- نفس القاعدة في الواجهة (priceFor الفعلية من StoreProvider.js) ---------- */
function loadClientPriceFor() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'app/components/StoreProvider.js'), 'utf8');
  const m = src.match(/const priceFor = useCallback\(([\s\S]*?),\s*\[productBySlug\]\);/);
  assert.ok(m, 'مش لاقي priceFor في StoreProvider.js');
  const productBySlug = (slug) => (slug === 'cargo-pants' ? product : null);
  const useCallback = (fn) => fn;
  return new Function('useCallback', 'productBySlug', 'return ' + m[1] + ';')(useCallback, productBySlug);
}

test('client priceFor: نفس أسعار السيرفر والكميات الغلط = 0', () => {
  const priceFor = loadClientPriceFor();
  assert.equal(priceFor('cargo-pants', 1), 650);
  assert.equal(priceFor('cargo-pants', 2), 1200);
  assert.equal(priceFor('cargo-pants', 3), 1750);
  for (const q of [4, 10, 0, -1]) assert.equal(priceFor('cargo-pants', q), 0, 'qty=' + q);
  assert.equal(priceFor('nope', 1), 0);
});


test('handler: لون غير موجود مرفوض حتى لو أرسل العميل اسماً معروفاً', async () => {
  const p = payload(1);
  p.items[0].colorId = 'not-a-real-color';
  p.items[0].color = 'كحلي';
  const r = await call(p);
  assert.equal(r.json.ok, false); assert.equal(r.json.error, 'invalid'); assert.ok(r.json.failedLine, 'failed combination detail');
});

test('handler: مقاس غير موجود مرفوض', async () => {
  const p = payload(1);
  p.items[0].size = 99;
  const r = await call(p);
  assert.equal(r.json.ok, false); assert.equal(r.json.error, 'invalid'); assert.ok(r.json.failedLine, 'failed combination detail');
});

test('handler: المقاس العشري لا يتم تقريبه إلى مقاس صالح', async () => {
  const p = payload(1);
  p.items[0].size = 32.5;
  const r = await call(p);
  assert.equal(r.json.ok, false); assert.equal(r.json.error, 'invalid'); assert.ok(r.json.failedLine, 'failed combination detail');
});

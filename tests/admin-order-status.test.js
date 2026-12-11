'use strict';
/* =========================================================
   tests/admin-order-status.test.js — إدارة حالة الطلب
   (pending / received / returned بس) من أول الإنشاء لحد
   تغيير الحالة من اللوحة، على قاعدة الذاكرة
   (MONGODB_URI=memory://) — يعني مسار memory-db.js هو اللي
   بيتنفّذ فعليًا هنا، وmongo-db.js بيتنفّذ بنفس العقد ضد
   MongoDB حقيقي بس.

   التدفقات مختبرة بالـ handlers الحقيقية:
   - إنشاء طلب من handler الطلبات الحقيقي (backend/order.js)
     بجلسة شرعية للوحة (backend/admin.js + admin-auth).
   - طلب «قديم» من غير حقل status بيتبذر مباشرة في القاعدة
     عشان نثبت إنه بيظهر pending من غير ما مستنده يتكتب تاني.
   ========================================================= */

process.env.MONGODB_URI = 'memory://order-status-test';
process.env.ADMIN_PASSWORD = 'order-status-test-password';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = path.join(__dirname, '..');
const adminHandler = require(path.join(ROOT, 'backend/admin'));
const orderHandler = require(path.join(ROOT, 'backend/order'));
const auth = require(path.join(ROOT, 'backend/admin-auth'));
const db = require(path.join(ROOT, 'backend/db'));
const { loadProducts } = require(path.join(ROOT, 'backend/store'));

function mockReq(action, body, cookie, isOrder) {
  const req = body ? Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]) : Readable.from([]);
  req.method = body ? 'POST' : 'GET';
  req.url = isOrder ? '/api/order' : '/api/admin?gate=rl-ops-7k2x9&action=' + action;
  req.query = isOrder ? {} : { gate: 'rl-ops-7k2x9', action };
  req.headers = { 'content-type': 'application/json', cookie: cookie || '' };
  return req;
}
function mockRes() {
  return { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; }, end(c) { if (c) this.body += c; } };
}
const cookie = () => auth.makeCookie().split(';')[0];

async function adminCall(action, body, withCookie) {
  const res = mockRes();
  await adminHandler(mockReq(action, body, withCookie === false ? '' : cookie()), res);
  return { status: res.statusCode, data: JSON.parse(res.body) };
}
async function listOrders() {
  const r = await adminCall('orders', null);
  assert.equal(r.status, 200);
  assert.equal(r.data.db, true);
  return r.data.orders;
}
async function rawOrders() {
  const d = await db.getDb();
  return d.recentOrders(100);
}
/* تركيبة صالحة من الكتالوج الحقيقي: بنطلون الكارجو ولون
   بمعرّفه المخزّن (colorId) ومقاس من مقاساته الفعلية —
   نفس اللي المتجر الحقيقي بيبعته في طلب الشراء. */
async function validVariant() {
  const { products } = await loadProducts();
  const product = (products || []).find((p) => p.slug === 'cargo-pants');
  assert.ok(product, 'منتج cargo-pants مش موجود في الكتالوج');
  const color = (product.colors || []).find((c) => c && c.id);
  assert.ok(color, 'المنتج مالوش لون صالح بمعرّف مخزّن');
  const size = (product.sizes || []).find((s) => Number(s) > 0);
  assert.ok(size != null, 'المنتج مالوش مقاس صالح');
  return { slug: product.slug, colorId: color.id, color: color.name, size };
}
let phoneSeq = 0;
async function createOrderViaCheckout() {
  /* تليفون فريد لكل طلب: حماية التكرار في handler الطلبات
     بترجع نفس الطلب لو نفس الرقم ونفس البنود اتكرروا في
     20 دقيقة، وحد الـ 4 طلبات/ساعة لنفس الرقم ممكن يتدخل */
  phoneSeq += 1;
  const phone = '010' + String(10000000 + phoneSeq);
  const variant = await validVariant();
  const res = mockRes();
  await orderHandler(mockReq(null, {
    name: 'عميل تجريبي', phone,
    governorate: 'القاهرة', governorateLabel: 'القاهرة',
    address: '12 شارع التحرير، وسط البلد',
    items: [{ slug: variant.slug, qty: 1, size: variant.size, color: variant.color, colorId: variant.colorId }]
  }, '', true), res);
  const data = JSON.parse(res.body);
  assert.equal(data.ok, true, 'إنشاء الطلب فشل: ' + res.body);
  return data.id;
}

test('order creation defaults to pending (real checkout handler)', async () => {
  const id = await createOrderViaCheckout();
  const raw = (await rawOrders()).find((o) => o.orderId === id);
  assert.ok(raw, 'الطلب مش موجود في القاعدة');
  assert.equal(raw.status, 'pending');
  const listed = (await listOrders()).find((o) => o.orderId === id);
  assert.equal(listed.status, 'pending');
});

test('legacy order without a stored status reads back as pending WITHOUT being rewritten', async () => {
  const d = await db.getDb();
  const legacy = {
    orderId: 'RL-LEGACY-001', at: new Date('2026-11-01T10:00:00.000Z'),
    name: 'عميل قديم', phone: '01112345678', governorate: 'الجيزة', governorateLabel: 'الجيزة',
    address: 'الدقي، الجيزة', notes: '',
    items: [{ slug: 'cargo-pants', title: 'بنطلون كارجو', color: 'بيج', size: 34, qty: 1, price: 650 }],
    itemsKey: 'cargo-pants|بيج|34|1', total: 650, lang: 'ar', pageUrl: ''
  };
  await d.insertOrder(legacy);
  const listed = (await listOrders()).find((o) => o.orderId === 'RL-LEGACY-001');
  assert.equal(listed.status, 'pending');
  const rawAfter = (await rawOrders()).find((o) => o.orderId === 'RL-LEGACY-001');
  assert.ok(!('status' in rawAfter), 'المستند المخزّن اتكتب من غير ما الأدمن يغيّر حالته فعليًا');
  assert.deepEqual(JSON.parse(JSON.stringify(rawAfter)), JSON.parse(JSON.stringify(legacy)));
});

test('status change persists, re-reads, and touches only status-transition fields', async () => {
  const id = await createOrderViaCheckout();
  const before = (await rawOrders()).find((o) => o.orderId === id);
  const r = await adminCall('order-status', { orderId: id, status: 'received' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { ok: true, orderId: id, status: 'received' });

  const listed = (await listOrders()).find((o) => o.orderId === id);
  assert.equal(listed.status, 'received');

  const after = (await rawOrders()).find((o) => o.orderId === id);
  assert.equal(after.status, 'received');
  assert.ok(after.receivedAt, 'receivedAt لازم يتسجل عند الاستلام');
  /* الحقول المسموح تتغير في الانتقال بس: الحالة وتاريخ
     الاستلام وسجل الحالات وحالة المخزون وإصدار الطلب */
  const strip = (o) => {
    const c = JSON.parse(JSON.stringify(o));
    delete c.status; delete c.receivedAt; delete c.statusHistory;
    delete c.stockState; delete c.version;
    return c;
  };
  assert.deepEqual(strip(after), strip(before), 'فيه حقل بره حقول الانتقال اتغيّر');
});

test('each of the three statuses is accepted', async () => {
  const id = await createOrderViaCheckout();
  for (const status of ['received', 'returned', 'pending']) {
    const r = await adminCall('order-status', { orderId: id, status });
    assert.equal(r.status, 200, status);
    assert.equal(r.data.status, status);
    const listed = (await listOrders()).find((o) => o.orderId === id);
    assert.equal(listed.status, status);
  }
});

test('invalid status is rejected with 400 and the stored value is unchanged', async () => {
  const id = await createOrderViaCheckout();
  await adminCall('order-status', { orderId: id, status: 'returned' });
  for (const bad of ['shipped', 'delivered', 'cancelled', 'new', '', 'PENDING ']) {
    const r = await adminCall('order-status', { orderId: id, status: bad });
    assert.equal(r.status, 400, 'status=' + JSON.stringify(bad));
    assert.equal(r.data.ok, false);
  }
  const raw = (await rawOrders()).find((o) => o.orderId === id);
  assert.equal(raw.status, 'returned');
});

test('missing or empty orderId is rejected with 400', async () => {
  for (const body of [{ status: 'received' }, { orderId: '', status: 'received' }, { orderId: '   ', status: 'received' }, { orderId: 42, status: 'received' }]) {
    const r = await adminCall('order-status', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.data.error, 'invalid');
  }
});

test('unauthenticated status change is rejected with 401', async () => {
  const id = await createOrderViaCheckout();
  const r = await adminCall('order-status', { orderId: id, status: 'received' }, false);
  assert.equal(r.status, 401);
  assert.equal(r.data.error, 'auth');
  const raw = (await rawOrders()).find((o) => o.orderId === id);
  assert.equal(raw.status, 'pending');
});

test('unknown orderId returns 404', async () => {
  const r = await adminCall('order-status', { orderId: 'RL-000000-999', status: 'received' });
  assert.equal(r.status, 404);
  assert.equal(r.data.error, 'not-found');
});

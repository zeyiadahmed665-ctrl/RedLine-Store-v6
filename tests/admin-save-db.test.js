'use strict';
/* =========================================================
   tests/admin-save-db.test.js — حفظ اللوحة على طبقة البيانات
   الجديدة (محوّل الذاكرة).

   (كان admin-save-blob.test.js: وضع Blob اتحذف في إعادة
   تصميم قاعدة البيانات. السلوك المحفوظ: حفظ المنتجات مع
   heroProductSlugs — ثابتة أو متغيرة أو غائبة — بيعدّي
   وبيتحفظ، دلوقتي في مجموعات products/variants/settings
   مع إصدارات CAS بدل مفتاح Blob واحد.)
   ========================================================= */

process.env.MONGODB_URI = 'memory://admin-save-db-test';
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.ADMIN_PASSWORD = 'test-admin-password';
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const handler = require('../backend/admin');
const auth = require('../backend/admin-auth');
const pstore = require('../backend/products-store');
const db = require('../backend/db');

function mockReq(action, body, cookie) {
  const req = body ? Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]) : Readable.from([]);
  req.method = body ? 'POST' : 'GET';
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=' + action;
  req.query = { gate: 'rl-ops-7k2x9', action };
  req.headers = { 'content-type': 'application/json', cookie };
  return req;
}
function mockRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(chunk) { if (chunk) this.body += chunk; }
  };
}
function cookie() { return auth.makeCookie().split(';')[0]; }

const PRODUCT = {
  slug: 'cargo-pants', title: 'بنطلون كارجو رجالي', price: 650,
  offers: [{ qty: 1, price: 650 }, { qty: 2, price: 1200 }],
  sizes: [32, 34],
  colors: [{ id: 'aswd', name: 'اسود', hex: '#111111' }],
  variants: [],
  images: ['https://example.test/img/cargo-1.jpg'],
  active: true
};

async function seedDb() {
  const d = await db.getDb();
  await d.writeProducts([{ ...PRODUCT, title: 'نسخة قديمة' }]);
}
async function getState() {
  const res = mockRes();
  await handler(mockReq('state', null, cookie()), res);
  assert.equal(res.statusCode, 200, res.body);
  return JSON.parse(res.body);
}
async function postSave(body) {
  const res = mockRes();
  await handler(mockReq('save', body, cookie()), res);
  return { status: res.statusCode, data: JSON.parse(res.body) };
}

test('environment sanity: database configured, storage mode is mongodb', () => {
  assert.equal(db.dbConfigured(), true);
  assert.equal(pstore.storageMode(), 'mongodb');
});

test('db mode: product save with unchanged hero selection succeeds (200) and round-trips through the new collections', async () => {
  await seedDb();
  const state = await getState();
  assert.equal(state.storage, 'mongodb');
  assert.equal(state.concurrency, 'optimistic');
  const save = await postSave({
    products: [PRODUCT],
    heroProductSlugs: state.heroProductSlugs,
    catalogVersion: state.catalogVersion,
    settingsVersion: state.settingsVersion
  });
  assert.equal(save.status, 200, JSON.stringify(save.data));
  assert.equal(save.data.ok, true);

  const raw = await pstore.readProductsRaw();
  assert.equal(raw.length, 1);
  assert.equal(raw[0].slug, 'cargo-pants');
  assert.equal(raw[0].title, 'بنطلون كارجو رجالي');
});

test('db mode: changing the hero selection saves products and hero together', async () => {
  await seedDb();
  const state = await getState();
  const save = await postSave({
    products: [PRODUCT],
    heroProductSlugs: ['cargo-pants'],
    catalogVersion: state.catalogVersion,
    settingsVersion: state.settingsVersion
  });
  assert.equal(save.status, 200, JSON.stringify(save.data));
  const after = await getState();
  assert.deepEqual(after.heroProductSlugs, ['cargo-pants']);
  assert.equal(after.products[0].title, 'بنطلون كارجو رجالي');
});

test('db mode: save without heroProductSlugs in the payload still succeeds (200)', async () => {
  await seedDb();
  const state = await getState();
  const save = await postSave({
    products: [PRODUCT],
    catalogVersion: state.catalogVersion
  });
  assert.equal(save.status, 200, JSON.stringify(save.data));
  assert.equal(save.data.ok, true);
  const raw = await pstore.readProductsRaw();
  assert.equal(raw[0].title, 'بنطلون كارجو رجالي');
});

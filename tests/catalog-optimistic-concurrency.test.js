'use strict';
/* =========================================================
   tests/catalog-optimistic-concurrency.test.js — U1

   Regression: two admin sessions load the same catalog state,
   both edit from that same base, and both save. The second save
   must fail loudly with HTTP 409 / error:'conflict' instead of
   silently overwriting the first save (lost-update race).

   Runs the real backend/admin.js handler against the memory
   adapter (MONGODB_URI=memory://). This proves the application
   level compare-and-swap contract against the memory adapter;
   it is NOT evidence about real MongoDB/Atlas behaviour.
   ========================================================= */

process.env.MONGODB_URI = 'memory://catalog-concurrency-test';
process.env.ADMIN_PASSWORD = 'catalog-concurrency-test-password';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const handler = require('../backend/admin');
const auth = require('../backend/admin-auth');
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
const cookie = () => auth.makeCookie().split(';')[0];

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

function product(title) {
  return {
    slug: 'cargo-pants',
    title,
    price: 650,
    offers: [{ qty: 1, price: 650 }],
    sizes: [32, 34],
    colors: [{ id: 'aswd', name: 'اسود', hex: '#111111' }],
    variants: [],
    images: ['https://example.test/cargo.jpg'],
    active: true
  };
}

test('state exposes integer catalog and settings versions in DB mode', async () => {
  const d = await db.getDb();
  await d.writeProducts([product('النسخة الأساسية')]);

  const state = await getState();
  assert.equal(state.ok, true);
  assert.ok(Number.isInteger(state.catalogVersion) && state.catalogVersion >= 1,
    'catalogVersion must be a positive integer after seeding, got: ' + state.catalogVersion);
  /* مفيش بذر عند القراءة في الطبقة الجديدة: غياب مستند
     الإعدادات = إصدار 0، وأول حفظ hero بينشئه بإصدار 1. */
  assert.ok(Number.isInteger(state.settingsVersion) && state.settingsVersion >= 0,
    'settingsVersion must be a non-negative integer after state load, got: ' + state.settingsVersion);
});

test('two saves from the same base version: first wins, second gets a loud 409 conflict and loses nothing silently', async () => {
  const base = await getState();
  const first = await postSave({
    products: [product('تعديل الجلسة الأولى')],
    heroProductSlugs: base.heroProductSlugs,
    catalogVersion: base.catalogVersion,
    settingsVersion: base.settingsVersion
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.ok, true);
  assert.equal(first.data.catalogVersion, base.catalogVersion + 1);

  const stale = await postSave({
    products: [product('تعديل الجلسة الثانية القديم')],
    heroProductSlugs: base.heroProductSlugs,
    catalogVersion: base.catalogVersion,
    settingsVersion: base.settingsVersion
  });
  assert.equal(stale.status, 409, JSON.stringify(stale.data));
  assert.equal(stale.data.ok, false);
  assert.equal(stale.data.error, 'conflict');
  assert.ok(typeof stale.data.message === 'string' && stale.data.message.length > 0);

  const after = await getState();
  assert.equal(after.products[0].title, 'تعديل الجلسة الأولى');
  assert.equal(after.catalogVersion, base.catalogVersion + 1);
});

test('a save without a version token is rejected as a conflict in DB mode (no silent bypass)', async () => {
  const before = await getState();
  const res = await postSave({
    products: [product('حفظ من غير نسخة')],
    heroProductSlugs: before.heroProductSlugs
  });
  assert.equal(res.status, 409, JSON.stringify(res.data));
  assert.equal(res.data.error, 'conflict');

  const after = await getState();
  assert.equal(after.catalogVersion, before.catalogVersion);
  assert.notEqual(after.products[0].title, 'حفظ من غير نسخة');
});

test('a fresh save using the reloaded version succeeds after a conflict', async () => {
  const state = await getState();
  const res = await postSave({
    products: [product('تعديل بعد إعادة التحميل')],
    heroProductSlugs: state.heroProductSlugs,
    catalogVersion: state.catalogVersion,
    settingsVersion: state.settingsVersion
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.catalogVersion, state.catalogVersion + 1);

  const after = await getState();
  assert.equal(after.products[0].title, 'تعديل بعد إعادة التحميل');
});

test('adapter-level conditional writes report conflicts without mutating data', async () => {
  const d = await db.getDb();
  assert.equal(typeof d.writeProductsIfVersion, 'function');
  assert.equal(typeof d.writeSettingsIfVersion, 'function');
  assert.equal(typeof d.readCatalogState, 'function');
  assert.equal(typeof d.readSettingsState, 'function');

  const catalog = await d.readCatalogState();
  const staleWrite = await d.writeProductsIfVersion([product('كتابة قديمة')], catalog.version - 1);
  assert.equal(staleWrite.ok, false);
  assert.equal(staleWrite.conflict, true);
  const afterCatalog = await d.readCatalogState();
  assert.equal(afterCatalog.version, catalog.version);
  assert.notEqual(afterCatalog.list[0].title, 'كتابة قديمة');

  const settings = await d.readSettingsState();
  const staleSettings = await d.writeSettingsIfVersion({ heroProductSlugs: ['stale'] }, settings.version - 1);
  assert.equal(staleSettings.ok, false);
  assert.equal(staleSettings.conflict, true);
  const afterSettings = await d.readSettingsState();
  assert.equal(afterSettings.version, settings.version);
});

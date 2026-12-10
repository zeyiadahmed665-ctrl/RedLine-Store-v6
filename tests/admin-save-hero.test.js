'use strict';
/* =========================================================
   tests/admin-save-hero.test.js — اختيارات البانر (hero) على
   طبقة البيانات الجديدة: التنقيح والحفظ الفعلي.

   (كان admin-save-hero-compare.test.js في وضع Blob: المقارنة
   العادلة كانت بتقرر رفض الحفظ 500 من عدمه لأن مفيش مخزن
   إعدادات. دلوقتي الإعدادات في قاعدة البيانات دائمًا، فالحالات
   الحدّية نفسها لازم تعدّي وتتحفظ منقّحة — slugs قديمة/مكررة/
   بمسافات بتتشال، والإزالة/إعادة الترتيب الحقيقية بتتحفظ
   بدل ما تترفض. البذرة بتتكتب في إعدادات قاعدة الذاكرة.)
   ========================================================= */

process.env.MONGODB_URI = 'memory://hero-save-test';
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.ADMIN_PASSWORD = 'test-admin-password';
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const handler = require('../backend/admin');
const auth = require('../backend/admin-auth');
const db = require('../backend/db');
const { STORE } = require('../backend/store');

function mockSaveReq(body, cookie) {
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
  req.method = 'POST';
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=save';
  req.query = { gate: 'rl-ops-7k2x9', action: 'save' };
  req.headers = { 'content-type': 'application/json', cookie };
  return req;
}
function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(chunk) { if (chunk) this.body += chunk; }
  };
}
function cookie() { return auth.makeCookie().split(';')[0]; }

function product(slug, title) {
  return {
    slug, title, price: 650,
    offers: [{ qty: 1, price: 650 }],
    sizes: [32, 34],
    colors: [{ id: 'aswd', name: 'اسود', hex: '#111111' }],
    variants: [],
    images: ['https://example.test/img/' + slug + '.jpg'],
    active: true
  };
}
const CARGO = product('cargo-pants', 'بنطلون كارجو رجالي');
const JEANS = product('slim-jeans', 'جينز سليم');

async function seedDb(products, heroSlugs) {
  const d = await db.getDb();
  await d.writeProducts(products);
  await d.writeSettings({ ...STORE, heroProductSlugs: heroSlugs });
  const catalog = await d.readCatalogState();
  const settings = await d.readSettingsState();
  return { catalogVersion: catalog.version, settingsVersion: settings.version };
}
async function save(products, heroProductSlugs, versions) {
  const res = mockRes();
  await handler(mockSaveReq({
    products, heroProductSlugs,
    catalogVersion: versions.catalogVersion,
    settingsVersion: versions.settingsVersion
  }, cookie()), res);
  return res;
}
async function storedHero() {
  const d = await db.getDb();
  const settings = await d.readSettings();
  return settings.heroProductSlugs;
}

/* ================= الحالات الحدّية ================= */

test('stale stored hero slug (product deleted) does not block a normal product save', async () => {
  const versions = await seedDb([CARGO], ['cargo-pants', 'ghost-old']);
  const res = await save([CARGO], ['cargo-pants'], versions);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
  assert.deepEqual(await storedHero(), ['cargo-pants']);
});

test('stored hero selection that is entirely stale does not block saving with an empty panel selection', async () => {
  const versions = await seedDb([CARGO], ['ghost-old']);
  const res = await save([CARGO], [], versions);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
});

test('duplicated stored hero slugs do not block an unchanged save', async () => {
  const versions = await seedDb([CARGO], ['cargo-pants', 'cargo-pants']);
  const res = await save([CARGO], ['cargo-pants'], versions);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
  assert.deepEqual(await storedHero(), ['cargo-pants']);
});

test('duplicated sent hero slugs do not block an unchanged save', async () => {
  const versions = await seedDb([CARGO], ['cargo-pants']);
  const res = await save([CARGO], ['cargo-pants', 'cargo-pants'], versions);
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(await storedHero(), ['cargo-pants']);
});

test('stored hero slug with surrounding whitespace does not block an unchanged save', async () => {
  const versions = await seedDb([CARGO], [' cargo-pants ']);
  const res = await save([CARGO], ['cargo-pants'], versions);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
  assert.deepEqual(await storedHero(), ['cargo-pants']);
});

test('genuinely removing a real hero product now saves and persists the empty selection', async () => {
  const versions = await seedDb([CARGO], ['cargo-pants']);
  const res = await save([CARGO], [], versions);
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(await storedHero(), []);
});

test('genuinely reordering the hero selection now saves and persists the new order', async () => {
  const versions = await seedDb([CARGO, JEANS], ['cargo-pants', 'slim-jeans']);
  const res = await save([CARGO, JEANS], ['slim-jeans', 'cargo-pants'], versions);
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(await storedHero(), ['slim-jeans', 'cargo-pants']);
});

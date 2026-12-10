'use strict';
/* =========================================================
   tests/admin-save-hero-compare.test.js — مقارنة اختيارات
   البانر (hero) في وضع Blob: الحالات الحدّية

   الإصلاح في commit 5bd5353 بيقارن اختيارات البانر المخزّنة
   (currentSlugs) باللي اللوحة بعتاه (sentSlugs) عشان يقرر
   يرفض الحفظ بـ 500 'settings-storage' ولا يعدّيه. المقارنة
   لازم تكون عادلة: أي اختلاف شكلي بس (slug قديم ممسوح من
   المنتجات، تكرار، مسافات) مش تغيير فعلي في اختيار البانر
   من وجهة نظر المستخدم، وماينفعش يمنع حفظ منتجات عادي.

   الاختبارات دي بتنفّذ handler الحفظ الحقيقي في backend/admin.js
   بنفس أسلوب tests/admin-save-blob.test.js (Blob وهمي في
   الذاكرة)، وبتتحكم في الإعدادات المخزّنة عن طريق استبدال
   loadStore في require.cache قبل تحميل admin.js — من غير أي
   تعديل في كود الإنتاج لأجل الاختبار.
   ========================================================= */

delete process.env.MONGODB_URI;
process.env.BLOB_READ_WRITE_TOKEN = 'blob-test-token';
process.env.ADMIN_PASSWORD = 'blob-hero-test-password';
process.env.VERCEL = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

/* ---------- @vercel/blob وهمي في الذاكرة ---------- */
const blobStore = new Map();
const fakeBlob = {
  async list({ prefix }) {
    const blobs = [];
    for (const [pathname, v] of blobStore) {
      if (pathname.startsWith(prefix || '')) blobs.push({ pathname, url: v.url });
    }
    return { blobs };
  },
  async put(pathname, body) {
    const url = 'https://blob.test/' + pathname;
    blobStore.set(pathname, { content: String(body), url });
    return { url, pathname };
  }
};
const blobPath = require.resolve('@vercel/blob');
require.cache[blobPath] = { id: blobPath, filename: blobPath, loaded: true, exports: fakeBlob };

globalThis.fetch = async (url) => {
  const clean = String(url).split('?')[0];
  for (const v of blobStore.values()) {
    if (v.url === clean) return { ok: true, status: 200, json: async () => JSON.parse(v.content) };
  }
  return { ok: false, status: 404, json: async () => null };
};

/* ---------- إعدادات مخزّنة قابلة للتحكم ---------- */
let storedHeroSlugs = [];
const storePath = require.resolve('../backend/store');
const realStore = require('../backend/store');
require.cache[storePath] = {
  id: storePath, filename: storePath, loaded: true,
  exports: {
    ...realStore,
    loadStore: async () => ({ ...realStore.STORE, heroProductSlugs: storedHeroSlugs })
  }
};

const handler = require('../backend/admin');
const auth = require('../backend/admin-auth');
const pstore = require('../backend/products-store');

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
    images: ['https://blob.test/redline/img/' + slug + '.jpg'],
    active: true
  };
}
const CARGO = product('cargo-pants', 'بنطلون كارجو رجالي');
const JEANS = product('slim-jeans', 'جينز سليم');

function seedBlob(products) {
  blobStore.clear();
  blobStore.set(pstore.DATA_PATH, {
    content: JSON.stringify(products, null, 2),
    url: 'https://blob.test/' + pstore.DATA_PATH
  });
}
async function save(products, heroProductSlugs) {
  const res = mockRes();
  await handler(mockSaveReq({ products, heroProductSlugs }, cookie()), res);
  return res;
}

/* ================= الحالات الحدّية ================= */

test('stale stored hero slug (product deleted) does not block a normal product save', async () => {
  storedHeroSlugs = ['cargo-pants', 'ghost-old'];
  seedBlob([CARGO]);
  const res = await save([CARGO], ['cargo-pants']);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
});

test('stored hero selection that is entirely stale does not block saving with an empty panel selection', async () => {
  storedHeroSlugs = ['ghost-old'];
  seedBlob([CARGO]);
  const res = await save([CARGO], []);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
});

test('duplicated stored hero slugs do not block an unchanged save', async () => {
  storedHeroSlugs = ['cargo-pants', 'cargo-pants'];
  seedBlob([CARGO]);
  const res = await save([CARGO], ['cargo-pants']);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
});

test('duplicated sent hero slugs do not block an unchanged save', async () => {
  storedHeroSlugs = ['cargo-pants'];
  seedBlob([CARGO]);
  const res = await save([CARGO], ['cargo-pants', 'cargo-pants']);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
});

test('stored hero slug with surrounding whitespace does not block an unchanged save', async () => {
  storedHeroSlugs = [' cargo-pants '];
  seedBlob([CARGO]);
  const res = await save([CARGO], ['cargo-pants']);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
});

test('genuinely removing a real hero product still returns 500 settings-storage in blob mode', async () => {
  storedHeroSlugs = ['cargo-pants'];
  seedBlob([CARGO]);
  const before = blobStore.get(pstore.DATA_PATH).content;
  const res = await save([CARGO], []);
  assert.equal(res.statusCode, 500, res.body);
  assert.equal(JSON.parse(res.body).error, 'settings-storage');
  assert.equal(blobStore.get(pstore.DATA_PATH).content, before);
});

test('genuinely reordering the hero selection still returns 500 settings-storage in blob mode', async () => {
  storedHeroSlugs = ['cargo-pants', 'slim-jeans'];
  seedBlob([CARGO, JEANS]);
  const res = await save([CARGO, JEANS], ['slim-jeans', 'cargo-pants']);
  assert.equal(res.statusCode, 500, res.body);
  assert.equal(JSON.parse(res.body).error, 'settings-storage');
});

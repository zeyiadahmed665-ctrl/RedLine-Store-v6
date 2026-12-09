'use strict';
/* =========================================================
   tests/admin-save-blob.test.js — حفظ اللوحة في وضع Blob
   (بيئة Preview: مفيش MONGODB_URI، والتخزين Vercel Blob)

   خلفية الباج: اللوحة بتبعت heroProductSlugs مع كل طلب حفظ
   (admin-render.js)، والخادم كان بيرفض أي حفظ فيه
   heroProductSlugs لو قاعدة البيانات مش متظبطة — قبل ما يكتب
   المنتجات أصلاً — ففي وضع Blob (Preview) كل حفظ منتجات كان
   بيرجع 500 'settings-storage' ومفيش حاجة بتتكتب، مع إن مسار
   قراءة/كتابة Blob نفسه سليم ومتماثل على نفس المفتاح
   redline/products.json.

   الإصلاح: الرفض بيحصل بس لو اختيارات البانر اتغيّرت فعلاً عن
   المخزّنة (دي بس اللي محتاجة مخزن إعدادات قاعدة البيانات)،
   أما حفظ المنتجات من غير تغيير في البانر فبيعدّي وبيتكتب.

   الاختبار بينفّذ handler الحفظ الحقيقي في backend/admin.js
   بجلسة شرعية من admin-auth، وبيبدّل @vercel/blob بنسخة
   ذاكرة وهمية (require.cache) وبيبدّل fetch عشان قراءة الـ
   Blob ترجع من نفس الذاكرة — مفيش أي شبكة ولا كتابة حقيقية.
   ========================================================= */

/* لازم تتظبط قبل أي require لوحدات الـ backend: db.js بيقرا
   MONGODB_URI و products-store بيقرا BLOB_READ_WRITE_TOKEN
   وقت التحميل. */
delete process.env.MONGODB_URI;
process.env.BLOB_READ_WRITE_TOKEN = 'blob-test-token';
process.env.ADMIN_PASSWORD = 'blob-save-test-password';
process.env.VERCEL = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

/* ---------- @vercel/blob وهمي في الذاكرة ---------- */
const blobStore = new Map(); // pathname -> { content, url }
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

/* قراءة الـ Blob في products-store بتتم بـ fetch على رابط الـ
   blob مع cache-buster — بنرجع المحتوى من نفس ذاكرة الاختبار. */
globalThis.fetch = async (url) => {
  const clean = String(url).split('?')[0];
  for (const v of blobStore.values()) {
    if (v.url === clean) return { ok: true, status: 200, json: async () => JSON.parse(v.content) };
  }
  return { ok: false, status: 404, json: async () => null };
};

const handler = require('../backend/admin');
const auth = require('../backend/admin-auth');
const pstore = require('../backend/products-store');
const db = require('../backend/db');

/* ---------- req/res وهمية زي tests/collect-full.test.js ---------- */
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
  images: ['https://blob.test/redline/img/cargo-1.jpg'],
  active: true
};

function seedBlob() {
  blobStore.clear();
  blobStore.set(pstore.DATA_PATH, {
    content: JSON.stringify([{ ...PRODUCT, title: 'نسخة قديمة' }], null, 2),
    url: 'https://blob.test/' + pstore.DATA_PATH
  });
}

/* ================= الاختبارات ================= */

test('environment sanity: no MongoDB configured, storage mode is blob', () => {
  assert.equal(db.dbConfigured(), false);
  assert.equal(pstore.storageMode(), 'blob');
  assert.equal(pstore.DATA_PATH, 'redline/products.json');
});

test('blob mode: product save with unchanged hero selection succeeds (200) and round-trips through redline/products.json', async () => {
  seedBlob();
  const res = mockRes();
  /* اللوحة بتبعت heroProductSlugs دايماً — هنا فاضية زي المخزّنة
     حالياً (مفيش اختيارات بانر في الإعدادات الثابتة) */
  await handler(mockSaveReq({ products: [PRODUCT], heroProductSlugs: [] }, cookie()), res);

  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, true);

  /* الكتابة راحت لنفس مفتاح القراءة، والقراءة بترجع الجديد */
  const stored = JSON.parse(blobStore.get(pstore.DATA_PATH).content);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].title, 'بنطلون كارجو رجالي');
  const raw = await pstore.readProductsRaw();
  assert.equal(raw.length, 1);
  assert.equal(raw[0].slug, 'cargo-pants');
  assert.equal(raw[0].title, 'بنطلون كارجو رجالي');
});

test('blob mode: actually changing the hero selection without a database still returns 500 settings-storage and writes nothing', async () => {
  seedBlob();
  const before = blobStore.get(pstore.DATA_PATH).content;
  const res = mockRes();
  await handler(mockSaveReq({ products: [PRODUCT], heroProductSlugs: ['cargo-pants'] }, cookie()), res);

  assert.equal(res.statusCode, 500);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, false);
  assert.equal(body.error, 'settings-storage');
  /* الرفض حصل قبل الكتابة: محتوى الـ Blob زي ما هو */
  assert.equal(blobStore.get(pstore.DATA_PATH).content, before);
});

test('blob mode: save without heroProductSlugs in the payload still succeeds (200)', async () => {
  seedBlob();
  const res = mockRes();
  await handler(mockSaveReq({ products: [PRODUCT] }, cookie()), res);

  assert.equal(res.statusCode, 200);
  assert.equal(JSON.parse(res.body).ok, true);
  const raw = await pstore.readProductsRaw();
  assert.equal(raw[0].title, 'بنطلون كارجو رجالي');
});

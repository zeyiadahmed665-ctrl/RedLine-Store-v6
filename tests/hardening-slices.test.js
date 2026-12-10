'use strict';
/* =========================================================
   tests/hardening-slices.test.js — إصلاحات تقوية صغيرة مُثبتة

   1) N1: تصدير CSV من لوحة React (stats.js ordersToCsv) كان
      بيقتبس بس من غير تحييد صيغ جداول البيانات — نفس ثغرة F3
      في مسار تصدير تاني. لازم يسبق القيم النصية اللي بتبدأ
      بـ = + - @ بعلامة ' زي الخادم بالظبط.
   2) تسجيل الخروج بـ GET كان بيشتغل (أي رابط خارجي يقدر يخرج
      الأدمن) — العميلان بيستخدموا POST أصلًا، فبنقصرها على POST.
   3) رفع الصور كان بيصدق نوع MIME المعلن من غير فحص البايتات
      الفعلية (magic bytes) — ملف مش صورة بامتداد صورة كان
      بيعدي. دلوقتي البايتات لازم تطابق النوع المعلن.
   4) U7: loadProducts كان بيرجع error:null دائمًا حتى لما
      الكتالوج يقع ويتقدم الاحتياطي بسبب خطأ — دلوقتي الخطأ
      بيتميّز بعلامة عامة من غير تسريب رسالة الاستثناء.
   ========================================================= */

process.env.MONGODB_URI = 'memory://hardening-test';
process.env.ADMIN_PASSWORD = 'hardening-test-password';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const handler = require('../backend/admin');
const auth = require('../backend/admin-auth');
const db = require('../backend/db');
const store = require('../backend/store');

function mockReq(action, method, body, cookie) {
  const req = body ? Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]) : Readable.from([]);
  req.method = method;
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=' + action;
  req.query = { gate: 'rl-ops-7k2x9', action };
  req.headers = { 'content-type': 'application/json', accept: 'application/json', cookie };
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

/* ---------- 1) N1: CSV لوحة React ---------- */

const STATS_PATH = path.join(__dirname, '..', 'app/rl-ops-7k2x9/react/lib/stats.js');
test('react orders CSV neutralises formula-leading customer fields like the server export', {
  skip: !fs.existsSync(STATS_PATH) && 'no React admin in this lineage'
}, () => {
  const src = fs.readFileSync(STATS_PATH, 'utf8')
    .replace(/^export function /gm, 'function ')
    .replace(/^export const /gm, 'const ');
  const { ordersToCsv } = new Function(src + '\nreturn { ordersToCsv };')();
  const csv = ordersToCsv([{
    orderId: 'RL-261210-001',
    at: new Date('2026-12-10T10:00:00Z'),
    name: '=cmd|calc',
    phone: '01012345678',
    governorate: 'القاهرة',
    address: '+2+2',
    notes: '@SUM(A1:A9)',
    items: [{ title: 'بنطلون', size: 32, color: 'اسود', qty: 1, price: 650 }],
    total: 650,
    status: 'pending'
  }]);
  assert.ok(csv.includes('"\'=cmd|calc"'), 'formula name must be apostrophe-prefixed: ' + csv);
  assert.ok(!csv.includes('"=cmd'), 'raw formula cell must not survive: ' + csv);
  assert.ok(csv.includes('"\'+2+2"'), 'formula address must be prefixed: ' + csv);
  assert.ok(csv.includes('"\'@SUM(A1:A9)"'), 'formula notes must be prefixed: ' + csv);
  assert.ok(csv.includes('"650"'), 'numeric total stays untouched: ' + csv);
});

/* ---------- 2) تسجيل الخروج POST بس ---------- */

test('logout via GET is rejected with 405 and does not clear the session cookie', async () => {
  const res = mockRes();
  await handler(mockReq('logout', 'GET', null, cookie()), res);
  assert.equal(res.statusCode, 405, res.body);
  const setCookie = String(res.headers['set-cookie'] || '');
  assert.ok(!/Max-Age=0/.test(setCookie), 'GET logout must not clear the cookie: ' + setCookie);
});

test('logout via POST still works and clears the session cookie', async () => {
  const res = mockRes();
  await handler(mockReq('logout', 'POST', {}, cookie()), res);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
  const setCookie = String(res.headers['set-cookie'] || '');
  assert.ok(/Max-Age=0/.test(setCookie), 'POST logout must clear the cookie: ' + setCookie);
});

/* ---------- 3) فحص بايتات الصورة ---------- */

function dataUrl(mime, bytes) {
  return 'data:' + mime + ';base64,' + Buffer.from(bytes).toString('base64');
}
const JPEG_BYTES = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01];
const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];
const WEBP_BYTES = [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];
const TEXT_BYTES = Array.from(Buffer.from('not an image at all', 'utf8'));

async function postUpload(mime, bytes) {
  const res = mockRes();
  await handler(mockReq('upload', 'POST', { data: dataUrl(mime, bytes) }, cookie()), res);
  return { status: res.statusCode, data: JSON.parse(res.body || '{}') };
}

test('upload rejects bytes that do not match the declared image type', async () => {
  const mismatched = await postUpload('image/png', JPEG_BYTES);
  assert.equal(mismatched.status, 400, JSON.stringify(mismatched.data));
  assert.equal(mismatched.data.ok, false);

  const text = await postUpload('image/jpeg', TEXT_BYTES);
  assert.equal(text.status, 400, JSON.stringify(text.data));
  assert.equal(text.data.ok, false);
});

test('upload accepts bytes that match the declared image type', async () => {
  const jpeg = await postUpload('image/jpeg', JPEG_BYTES);
  assert.equal(jpeg.status, 200, JSON.stringify(jpeg.data));
  assert.equal(jpeg.data.ok, true);

  const png = await postUpload('image/png', PNG_BYTES);
  assert.equal(png.status, 200, JSON.stringify(png.data));

  const webp = await postUpload('image/webp', WEBP_BYTES);
  assert.equal(webp.status, 200, JSON.stringify(webp.data));
});

/* ---------- 4) U7: علامة خطأ عامة عند سقوط الكتالوج ---------- */

test('loadProducts marks error-driven fallback with a generic error, empty catalog stays error:null', async () => {
  const d = await db.getDb();
  const original = d.readCatalog;
  try {
    d.readCatalog = async () => { throw new Error('simulated catalog failure with sensitive detail'); };
    const failed = await store.loadProducts();
    assert.equal(failed.source, 'fallback');
    assert.equal(failed.error, 'catalog-load-failed');
    assert.ok(!JSON.stringify(failed).includes('sensitive detail'), 'exception detail must not leak');

    d.readCatalog = async () => ({ list: [], version: 0 });
    const empty = await store.loadProducts();
    assert.equal(empty.source, 'fallback');
    assert.equal(empty.error, null);
  } finally {
    d.readCatalog = original;
  }
});

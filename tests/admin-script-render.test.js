'use strict';
/* =========================================================
   tests/admin-script-render.test.js — سلامة سكربت العميل
   المضمّن في صفحة لوحة التحكم (Regression لباج الإسكاب)

   خلفية الباج: سطر رسالة خطأ المتغيرات في backend/admin-render.js
   (معالج خطأ الحفظ) كان مكتوب بـ \n مفردة جوه template literal
   خارجي ضخم بيحمل سكربت الصفحة كله. الـ template literal
   بيستهلك الـ \n وبيحوّلها لسطر جديد حقيقي في الـ HTML
   المُسلَّم، فالسكربت اللي يوصل المتصفح فيه سلسلة أحادية
   العلامات ممتدة على سطرين = SyntaxError عند التحليل.
   النتيجة: كتلة السكربت كلها بتترفض، دالة render() لا
   تُستدعى أبداً، وقائمة المنتجات بتفضل فاضية رغم إن
   البيانات سليمة وبتصل كاملة من الخادم — اللوحة ميتة
   العميل بالكامل في كل أوضاع التخزين، بينما المتجر سليم.

   الاختبار ده بيشتغل على المخرجات الحقيقية:
   1) بينفّذ handler اللوحة الحقيقي في backend/admin.js
      (GET للصفحة بجلسة شرعية من admin-auth) في وضع Blob
      (بيئة Preview: مفيش MONGODB_URI) و@vercel/blob مبدّل
      بنسخة ذاكرة وهمية فيها منتج واحد — نفس أسلوب
      tests/admin-save-blob.test.js، من غير شبكة ولا Blob حقيقي.
   2) بيستخرج سكربت العميل المضمّن من الـ HTML الفعلي
      المُسلَّم — نفس النص اللي المتصفح بيستلمه بالظبط.
   3) بيتأكد إن السكربت بيتحلّل من غير SyntaxError
      (new vm.Script) — دي الخطوة اللي كانت بتفشل.
   4) وبينفّذ السكربت نفسه في DOM وهمي خفيف (عناصر مبنية
      من الـ id الحقيقية الموجودة في الـ HTML نفسه) وبيتأكد
      إن render() رسمت بطاقة المنتج في #list وإن عدّاد
      #count بيقرأ العدد الصح — من غير إعادة تنفيذ أي منطق
      رسم: السكربت الحقيقي هو اللي بيتنفّذ كما هو.
   ========================================================= */

/* لازم تتظبط قبل أي require لوحدات الـ backend: db.js بيقرا
   MONGODB_URI و products-store بيقرا BLOB_READ_WRITE_TOKEN
   وقت التحميل. */
delete process.env.MONGODB_URI;
process.env.BLOB_READ_WRITE_TOKEN = 'blob-test-token';
process.env.ADMIN_PASSWORD = 'script-render-test-password';
process.env.VERCEL = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { Readable } = require('node:stream');

/* ---------- @vercel/blob وهمي في الذاكرة (نفس أسلوب admin-save-blob) ---------- */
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

/* ---------- المنتج الوحيد المخزّن في الـ Blob الوهمي ---------- */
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
    content: JSON.stringify([PRODUCT], null, 2),
    url: 'https://blob.test/' + pstore.DATA_PATH
  });
}

/* ---------- req/res وهمية لطلب صفحة اللوحة (GET) ---------- */
function mockPageReq(cookie) {
  const req = Readable.from([]);
  req.method = 'GET';
  req.url = '/rl-ops-7k2x9';
  req.query = { gate: 'rl-ops-7k2x9' };
  req.headers = { cookie };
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

async function fetchPanelHtml() {
  seedBlob();
  const cookie = auth.makeCookie().split(';')[0];
  const res = mockRes();
  await handler(mockPageReq(cookie), res);
  assert.equal(res.statusCode, 200, 'panel page must be served');
  return res.body;
}

function extractScript(html) {
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.notEqual(start, -1, 'client <script> not found in served panel HTML');
  assert.notEqual(end, -1, 'client </script> not found in served panel HTML');
  return html.slice(start + '<script>'.length, end);
}

/* ---------- DOM وهمي خفيف: عنصر لكل id حقيقي في الـ HTML ----------
   بنبني العناصر من الـ id اللي في جسم الصفحة نفسه (بره
   السكربت)، فالعناصر اللي مش موجودة في وضع Blob (زي
   ordersWrap — مفيش قسم طلبات من غير قاعدة بيانات) بترجع
   null من getElementById زي المتصفح الحقيقي بالظبط. */

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.style = {};
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    };
  }
  addEventListener() {}
  getAttribute() { return null; }
  scrollIntoView() {}
  closest() { return null; }
}

function buildDom(html) {
  const outsideScript = html.replace(/<script>[\s\S]*?<\/script>/, '');
  const elements = new Map();
  for (const m of outsideScript.matchAll(/\bid="([^"]+)"/g)) {
    if (!elements.has(m[1])) elements.set(m[1], new FakeElement(m[1]));
  }
  const documentStub = {
    getElementById: (id) => elements.get(id) || null,
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: () => {},
    createElement: () => new FakeElement('')
  };
  return { elements, documentStub };
}

/* ================= الاختبارات ================= */

test('blob mode panel page is served by the real handler with the seeded product embedded', async () => {
  assert.equal(db.dbConfigured(), false);
  assert.equal(pstore.storageMode(), 'blob');
  const html = await fetchPanelHtml();
  /* البيانات بتصل كاملة من الخادم مضمّنة في الصفحة */
  assert.ok(html.includes(PRODUCT.title), 'product title must be embedded in the panel HTML');
  assert.ok(html.includes(PRODUCT.slug), 'product slug must be embedded in the panel HTML');
});

test('the embedded client script parses without a SyntaxError', async () => {
  const html = await fetchPanelHtml();
  const src = extractScript(html);
  /* دي هي الخطوة اللي كانت بتفشل: سطر جديد حقيقي جوه سلسلة
     أحادية العلامات في رسالة خطأ المتغيرات كان بيخلي تحليل
     السكربت كله يقع بـ SyntaxError فيموت سكربت اللوحة كله */
  assert.doesNotThrow(() => new vm.Script(src), 'client script must parse');
});

test('executing the real client script renders the product card into #list and sets #count', async () => {
  const html = await fetchPanelHtml();
  const src = extractScript(html);
  const { elements, documentStub } = buildDom(html);

  const sandbox = {
    document: documentStub,
    window: { addEventListener: () => {}, location: { reload: () => {} } },
    console,
    setTimeout,
    clearTimeout,
    fetch: () => new Promise(() => {}), // لا شبكة في الاختبار؛ مسار init مش بيستدعيه أصلاً في وضع Blob
    confirm: () => false
  };
  vm.runInNewContext(src, sandbox, { filename: 'panel-client-script.js' });

  const list = elements.get('list');
  assert.ok(list, '#list element must exist in the panel HTML');
  assert.ok(list.innerHTML.includes(PRODUCT.title), '#list must contain the product card title');
  assert.ok(list.innerHTML.includes('data-edit="0"'), '#list card must carry its edit action');

  const hero = elements.get('heroChoices');
  assert.ok(hero, '#heroChoices element must exist in the panel HTML');
  assert.ok(hero.innerHTML.includes('data-hero="' + PRODUCT.slug + '"'), 'hero selector must offer the product by slug');

  const count = elements.get('count');
  assert.ok(count, '#count element must exist in the panel HTML');
  assert.equal(count.textContent, '1 منتج');
});

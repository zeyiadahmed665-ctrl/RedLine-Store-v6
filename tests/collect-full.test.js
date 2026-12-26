'use strict';
/* =========================================================
   tests/collect-full.test.js — تنفيذ كامل لدالة collect()
   الحقيقية من backend/admin-render.js + رفض الخادم الفعلي

   الاختبارات اللي قبل كده (tests/admin-render-collect.test.js)
   كانت بتستخرج الدوال المساعدة (rawCountValue / applyStockEdit)
   بس. الاختبارات دي بتروح خطوة أبعد:

   1) بتاخد كود العميل الحقيقي من صفحة اللوحة المُصيَّرة نفسها
      (renderPanel) — نفس النص اللي المتصفح بينفّذه بالظبط —
      وبتستخرج منه collect() و parseSizes() والدوال المساعدة،
      وبتنفّذ collect() نفسها على DOM وهمي بسيط (مكتوب يدوياً،
      من غير jsdom) بيحاكي بنية صفوف المحرر الحقيقية:
      مدخلات الألوان data-cname/data-cid + data-chex، وصفوف
      المتغيرات data-vsku/data-vstock/data-vlow/data-vactive.
   2) بتثبت إن collect() بتحافظ على القيم غير السليمة كنصوص
      خام زي ما وصلت لها ("5.5"، "2.5"، "-2" قيم يقدر المستخدم
      يكتبها فعلاً، و"many" قيمة محقونة عمداً — شوف ملحوظة
      الدقة تحت) من غير أي تحويل أو تقريب.
   3) بتبعت الناتج لـ handler الحفظ الحقيقي في backend/admin.js
      (نفس الـ handler اللي pages/api/admin.js بيصدّره)، بجلسة
      دخول شرعية من admin-auth نفسه وكلمة سر اختبار، والتخزين
      على قاعدة الذاكرة (MONGODB_URI=memory://) — وبتثبت إن
      الرد HTTP 400 بخطأ variants يسمّي المخزون وحد التنبيه،
      وإن الكتالوج المحفوظ ميتغيّرش.
   4) اختبار تحكم: نفس اللوحة بقيم سليمة بتتحفظ بـ 200 فعلاً،
      عشان نتأكد إن الـ 400 سببه التحقق مش عطل في الإعداد.

   ملحوظة دقة مهمة عن قيمة "many": مدخلات المخزون وحد التنبيه
   الحقيقية في اللوحة من نوع type="number" (المدخلات
   data-vstock و data-vlow في editorHtml داخل
   backend/admin-render.js). في متصفح حقيقي، النوع ده يقدر
   ينتج قيم زي "5.5" و"-2" و"2.5" في .value لأن المستخدم يقدر
   يكتب أعداد عشرية وسالبة فيه. أما أي نص غير رقمي زي "many"
   فمستحيل يتكتب في مدخل type="number" — المتصفح بيخلي .value
   فاضية "" في الحالة دي. عشان كده "many" هنا مش قيمة كتبها
   مستخدم في اللوحة: الـ DOM الوهمي بيحقنها عمداً لمحاكاة DOM
   مُتلاعَب فيه أو عميل غير متصفح بيكلّم الخادم مباشرة. ده
   اختبار دفاعي لمدخلات الخادم (malformed-DOM / server-input):
   التحقق الصارم في الخادم لازم يرفضها بغض النظر عما يرسله
   العميل، وممنوع الاعتماد على إن المتصفح هيمنعها.
   ========================================================= */

/* لازم تتظبط قبل أي require لوحدات الـ backend: db.js بيقرا
   MONGODB_URI وقت التحميل، و admin-auth بيقرا ADMIN_PASSWORD. */
process.env.MONGODB_URI = 'memory://collect-full-test';
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.ADMIN_PASSWORD = 'collect-full-test-password';
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Readable } = require('node:stream');

const { renderPanel } = require('../backend/admin-render');
const handler = require('../backend/admin');
const auth = require('../backend/admin-auth');
const db = require('../backend/db');

/* ---------- كود العميل الحقيقي من الصفحة المُصيَّرة ---------- */

const PANEL_HTML = renderPanel({
  products: [], heroProductSlugs: [], storeName: 'Test Store',
  storageMode: 'mongodb', ordersDb: true
});
const scriptStart = PANEL_HTML.indexOf('<script>');
const scriptEnd = PANEL_HTML.indexOf('</script>', scriptStart);
assert.notEqual(scriptStart, -1, 'client <script> not found in rendered panel');
assert.notEqual(scriptEnd, -1, 'client </script> not found in rendered panel');
const SCRIPT_SRC = PANEL_HTML.slice(scriptStart + '<script>'.length, scriptEnd);

/* Extract one top-level `function name(...) { ... }` block by brace
   matching, so tests execute the real shipped code, not a copy. */
function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, 'function ' + name + ' not found in rendered client script');
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('unbalanced braces while extracting ' + name);
}

/* ---------- DOM وهمي بسيط: سطح الـ DOM اللي collect() بتلمسه بس ----------
   getElementById للمدخلات الثابتة (fTitle, fPrice, fSizes, fActive...)
   querySelectorAll('[data-cname]') / ('[data-vsku]')
   querySelector('[data-chex="k"]') / ('[data-vstock="k"]') /
                 ('[data-vlow="k"]') / ('[data-vactive="k"]')
   وخصائص .value و .checked و .getAttribute() على العناصر. */

class FakeElement {
  constructor(attrs, value, checked) {
    this.attrs = attrs || {};
    this.value = value == null ? '' : String(value);
    this.checked = !!checked;
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
}

class FakeDocument {
  constructor() {
    this.byId = new Map();
    this.all = [];
  }
  addWithId(id, el) { this.byId.set(id, el); this.all.push(el); return el; }
  add(el) { this.all.push(el); return el; }
  getElementById(id) { return this.byId.get(id) || null; }
  _match(selector) {
    const m = selector.match(/^\[data-([a-z]+)(?:="([^"]*)")?\]$/);
    assert.ok(m, 'unsupported selector in fake DOM: ' + selector);
    const attr = 'data-' + m[1];
    return this.all.filter((el) => {
      const v = el.getAttribute(attr);
      if (v === null) return false;
      return m[2] === undefined || v === m[2];
    });
  }
  querySelectorAll(selector) { return this._match(selector); }
  querySelector(selector) { return this._match(selector)[0] || null; }
}

/* بيبني لوحة محرر زي الحقيقية: منتج بلونين ومتغيرين، ومدخلات
   الصفوف بالقيم اللي الاختبار يحددها. البنية (ترتيب الصفوف
   والـ data attributes) هي نفس بنية editorHtml() في اللوحة. */
const PANEL_COLORS = [
  { id: 'red', name: 'أحمر', hex: '#ff0000' },
  { id: 'navy', name: 'كحلي', hex: '#22304d' }
];

function buildPanel(rows) {
  const doc = new FakeDocument();
  const field = (id, v) => doc.addWithId(id, new FakeElement({}, v));
  field('fTitle', 'بنطلون اختبار');
  field('fTitleEn', '');
  field('fSubtitle', '');
  field('fSubtitleEn', '');
  field('fDesc', '');
  field('fDescEn', '');
  field('fPrice', '650');
  field('fPrice2', '');
  field('fPrice3', '');
  field('fSizes', '32,34');
  doc.addWithId('fActive', new FakeElement({}, '', true));

  PANEL_COLORS.forEach((c, k) => {
    doc.add(new FakeElement({ 'data-cname': String(k), 'data-cid': c.id }, c.name));
    doc.add(new FakeElement({ 'data-chex': String(k) }, c.hex));
  });
  rows.forEach((r, k) => {
    doc.add(new FakeElement({ 'data-vsku': String(k) }, r.sku));
    doc.add(new FakeElement({ 'data-vstock': String(k) }, r.stock));
    doc.add(new FakeElement({ 'data-vlow': String(k) }, r.low));
    doc.add(new FakeElement({ 'data-vactive': String(k) }, '', true));
  });

  /* state.work زي ما openEditor() بيجهّزه: نسخة من المنتج
     بمتغيراته الحالية (لسه متعدّوش هنا) قبل أي تعديل. */
  const state = {
    work: {
      slug: 'test-pants',
      title: '', titleEn: '', subtitle: '', subtitleEn: '',
      description: '', descriptionEn: '',
      price: 0, offers: [], sizes: [32, 34],
      colors: PANEL_COLORS.map((c) => ({ ...c })),
      images: ['/assets/img/p1.jpg'],
      active: true,
      variants: [
        { colorId: 'red', size: 32, sku: 'RED-32', stock: null, lowStockThreshold: null, active: true, needsStockCount: true, stockCountedAt: null },
        { colorId: 'navy', size: 34, sku: 'NAVY-34', stock: null, lowStockThreshold: null, active: true, needsStockCount: true, stockCountedAt: null }
      ]
    }
  };

  const factory = new Function(
    'document', 'state',
    extractFunction(SCRIPT_SRC, '$') + '\n' +
    extractFunction(SCRIPT_SRC, 'parseSizes') + '\n' +
    extractFunction(SCRIPT_SRC, 'rawCountValue') + '\n' +
    extractFunction(SCRIPT_SRC, 'applyStockEdit') + '\n' +
    extractFunction(SCRIPT_SRC, 'isVariantObject') + '\n' +
    extractFunction(SCRIPT_SRC, 'collect') + '\n' +
    'return collect;'
  );
  return { collect: factory(doc, state), state };
}

const INVALID_ROWS = [
  { sku: 'RED-32', stock: '5.5', low: '2.5' },
  { sku: 'NAVY-34', stock: '-2', low: 'many' }
];

/* ---------- req/res وهمية لتنفيذ الـ handler الحقيقي ---------- */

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

const SEED = [{
  slug: 'seed-product', title: 'Seed Product', price: 100,
  offers: [{ qty: 1, price: 100 }], sizes: [32],
  colors: [{ id: 'red', name: 'أحمر', hex: '#ff0000' }],
  variants: [], images: [], active: true
}];

/* ================= الاختبارات ================= */

test('collect() runs end-to-end and preserves invalid stock/threshold raw strings — decimals/negative as typed, "many" as an injected malformed value', () => {
  const { collect } = buildPanel(INVALID_ROWS);
  const p = collect();

  /* باقي الحقول اتجمعت عادي من اللوحة */
  assert.equal(p.title, 'بنطلون اختبار');
  assert.equal(p.price, 650);
  assert.deepEqual(p.sizes, [32, 34]);
  assert.deepEqual(p.colors, PANEL_COLORS);
  assert.equal(p.variants.length, 2);

  /* الصف الأول: عشري في المخزون والحد — بيعدّي زي ما هو كنص */
  assert.equal(p.variants[0].colorId, 'red');
  assert.equal(p.variants[0].size, 32);
  assert.equal(p.variants[0].sku, 'RED-32');
  assert.equal(typeof p.variants[0].stock, 'string');
  assert.equal(p.variants[0].stock, '5.5');
  assert.equal(typeof p.variants[0].lowStockThreshold, 'string');
  assert.equal(p.variants[0].lowStockThreshold, '2.5');

  /* الصف التاني: سالب وغير رقمي — بيعدّي زي ما هو كنص.
     السالب "-2" قيمة يقدر المستخدم يكتبها في مدخل type="number"
     الحقيقي، أما "many" فمحقونة في الـ DOM الوهمي عمداً (قيمة
     مشوّهة malformed) ومش مكتوبة من مستخدم — شوف ملحوظة الدقة
     في ترويسة الملف */
  assert.equal(p.variants[1].colorId, 'navy');
  assert.equal(p.variants[1].size, 34);
  assert.equal(p.variants[1].sku, 'NAVY-34');
  assert.equal(typeof p.variants[1].stock, 'string');
  assert.equal(p.variants[1].stock, '-2');
  assert.equal(typeof p.variants[1].lowStockThreshold, 'string');
  assert.equal(p.variants[1].lowStockThreshold, 'many');
});

test('the real admin save handler rejects the collected catalog with HTTP 400 naming stock and threshold, and storage stays untouched', async () => {
  const d = await db.getDb();
  await d.writeProducts(SEED.map((p) => ({ ...p })));

  const { collect } = buildPanel(INVALID_ROWS);
  const collected = collect();

  /* جلسة شرعية من أدوات المشروع نفسه (كوكي موقّع بـ HMAC) */
  const cookie = auth.makeCookie().split(';')[0];
  assert.ok(cookie.startsWith(auth.COOKIE + '='));

  const res = mockRes();
  const catalogState = await d.readCatalogState();
  await handler(mockSaveReq({ products: [collected], catalogVersion: catalogState.version }, cookie), res);

  assert.equal(res.statusCode, 400);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, false);
  assert.equal(body.error, 'variants');
  assert.ok(Array.isArray(body.details), 'details must carry the validation errors');

  /* أربعة أخطاء: مخزون وحد تنبيه لكل متغير من الاتنين،
     وكل خطأ مسمّي الحقل والمتغير (SKU) بتاعه */
  assert.equal(body.details.length, 4);
  const joined = body.details.join('\n');
  assert.equal((joined.match(/invalid stock value/g) || []).length, 2);
  assert.equal((joined.match(/invalid low-stock threshold/g) || []).length, 2);
  assert.match(joined, /SKU "RED-32"\) has an invalid stock value/);
  assert.match(joined, /SKU "RED-32"\) has an invalid low-stock threshold/);
  assert.match(joined, /SKU "NAVY-34"\) has an invalid stock value/);
  assert.match(joined, /SKU "NAVY-34"\) has an invalid low-stock threshold/);

  /* الرفض حصل قبل أي كتابة: الكتالوج في الذاكرة زي ما هو
     (شكل اللوحة زاد حقول الطبقة الجديدة id/badge/categoryId/
     typeId/sortOrder/version — بنشيلها قبل المقارنة) */
  const after = await d.readProducts();
  const stripNew = (list) => list.map((p) => {
    const c = { ...p };
    delete c.id; delete c.badge; delete c.categoryId;
    delete c.typeId; delete c.sortOrder; delete c.version; delete c.sizeChart;
    for (const k of ['titleEn', 'subtitle', 'subtitleEn', 'description', 'descriptionEn']) {
      if (c[k] === '') delete c[k];
    }
    return c;
  });
  assert.deepEqual(stripNew(after), SEED);
});

test('control: the same panel with valid values passes the real handler with HTTP 200 and stores normalized numbers', async () => {
  const d = await db.getDb();
  await d.writeProducts(SEED.map((p) => ({ ...p })));

  const { collect } = buildPanel([
    { sku: 'RED-32', stock: '5', low: '2' },
    { sku: 'NAVY-34', stock: '0', low: '' }
  ]);
  const collected = collect();
  assert.equal(collected.variants[0].stock, 5);
  assert.equal(collected.variants[1].stock, 0);

  const cookie = auth.makeCookie().split(';')[0];
  const res = mockRes();
  const catalogState = await d.readCatalogState();
  await handler(mockSaveReq({ products: [collected], catalogVersion: catalogState.version }, cookie), res);

  assert.equal(res.statusCode, 200);
  const body = JSON.parse(res.body);
  assert.equal(body.ok, true);

  const saved = await d.readProducts();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].slug, 'test-pants');
  assert.equal(saved[0].variants.length, 2);
  assert.equal(saved[0].variants[0].stock, 5);
  assert.equal(saved[0].variants[0].lowStockThreshold, 2);
  assert.equal(saved[0].variants[0].needsStockCount, false);
  assert.equal(saved[0].variants[1].stock, 0);
  assert.equal(saved[0].variants[1].lowStockThreshold, null);
});

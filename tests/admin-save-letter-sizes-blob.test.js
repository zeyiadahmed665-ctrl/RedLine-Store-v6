'use strict';
/* =========================================================
   tests/admin-save-letter-sizes-blob.test.js — حفظ منتج موجود
   بمقاسات حرفية (M/L/XL/2XL/3XL) من لوحة React في وضع Blob
   (بيئة Preview: مفيش MONGODB_URI، والتخزين Vercel Blob)

   خلفية الباج: منتج البنطلون المخزّن في Blob مقاساته حرفية.
   مسار المقاسات كله كان رقمي بس: parseSizes في محرر React
   بيسقط المقاسات الحرفية بصمت (فتتحفظ مكانها المقاسات
   الافتراضية 32..44)، وnormalizeVariants الصارم بيرفض أي
   متغير مقاسه مش رقم صحيح موجب — فلو المنتج عنده متغيرات
   لمقاساته الحرفية، الحفظ بيترفض 400 {error:'variants'}
   نهائيًا ومفيش أي تعديل من المحرر يقدر يصلّحه.

   الاختبارات دي بتنفّذ كود بناء الحمولة الحقيقي بتاع عميل
   React (ProductEditor/variantUtils مستخرجين من الملفات)
   على منتج جاي من action=state الحقيقي، وبتبعته لـ handler
   الحفظ الحقيقي بجلسة شرعية — في وضع Blob بـ @vercel/blob
   وهمي في الذاكرة (نفس نمط admin-save-blob.test.js).
   ========================================================= */

delete process.env.MONGODB_URI;
process.env.BLOB_READ_WRITE_TOKEN = 'blob-test-token';
process.env.ADMIN_PASSWORD = 'letter-sizes-test-password';
process.env.VERCEL = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = path.join(__dirname, '..');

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
const blobPath = require.resolve('@vercel/blob', { paths: [ROOT] });
require.cache[blobPath] = { id: blobPath, filename: blobPath, loaded: true, exports: fakeBlob };
globalThis.fetch = async (url) => {
  const clean = String(url).split('?')[0];
  for (const v of blobStore.values()) {
    if (v.url === clean) return { ok: true, status: 200, json: async () => JSON.parse(v.content) };
  }
  return { ok: false, status: 404, json: async () => null };
};

/* ---------- استخراج كود بناء الحمولة الحقيقي من عميل React ---------- */
function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start === -1) throw new Error('function ' + name + ' not found');
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced ' + name);
}
const vuSrc = fs.readFileSync(path.join(ROOT, 'app/rl-ops-7k2x9/react/lib/variantUtils.js'), 'utf8')
  .replace(/^export function /gm, 'function ').replace(/^export const /gm, 'const ');
const vu = new Function(vuSrc + '\nreturn { parseSizes, isVariantObject, rawCountValue, applyStockEdit, slugOf };')();
const editorSrc = fs.readFileSync(path.join(ROOT, 'app/rl-ops-7k2x9/react/components/ProductEditor.js'), 'utf8');
const runEditor = new Function(
  'parseSizes', 'isVariantObject', 'rawCountValue', 'applyStockEdit',
  extractFunction(editorSrc, 'makeWork') + '\n' +
  extractFunction(editorSrc, 'offerPrice') + '\n' +
  extractFunction(editorSrc, 'collectVariant') + '\n' +
  extractFunction(editorSrc, 'harvest') + '\n' +
  extractFunction(editorSrc, 'stripVariant') + '\n' +
  'return function run(product, hooks) {\n' +
  '  var work = makeWork(product);\n' +
  '  var sizesText = ((product && product.sizes && product.sizes.length) ? product.sizes : [32,34,36,38,40,42,44]).join(",");\n' +
  '  var price2 = offerPrice(makeWork(product), 2);\n' +
  '  var price3 = offerPrice(makeWork(product), 3);\n' +
  '  var toast = hooks.toast, onApply = hooks.onApply;\n' +
  extractFunction(editorSrc, 'apply') + '\n  apply();\n}'
)(vu.parseSizes, vu.isVariantObject, vu.rawCountValue, vu.applyStockEdit);

/* بيبني حمولة الحفظ زي ما عميل React بيبنيها بالظبط: بيفتح
   المحرر على المنتج وبيضغط «تمام» (apply)، وبيزوّد الـ slug
   للمنتج الجديد زي ما AdminApp.handleApply بيعمل. */
function buildApplied(product) {
  let applied = null;
  const toasts = [];
  runEditor(product, { toast: (m) => toasts.push(m), onApply: (p) => { applied = p; } });
  assert.ok(applied, 'المحرر رفض المنتج: ' + toasts.join(' | '));
  if (!applied.slug) applied.slug = vu.slugOf(applied.title);
  return applied;
}

/* ---------- handler الحقيقي بجلسة شرعية ---------- */
const handler = require(path.join(ROOT, 'backend/admin'));
const auth = require(path.join(ROOT, 'backend/admin-auth'));
const pstore = require(path.join(ROOT, 'backend/products-store'));
function mockReq(action, body, cookie) {
  const req = body ? Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]) : Readable.from([]);
  req.method = body ? 'POST' : 'GET';
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=' + action;
  req.query = { gate: 'rl-ops-7k2x9', action };
  req.headers = { 'content-type': 'application/json', cookie };
  return req;
}
function mockRes() {
  return { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; }, end(c) { if (c) this.body += c; } };
}
const cookie = () => auth.makeCookie().split(';')[0];
async function getState() {
  const res = mockRes();
  await handler(mockReq('state', null, cookie()), res);
  assert.equal(res.statusCode, 200);
  return JSON.parse(res.body);
}
async function postSave(products, heroProductSlugs) {
  const res = mockRes();
  await handler(mockReq('save', { products, heroProductSlugs }, cookie()), res);
  return { status: res.statusCode, data: JSON.parse(res.body) };
}
function seedBlob(products) {
  blobStore.clear();
  blobStore.set(pstore.DATA_PATH, { content: JSON.stringify(products, null, 2), url: 'https://blob.test/' + pstore.DATA_PATH });
}

/* ---------- المنتج المخزّن: بنطلون بمقاسات حرفية ---------- */
const LETTER_SIZES = ['M', 'L', 'XL', '2XL', '3XL'];
const COLORS = [
  { id: 'navy', name: 'كحلي', hex: '#22304d' }, { id: 'beige', name: 'بيج', hex: '#d6bd9b' },
  { id: 'grey', name: 'رمادي فاتح', hex: '#c6c9ce' }, { id: 'black', name: 'أسود', hex: '#151515' },
  { id: 'olive', name: 'زيتي', hex: '#6b7048' }
];
const IMGS = [1, 2, 3].map((i) => 'https://x.public.blob.vercel-storage.com/redline/img/' + i + '.jpg');
function letterCargo(withVariants) {
  const variants = [];
  if (withVariants) {
    for (const c of COLORS) {
      for (const s of LETTER_SIZES) {
        variants.push({ colorId: c.id, size: s, sku: '', stock: null, lowStockThreshold: null, active: true, needsStockCount: true, stockCountedAt: null });
      }
    }
    /* متغير واحد معدود بمخزون وSKU — لازم يعدّي الحفظ زي ما هو */
    variants[0] = { colorId: 'navy', size: 'M', sku: 'CARGO-NAVY-M', stock: 5, lowStockThreshold: 2, active: true, needsStockCount: false, stockCountedAt: '2026-12-01T10:00:00.000Z' };
  }
  return {
    slug: 'cargo-pants', title: 'بنطلون كارجو رجالي', price: 650, active: true,
    offers: [{ qty: 1, price: 650 }, { qty: 2, price: 1200 }, { qty: 3, price: 1750 }],
    sizes: LETTER_SIZES.slice(), colors: COLORS.map((c) => ({ ...c })),
    variants, images: IMGS.slice()
  };
}

test('blob: editing the existing letter-size product (with variants) saves and persists intact', async () => {
  seedBlob([letterCargo(true)]);
  const state = await getState();
  assert.equal(state.products.length, 1);
  const applied = buildApplied(state.products[0]);
  /* تعديل حقيقي: تغيير السعر زي ما apply() بيطلّعه لو الأدمن كتب 700 */
  applied.price = 700;
  applied.offers = [{ qty: 1, price: 700 }, { qty: 2, price: 1200 }, { qty: 3, price: 1750 }];
  const save = await postSave([applied], state.heroProductSlugs || []);
  assert.equal(save.status, 200, 'الحفظ اترفض: ' + JSON.stringify(save.data));
  assert.equal(save.data.ok, true);

  const reloaded = (await getState()).products[0];
  assert.equal(reloaded.price, 700);
  assert.deepEqual(reloaded.sizes, LETTER_SIZES, 'المقاسات الحرفية لازم تتحفظ زي ما هي — مش تتبدل بالافتراضية');
  assert.equal(reloaded.variants.length, 25);
  const counted = reloaded.variants.find((v) => v.colorId === 'navy' && v.size === 'M');
  assert.deepEqual(counted, {
    colorId: 'navy', size: 'M', sku: 'CARGO-NAVY-M', stock: 5, lowStockThreshold: 2,
    active: true, needsStockCount: false, stockCountedAt: '2026-12-01T10:00:00.000Z'
  });
  const letterVariant = reloaded.variants.find((v) => v.colorId === 'olive' && v.size === '3XL');
  assert.ok(letterVariant, 'متغير 3XL لازم يفضل موجود');
  assert.equal(letterVariant.stock, null);
  assert.equal(letterVariant.needsStockCount, true);
  assert.deepEqual(reloaded.colors.map((c) => c.id), ['navy', 'beige', 'grey', 'black', 'olive']);
  assert.deepEqual(reloaded.images, IMGS);
});

test('blob: letter-size product without variants keeps its letter sizes on save (no silent replacement)', async () => {
  seedBlob([letterCargo(false)]);
  const state = await getState();
  const applied = buildApplied(state.products[0]);
  const save = await postSave([applied], state.heroProductSlugs || []);
  assert.equal(save.status, 200, 'الحفظ اترفض: ' + JSON.stringify(save.data));
  const reloaded = (await getState()).products[0];
  assert.deepEqual(reloaded.sizes, LETTER_SIZES);
});

test('blob: adding a NEW letter-size product through the same React path saves and persists', async () => {
  seedBlob([letterCargo(false)]);
  const state = await getState();
  const draft = {
    title: 'بنطلون جديد', price: 500, offers: [{ qty: 1, price: 500 }],
    sizes: ['S', 'M', 'L'], colors: [{ id: 'black', name: 'أسود', hex: '#151515' }],
    variants: [], images: IMGS.slice(0, 1), active: true
  };
  const appliedNew = buildApplied(draft);
  const appliedExisting = buildApplied(state.products[0]);
  const save = await postSave([appliedExisting, appliedNew], state.heroProductSlugs || []);
  assert.equal(save.status, 200, 'الحفظ اترفض: ' + JSON.stringify(save.data));
  const products = (await getState()).products;
  assert.equal(products.length, 2);
  const added = products.find((p) => p.title === 'بنطلون جديد');
  assert.ok(added);
  assert.deepEqual(added.sizes, ['S', 'M', 'L']);
});

'use strict';
/* =========================================================
   tests/admin-save-letter-sizes-mongo.test.js — نفس باج
   المقاسات الحرفية في وضع MongoDB (قاعدة الذاكرة
   MONGODB_URI=memory://) + اختبارات وحدة لقاعدة المقاس
   الموحدة (sizeToken) وتحليل المقاسات في العميلين.

   البذرة بتتكتب مباشرة في طبقة قاعدة البيانات (db.writeProducts)
   عشان نمثّل بيانات مخزّنة أصلاً بمقاسات حرفية — الحفظ من
   اللوحة هو اللي لازم يقبلها ويحافظ عليها.
   ========================================================= */

process.env.MONGODB_URI = 'memory://letter-sizes-test';
process.env.ADMIN_PASSWORD = 'letter-sizes-test-password';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = path.join(__dirname, '..');

/* ---------- استخراج كود عميل React (نفس نمط ملف Blob) ---------- */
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
const vu = new Function(vuSrc + '\nreturn { parseSizes, parseSizesDetailed, buildEditorOffers, variantKey, isVariantObject, rawCountValue, applyStockEdit, slugOf };')();
const editorSrc = fs.readFileSync(path.join(ROOT, 'app/rl-ops-7k2x9/react/components/ProductEditor.js'), 'utf8');
const runEditor = new Function(
  'parseSizes', 'parseSizesDetailed', 'buildEditorOffers', 'isVariantObject', 'rawCountValue', 'applyStockEdit',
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
  '  var isNew = !(product && product.slug);\n' +
  extractFunction(editorSrc, 'apply') + '\n  apply();\n}'
)(vu.parseSizes, vu.parseSizesDetailed, vu.buildEditorOffers, vu.isVariantObject, vu.rawCountValue, vu.applyStockEdit);
function buildApplied(product) {
  let applied = null;
  const toasts = [];
  runEditor(product, { toast: (m) => toasts.push(m), onApply: (p) => { applied = p; } });
  assert.ok(applied, 'المحرر رفض المنتج: ' + toasts.join(' | '));
  if (!applied.slug) applied.slug = vu.slugOf(applied.title);
  return applied;
}

/* ---------- handler الحقيقي + قاعدة الذاكرة ---------- */
const handler = require(path.join(ROOT, 'backend/admin'));
const auth = require(path.join(ROOT, 'backend/admin-auth'));
const db = require(path.join(ROOT, 'backend/db'));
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
async function postSave(products, heroProductSlugs, versions) {
  const res = mockRes();
  await handler(mockReq('save', {
    products, heroProductSlugs,
    catalogVersion: versions && versions.catalogVersion,
    settingsVersion: versions && versions.settingsVersion
  }, cookie()), res);
  return { status: res.statusCode, data: JSON.parse(res.body) };
}

const LETTER_SIZES = ['M', 'L', 'XL', '2XL', '3XL'];
const COLORS = [
  { id: 'navy', name: 'كحلي', hex: '#22304d' }, { id: 'beige', name: 'بيج', hex: '#d6bd9b' },
  { id: 'grey', name: 'رمادي فاتح', hex: '#c6c9ce' }, { id: 'black', name: 'أسود', hex: '#151515' },
  { id: 'olive', name: 'زيتي', hex: '#6b7048' }
];
const IMGS = [1, 2, 3].map((i) => 'https://x.public.blob.vercel-storage.com/redline/img/' + i + '.jpg');
function letterCargo() {
  const variants = [];
  for (const c of COLORS) {
    for (const s of LETTER_SIZES) {
      variants.push({ colorId: c.id, size: s, sku: '', stock: null, lowStockThreshold: null, active: true, needsStockCount: true, stockCountedAt: null });
    }
  }
  variants[0] = { colorId: 'navy', size: 'M', sku: 'CARGO-NAVY-M', stock: 5, lowStockThreshold: 2, active: true, needsStockCount: false, stockCountedAt: '2026-12-01T10:00:00.000Z' };
  return {
    slug: 'cargo-pants', title: 'بنطلون كارجو رجالي', price: 650, active: true,
    offers: [{ qty: 1, price: 650 }, { qty: 2, price: 1200 }, { qty: 3, price: 1750 }],
    sizes: LETTER_SIZES.slice(), colors: COLORS.map((c) => ({ ...c })),
    variants, images: IMGS.slice()
  };
}

test('mongo: editing the existing letter-size product saves and persists intact', async () => {
  const d = await db.getDb();
  await d.writeProducts([letterCargo()]);
  const state = await getState();
  assert.equal(state.products.length, 1);
  const applied = buildApplied(state.products[0]);
  applied.price = 700;
  applied.offers = [{ qty: 1, price: 700 }, { qty: 2, price: 1200 }, { qty: 3, price: 1750 }];
  const save = await postSave([applied], state.heroProductSlugs || [], state);
  assert.equal(save.status, 200, 'الحفظ اترفض: ' + JSON.stringify(save.data));

  const reloaded = (await getState()).products[0];
  assert.equal(reloaded.price, 700);
  assert.deepEqual(reloaded.sizes, LETTER_SIZES);
  assert.equal(reloaded.variants.length, 25);
  const counted = reloaded.variants.find((v) => v.colorId === 'navy' && v.size === 'M');
  assert.equal(counted.sku, 'CARGO-NAVY-M');
  assert.equal(counted.stock, 5);
  assert.equal(counted.stockCountedAt, '2026-12-01T10:00:00.000Z');
});

/* ---------- وحدة: قاعدة المقاس الموحدة ---------- */
const { normalizeVariants, sizeToken } = require(path.join(ROOT, 'backend/variant-normalize'));
const UNIT_COLORS = [{ id: 'red', name: 'أحمر', hex: '#a51f2a' }];
const UNIT_SIZES = ['M', 'L', 32];
const variant = (over) => Object.assign({
  colorId: 'red', size: 'M', sku: 'RED-M', stock: null, lowStockThreshold: null,
  active: true, needsStockCount: true, stockCountedAt: null
}, over || {});

test('unit: sizeToken canonicalizes numbers, numeric strings and letter sizes only', () => {
  assert.equal(typeof sizeToken, 'function');
  assert.equal(sizeToken(32), 32);
  assert.equal(sizeToken('32'), 32);
  assert.equal(sizeToken('M'), 'M');
  assert.equal(sizeToken('m'), 'M');
  assert.equal(sizeToken(' 2xl '), '2XL');
  assert.equal(sizeToken('32abc'), null);
  assert.equal(sizeToken(32.4), null);
  assert.equal(sizeToken(''), null);
  assert.equal(sizeToken(null), null);
  assert.equal(sizeToken(true), null);
  assert.equal(sizeToken({}), null);
  assert.equal(sizeToken(0), null);
  assert.equal(sizeToken(-3), null);
});

test('unit: strict normalizeVariants accepts letter sizes that exist on the product', () => {
  const { variants, errors } = normalizeVariants([variant({})], UNIT_COLORS, UNIT_SIZES, { strict: true });
  assert.deepEqual(errors, []);
  assert.equal(variants.length, 1);
  assert.equal(variants[0].size, 'M');
});

test('unit: strict normalizeVariants rejects a letter size that is not on the product', () => {
  const { variants, errors } = normalizeVariants([variant({ size: 'S' })], UNIT_COLORS, UNIT_SIZES, { strict: true });
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /no longer exists/);
});

test('unit: non-canonical size spellings stay invalid in strict mode (XXL is not 2XL)', () => {
  const { variants, errors } = normalizeVariants([variant({ size: 'XXL' })], UNIT_COLORS, UNIT_SIZES, { strict: true });
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /invalid size/);
});

test('unit: duplicate detection works across letter sizes (M and m are the same size)', () => {
  const { errors } = normalizeVariants([variant({}), variant({ size: 'm', sku: 'RED-M-2' })], UNIT_COLORS, UNIT_SIZES, { strict: true });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /duplicates another variant/);
});

/* ---------- وحدة: تحليل المقاسات في العميلين ---------- */
test('unit: React parseSizes preserves letter sizes and numeric ranges', () => {
  assert.deepEqual(vu.parseSizes('M,L,XL,2XL,3XL'), ['M', 'L', 'XL', '2XL', '3XL']);
  assert.deepEqual(vu.parseSizes('32,34,36'), [32, 34, 36]);
  assert.deepEqual(vu.parseSizes('m, l'), ['M', 'L']);
});

test('unit: React variantKey distinguishes letter sizes and unifies numeric forms', () => {
  assert.notEqual(vu.variantKey('navy', 'M'), vu.variantKey('navy', 'L'));
  assert.equal(vu.variantKey('navy', '32'), vu.variantKey('navy', 32));
  assert.equal(vu.variantKey('navy', 'm'), vu.variantKey('navy', 'M'));
});

test('unit: legacy client parseSizes preserves letter sizes too', () => {
  const { renderPanel } = require(path.join(ROOT, 'backend/admin-render'));
  const html = renderPanel({ products: [], heroProductSlugs: [], storeName: 'T', storageMode: 'mongodb', ordersDb: true });
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.ok(start !== -1 && end !== -1, 'legacy inline script not found');
  const scriptSrc = html.slice(start + '<script>'.length, end);
  const legacyParseSizes = new Function(extractFunction(scriptSrc, 'parseSizes') + '\nreturn parseSizes;')();
  assert.deepEqual(legacyParseSizes('M,L,XL,2XL,3XL'), ['M', 'L', 'XL', '2XL', '3XL']);
  assert.deepEqual(legacyParseSizes('32,34'), [32, 34]);
  const legacyVariantKey = new Function(extractFunction(scriptSrc, 'variantKey') + '\nreturn variantKey;')();
  assert.notEqual(legacyVariantKey('navy', 'M'), legacyVariantKey('navy', 'L'));
  assert.equal(legacyVariantKey('navy', '32'), legacyVariantKey('navy', 32));
});

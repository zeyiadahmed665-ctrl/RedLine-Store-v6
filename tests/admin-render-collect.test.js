'use strict';
/* =========================================================
   tests/admin-render-collect.test.js — اختبارات انحدار لمسار
   تجميع المخزون في لوحة التحكم (backend/admin-render.js)

   الخلفية: applyStockEdit() كانت بتعمل Math.floor() للمخزون
   و collect() كانت بتعمل Math.floor() لحد التنبيه، فالقيم
   غير السليمة اللي الأدمن بيكتبها (زي 5.5) كانت بتتحول بصمت
   لقيم سليمة قبل ما توصل لمدقق الخادم الصارم (strictCount
   في backend/variant-normalize.js)، والخادم عمره ما كان
   بيرفض القيمة الأصلية.

   الاختبارات دي بتستخرج دوال العميل الحقيقية (rawCountValue
   و applyStockEdit) من نص admin-render.js نفسه وبتقيّمها،
   وبعدين بتمرر الناتج على normalizeVariants بوضع strict —
   نفس ما بيحصل في حفظ اللوحة بالظبط — وبتثبت إن:
   - القيم العشرية والسالبة وغير الرقمية بتعدي من العميل
     زي ما هي بدون أي تغيير وبيتم رفضها على الخادم.
   - الفاضي = لسه متعدّش (null)، والصفر المكتوب على متغير
     لسه متعدّش بيبقى صفر معدود بختم وقت، والقيمة المعدودة
     اللي متغيرتش بتحتفظ بختم عدّها الأصلي.
   ========================================================= */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { normalizeVariants } = require('../backend/variant-normalize');

const ADMIN_RENDER_SRC = fs.readFileSync(
  path.join(__dirname, '..', 'backend', 'admin-render.js'), 'utf8'
);

/* Extract one top-level `function name(...) { ... }` block from the
   rendered client script by brace matching, so tests exercise the real
   shipped code, not a copy of it. */
function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, 'function ' + name + ' not found in admin-render.js');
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

const client = new Function(
  extractFunction(ADMIN_RENDER_SRC, 'serverSlugify') + '\n' +
  extractFunction(ADMIN_RENDER_SRC, 'resolveColorIds') + '\n' +
  extractFunction(ADMIN_RENDER_SRC, 'colorMapById') + '\n' +
  extractFunction(ADMIN_RENDER_SRC, 'rawCountValue') + '\n' +
  extractFunction(ADMIN_RENDER_SRC, 'applyStockEdit') + '\n' +
  'return { serverSlugify: serverSlugify, resolveColorIds: resolveColorIds, colorMapById: colorMapById, rawCountValue: rawCountValue, applyStockEdit: applyStockEdit };'
)();
const { serverSlugify, resolveColorIds, colorMapById, rawCountValue, applyStockEdit } = client;
const collectSrc = extractFunction(ADMIN_RENDER_SRC, 'collect');

const NOW = '2026-12-09T12:00:00.000Z';
const COUNTED_AT = '2026-12-01T10:00:00.000Z';
const COLORS = [{ id: 'red' }, { id: 'navy' }];
const SIZES = [32, 34];

const UNCOUNTED = { stock: null, needsStockCount: true, stockCountedAt: null };
const COUNTED = { stock: 5, needsStockCount: false, stockCountedAt: COUNTED_AT };

/* Rebuild exactly the variant object collect() assembles for one row:
   stock fields come from applyStockEdit(), the threshold from
   rawCountValue() - the same helpers the real collect() calls. */
function collectedVariant(orig, stockRaw, lowRaw) {
  const st = applyStockEdit(orig, stockRaw, NOW);
  return {
    colorId: 'red',
    size: 32,
    sku: 'RED-32',
    stock: st.stock,
    lowStockThreshold: rawCountValue(lowRaw),
    active: true,
    needsStockCount: st.needsStockCount,
    stockCountedAt: st.stockCountedAt
  };
}

function serverCheck(variant) {
  return normalizeVariants([variant], COLORS, SIZES, { strict: true });
}

test('collect() wiring: no flooring/clamping left in the client collection path', () => {
  assert.equal(extractFunction(ADMIN_RENDER_SRC, 'applyStockEdit').includes('Math.floor'), false);
  assert.equal(collectSrc.includes('Math.floor'), false);
  assert.equal(collectSrc.includes('Math.max'), false);
  assert.match(collectSrc, /lowStockThreshold: rawCountValue\(lowRaw\)/);
});

test('stock "5.5" is collected unchanged and the strict server validator rejects it', () => {
  const v = collectedVariant(UNCOUNTED, '5.5', '');
  assert.equal(v.stock, '5.5');
  const { variants, errors } = serverCheck(v);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /invalid stock value/);
});

test('stock "-2" is collected unchanged and the strict server validator rejects it', () => {
  const v = collectedVariant(UNCOUNTED, '-2', '');
  assert.equal(v.stock, '-2');
  const { variants, errors } = serverCheck(v);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /invalid stock value/);
});

test('stock "abc" is collected unchanged and the strict server validator rejects it', () => {
  const v = collectedVariant(UNCOUNTED, 'abc', '');
  assert.equal(v.stock, 'abc');
  const { variants, errors } = serverCheck(v);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /invalid stock value/);
});

test('invalid stock on an already-counted variant is not "repaired" back to the old value', () => {
  const v = collectedVariant(COUNTED, '7.5', '');
  assert.equal(v.stock, '7.5');
  assert.notEqual(v.stock, COUNTED.stock);
  const { variants, errors } = serverCheck(v);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /invalid stock value/);
});

test('lowStockThreshold "2.5" is collected unchanged and the strict server validator rejects it', () => {
  const v = collectedVariant(UNCOUNTED, '5', '2.5');
  assert.equal(v.stock, 5);
  assert.equal(v.lowStockThreshold, '2.5');
  const { variants, errors } = serverCheck(v);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /invalid low-stock threshold/);
});

test('lowStockThreshold "many" is collected unchanged and the strict server validator rejects it', () => {
  const v = collectedVariant(UNCOUNTED, '5', 'many');
  assert.equal(v.lowStockThreshold, 'many');
  const { variants, errors } = serverCheck(v);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /invalid low-stock threshold/);
});

test('empty stock input collects as uncounted (null) and stays valid on the server', () => {
  const v = collectedVariant(COUNTED, '', '');
  assert.equal(v.stock, null);
  assert.equal(v.needsStockCount, true);
  assert.equal(v.stockCountedAt, null);
  assert.equal(v.lowStockThreshold, null);
  const { variants, errors } = serverCheck(v);
  assert.deepEqual(errors, []);
  assert.equal(variants.length, 1);
  assert.equal(variants[0].stock, null);
});

test('stock "0" typed on an uncounted variant becomes counted zero stamped now', () => {
  const v = collectedVariant(UNCOUNTED, '0', '');
  assert.equal(v.stock, 0);
  assert.equal(v.needsStockCount, false);
  assert.equal(v.stockCountedAt, NOW);
  const { variants, errors } = serverCheck(v);
  assert.deepEqual(errors, []);
  assert.equal(variants[0].stock, 0);
  assert.equal(variants[0].stockCountedAt, NOW);
});

test('unchanged counted value keeps its original stockCountedAt', () => {
  const v = collectedVariant(COUNTED, '5', '2');
  assert.equal(v.stock, 5);
  assert.equal(v.needsStockCount, false);
  assert.equal(v.stockCountedAt, COUNTED_AT);
  const { variants, errors } = serverCheck(v);
  assert.deepEqual(errors, []);
  assert.equal(variants[0].stockCountedAt, COUNTED_AT);
});

test('unchanged counted numeric-string stock keeps its original stockCountedAt', () => {
  const legacyCounted = { ...COUNTED, stock: '5' };
  const result = applyStockEdit(legacyCounted, '5', NOW);
  assert.deepEqual(result, {
    stock: 5,
    needsStockCount: false,
    stockCountedAt: COUNTED_AT
  });
});

test('a new valid counted value stamps the current time', () => {
  const v = collectedVariant(UNCOUNTED, '7', '');
  assert.equal(v.stock, 7);
  assert.equal(v.needsStockCount, false);
  assert.equal(v.stockCountedAt, NOW);
});

test('valid integer threshold passes through raw and is accepted by the server as a number', () => {
  assert.equal(rawCountValue('3'), '3');
  assert.equal(rawCountValue(''), null);
  assert.equal(rawCountValue('   '), null);
  const v = collectedVariant(UNCOUNTED, '4', '3');
  const { variants, errors } = serverCheck(v);
  assert.deepEqual(errors, []);
  assert.equal(variants[0].lowStockThreshold, 3);
});

test('color IDs that match Object.prototype keys are preserved and generated IDs avoid collisions', () => {
  const colors = [
    { id: 'constructor', name: 'Existing constructor' },
    { id: 'toString', name: 'Existing toString' },
    { id: '__proto__', name: 'Existing proto' },
    { name: 'constructor' },
    { name: 'toString' },
    { name: '__proto__' }
  ];
  resolveColorIds(colors);
  assert.deepEqual(colors.slice(0, 3).map((c) => c.id), ['constructor', 'toString', '__proto__']);
  assert.deepEqual(colors.slice(3).map((c) => c.id), ['constructor-2', 'to-string', 'proto']);
});

test('color lookup treats prototype-like IDs as ordinary own keys and missing IDs as missing', () => {
  const colors = [
    { id: 'constructor', name: 'Constructor color' },
    { id: 'toString', name: 'ToString color' },
    { id: '__proto__', name: 'Proto color' }
  ];
  const byId = colorMapById(colors);
  assert.equal(byId.constructor, colors[0]);
  assert.equal(byId.toString, colors[1]);
  assert.equal(byId.__proto__, colors[2]);
  assert.equal(byId.missing, undefined);
  assert.equal(Object.getPrototypeOf(byId), null);
});


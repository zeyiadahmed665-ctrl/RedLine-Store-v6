'use strict';
/* =========================================================
   tests/variant-normalize.test.js — اختبارات آلية لوحدة
   backend/variant-normalize.js (تشغيل: npm test)

   بتغطي قواعد المخزون في وضع الحفظ الصارم (strict) ووضع
   التشغيل المتسامح (non-strict):
   - الصفر المعدود قيمة سليمة ومختلفة عن «لسه متعدّش».
   - null / النص الفاضي = مخزون لسه متعدّش (null).
   - السالب والعشري وغير الرقمي مرفوضين بخطأ في strict
     لـ stock و lowStockThreshold على حد سواء.
   - التكرار (نفس اللون × المقاس) واليتيم (لون/مقاس مش
     موجود) مرفوضين بخطأ في strict.
   - non-strict بيفضل متسامح: مفيش أخطاء ومفيش استثناءات.
   ========================================================= */

const test = require('node:test');
const assert = require('node:assert/strict');

const { normalizeVariants } = require('../backend/variant-normalize');

const COLORS = [{ id: 'red' }, { id: 'navy' }, { id: 'black' }];
const SIZES = [32, 34, 36];
const STRICT = { strict: true };
const LENIENT = { strict: false };

function variant(overrides) {
  return Object.assign({
    colorId: 'red',
    size: 32,
    sku: 'RED-32',
    stock: 5,
    lowStockThreshold: 2,
    active: true,
    needsStockCount: false,
    stockCountedAt: '2026-12-01T10:00:00.000Z'
  }, overrides || {});
}

function run(rawVariants, options) {
  return normalizeVariants(rawVariants, COLORS, SIZES, options);
}

test('valid counted zero: stock 0 passes strict and stays 0 (not uncounted)', () => {
  const { variants, errors } = run([variant({ stock: 0 })], STRICT);
  assert.deepEqual(errors, []);
  assert.equal(variants.length, 1);
  assert.equal(variants[0].stock, 0);
  assert.equal(variants[0].needsStockCount, false);
  assert.equal(variants[0].stockCountedAt, '2026-12-01T10:00:00.000Z');
});

test('null stock means uncounted: normalized to null with needsStockCount true', () => {
  const { variants, errors } = run([variant({ stock: null, needsStockCount: undefined, stockCountedAt: null })], STRICT);
  assert.deepEqual(errors, []);
  assert.equal(variants.length, 1);
  assert.equal(variants[0].stock, null);
  assert.equal(variants[0].needsStockCount, true);
});

test('empty-string stock means uncounted: normalized to null with needsStockCount true', () => {
  const { variants, errors } = run([variant({ stock: '', needsStockCount: undefined, stockCountedAt: '' })], STRICT);
  assert.deepEqual(errors, []);
  assert.equal(variants.length, 1);
  assert.equal(variants[0].stock, null);
  assert.equal(variants[0].needsStockCount, true);
  assert.equal(variants[0].stockCountedAt, null);
});

test('numeric string stock "5" is accepted in strict mode and normalized to the number 5', () => {
  const { variants, errors } = run([variant({ stock: '5', lowStockThreshold: '3' })], STRICT);
  assert.deepEqual(errors, []);
  assert.equal(variants[0].stock, 5);
  assert.equal(variants[0].lowStockThreshold, 3);
});

test('negative stock is rejected in strict mode', () => {
  const { variants, errors } = run([variant({ stock: -1 })], STRICT);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /invalid stock value/);
});

test('decimal stock is rejected in strict mode (number and string forms)', () => {
  for (const bad of [5.5, '5.5']) {
    const { variants, errors } = run([variant({ stock: bad })], STRICT);
    assert.equal(variants.length, 0, 'stock=' + JSON.stringify(bad));
    assert.equal(errors.length, 1, 'stock=' + JSON.stringify(bad));
    assert.match(errors[0], /invalid stock value/);
  }
});

test('non-numeric stock is rejected in strict mode (text, boolean, object, NaN)', () => {
  for (const bad of ['abc', '0x10', '5e0', true, {}, NaN]) {
    const { variants, errors } = run([variant({ stock: bad })], STRICT);
    assert.equal(variants.length, 0, 'stock=' + String(bad));
    assert.equal(errors.length, 1, 'stock=' + String(bad));
    assert.match(errors[0], /invalid stock value/);
  }
});

test('negative lowStockThreshold is rejected in strict mode', () => {
  const { variants, errors } = run([variant({ lowStockThreshold: -2 })], STRICT);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /invalid low-stock threshold/);
});

test('decimal lowStockThreshold is rejected in strict mode (number and string forms)', () => {
  for (const bad of [2.5, '2.5']) {
    const { variants, errors } = run([variant({ lowStockThreshold: bad })], STRICT);
    assert.equal(variants.length, 0, 'lowStockThreshold=' + JSON.stringify(bad));
    assert.equal(errors.length, 1, 'lowStockThreshold=' + JSON.stringify(bad));
    assert.match(errors[0], /invalid low-stock threshold/);
  }
});

test('non-numeric lowStockThreshold is rejected in strict mode', () => {
  for (const bad of ['many', false, [], Infinity]) {
    const { variants, errors } = run([variant({ lowStockThreshold: bad })], STRICT);
    assert.equal(variants.length, 0, 'lowStockThreshold=' + String(bad));
    assert.equal(errors.length, 1, 'lowStockThreshold=' + String(bad));
    assert.match(errors[0], /invalid low-stock threshold/);
  }
});

test('empty lowStockThreshold stays valid (null) in strict mode', () => {
  const { variants, errors } = run([variant({ lowStockThreshold: '' })], STRICT);
  assert.deepEqual(errors, []);
  assert.equal(variants[0].lowStockThreshold, null);
});

test('duplicate color x size is rejected in strict mode', () => {
  const { variants, errors } = run([variant({}), variant({ sku: 'RED-32-B' })], STRICT);
  assert.equal(variants.length, 1);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /duplicates another variant/);
});

test('orphan variant with unknown colorId is rejected in strict mode', () => {
  const { variants, errors } = run([variant({ colorId: 'purple' })], STRICT);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /references a color that no longer exists/);
});

test('orphan variant with unknown size is rejected in strict mode', () => {
  const { variants, errors } = run([variant({ size: 40 })], STRICT);
  assert.equal(variants.length, 0);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /references a size that no longer exists/);
});

test('malformed variant sizes are rejected in strict mode without rounding or digit extraction', () => {
  for (const bad of [32.4, '32.4', '32abc', '0x20', '3.2e1', -32, '-32', '', null, true, {}]) {
    const { variants, errors } = run([variant({ size: bad })], STRICT);
    assert.equal(variants.length, 0, 'size=' + JSON.stringify(bad));
    assert.equal(errors.length, 1, 'size=' + JSON.stringify(bad));
    assert.match(errors[0], /invalid size/);
  }
});

test('numeric-string whole variant size is accepted in strict mode', () => {
  const { variants, errors } = run([variant({ size: '32' })], STRICT);
  assert.deepEqual(errors, []);
  assert.equal(variants.length, 1);
  assert.equal(variants[0].size, 32);
});

test('non-strict variant size uses sizeToken: decimal excluded, letter preserved', () => {
  /* الطبقة الجديدة وحّدت قاعدة المقاس: العشري مش بيتقرب
     لمقاس صالح، والحرفي بيعدّي كما هو بدل ما يبقى صفر */
  const decimal = run([variant({ size: 32.4 })], LENIENT);
  assert.deepEqual(decimal.errors, []);
  assert.equal(decimal.variants.length, 0);
  const letter = normalizeVariants([variant({ size: 'm' })], COLORS, ['M', 'L'], LENIENT);
  assert.deepEqual(letter.errors, []);
  assert.equal(letter.variants.length, 1);
  assert.equal(letter.variants[0].size, 'M');
});

test('a fully valid variant passes through strict mode intact', () => {
  const input = variant({});
  const { variants, errors } = run([input], STRICT);
  assert.deepEqual(errors, []);
  assert.equal(variants.length, 1);
  assert.deepEqual(variants[0], {
    colorId: 'red',
    size: 32,
    sku: 'RED-32',
    stock: 5,
    lowStockThreshold: 2,
    active: true,
    needsStockCount: false,
    stockCountedAt: '2026-12-01T10:00:00.000Z'
  });
});

test('non-strict mode stays lenient: invalid stock becomes null, no errors, no throw', () => {
  let result;
  assert.doesNotThrow(() => { result = run([variant({ stock: 'abc', lowStockThreshold: -3 })], LENIENT); });
  assert.deepEqual(result.errors, []);
  assert.equal(result.variants.length, 1);
  assert.equal(result.variants[0].stock, null);
  assert.equal(result.variants[0].lowStockThreshold, null);
});

test('non-strict mode keeps its legacy flooring of decimal stock', () => {
  const { variants, errors } = run([variant({ stock: 5.9 })], LENIENT);
  assert.deepEqual(errors, []);
  assert.equal(variants[0].stock, 5);
});

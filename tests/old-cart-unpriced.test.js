'use strict';
/* سلة قديمة بكمية لم تعد مسعّرة: تعليم وتحذير ومنع إرسال
   من الواجهة، دون حذف أو تعديل بيانات السلة صامتًا.
   رفض الخادم (c1-pricing / multi-variant) يفضل الحماية النهائية. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const quantity = require('../backend/quantity.js');
const i18n = require('../backend/i18n.js');

const ROOT = path.join(__dirname, '..');
const OFFERS = [{ qty: 1, price: 500 }, { qty: 2, price: 900 }, { qty: 3, price: 1200 }];
const offersOf = () => OFFERS;
const oldLine = { slug: 'p', color: 'black', colorName: 'أسود', size: 40, qty: 4 };
const goodLine = { slug: 'p', color: 'white', colorName: 'أبيض', size: 42, qty: 2 };

test('old cart unpriced qty is flagged, line preserved as-is', () => {
  const cart = [oldLine];
  const issues = quantity.cartIssues(cart, offersOf);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].qty, 4);
  assert.equal(issues[0].color, 'black');
  assert.equal(issues[0].size, 40);
  assert.equal(issues[0].reason, 'unpriced-quantity');
  // لا حذف ولا تعديل لبيانات السلة
  assert.deepEqual(cart, [oldLine]);
  assert.equal(quantity.isPricedQty(OFFERS, 4), false);
  assert.equal(quantity.isPricedQty(OFFERS, 2), true);
  assert.equal(quantity.isPricedQty([], 1), false);
});

test('mixed priced + unpriced cart flags only the unpriced line', () => {
  const issues = quantity.cartIssues([goodLine, oldLine], offersOf);
  assert.equal(issues.length, 1);
  assert.equal(issues[0].color, 'black');
  assert.equal(quantity.cartIssues([goodLine], offersOf).length, 0);
  assert.equal(quantity.cartIssues([], offersOf).length, 0);
});

test('editing qty down to a priced offer clears the issue', () => {
  // نفس خطوة زر «−» في درج السلة: 4 ترجع لأكبر كمية مسعّرة
  const next = quantity.stepCellQty(OFFERS, null, oldLine.qty, -1);
  assert.equal(next, 3);
  const fixed = [{ ...oldLine, qty: next }];
  assert.equal(quantity.cartIssues(fixed, offersOf).length, 0);
});

test('manual delete of the unpriced line clears the issue', () => {
  const cart = [goodLine, oldLine];
  const after = cart.filter((_, i) => i !== 1); // changeLine 'del'
  assert.deepEqual(after, [goodLine]);
  assert.equal(quantity.cartIssues(after, offersOf).length, 0);
});

test('no misleading zero price: drawer and summary warn instead (source-level)', () => {
  const drawer = fs.readFileSync(path.join(ROOT, 'app/components/CartDrawer.js'), 'utf8');
  assert.match(drawer, /isPricedLine/);
  assert.match(drawer, /cart\.unpricedLine/);
  assert.match(drawer, /cart\.totalIncomplete/);
  // سعر السطر لا يُعرض إلا للمسعّر
  assert.match(drawer, /priced\s*\n?\s*\? <div className="cart-line-price">/);
  const form = fs.readFileSync(path.join(ROOT, 'app/components/OrderForm.js'), 'utf8');
  assert.match(form, /cart\.unpricedLine/);
  assert.match(form, /cart\.totalIncomplete/);
  assert.match(form, /unpricedLines/);
});

test('checkout blocked before fetch naming color/size/qty (source-level)', () => {
  const form = fs.readFileSync(path.join(ROOT, 'app/components/OrderForm.js'), 'utf8');
  const blockAt = form.indexOf('curUnpriced');
  const fetchAt = form.indexOf('fetch(ordersUrl');
  assert.ok(blockAt > -1 && fetchAt > -1 && blockAt < fetchAt,
    'unpriced block must run before any fetch');
  assert.match(form, /order\.errUnpricedCartLine/);
  assert.match(form, /qty: l\.qty/);
  const provider = fs.readFileSync(path.join(ROOT, 'app/components/StoreProvider.js'), 'utf8');
  assert.match(provider, /cartIssuesList/);
  assert.match(provider, /isPricedLine/);
  // تحميل السلة لم يتغير: لا حذف/تعديل صامت عند التحميل
  assert.match(provider, /arr\.filter\(\(l\) => l && l\.slug && Number\(l\.qty\) > 0 && productBySlug\(l\.slug\)\)/);
});

test('i18n keys exist in both languages with qty placeholder', () => {
  for (const lang of ['ar', 'en']) {
    const dict = i18n.DICT[lang];
    assert.ok(dict, 'dict ' + lang);
    assert.match(dict['cart.unpricedLine'], /\{qty\}/);
    assert.ok(dict['cart.totalIncomplete']);
    assert.match(dict['order.errUnpricedCartLine'], /\{color\}/);
    assert.match(dict['order.errUnpricedCartLine'], /\{size\}/);
    assert.match(dict['order.errUnpricedCartLine'], /\{qty\}/);
  }
});

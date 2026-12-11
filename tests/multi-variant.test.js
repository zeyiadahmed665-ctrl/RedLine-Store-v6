'use strict';
/* Multi-Variant Selection — محوّل الذاكرة فقط محليًا.
   التسعير Per-line مع دمج المتطابق قبل التسعير، حد 20 تركيبة،
   حالات مخزون مميزة، وتفاصيل التركيبة الفاشلة. */

process.env.MONGODB_URI = 'memory://multi-variant-test';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const quantity = require('../backend/quantity');
const { publicStockOf } = require('../backend/store');
const db = require('../backend/db');
const orderHandler = require('../backend/order');

const ROOT = path.join(__dirname, '..');
const OFFERS = [
  { qty: 1, price: 650 }, { qty: 2, price: 1200 }, { qty: 3, price: 1750 }
];

test('cell stepping: 0 then offer quantities bounded by cell stock', () => {
  assert.equal(quantity.stepCellQty(OFFERS, 9, 0, 1), 1);
  assert.equal(quantity.stepCellQty(OFFERS, 9, 1, 1), 2);
  assert.equal(quantity.stepCellQty(OFFERS, 9, 3, 1), 3);
  assert.equal(quantity.stepCellQty(OFFERS, 9, 1, -1), 0);
  assert.equal(quantity.stepCellQty(OFFERS, 2, 2, 1), 2, 'stock bound');
  assert.equal(quantity.stepCellQty(OFFERS, 0, 0, 1), 0, 'out of stock');
  assert.equal(quantity.stepCellQty(OFFERS, null, 0, 1), 1, 'uncounted unbounded');
});

test('merge identical + canonical ordering are stable', () => {
  const merged = quantity.mergeIdenticalLines([
    { slug: 'p', color: 'black', size: 40, qty: 1 },
    { slug: 'p', color: 'white', size: 40, qty: 1 },
    { slug: 'p', color: 'black', size: 40, qty: 1 }
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].qty, 2);
  const rank = (l) => [l.slug, l.color === 'black' ? 0 : 1, String(l.size)];
  const a = quantity.canonicalLines(merged, rank);
  const b = quantity.canonicalLines(merged.slice().reverse(), rank);
  assert.deepEqual(a, b, 'same combinations any input order = same canonical order');
});

test('cart merge check: stock bound + priced quantity only', () => {
  assert.deepEqual(quantity.cartMergeCheck(2, 1, OFFERS, 9), { ok: true, next: 3, reason: null });
  assert.equal(quantity.cartMergeCheck(2, 2, OFFERS, 9).reason, 'unpriced', '4 has no offer');
  assert.equal(quantity.cartMergeCheck(2, 1, OFFERS, 2).reason, 'stock', 'merge exceeds available');
  assert.equal(quantity.cartMergeCheck(0, 3, OFFERS, null).ok, true, 'uncounted passes');
});

test('publicStockOf distinguishes in/out/uncounted/inactive; missing = absent', () => {
  const out = publicStockOf({
    variants: [
      { colorId: 'black', size: 40, sku: 'S1', stock: 3, active: true, needsStockCount: false },
      { colorId: 'black', size: 42, sku: 'S2', stock: 0, active: true, needsStockCount: false },
      { colorId: 'white', size: 40, sku: 'S3', stock: null, active: true, needsStockCount: true },
      { colorId: 'white', size: 42, sku: 'S4', stock: 5, active: false, needsStockCount: false }
    ]
  });
  assert.deepEqual(out.map((v) => v.state), ['in', 'out', 'uncounted', 'inactive']);
  assert.ok(!out.some((v) => v.colorId === 'red'), 'missing combination simply absent');
  assert.ok(!JSON.stringify(out).includes('S1'), 'no SKU leaks');
});

/* ── تكامل الطلبات ── */
function mockReq(body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
  req.method = 'POST'; req.url = '/api/order'; req.query = {};
  req.headers = { 'content-type': 'application/json' };
  return req;
}
function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(c) { if (c && !Buffer.isBuffer(c)) this.body += c; }
  };
}
async function reset() {
  const d = await db.getDb();
  const S = d._state;
  S.products = []; S.variants = []; S.categories = []; S.clothingTypes = [];
  S.orders = []; S.dedupe = {}; S.counters = {}; S.customers = {};
  S.settings = null; S.settingsVersion = 0; S.catalogVersion = 0;
  S.media = []; S.audit = [];
  if (S.catalogMeta) S.catalogMeta = null;
  return d;
}
const V = (colorId, size, stock) => ({
  colorId, size, sku: 'T-' + colorId + '-' + size, stock,
  lowStockThreshold: 1, active: true, needsStockCount: stock === null,
  stockCountedAt: stock === null ? null : '2026-12-10T10:00:00.000Z'
});
function fixture() {
  return {
    slug: 'test-multi', title: 'TEST Multi', price: 650, offers: OFFERS,
    sizes: [40, 42, 'L'],
    colors: [
      { id: 'black', name: 'أسود', hex: '#151515' },
      { id: 'white', name: 'أبيض', hex: '#f2f0ea' }
    ],
    variants: [
      V('black', 40, 5), V('black', 42, 5), V('black', 'L', 5),
      V('white', 40, 5), V('white', 42, 1)
      /* white/L غائبة عمدًا: تركيبة غير موجودة */
    ],
    images: [], active: true
  };
}
let phoneSeq = 0;
async function place(items, overrides) {
  phoneSeq += 1;
  const res = mockRes();
  await orderHandler(mockReq({
    name: 'عميل تجريبي', phone: '010' + String(40000000 + phoneSeq),
    governorate: 'cairo', governorateLabel: 'القاهرة',
    address: '12 شارع التحرير، وسط البلد', notes: 'TEST',
    items, lang: 'ar', ...(overrides || {})
  }), res);
  return JSON.parse(res.body);
}
const it = (colorId, size, qty) => ({ slug: 'test-multi', colorId, size, qty });

test('multi-combination order: per-line pricing, each stock deducted', async () => {
  const d = await reset();
  await d.writeProducts([fixture()]);
  const r = await place([it('black', 40, 2), it('white', 40, 1), it('black', 'L', 3)]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const o = d._state.orders[0];
  assert.equal(o.items.length, 3);
  assert.equal(o.total, 1200 + 650 + 1750, 'per-line offer prices summed');
  assert.equal((await d.findVariant('test-multi', 'black', 40)).stock, 3);
  assert.equal((await d.findVariant('test-multi', 'white', 40)).stock, 4);
  assert.equal((await d.findVariant('test-multi', 'black', 'L')).stock, 2);
});

test('split penalty documented: 1+1 different colors priced per line', async () => {
  const d = await reset();
  await d.writeProducts([fixture()]);
  const r = await place([it('black', 40, 1), it('white', 40, 1)]);
  assert.equal(r.ok, true);
  assert.equal(d._state.orders[0].total, 1300, 'per-line: not the qty-2 tier');
});

test('identical lines merge before pricing: 1+1 same combination = qty2 tier', async () => {
  const d = await reset();
  await d.writeProducts([fixture()]);
  const r = await place([it('black', 40, 1), it('black', 40, 1)]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const o = d._state.orders[0];
  assert.equal(o.items.length, 1, 'merged into one line');
  assert.equal(o.items[0].qty, 2);
  assert.equal(o.total, 1200, 'qty-2 tier, not 650+650');
  assert.equal((await d.findVariant('test-multi', 'black', 40)).stock, 3);
});

test('merged identity: same purchase split differently dedupes within window', async () => {
  const d = await reset();
  await d.writeProducts([fixture()]);
  const phone = '01049999999';
  const a = await place([it('black', 40, 2)], { phone });
  const b = await place([it('black', 40, 1), it('black', 40, 1)], { phone });
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(b.duplicate, true, 'merged itemsKey identical');
  assert.equal(b.id, a.id);
  assert.equal(d._state.orders.length, 1);
});

test('shortage in one combination compensates others and names the combination', async () => {
  const d = await reset();
  await d.writeProducts([fixture()]);
  const r = await place([it('black', 40, 2), it('white', 42, 2)]); // white42 stock=1
  assert.equal(r.ok, false);
  assert.equal(r.error, 'stock');
  assert.deepEqual(r.failedLine,
    { slug: 'test-multi', colorId: 'white', size: 42, reason: 'insufficient' });
  assert.equal(d._state.orders.length, 0, 'no partial order');
  assert.equal((await d.findVariant('test-multi', 'black', 40)).stock, 5, 'compensated');
  assert.equal((await d.findVariant('test-multi', 'white', 42)).stock, 1);
});

test('missing combination rejected with failedLine detail', async () => {
  const d = await reset();
  await d.writeProducts([fixture()]);
  const r = await place([it('white', 'L', 1)]);
  assert.equal(r.ok, false);
  assert.equal(r.failedLine.reason, 'missing-combination');
  assert.equal(d._state.orders.length, 0);
});

test('20 distinct combinations accepted; 21 rejected whole with detail', async () => {
  const d = await reset();
  const sizes = Array.from({ length: 21 }, (_, i) => 30 + i);
  await d.writeProducts([{
    slug: 'test-many', title: 'TEST Many', price: 650, offers: OFFERS,
    sizes, colors: [{ id: 'black', name: 'أسود', hex: '#151515' }],
    variants: sizes.map((s) => V('black', s, 5)),
    images: [], active: true
  }]);
  const mk = (n) => sizes.slice(0, n).map((s) =>
    ({ slug: 'test-many', colorId: 'black', size: s, qty: 1 }));
  const ok = await place(mk(20));
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(d._state.orders[0].items.length, 20);
  const over = await place(mk(21));
  assert.equal(over.ok, false);
  assert.equal(over.detail.reason, 'too-many-combinations');
  assert.equal(d._state.orders.length, 1, 'rejected whole, nothing added');
});

test('concurrent orders on one combination: exactly one wins', async () => {
  const d = await reset();
  await d.writeProducts([fixture()]);
  const [a, b] = await Promise.all([
    place([it('white', 42, 1), it('black', 40, 1)]),
    place([it('white', 42, 1), it('black', 42, 1)])
  ]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  const loser = [a, b].find((r) => !r.ok);
  assert.equal(loser.error, 'stock');
  assert.equal(loser.failedLine.colorId, 'white');
  assert.equal((await d.findVariant('test-multi', 'white', 42)).stock, 0);
  assert.equal(d._state.orders.length, 1);
});

test('legacy product without colors/variants remains sellable uncounted', async () => {
  const d = await reset();
  await d.writeProducts([{
    slug: 'test-legacy', title: 'TEST Legacy', price: 650, offers: OFFERS,
    sizes: [40], colors: [], variants: [], images: [], active: true
  }]);
  const r = await place([{ slug: 'test-legacy', colorId: '', size: 40, qty: 2 }]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(d._state.orders[0].total, 1200);
});

test('old order shape still transitions status (returned restocks)', async () => {
  const d = await reset();
  await d.writeProducts([fixture()]);
  const r = await place([it('black', 40, 2), it('white', 40, 1)]);
  assert.equal(r.ok, true);
  const upd = await d.updateOrderStatus(r.id, 'returned');
  assert.equal(upd.ok, true, JSON.stringify(upd));
  assert.equal((await d.findVariant('test-multi', 'black', 40)).stock, 5);
  assert.equal((await d.findVariant('test-multi', 'white', 40)).stock, 5);
});

test('UI wiring: all colors always open (no accordion), pending preserved, canonical lines, failed combo', () => {
  const controls = fs.readFileSync(path.join(ROOT, 'app/components/ProductControls.js'), 'utf8');
  assert.match(controls, /MultiVariantBlock/);
  assert.match(controls, /multi-color-head/, 'color sections always rendered open');
  assert.match(controls, /multi-cells/, 'sizes rendered directly under each color');
  assert.doesNotMatch(controls, /multi-acc|openColor|aria-expanded/,
    'no accordion state or open/close arrows');
  assert.match(controls, /stepPending/);
  assert.match(controls, /cellMissing/);
  assert.match(controls, /cellUncounted/);
  assert.match(controls, /is-failed/);
  const provider = fs.readFileSync(path.join(ROOT, 'app/components/StoreProvider.js'), 'utf8');
  assert.match(provider, /resolveCartPending\(cart, pendingNow/,
    'pending selections validated against cart merge, never silently lost');
  assert.match(provider, /canonicalLines/);
  assert.match(provider, /cartMergeCheck/);
  assert.match(provider, /stepCellQty/, 'cart steps between priced quantities');
  const form = fs.readFileSync(path.join(ROOT, 'app/components/OrderForm.js'), 'utf8');
  assert.match(form, /errStockCombo/);
  assert.match(form, /errTooMany/);
  assert.match(form, /setFailedCombo/);
  const page = fs.readFileSync(path.join(ROOT, 'app/product/[slug]/page.js'), 'utf8');
  assert.match(page, /<MultiVariantBlock \/>/);
});

/* ── إصلاحا ما قبل Preview: دمج cart+pending ورسائل invalid ── */
const { DICT } = require('../backend/i18n');
/* نفس منطق تحقق StoreProvider: حالة مخزون + cartMergeCheck */
function validateMerged(available, state) {
  return ({ cartQty, pendingQty }) => {
    if (state === 'missing' || state === 'inactive') {
      return { ok: false, reason: 'missing-combination' };
    }
    const check = quantity.cartMergeCheck(cartQty, pendingQty, OFFERS, available);
    if (check.ok) return check;
    return { ok: false, reason: check.reason === 'stock' ? 'insufficient' : 'unpriced-quantity' };
  };
}
const priceOf = (qty) => {
  const hit = OFFERS.find((o) => o.qty === qty);
  return hit ? hit.price : 0;
};
const cartLine = (color, size, qty) =>
  ({ slug: 'test-multi', title: 'TEST Multi', color, colorName: color, size, qty });

test('cart+pending merge to priced tier: accepted, canonical, priced', () => {
  const cart = [cartLine('black', 40, 1)];
  const pending = [cartLine('black', 40, 1), cartLine('white', 40, 1)];
  const r = quantity.resolveCartPending(cart, pending, validateMerged(5, 'in'));
  assert.equal(r.conflicts.length, 0);
  assert.equal(r.acceptedPending.length, 2);
  const merged = r.lines.find((l) => l.color === 'black');
  assert.equal(merged.qty, 2);
  assert.equal(priceOf(merged.qty), 1200, 'merged qty priced at tier, never zero');
  assert.equal(cart[0].qty, 1, 'cart input untouched');
  const rank = (l) => [l.slug, l.color === 'black' ? 0 : 1, String(l.size)];
  assert.deepEqual(
    quantity.canonicalLines(r.lines, rank),
    quantity.canonicalLines(r.lines.slice().reverse(), rank),
    'canonical ordering/fingerprint basis unchanged');
});

test('cart+pending merge to unpriced qty: excluded, cart intact, no zero price', () => {
  const cart = [cartLine('black', 40, 2)];
  const pending = [cartLine('black', 40, 2)]; // merged 4: no offer
  const r = quantity.resolveCartPending(cart, pending, validateMerged(9, 'in'));
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].reason, 'unpriced-quantity');
  assert.equal(r.conflicts[0].mergedQty, 4);
  assert.deepEqual(r.lines, cart, 'valid cart line alone proceeds');
  assert.ok(r.lines.every((l) => priceOf(l.qty) > 0), 'no zero-price line in summary');
  assert.equal(cart[0].qty, 2, 'cart data preserved');
});

test('cart+pending merge exceeding stock: excluded as insufficient', () => {
  const cart = [cartLine('white', 42, 1)];
  const pending = [cartLine('white', 42, 1)]; // merged 2 > stock 1, priced tier
  const r = quantity.resolveCartPending(cart, pending, validateMerged(1, 'in'));
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].reason, 'insufficient');
  assert.deepEqual(r.lines, cart);
});

test('valid cart + invalid pending: cart path proceeds, pending named', () => {
  const cart = [cartLine('black', 40, 1)];
  const pending = [cartLine('white', 'L', 1)]; // missing combination
  const r = quantity.resolveCartPending(cart, pending, validateMerged(null, 'missing'));
  assert.equal(r.lines.length, 1, 'valid cart order not blocked');
  assert.equal(r.conflicts[0].color, 'white');
  assert.equal(r.conflicts[0].size, 'L');
  assert.equal(r.conflicts[0].reason, 'missing-combination');
});

test('invalid messages name color/size/reason in both languages', () => {
  for (const lang of ['ar', 'en']) {
    for (const key of ['order.errMissingCombo', 'order.errUnpricedCombo',
      'order.pendingExcluded', 'order.reasonStock', 'order.reasonUnpriced',
      'order.reasonMissing']) {
      assert.ok(DICT[lang][key], lang + ' ' + key);
    }
    assert.match(DICT[lang]['order.errMissingCombo'], /\{color\}.*\{size\}/);
    assert.match(DICT[lang]['order.errUnpricedCombo'], /\{color\}.*\{size\}/);
    assert.match(DICT[lang]['order.pendingExcluded'], /\{color\}.*\{size\}.*\{reason\}/);
  }
  const form = fs.readFileSync(path.join(ROOT, 'app/components/OrderForm.js'), 'utf8');
  assert.match(form, /errMissingCombo/);
  assert.match(form, /errUnpricedCombo/);
  assert.match(form, /pendingExcluded/);
  assert.match(form, /clearPendingFor/, 'excluded pending preserved after success');
  assert.match(form, /checkoutLines/);
});

test('server unpriced quantity names combination in failedLine', async () => {
  const d = await reset();
  await d.writeProducts([fixture()]);
  const r = await place([it('black', 40, 4)]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.failedLine,
    { slug: 'test-multi', colorId: 'black', size: 40, reason: 'unpriced-quantity' });
  assert.equal(d._state.orders.length, 0);
});

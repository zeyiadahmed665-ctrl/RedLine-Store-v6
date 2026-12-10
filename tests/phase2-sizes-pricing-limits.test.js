'use strict';
/* Phase 2: size parsing, default pricing, order line limit.
   In-memory only — no real MongoDB. */
process.env.MONGODB_URI = 'memory://phase2-test';
process.env.MONGODB_DB = 'redline-test';
process.env.ADMIN_PASSWORD = 'phase2-test-password';
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');

const { parseSizes, normalizeFallback } = require('../backend/store');
const { sizeToken } = require('../backend/variant-normalize');
const order = require('../backend/order');
const admin = require('../backend/admin');
const auth = require('../backend/admin-auth');
const db = require('../backend/db');

/* ---------- 1) Size parsing ---------- */

test('sizes: numeric 100/132/single-digit parse without truncation', () => {
  assert.deepEqual(parseSizes('132,100,8,9,32'), [132, 100, 8, 9, 32]);
  assert.deepEqual(parseSizes([132, '100', 8]), [132, 100, 8]);
  assert.equal(sizeToken(132), 132);
  assert.equal(sizeToken('100'), 100);
  assert.equal(sizeToken(8), 8);
  assert.equal(sizeToken(1000), null);
});

test('sizes: letter sizes and mixed lists', () => {
  assert.deepEqual(parseSizes('S,m,L,XL,2XL,3xl'), ['S', 'M', 'L', 'XL', '2XL', '3XL']);
  assert.deepEqual(parseSizes('32,M,132,XL'), [32, 'M', 132, 'XL']);
});

test('sizes: ranges anchored, Arabic digits, garbage never becomes a size', () => {
  assert.deepEqual(parseSizes('32-44'), [32, 34, 36, 38, 40, 42, 44]);
  assert.deepEqual(parseSizes('8-12'), [8, 10, 12]); // مدى زوجي بخطوة 2 كالسابق
  assert.deepEqual(parseSizes('١٣٢,٨'), [132, 8]);
  assert.deepEqual(parseSizes('32abc'), []);
  assert.deepEqual(parseSizes('XXL'), []);
  assert.deepEqual(parseSizes(''), []);
  assert.deepEqual(parseSizes([]), []);
  assert.deepEqual(parseSizes('32abc,M'), ['M']);
});

function reactParseSizes() {
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'app/rl-ops-7k2x9/react/lib/variantUtils.js'), 'utf8');
  const body = src.replace(/^export /gm, '');
  return new Function(body + '\nreturn { parseSizes, sizeToken };')();
}

test('sizes: React editor parser matches server rules', () => {
  const vu = reactParseSizes();
  assert.deepEqual(vu.parseSizes('132,100,8,S,M,XL,2XL'), [132, 100, 8, 'S', 'M', 'XL', '2XL']);
  assert.deepEqual(vu.parseSizes('32abc,XXL'), []);
  assert.deepEqual(vu.parseSizes('١٣٢'), [132]);
  assert.equal(vu.sizeToken(132), 132);
});

test('sizes: legacy editor parser matches server rules', () => {
  const { renderPanel } = require('../backend/admin-render');
  const html = renderPanel({ products: [], heroProductSlugs: [], storeName: 'T', storageMode: 'mongodb', ordersDb: true });
  const script = html.slice(html.indexOf('<script>') + 8, html.indexOf('</script>'));
  const start = script.indexOf('function parseSizes');
  const end = script.indexOf('/* ---------- product variants', start);
  assert.ok(start !== -1 && end !== -1);
  const legacy = new Function(script.slice(start, end) + '\nreturn parseSizes;')();
  assert.deepEqual(legacy('132,100,8,S,M,XL,2XL'), [132, 100, 8, 'S', 'M', 'XL', '2XL']);
  assert.deepEqual(legacy('32abc,XXL'), []);
  assert.deepEqual(legacy('١٣٢'), [132]);
});

test('sizes: empty/invalid product sizes are not replaced with 32-44', () => {
  const base = { title: 'x', slug: 'x', price: 100, colors: [{ id: 'black', name: 'أسود' }] };
  assert.deepEqual(normalizeFallback([{ ...base, sizes: [] }])[0].sizes, []);
  assert.deepEqual(normalizeFallback([{ ...base }])[0].sizes, []);
  assert.deepEqual(normalizeFallback([{ ...base, sizes: ['XXL'] }])[0].sizes, []);
});

test('sizes: letter-size product shows no numeric size chart; numeric keeps matching rows', () => {
  const base = { title: 'x', slug: 'x', price: 100, colors: [{ id: 'black', name: 'أسود' }] };
  assert.deepEqual(normalizeFallback([{ ...base, sizes: ['M', 'L', 'XL'] }])[0].sizeChart, []);
  const numeric = normalizeFallback([{ ...base, sizes: [32, 34] }])[0];
  assert.deepEqual(numeric.sizeChart.map((r) => r.size), [32, 34]);
  const mixed = normalizeFallback([{ ...base, sizes: [32, 'M'] }])[0];
  assert.deepEqual(mixed.sizeChart.map((r) => r.size), [32]);
});

/* ---------- admin save validation ---------- */

function mockReq(action, body, cookie) {
  const req = body ? Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]) : Readable.from([]);
  req.method = body ? 'POST' : 'GET';
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=' + action;
  req.query = { gate: 'rl-ops-7k2x9', action };
  req.headers = { 'content-type': 'application/json', cookie };
  return req;
}
function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(chunk) { if (chunk) this.body += chunk; }
  };
}
const cookie = () => auth.makeCookie().split(';')[0];

async function saveProduct(product) {
  const stateRes = mockRes();
  await admin(mockReq('state', null, cookie()), stateRes);
  const state = JSON.parse(stateRes.body);
  const res = mockRes();
  await admin(mockReq('save', {
    products: [product],
    heroProductSlugs: state.heroProductSlugs,
    catalogVersion: state.catalogVersion,
    settingsVersion: state.settingsVersion
  }, cookie()), res);
  return { status: res.statusCode, data: JSON.parse(res.body) };
}

const ADMIN_PRODUCT = {
  slug: 'phase2-item', title: 'منتج مرحلة ثانية', price: 1000,
  offers: [{ qty: 1, price: 1000 }],
  sizes: [100, 132, 'M', 'XL'],
  colors: [{ id: 'black', name: 'أسود', hex: '#111111' }],
  variants: [],
  images: ['https://example.test/img/p.jpg'],
  active: true
};

test('admin save: sizes 100/132 and letter sizes preserved; non-650 price preserved', async () => {
  const d = await db.getDb();
  await d.writeProducts([{ ...ADMIN_PRODUCT, title: 'قديم' }]);
  const save = await saveProduct(ADMIN_PRODUCT);
  assert.equal(save.status, 200, JSON.stringify(save.data));
  const stateRes = mockRes();
  await admin(mockReq('state', null, cookie()), stateRes);
  const saved = JSON.parse(stateRes.body).products.find((p) => p.slug === 'phase2-item');
  assert.deepEqual(saved.sizes, [100, 132, 'M', 'XL']);
  assert.equal(saved.price, 1000);
  assert.deepEqual(saved.offers, [{ qty: 1, price: 1000 }]);
});

test('admin save: empty sizes rejected explicitly, nothing saved', async () => {
  const save = await saveProduct({ ...ADMIN_PRODUCT, sizes: [] });
  assert.notEqual(save.status, 200);
  assert.match(JSON.stringify(save.data), /at least one valid size/);
});

test('admin save: invalid size rejected explicitly', async () => {
  const save = await saveProduct({ ...ADMIN_PRODUCT, sizes: [32, 'XXL'] });
  assert.notEqual(save.status, 200);
  assert.match(JSON.stringify(save.data), /invalid size/);
});

test('admin save: missing price rejected explicitly, no default 650', async () => {
  const save = await saveProduct({ ...ADMIN_PRODUCT, price: 0, offers: [] });
  assert.notEqual(save.status, 200);
  assert.match(JSON.stringify(save.data), /explicit price is required/);
});

/* ---------- 2) Default pricing ---------- */

test('pricing: non-650 product keeps its price, no default offers injected', () => {
  const p = normalizeFallback([{
    title: 'x', slug: 'x', price: 1000, sizes: [32],
    colors: [{ id: 'black', name: 'أسود' }]
  }])[0];
  assert.equal(p.price, 1000);
  assert.deepEqual(p.offers, [{ qty: 1, price: 1000 }]);
  assert.equal(order.linePrice(p, 1), 1000);
  assert.equal(order.linePrice(p, 2), 0);
  assert.equal(order.linePrice(p, 3), 0);
});

test('pricing: explicit offers preserved exactly', () => {
  const p = normalizeFallback([{
    title: 'x', slug: 'x', price: 1000, sizes: [32],
    offers: [{ qty: 1, price: 1000 }, { qty: 2, price: 1800 }],
    colors: [{ id: 'black', name: 'أسود' }]
  }])[0];
  assert.deepEqual(p.offers, [{ qty: 1, price: 1000 }, { qty: 2, price: 1800 }]);
  assert.equal(order.linePrice(p, 2), 1800);
  assert.equal(order.linePrice(p, 3), 0);
});

test('pricing: product with no price at all is not repriced to 650', () => {
  const out = normalizeFallback([{
    title: 'x', slug: 'x', sizes: [32],
    colors: [{ id: 'black', name: 'أسود' }]
  }]);
  assert.deepEqual(out, []);
});

/* ---------- 3) Order line limit ---------- */

const bundled = normalizeFallback(require('../data/products.json'))[0];
let phoneSeq = 0;
function orderPayload(itemCount) {
  phoneSeq++;
  /* تركيبات مختلفة: السطور المتطابقة بتندمج قبل التسعير دلوقتي */
  const combos = [];
  for (const c of bundled.colors) for (const size of bundled.sizes) {
    combos.push({ slug: bundled.slug, colorId: c.id, color: c.name, size, qty: 1 });
  }
  return {
    name: 'Test User',
    phone: '01012' + String(400000 + phoneSeq),
    governorate: 'cairo', address: 'Test address 123',
    items: combos.slice(0, itemCount)
  };
}
function callOrder(body) {
  return new Promise((resolve) => {
    const req = new EventEmitter();
    req.method = 'POST';
    req.headers = { 'content-type': 'application/json' };
    req.destroy = () => {};
    const res = {
      statusCode: 0, headers: {},
      setHeader(k, v) { this.headers[k] = v; },
      end(txt) { resolve({ status: this.statusCode, json: JSON.parse(txt) }); }
    };
    order(req, res);
    setImmediate(() => { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end'); });
  });
}

test('order limit: exactly 20 items accepted with full total', async () => {
  const d0 = await db.getDb();
  await d0.writeProducts([{
    slug: bundled.slug, title: bundled.title, price: 650,
    offers: bundled.offers, sizes: bundled.sizes, colors: bundled.colors,
    variants: [], images: bundled.images, active: true
  }]);
  const r = await callOrder(orderPayload(20));
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  const d = await db.getDb();
  const [o] = await d.recentOrders(1);
  assert.equal(o.orderId, r.json.id);
  assert.equal(o.items.length, 20);
  assert.equal(o.total, 20 * 650);
});

test('order limit: 21 items rejected whole, no order created', async () => {
  const d = await db.getDb();
  const before = (await d.recentOrders(1000)).length;
  const r = await callOrder(orderPayload(21));
  assert.equal(r.json.ok, false); assert.equal(r.json.error, 'invalid'); assert.equal(r.json.detail.reason, 'too-many-combinations');
  assert.equal((await d.recentOrders(1000)).length, before);
});

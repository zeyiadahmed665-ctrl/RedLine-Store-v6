'use strict';
/* =========================================================
   tests/order-seq-resilience.test.js — مرونة تخصيص رقم الطلب

   بيغطي إصلاحين:
   1) mongo-db.incCounterWithRetry: إعادة محاولة زيادة عدّاد
      اليوم عند خطأ المفتاح المكرر 11000 (تعارض إنشاء مستند
      العدّاد لأول مرة) — بمجموعة وهمية (fake collection)،
      من غير أي اتصال بـ MongoDB حقيقي. ده بيثبت منطق إعادة
      المحاولة بس، مش سلوك Atlas نفسه.
   2) backend/order.js: لو تخصيص الرقم التسلسلي رمى خطأ،
      الـ handler لازم يرد ردًا متحكَّمًا فيه
      { ok:false, error:'busy' } بدل ما الاستثناء يهرب
      (500 HTML من طبقة الـ shim) — على قاعدة الذاكرة مع
      حقن خطأ في nextOrderSeq.
   ========================================================= */

process.env.MONGODB_URI = 'memory://order-seq-resilience-test';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = path.join(__dirname, '..');
const orderHandler = require(path.join(ROOT, 'backend/order'));
const dbModule = require(path.join(ROOT, 'backend/db'));
const { loadProducts } = require(path.join(ROOT, 'backend/store'));
const { incCounterWithRetry } = require(path.join(ROOT, 'backend/mongo-db'));

/* ── مجموعة عدّادات وهمية بتنفّذ سيناريو مكالمات مكتوب ── */
function fakeCounters(script) {
  let calls = 0;
  return {
    calls: () => calls,
    async findOneAndUpdate() {
      const step = script[Math.min(calls, script.length - 1)];
      calls++;
      if (step && step.code) {
        const e = new Error(step.message || 'E11000 duplicate key error');
        e.code = step.code;
        throw e;
      }
      return step.ret;
    }
  };
}

test('incCounterWithRetry: نجاح من أول محاولة بيرجع الرقم كما هو', async () => {
  const c = fakeCounters([{ ret: { seq: 4 } }]);
  assert.equal(await incCounterWithRetry(c, '251210'), 4);
  assert.equal(c.calls(), 1);
});

test('incCounterWithRetry: تعارض إنشاء العدّاد (11000) بيُعاد لحد النجاح', async () => {
  const c = fakeCounters([{ code: 11000 }, { code: 11000 }, { ret: { seq: 2 } }]);
  assert.equal(await incCounterWithRetry(c, '251210'), 2);
  assert.equal(c.calls(), 3);
});

test('incCounterWithRetry: أي خطأ غير 11000 بيترمي فورًا من غير إعادة', async () => {
  const c = fakeCounters([{ code: 12345, message: 'some other failure' }, { ret: { seq: 9 } }]);
  await assert.rejects(() => incCounterWithRetry(c, '251210'), (e) => e.code === 12345);
  assert.equal(c.calls(), 1);
});

test('incCounterWithRetry: استمرار 11000 بيترمي بعد 5 محاولات بالظبط', async () => {
  const c = fakeCounters([{ code: 11000 }]);
  await assert.rejects(() => incCounterWithRetry(c, '251210'), (e) => e.code === 11000);
  assert.equal(c.calls(), 5);
});

/* ── handler الطلبات مع حقن خطأ في تخصيص الرقم ── */
function mockReq(body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
  req.method = 'POST';
  req.url = '/api/order';
  req.query = {};
  req.headers = { 'content-type': 'application/json' };
  return req;
}
function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(c) { if (c) this.body += c; }
  };
}

let phoneSeq = 0;
async function validOrderBody() {
  const { products } = await loadProducts();
  const product = (products || []).find((p) => p && p.slug === 'cargo-pants');
  assert.ok(product, 'منتج cargo-pants مش موجود في الكتالوج');
  const color = (product.colors || []).find((c) => c && c.id);
  const size = (product.sizes || []).find((s) => Number(s) > 0);
  assert.ok(size != null, 'المنتج مالوش مقاس صالح');
  phoneSeq++;
  return {
    name: 'عميل اختبار',
    phone: '010123456' + String(10 + phoneSeq),
    governorate: 'cairo',
    governorateLabel: 'القاهرة',
    address: '١٢ شارع الاختبار، القاهرة',
    items: [{
      slug: product.slug,
      colorId: color ? color.id : '',
      color: color ? color.name : '',
      size,
      qty: 1
    }]
  };
}

test('order handler: فشل تخصيص الرقم التسلسلي بيرد busy متحكَّم فيه ومش بيهرب كاستثناء', async () => {
  const db = await dbModule.getDb();
  assert.ok(db, 'قاعدة الذاكرة لازم تكون متاحة');
  const original = db.nextOrderSeq;
  db.nextOrderSeq = async () => {
    const e = new Error('E11000 duplicate key error collection: counters');
    e.code = 11000;
    throw e;
  };
  try {
    const res = mockRes();
    await orderHandler(mockReq(await validOrderBody()), res);
    assert.equal(res.statusCode, 200);
    const data = JSON.parse(res.body);
    assert.equal(data.ok, false);
    assert.equal(data.error, 'busy');
  } finally {
    db.nextOrderSeq = original;
  }
});

test('order handler: المسار السعيد بعده لسه شغال والطلب بياخد الرقم 001', async () => {
  const res = mockRes();
  await orderHandler(mockReq(await validOrderBody()), res);
  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.ok, true);
  assert.match(data.id, /^RL-\d{6}-001$/);
});

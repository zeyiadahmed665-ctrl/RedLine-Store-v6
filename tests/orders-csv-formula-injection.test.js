'use strict';
/* =========================================================
   tests/orders-csv-formula-injection.test.js — حماية تصدير
   الطلبات CSV من حقن الصيغ (CSV formula injection)

   حقول العميل (الاسم/العنوان/الملاحظات) بتيجي من نموذج طلب
   عام من غير حساب. قبل الإصلاح، csvCell كانت بتقتبس القيمة
   بس، فاسم زي =cmd|... كان بيتحول لصيغة حية لما الأدمن
   يفتح التصدير في Excel. الإصلاح بيسبق أي قيمة نصية بتبدأ
   بـ = أو + أو - أو @ بعلامة ' فتتقرا كنص حرفي، من غير ما
   يلمس القيم الرقمية ولا النصوص العادية.

   الاختبار بيعدي بالمسار الحقيقي كله: إنشاء طلب من
   backend/order.js على قاعدة الذاكرة، ثم تصدير orders.csv
   من backend/admin.js بجلسة لوحة شرعية.
   ========================================================= */

process.env.MONGODB_URI = 'memory://orders-csv-injection-test';
process.env.ADMIN_PASSWORD = 'csv-injection-test-password';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = path.join(__dirname, '..');
const adminHandler = require(path.join(ROOT, 'backend/admin'));
const orderHandler = require(path.join(ROOT, 'backend/order'));
const auth = require(path.join(ROOT, 'backend/admin-auth'));
const { loadProducts } = require(path.join(ROOT, 'backend/store'));

function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(c) { if (c) this.body += c; }
  };
}
function orderReq(body) {
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
  req.method = 'POST';
  req.url = '/api/order';
  req.query = {};
  req.headers = { 'content-type': 'application/json' };
  return req;
}
function adminReq(action) {
  const req = Readable.from([]);
  req.method = 'GET';
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=' + action;
  req.query = { gate: 'rl-ops-7k2x9', action };
  req.headers = { cookie: auth.makeCookie().split(';')[0] };
  return req;
}

let phoneSeq = 0;
async function placeOrder(name, notes) {
  const { products } = await loadProducts();
  const product = (products || []).find((p) => p && p.slug === 'cargo-pants');
  assert.ok(product, 'منتج cargo-pants مش موجود في الكتالوج');
  const color = (product.colors || []).find((c) => c && c.id);
  const size = (product.sizes || []).find((s) => Number(s) > 0);
  phoneSeq++;
  const res = mockRes();
  await orderHandler(orderReq({
    name,
    phone: '011123456' + String(10 + phoneSeq),
    governorate: 'cairo',
    governorateLabel: 'القاهرة',
    address: '١٢ شارع الاختبار، القاهرة',
    notes: notes || '',
    items: [{
      slug: product.slug,
      colorId: color ? color.id : '',
      color: color ? color.name : '',
      size,
      qty: 1
    }]
  }), res);
  const data = JSON.parse(res.body);
  assert.equal(data.ok, true, 'order must be accepted: ' + res.body);
  return data.id;
}

test('orders.csv neutralises formula-leading customer fields and leaves normal data untouched', async () => {
  const evilId = await placeOrder('=cmd|\'/C calc\'!A0', '@SUM(1+1)');
  const normalId = await placeOrder('عميل عادي', 'ملاحظة عادية');

  const res = mockRes();
  await adminHandler(adminReq('orders.csv'), res);
  assert.equal(res.statusCode, 200);
  const csv = res.body;

  const evilLine = csv.split('\n').find((l) => l.includes(evilId));
  assert.ok(evilLine, 'evil order row must be in the export');
  assert.ok(evilLine.includes('"\'=cmd|'), 'formula-leading name must be apostrophe-prefixed: ' + evilLine);
  assert.ok(!evilLine.includes('"=cmd|'), 'raw formula-leading cell must not appear: ' + evilLine);
  assert.ok(evilLine.includes('"\'@SUM(1+1)"') || evilLine.includes('\'@SUM'), 'formula-leading notes must be neutralised: ' + evilLine);

  const normalLine = csv.split('\n').find((l) => l.includes(normalId));
  assert.ok(normalLine, 'normal order row must be in the export');
  assert.ok(normalLine.includes('"عميل عادي"'), 'normal name must pass through unchanged: ' + normalLine);
  assert.ok(!normalLine.includes("'عميل"), 'normal name must not gain an apostrophe: ' + normalLine);
});

'use strict';
/* =========================================================
   tests/admin-order-status-nodb.test.js — تغيير حالة الطلب
   في وضع عدم وجود قاعدة بيانات (لا MONGODB_URI): الـ action
   لازم يرفض بنفس أسلوب no-db الحالي (زي orders.csv) —
   400 { ok:false, error:'no-db' } — من غير أي نجاح وهمي.
   ========================================================= */

delete process.env.MONGODB_URI;
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.ADMIN_PASSWORD = 'order-status-nodb-password';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = path.join(__dirname, '..');
const adminHandler = require(path.join(ROOT, 'backend/admin'));
const auth = require(path.join(ROOT, 'backend/admin-auth'));

function mockReq(body, withCookie) {
  const req = Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]);
  req.method = 'POST';
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=order-status';
  req.query = { gate: 'rl-ops-7k2x9', action: 'order-status' };
  req.headers = { 'content-type': 'application/json', cookie: withCookie ? auth.makeCookie().split(';')[0] : '' };
  return req;
}
function mockRes() {
  return { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; }, end(c) { if (c) this.body += c; } };
}

test('no-db mode: order-status is refused with the existing no-db error', async () => {
  const res = mockRes();
  await adminHandler(mockReq({ orderId: 'RL-261201-001', status: 'received' }, true), res);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(JSON.parse(res.body), { ok: false, error: 'no-db' });
});

test('no-db mode: unauthenticated still gets 401 before the no-db refusal', async () => {
  const res = mockRes();
  await adminHandler(mockReq({ orderId: 'RL-261201-001', status: 'received' }, false), res);
  assert.equal(res.statusCode, 401);
  assert.equal(JSON.parse(res.body).error, 'auth');
});

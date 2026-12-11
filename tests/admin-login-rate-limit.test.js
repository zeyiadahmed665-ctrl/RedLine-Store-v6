'use strict';
/* =========================================================
   tests/admin-login-rate-limit.test.js — عدّاد محاولات
   الدخول الفاشلة في لوحة التحكم

   قبل الإصلاح كان auth.rateLimited() بيحسب كل طلب دخول —
   بما فيه الناجح — كمحاولة، فعشر دخولات شرعية من نفس
   الـ IP في 15 دقيقة كانت تقفل اللوحة على صاحبها بـ 429.
   الإصلاح: rateLimited() بقى فحص نقي، والفشل بس هو اللي
   بيتسجّل (recordFailedLogin)، والنجاح بيصفّر العدّاد
   (clearFailedLogins). القفل بيحصل بعد 10 فشل في النافذة،
   وساعتها حتى كلمة السر الصح بتتمنع لحد ما النافذة تخلص.
   ========================================================= */

process.env.ADMIN_PASSWORD = 'rate-limit-test-password';
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Readable } = require('node:stream');

const ROOT = path.join(__dirname, '..');
const adminHandler = require(path.join(ROOT, 'backend/admin'));

function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(c) { if (c) this.body += c; }
  };
}
async function login(ip, password) {
  const req = Readable.from([Buffer.from(JSON.stringify({ password }), 'utf8')]);
  req.method = 'POST';
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=login';
  req.query = { gate: 'rl-ops-7k2x9', action: 'login' };
  req.headers = { 'content-type': 'application/json', 'x-forwarded-for': ip };
  const res = mockRes();
  await adminHandler(req, res);
  return res.statusCode;
}

const GOOD = 'rate-limit-test-password';
const BAD = 'wrong-password';

test('successful logins never count toward the lockout', async () => {
  const ip = '198.51.100.10';
  for (let i = 0; i < 12; i++) {
    assert.equal(await login(ip, GOOD), 200, 'legit login #' + (i + 1) + ' must not be rate-limited');
  }
});

test('lockout happens only after 10 FAILED attempts, and then blocks even the right password', async () => {
  const ip = '198.51.100.20';
  for (let i = 0; i < 10; i++) {
    assert.equal(await login(ip, BAD), 401, 'failed attempt #' + (i + 1) + ' must be a plain 401');
  }
  assert.equal(await login(ip, GOOD), 429, 'after 10 failures the IP is locked even for the right password');
  assert.equal(await login(ip, BAD), 429, 'locked IP stays locked inside the window');
});

test('a successful login clears the failure counter for that IP', async () => {
  const ip = '198.51.100.30';
  for (let i = 0; i < 9; i++) assert.equal(await login(ip, BAD), 401);
  assert.equal(await login(ip, GOOD), 200, '9 failures must not lock yet');
  /* العدّاد اتصفّر بالنجاح: 9 فشل جداد لازم يفضلوا 401 مش 429 */
  for (let i = 0; i < 9; i++) {
    assert.equal(await login(ip, BAD), 401, 'post-success failure #' + (i + 1) + ' must still be 401');
  }
  assert.equal(await login(ip, GOOD), 200, 'counter was cleared by the earlier success');
});

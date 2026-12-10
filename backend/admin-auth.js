'use strict';
/* =========================================================
   admin-auth.js — دخول لوحة التحكم بكلمة سر من متغير بيئة
   ADMIN_PASSWORD (بيتظبط في Vercel). الجلسة كوكي موقّع HMAC.
   ========================================================= */
const crypto = require('crypto');

const COOKIE = 'rl_admin';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function password() {
  return String(process.env.ADMIN_PASSWORD || '').trim();
}
function configured() {
  return password().length > 0;
}
function secretKey() {
  return crypto.createHash('sha256').update('redline-admin:' + password()).digest();
}
function sign(exp) {
  return crypto.createHmac('sha256', secretKey()).update(String(exp)).digest('hex');
}
function makeCookie() {
  const exp = Date.now() + MAX_AGE_MS;
  const secure = process.env.VERCEL ? '; Secure' : '';
  return COOKIE + '=' + exp + '.' + sign(exp) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + Math.floor(MAX_AGE_MS / 1000) + secure;
}
function clearCookie() {
  return COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
}
function parseCookies(req) {
  const raw = String((req.headers && req.headers.cookie) || '');
  const out = {};
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i === -1) return;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  });
  return out;
}
function isAuthed(req) {
  if (!configured()) return false;
  const raw = parseCookies(req)[COOKIE];
  if (!raw) return false;
  const dot = raw.indexOf('.');
  if (dot === -1) return false;
  const exp = Number(raw.slice(0, dot));
  const sig = raw.slice(dot + 1);
  if (!isFinite(exp) || exp < Date.now()) return false;
  const want = sign(exp);
  if (sig.length !== want.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
  } catch (e) {
    return false;
  }
}
function checkPassword(input) {
  const a = crypto.createHash('sha256').update(String(input || '')).digest();
  const b = crypto.createHash('sha256').update(password()).digest();
  return crypto.timingSafeEqual(a, b);
}

/* محاولات دخول محدودة لكل IP (لكل نسخة من الفانكشن) */
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;
function rateLimited(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now > rec.reset) return false;
  return rec.count >= MAX_ATTEMPTS;
}
function recordFailedLogin(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now > rec.reset) {
    attempts.set(ip, { count: 1, reset: now + WINDOW_MS });
    return;
  }
  rec.count++;
}
function clearFailedLogins(ip) {
  attempts.delete(ip);
}
function clientIp(req) {
  const f = req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
  return String(f || (req.socket && req.socket.remoteAddress) || 'unknown').split(',')[0].trim();
}

module.exports = {
  COOKIE,
  configured,
  makeCookie,
  clearCookie,
  isAuthed,
  checkPassword,
  rateLimited,
  recordFailedLogin,
  clearFailedLogins,
  clientIp
};

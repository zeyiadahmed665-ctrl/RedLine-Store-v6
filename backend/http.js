'use strict';
const { normalizeLang } = require('./i18n.js');
function baseUrlFrom(req) {
  const h = req.headers || {};
  const rawHost = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim();
  if (!rawHost) return '';
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(rawHost);
  const proto = String(h['x-forwarded-proto'] || (isLocal ? 'http' : 'https')).split(',')[0].trim();
  return proto + '://' + rawHost;
}
function sendHtml(res, status, html, extra) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
  // الصفحة بتختلف حسب لغة الزائر (كوكي rl_lang)
  res.setHeader('Vary', 'Cookie');
  if (extra) for (const k of Object.keys(extra)) res.setHeader(k, extra[k]);
  res.end(html);
}
function queryOf(req) {
  if (req.query && typeof req.query === 'object') return req.query;
  const out = {};
  const q = String(req.url || '').split('?')[1] || '';
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = decodeURIComponent(i === -1 ? part : part.slice(0, i));
    const v = i === -1 ? '' : decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' '));
    out[k] = v;
  }
  return out;
}
function cookiesOf(req) {
  const raw = String((req && req.headers && req.headers.cookie) || '');
  const out = {};
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; }
  }
  return out;
}

// اللغة: ?lang=en بيتغلب، وبعدها كوكي rl_lang، وأخيراً العربي
function langFrom(req, query) {
  const q = query || queryOf(req);
  const fromQuery = normalizeLang(q.lang);
  if (fromQuery) return { lang: fromQuery, explicit: true };
  const fromCookie = normalizeLang(cookiesOf(req).rl_lang);
  return { lang: fromCookie || 'ar', explicit: false };
}

// كوكي بيتحفظ سنة كاملة عشان الزائر يفضل على نفس اللغة
function langCookie(lang) {
  return 'rl_lang=' + encodeURIComponent(lang) + '; Path=/; Max-Age=31536000; SameSite=Lax';
}

module.exports = { baseUrlFrom, sendHtml, queryOf, cookiesOf, langFrom, langCookie };

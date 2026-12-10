'use strict';
/* =========================================================
   /api/img?u=<رابط صورة جوجل>
   بيعرض صورة من Google Drive من نفس دومين الموقع، عشان معاينة
   اللينك على فيسبوك/واتساب تلاقي صورة عادية (image/*) على دومينك.
   لو الجلب فشل، بيعمل redirect للرابط الأصلي — مش بيوقف حاجة.
   ========================================================= */
const ALLOWED = /^https:\/\/(drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com|lh[3-6]\.googleusercontent\.com)\//i;

function send(res, status, headers, body) {
  res.statusCode = status;
  for (const k of Object.keys(headers || {})) res.setHeader(k, headers[k]);
  res.end(body);
}

module.exports = async function handler(req, res) {
  const u = String((req.query && req.query.u) || '').trim();
  if (!u || !ALLOWED.test(u)) return send(res, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'bad url');

  const m = u.match(/\/d\/([A-Za-z0-9_-]{10,})/) || u.match(/[?&]id=([A-Za-z0-9_-]{10,})/);
  const candidates = [u];
  if (m) {
    candidates.push('https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1600');
    candidates.push('https://lh3.googleusercontent.com/d/' + m[1] + '=w1600');
  }

  for (const url of candidates) {
    try {
      const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; RedLineStore/2.0)' } });
      const type = String(r.headers.get('content-type') || '');
      if (!r.ok || type.indexOf('image/') !== 0) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 200 || buf.length > 12 * 1024 * 1024) continue;
      return send(res, 200, {
        'Content-Type': type,
        'Content-Length': String(buf.length),
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800'
      }, buf);
    } catch (e) { /* جرّب اللي بعده */ }
  }
  res.statusCode = 302;
  res.setHeader('Location', u);
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.end();
};

'use strict';
/* =========================================================
   GET /api/media/:id — تقديم صورة من مجموعة media
   كاش غير قابل للتغيير (immutable) لأن المحتوى مربوط بـ
   sha256: نفس الـ id = نفس البايتات دائمًا. ETag = sha256.
   ========================================================= */
const { getDb, dbConfigured } = require('./db');

module.exports = async function handler(req, res) {
  if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    return res.end('method');
  }
  const id = String((req.query && req.query.id) || '').trim();
  if (!id || !dbConfigured()) {
    res.statusCode = 404;
    return res.end('not found');
  }
  let doc = null;
  try {
    const d = await getDb();
    doc = d ? await d.findMediaById(id) : null;
  } catch (e) {
    console.error('[media]', e && e.message);
    res.statusCode = 500;
    return res.end('error');
  }
  if (!doc) {
    res.statusCode = 404;
    return res.end('not found');
  }
  const etag = '"' + doc.sha256 + '"';
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  const inm = req.headers && req.headers['if-none-match'];
  if (inm && String(inm).indexOf(doc.sha256) !== -1) {
    res.statusCode = 304;
    return res.end();
  }
  let buf = doc.data;
  if (buf && typeof buf !== 'object') buf = Buffer.from(String(buf));
  else if (buf && buf.buffer && !Buffer.isBuffer(buf)) {
    /* Binary من درايفر MongoDB */
    buf = Buffer.from(buf.buffer);
  }
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf || []);
  res.statusCode = 200;
  res.setHeader('Content-Type', doc.contentType || 'application/octet-stream');
  res.setHeader('Content-Length', String(buf.length));
  if (req.method === 'HEAD') return res.end();
  return res.end(buf);
};

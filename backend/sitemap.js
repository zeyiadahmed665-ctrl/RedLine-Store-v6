'use strict';
const { loadProducts } = require('./store');
const { baseUrlFrom } = require('./http');

module.exports = async function handler(req, res) {
  let products = [];
  try { products = (await loadProducts()).products; } catch (e) { products = []; }
  const base = baseUrlFrom(req);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // النسختين: العربي (/) والإنجليزي (?lang=en)
  const urls = [base + '/', base + '/?lang=en'];
  for (const p of products) {
    urls.push(base + '/product/' + p.slug);
    urls.push(base + '/product/' + p.slug + '?lang=en');
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}
</urlset>
`;
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=300');
  res.end(xml);
};

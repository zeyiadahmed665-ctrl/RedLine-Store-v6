'use strict';
const { loadProducts, publicStockOf } = require('./store');

// فحص سريع: افتح /api/products في المتصفح عشان تتأكد إن المنتجات شغالة
module.exports = async function handler(req, res) {
  try {
    const { products, source, error } = await loadProducts();
    const body = {
      ok: true,
      source,
      error: error || null,
      count: products.length,
      products: products.map((p) => ({
        slug: p.slug, title: p.title, titleEn: (p.en && p.en.title) || '', price: p.price,
        offers: p.offers, colors: p.colors.map((c) => c.name),
        sizes: p.sizes, images: p.images.length, active: p.active !== false,
        // المتاح فقط لكل لون×مقاس (null = غير محسوب) — تحديث عرض المخزون بعد الطلب
        stock: publicStockOf(p)
      }))
    };
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, s-maxage=30');
    res.end(JSON.stringify(body, null, 2));
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: String((err && err.message) || err) }));
  }
};

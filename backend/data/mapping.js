'use strict';
/* =========================================================
   backend/data/mapping.js — تحويل مستندات القاعدة الجديدة
   لشكل المنتج اللي اللوحة والمتجر متعودين عليه (admin shape)
   والعكس. شكل اللوحة لم يتغير: variants مضمّنة، images روابط
   نصية (/api/media/<id> أو رابط خارجي قديم)، stockCountedAt
   نص ISO أو null. التخزين نفسه منفصل تمامًا.
   ========================================================= */

function idStr(v) {
  if (v === null || v === undefined || v === '') return null;
  return String(v);
}

function dateToIso(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

/* صورة مخزنة → رابط عرض */
function imageToUrl(img) {
  if (!img || typeof img !== 'object') return '';
  if (img.mediaId) return '/api/media/' + String(img.mediaId);
  return String(img.externalUrl || '');
}

/* رابط عرض → صورة مخزنة. روابط /api/media/<id> بترجع mediaId،
   وأي رابط تاني (خارجي قديم / assets / uploads) بيتحفظ كما هو
   في externalUrl. */
function urlToImage(url, sort) {
  const s = String(url || '').trim();
  const m = s.match(/^\/api\/media\/([A-Za-z0-9_-]{8,64})$/);
  if (m) return { mediaId: m[1], externalUrl: null, alt: '', sort: sort || 0 };
  return { mediaId: null, externalUrl: s, alt: '', sort: sort || 0 };
}

function variantDocToAdmin(v) {
  return {
    colorId: v.colorId,
    size: v.size,
    sku: v.sku || '',
    stock: v.stock === undefined ? null : v.stock,
    lowStockThreshold: v.lowStockThreshold === undefined ? null : v.lowStockThreshold,
    active: v.active !== false,
    needsStockCount: typeof v.needsStockCount === 'boolean' ? v.needsStockCount : v.stock === null,
    stockCountedAt: dateToIso(v.stockCountedAt)
  };
}

/* مستند منتج + مستندات variants بتاعته → شكل اللوحة/المتجر */
function productDocToAdmin(doc, variantDocs) {
  const images = (Array.isArray(doc.images) ? doc.images.slice() : [])
    .sort((a, b) => (a.sort || 0) - (b.sort || 0))
    .map(imageToUrl)
    .filter(Boolean);
  return {
    id: idStr(doc._id),
    slug: doc.slug,
    title: doc.title,
    titleEn: doc.titleEn || '',
    subtitle: doc.subtitle || '',
    subtitleEn: doc.subtitleEn || '',
    description: doc.description || '',
    descriptionEn: doc.descriptionEn || '',
    badge: doc.badge || '',
    price: doc.price,
    offers: Array.isArray(doc.offers) ? doc.offers.map((o) => ({ qty: o.qty, price: o.price })) : [],
    sizes: Array.isArray(doc.sizes) ? doc.sizes.slice() : [],
    sizeChart: Array.isArray(doc.sizeChart) ? doc.sizeChart.map((r) => ({ size: r.size, weight: r.weight || '', height: r.height || '' })) : [],
    colors: Array.isArray(doc.colors)
      ? doc.colors.map((c) => ({ id: c.id, name: c.name, hex: c.hex || '#888888' }))
      : [],
    variants: (variantDocs || []).map(variantDocToAdmin),
    images,
    active: doc.active !== false,
    sortOrder: Number.isInteger(doc.sortOrder) ? doc.sortOrder : 0,
    categoryId: idStr(doc.categoryId),
    typeId: idStr(doc.typeId),
    version: Number.isInteger(doc.version) ? doc.version : 0
  };
}

/* شكل اللوحة (بعد normalizeList في admin.js) → حقول مستند منتج.
   categoryId/typeId: undefined = حافظ على المخزّن (اللوحة الحالية
   لا ترسلهما)، null/نص = قيمة صريحة. */
function adminToProductFields(p, sortOrder, existing) {
  const keepOr = (sent, stored) => (sent === undefined ? (stored || null) : (sent || null));
  return {
    slug: p.slug,
    title: p.title,
    titleEn: p.titleEn || '',
    subtitle: p.subtitle || '',
    subtitleEn: p.subtitleEn || '',
    description: p.description || '',
    descriptionEn: p.descriptionEn || '',
    badge: p.badge || '',
    price: p.price,
    offers: (p.offers || []).map((o) => ({ qty: o.qty, price: o.price })),
    sizes: (p.sizes || []).slice(),
    sizeChart: Array.isArray(p.sizeChart) ? p.sizeChart.map((r) => ({ size: r.size, weight: r.weight || '', height: r.height || '' })) : [],
    colors: (p.colors || []).map((c) => ({ id: c.id, name: c.name, hex: c.hex })),
    images: (p.images || []).map((u, i) => urlToImage(u, i)),
    active: p.active !== false,
    sortOrder,
    categoryId: keepOr(p.categoryId, existing && idStr(existing.categoryId)),
    typeId: keepOr(p.typeId, existing && idStr(existing.typeId))
  };
}

function variantKey(colorId, size) {
  return String(colorId) + '|' + String(size);
}

/* مقارنة مستقرة لحقول منتج/متغير لاكتشاف التغيير في diff الحفظ */
function stable(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
}

module.exports = {
  idStr, dateToIso, imageToUrl, urlToImage,
  variantDocToAdmin, productDocToAdmin, adminToProductFields,
  variantKey, stable
};

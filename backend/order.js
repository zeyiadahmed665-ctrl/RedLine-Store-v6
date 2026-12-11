'use strict';
/* =========================================================
   order.js — POST /api/order — استقبال الطلب في قاعدة البيانات

   التدفق:
     1) تحقق من البيانات (اسم/تليفون/محافظة/عنوان/منتجات)
     2) الأسعار بتتحسب على السيرفر من كتالوج المنتجات (مش من
        اللي جاي من المتصفح) — منعًا للتلاعب
     3) حماية ذرية: idempotencyKey (إعادة نفس الطلب ترجع
        الأصلي للأبد — فهرس فريد دائم على الطلبات، وفحصه
        قبل حد المعدل)، أقصى 4 طلبات مسجلة لنفس الرقم في
        آخر 60 دقيقة متدحرجة (حد شامل)، مطالبة تكرار لنفس
        الرقم+البنود خلال 20 دقيقة من الإكمال (بعدها إعادة
        شراء مشروعة بمفتاح مختلف أو من غير مفتاح)
     4) خصم مخزون شرطي لكل variant محسوب؛ غير المحسوب بيعدّي
        من غير تتبع، والمحسوب غير الكافي بيرفض بخطأ 'stock'
     5) رقم طلب RL-yyMMdd-NNN بعدّاد يومي في القاعدة

   الرد: { ok:true, id } — وduplicate:true لو رجع طلب أصلي
         (إعادة idempotency أو تكرار داخل نافذة الـ20د؛
         الـ handler ما بيفرّقش بينهم في الرد) — أو
         { ok:false, error:'invalid'|'rate'|'stock'|'busy' }
   ========================================================= */
const { getDb } = require('./db');
const { loadProducts } = require('./store');
const { sizeToken } = require('./variant-normalize');
const { mergeIdenticalLines } = require('./quantity');
const { notifyOrder } = require('./notifications');


function normPhone(v) {
  let d = String(v || '').replace(/[^\d]/g, '');
  if (d.indexOf('0020') === 0) d = d.slice(2);
  if (d.indexOf('20') === 0 && d.length === 12) d = '0' + d.slice(2);
  return d;
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 256 * 1024) { resolve(''); req.destroy(); return; }
      body += c;
    });
    req.on('end', () => resolve(body));
    req.on('error', () => resolve(''));
  });
}

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

/* سعر الخط على السيرفر: عرض بنفس الكمية بالظبط فقط.
   لو مفيش عرض مطابق بنرجع 0 والطلب بيترفض (مفيش رجوع لسعر القطعة الواحدة) */
function linePrice(product, qty) {
  const offers = Array.isArray(product && product.offers) ? product.offers : [];
  const exact = offers.find((o) => Number(o.qty) === Number(qty));
  const price = exact ? Number(exact.price) : 0;
  return price > 0 ? price : 0;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'invalid' });

  const db = await getDb().catch((e) => {
    console.error('[order] db:', e && e.message);
    return null;
  });
  if (!db) return send(res, 503, { ok: false, error: 'busy' });

  const raw = await readBody(req);
  let body = null;
  try { body = JSON.parse(raw || '{}'); } catch (e) { body = null; }
  if (!body || typeof body !== 'object') return send(res, 400, { ok: false, error: 'invalid' });

  /* ── التحقق ── */
  const name = String(body.name || '').trim();
  const phone = normPhone(body.phone);
  const gov = String(body.governorate || '').trim();
  const govLabel = String(body.governorateLabel || gov).trim();
  const address = String(body.address || '').trim();
  const notes = String(body.notes || '').trim().slice(0, 500);
  const rawItems = Array.isArray(body.items) ? body.items : [];
  /* دمج السطور المتطابقة (نفس منتج+لون+مقاس) قبل التسعير
     وهوية التكرار: قطعة+قطعة لنفس التركيبة = كمية 2 بعرضها،
     ونفس الشراء مقسمًا بشكل مختلف يبقى نفس itemsKey.
     الحد 20 تركيبة مختلفة بعد الدمج؛ فوقها رفض كلي صريح. */
  const itemsIn = mergeIdenticalLines(rawItems.map((it) => ({
    slug: String((it && it.slug) || '').trim(),
    colorId: String((it && it.colorId) || '').trim().slice(0, 60),
    size: sizeToken(it && it.size),
    qty: Math.round(Number(it && it.qty))
  })));
  if (itemsIn.length > 20) {
    return send(res, 200, {
      ok: false, error: 'invalid',
      detail: { reason: 'too-many-combinations', limit: 20 }
    });
  }

  if (!(name.length >= 3) || !/[^\d\s]/.test(name)) return send(res, 200, { ok: false, error: 'invalid' });
  if (!/^01[0125]\d{8}$/.test(phone)) return send(res, 200, { ok: false, error: 'invalid' });
  if (!gov || address.length < 6 || !itemsIn.length) return send(res, 200, { ok: false, error: 'invalid' });

  /* ── المنتجات والأسعار من السيرفر ── */
  let catalog = [];
  try { catalog = (await loadProducts()).products; } catch (e) { catalog = []; }
  const bySlug = new Map(catalog.map((p) => [p.slug, p]));

  const items = [];
  let total = 0;
  for (const it of itemsIn) {
    const slug = String((it && it.slug) || '').trim();
    const qty = Math.round(Number(it && it.qty));
    const size = sizeToken(it && it.size);
    const colorId = String((it && it.colorId) || '').trim().slice(0, 60);
    const product = bySlug.get(slug);
    if (!product || !(qty >= 1 && qty <= 10) || size === null) {
      return send(res, 200, {
        ok: false, error: 'invalid',
        failedLine: { slug, colorId, size, reason: 'invalid-line' }
      });
    }

    // لا نثق في الاسم أو اللون المرسل من المتصفح: نتحقق من ID والمقاس
    // مقابل كتالوج المنتج المحفوظ على السيرفر.
    const productColors = Array.isArray(product.colors) ? product.colors : [];
    /* منتج legacy بلا ألوان: colorId فارغ مقبول كما كان قابلًا
       للبيع، واللون في اللقطة فارغ */
    const color = productColors.find((c) => c && String(c.id || '') === colorId) ||
      (!productColors.length && colorId === '' ? { id: '', name: '' } : null);
    const sizeExists = Array.isArray(product.sizes) &&
      product.sizes.some((s) => sizeToken(s) === size);
    if (!color || !sizeExists) {
      return send(res, 200, {
        ok: false, error: 'invalid',
        failedLine: { slug, colorId, size, reason: 'missing-combination' }
      });
    }

    // لو المنتج يستخدم Variants صريحة، لازم التركيبة نفسها تكون موجودة ومفعّلة.
    const variants = Array.isArray(product.variants) ? product.variants : [];
    if (variants.length) {
      const variant = variants.find((v) => v && v.colorId === colorId && sizeToken(v.size) === size);
      if (!variant || variant.active === false) {
        return send(res, 200, {
          ok: false, error: 'invalid',
          failedLine: { slug, colorId, size, reason: 'missing-combination' }
        });
      }
    }
    const price = linePrice(product, qty);
    if (!(price > 0)) {
      return send(res, 200, {
        ok: false, error: 'invalid',
        failedLine: { slug, colorId, size, reason: 'unpriced-quantity' }
      });
    }
    total += price;
    const variant = variants.find((v) => v && v.colorId === colorId && sizeToken(v.size) === size);
    const firstImage = Array.isArray(product.images) && product.images.length
      ? String(product.images[0]) : '';
    const mediaMatch = firstImage.match(/^\/api\/media\/([A-Za-z0-9_-]{8,64})$/);
    items.push({
      _stockBefore: variant && variant.stock !== null && variant.stock !== undefined &&
        variant.stockCountedAt ? Number(variant.stock) : null,
      _lowStockThreshold: variant && Number.isInteger(variant.lowStockThreshold)
        ? variant.lowStockThreshold : null,
      productId: product.id || null,
      slug,
      title: product.title,
      colorId,
      color: String(color.name || '').slice(0, 60),
      size,
      sku: variant && variant.sku ? String(variant.sku) : '',
      qty,
      linePrice: price,
      imageMediaId: mediaMatch ? mediaMatch[1] : null,
      imageUrl: firstImage
    });
  }

  const itemsKey = items.map((i) => [i.slug, i.colorId, i.size, i.qty].join('|')).sort().join(' ~ ');

  const idempotencyKey = String(
    body.idempotencyKey || (req.headers && req.headers['x-idempotency-key']) || ''
  ).trim().slice(0, 128) || null;

  let result;
  try {
    result = await db.placeOrder({
      name: name.slice(0, 120),
      phone,
      governorate: gov,
      governorateLabel: govLabel.slice(0, 60),
      address: address.slice(0, 300),
      notes,
      items: items.map(({ _stockBefore, _lowStockThreshold, ...rest }) => rest),
      itemsKey,
      idempotencyKey,
      lang: body.lang === 'en' ? 'en' : 'ar',
      pageUrl: String(body.url || '').slice(0, 300),
      at: new Date()
    });
  } catch (e) {
    console.error('[order] place:', e && e.message);
    return send(res, 200, { ok: false, error: 'busy' });
  }
  if (!result.ok) {
    const out = { ok: false, error: result.error || 'busy' };
    if (result.failedLine) out.failedLine = result.failedLine;
    return send(res, 200, out);
  }
  const out = { ok: true, id: result.id };
  if (result.duplicate) out.duplicate = true;
  if (!result.duplicate) {
    /* إشعار المالك (طلب جديد + مخزون منخفض/خلص) — best-effort:
       فشله لا يمنع الطلب أبدًا ولا يغيّر الرد */
    const lines = items.map((i) => ({
      slug: i.slug, title: i.title, colorId: i.colorId, color: i.color,
      size: i.size, qty: i.qty, before: i._stockBefore,
      lowStockThreshold: i._lowStockThreshold
    }));
    await notifyOrder(db, { id: result.id, total, items }, lines).catch(() => {});
  }
  return send(res, 200, out);
};

// للاختبارات فقط — مفيش تأثير على الـ handler
module.exports.linePrice = linePrice;

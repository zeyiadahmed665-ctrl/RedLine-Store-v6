'use strict';
/* =========================================================
   order.js — POST /api/order — استقبال الطلب في قاعدة البيانات

   التدفق:
     1) تحقق من البيانات (اسم/تليفون/محافظة/عنوان/منتجات)
     2) الأسعار بتتحسب على السيرفر من كتالوج المنتجات (مش من
        اللي جاي من المتصفح) — منعًا للتلاعب
     3) حماية: أقصى 4 طلبات في الساعة لنفس الرقم + رفض تكرار
        نفس الطلب خلال 20 دقيقة
     4) رقم طلب RL-yyMMdd-NNN بعدّاد يومي في القاعدة

   الرد: { ok:true, id } أو { ok:false, error:'invalid'|'rate'|'busy' }
   ========================================================= */
const { getDb } = require('./db');
const { loadProducts } = require('./store');
const { sizeToken } = require('./variant-normalize');

const MAX_PER_HOUR = 4;
const DUPLICATE_WINDOW_MIN = 20;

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

/* تاريخ النهارده بتوقيت القاهرة كـ yyMMdd */
function cairoDayKey() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo', year: '2-digit', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const g = (t) => (parts.find((p) => p.type === t) || {}).value || '00';
  return g('year') + g('month') + g('day');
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
  const itemsIn = Array.isArray(body.items) ? body.items.slice(0, 20) : [];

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
    if (!product || !(qty >= 1 && qty <= 10) || size === null) return send(res, 200, { ok: false, error: 'invalid' });

    // لا نثق في الاسم أو اللون المرسل من المتصفح: نتحقق من ID والمقاس
    // مقابل كتالوج المنتج المحفوظ على السيرفر.
    const color = (Array.isArray(product.colors) ? product.colors : [])
      .find((c) => c && String(c.id || '') === colorId);
    const sizeExists = Array.isArray(product.sizes) &&
      product.sizes.some((s) => sizeToken(s) === size);
    if (!color || !sizeExists) return send(res, 200, { ok: false, error: 'invalid' });

    // لو المنتج يستخدم Variants صريحة، لازم التركيبة نفسها تكون موجودة ومفعّلة.
    const variants = Array.isArray(product.variants) ? product.variants : [];
    if (variants.length) {
      const variant = variants.find((v) => v && v.colorId === colorId && sizeToken(v.size) === size);
      if (!variant || variant.active === false) return send(res, 200, { ok: false, error: 'invalid' });
    }
    const price = linePrice(product, qty);
    if (!(price > 0)) return send(res, 200, { ok: false, error: 'invalid' });
    total += price;
    items.push({
      slug,
      title: product.title,
      colorId,
      color: String(color.name || '').slice(0, 60),
      size,
      qty,
      price
    });
  }

  const itemsKey = items.map((i) => [i.slug, i.colorId, i.size, i.qty].join('|')).sort().join(' ~ ');

  /* ── حماية من السبام والتكرار ── */
  const now = new Date();
  try {
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const recent = await db.countOrdersByPhone(phone, hourAgo);
    if (recent >= MAX_PER_HOUR) return send(res, 200, { ok: false, error: 'rate' });

    const windowStart = new Date(now.getTime() - DUPLICATE_WINDOW_MIN * 60 * 1000);
    const dup = await db.findDuplicateOrder(phone, itemsKey, windowStart);
    if (dup && dup.orderId) return send(res, 200, { ok: true, id: dup.orderId, duplicate: true });
  } catch (e) {
    console.error('[order] guards:', e && e.message);
    return send(res, 200, { ok: false, error: 'busy' });
  }

  /* ── رقم الطلب والتسجيل ── */
  let orderId = '';
  let inserted = false;
  for (let attempt = 0; attempt < 3 && !inserted; attempt++) {
    const seq = await db.nextOrderSeq(cairoDayKey());
    orderId = 'RL-' + cairoDayKey() + '-' + String(seq).padStart(3, '0');
    try {
      await db.insertOrder({
        orderId,
        at: now,
        /* حالة الطلب: 3 حالات بس في النظام كله —
           pending (لم يتم الاستلام) / received (تم الاستلام) /
           returned (مرتجع). الطلب الجديد بيبدأ pending دايمًا. */
        status: 'pending',
        name: name.slice(0, 120),
        phone,
        governorate: gov,
        governorateLabel: govLabel.slice(0, 60),
        address: address.slice(0, 300),
        notes,
        items,
        itemsKey,
        total,
        lang: body.lang === 'en' ? 'en' : 'ar',
        pageUrl: String(body.url || '').slice(0, 300)
      });
      inserted = true;
    } catch (e) {
      if (!(e && e.code === 11000)) {
        console.error('[order] insert:', e && e.message);
        return send(res, 200, { ok: false, error: 'busy' });
      }
    }
  }
  if (!inserted) return send(res, 200, { ok: false, error: 'busy' });

  return send(res, 200, { ok: true, id: orderId });
};

// للاختبارات فقط — مفيش تأثير على الـ handler
module.exports.linePrice = linePrice;

'use strict';
/* =========================================================
   admin.js — لوحة التحكم (مسار سري) + الـ API بتاعها
   اللوحة متاحة على مسار سري مش متذكور في أي حتة في الموقع:
   /rl-ops-7k2x9  (الـ rewrite بيضيف ?gate=rl-ops-7k2x9)
   أي طلب من غير الـ gate الصح بيرجع 404 عادي.
   POST ?action=login|logout|save|upload
   ========================================================= */
const ADMIN_SLUG = 'rl-ops-7k2x9';
const { renderLogin, renderPanel } = require('./admin-render');
const auth = require('./admin-auth');
const pstore = require('./products-store');
const { STORE, slugify, normalizeFallback, parseSizes, loadStore } = require('./store');
const db = require('./db');
const { normalizeVariants, sizeToken } = require('./variant-normalize');

/* القيم الافتراضية للمتجر: بتتملّي بيها حقول المنتج الناقصة في اللوحة،
   عشان الحفظ ميمسحش السعر ولا المقاسات ولا الألوان */
const DEFAULTS = STORE.defaults || {};
const DEFAULT_SIZES = parseSizes(DEFAULTS.sizes || []);
const DEFAULT_COLORS = Array.isArray(DEFAULTS.colors) ? DEFAULTS.colors : [];

function firstOfferPrice(offers) {
  if (!Array.isArray(offers)) return 0;
  const valid = offers.filter((o) => o && Number(o.price) > 0).sort((a, b) => a.qty - b.qty);
  return valid.length ? Math.round(Number(valid[0].price)) : 0;
}

/* منتجات قديمة ممكن ينقصها price أو sizes أو colors: نكمّلها من العروض
   والافتراضيات، عشان اللوحة تعرض القيم الفعلية والحفظ مايفقدش بيانات */
function withEffectiveDefaults(p) {
  if (!p || typeof p !== 'object') return p;
  const out = { ...p };
  if (!(Number(out.price) > 0)) {
    const fp = firstOfferPrice(out.offers);
    if (fp > 0) out.price = fp;
  }
  if (!(Array.isArray(out.sizes) && out.sizes.length) && DEFAULT_SIZES.length) {
    out.sizes = DEFAULT_SIZES.slice();
  }
  if (!(Array.isArray(out.colors) && out.colors.length) && DEFAULT_COLORS.length) {
    out.colors = DEFAULT_COLORS.map((c) => ({ ...c }));
  }
  return out;
}
const BUNDLED = require('../data/products.json');

const MAX_PRODUCTS = 60;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function queryOf(req) {
  let out = {};
  try { out = Object.fromEntries(new URL(req.url, 'http://x').searchParams.entries()); } catch (e) { out = {}; }
  // Next.js بيحط باراميترات الـ rewrite (زي gate) في req.query مش في req.url
  if (req.query && typeof req.query === 'object') out = Object.assign({}, out, req.query);
  return out;
}
function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_IMAGE_BYTES + 1024 * 1024) { resolve(''); req.destroy(); return; }
      body += c;
    });
    req.on('end', () => resolve(body));
    req.on('error', () => resolve(''));
  });
}
function parseBody(raw, req) {
  const type = String((req.headers && req.headers['content-type']) || '');
  if (type.indexOf('application/json') !== -1) {
    try { return JSON.parse(raw || '{}'); } catch (e) { return {}; }
  }
  try { return Object.fromEntries(new URLSearchParams(raw || '')); } catch (e) { return {}; }
}
function sendJson(res, code, obj, cookie) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.end(JSON.stringify(obj));
}
function sendHtml(res, code, html, cookie) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.end(html);
}
function notFound(res) {
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end('<!doctype html><title>404</title><p>404 — الصفحة مش موجودة</p>');
}
function redirect(res, to, cookie) {
  res.statusCode = 303;
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.setHeader('Location', to);
  res.end();
}

/* ---------- تنظيف/تجهيز المنتجات قبل الحفظ ---------- */
function str(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function num(v) {
  const n = Number(String(v == null ? '' : v).replace(/[^\d.]/g, ''));
  return isFinite(n) ? n : 0;
}
function hex(v) {
  const s = String(v || '').trim();
  return /^#[0-9a-f]{6}$/i.test(s) ? s : '#888888';
}
function normalizeList(list) {
  const used = new Set();
  const out = [];
  const errors = [];
  for (const raw of (Array.isArray(list) ? list.slice(0, MAX_PRODUCTS) : [])) {
    if (!raw || typeof raw !== 'object') continue;
    const title = str(raw.title, 120);
    // ممنوع نرمي منتج عنده عروض سليمة حتى لو الـ price ناقص — ناخده من أول عرض
    const price = Math.round(num(raw.price)) || firstOfferPrice(raw.offers);
    if (!title || !(price > 0)) continue;

    let slug = slugify(str(raw.slug, 60)) || slugify(title) || 'product';
    let base = slug;
    let n = 1;
    while (used.has(slug)) { n++; slug = base + '-' + n; }
    used.add(slug);

    const offers = [];
    const pushOffer = (qty, p) => {
      const q = Math.round(num(qty));
      const pr = Math.round(num(p));
      if (q >= 1 && q <= 10 && pr > 0 && !offers.some((o) => o.qty === q)) offers.push({ qty: q, price: pr });
    };
    pushOffer(1, price);
    if (Array.isArray(raw.offers)) raw.offers.forEach((o) => o && pushOffer(o.qty, o.price));
    offers.sort((a, b) => a.qty - b.qty);

    /* المقاسات بتتوحّد بقاعدة sizeToken الموحدة: الرقم الصحيح
       1..99 أو المقاس الحرفي القياسي (M/L/XL...) — عشان المقاسات
       الحرفية المخزّنة على منتجات موجودة متسقطش بصمت وتتبدل
       بالمقاسات الافتراضية. القيم المشوهة بتتسقط، ولو مفيش ولا
       مقاس سليم بنرجع للافتراضية تحت (effectiveSizes). */
    const sizes = [];
    (Array.isArray(raw.sizes) ? raw.sizes : []).forEach((s) => {
      const t = sizeToken(s);
      if (t !== null && sizes.indexOf(t) === -1) sizes.push(t);
    });

    /* مُعرّفات الألوان: الموجود بيتحفظ زي ما هو بالظبط — من غير slugify ولا
       إعادة كتابة — عشان ارتباط المتغيرات بالألوان ميتكسرش. التوليد بيحصل
       بس للون ملوش ID، وبنفس قواعد السيرفر (slugify للاسم). */
    const colorEntries = [];
    (Array.isArray(raw.colors) ? raw.colors : []).forEach((c) => {
      if (!c) return;
      const name = str(c.name, 30);
      if (!name) return;
      // تحقق من النوع والطول: الـ ID لازم يكون نص، وبيتنضف ويتقص عند 60 حرف
      const existingId = typeof c.id === 'string' ? str(c.id, 60) : '';
      colorEntries.push({ name, hex: hex(c.hex), existingId });
    });

    // مرّة أولى: تسجيل كل الـ IDs الموجودة كما هي، واكتشاف أي تكرار بينها.
    // الـ ID الموجود عمره ما يتغيّر ولا ياخد لاحقة — التكرار خطأ وبس.
    const usedColorIds = new Set();
    for (const entry of colorEntries) {
      if (!entry.existingId) continue;
      if (usedColorIds.has(entry.existingId)) {
        errors.push('Product "' + (title || slug) + '" (' + slug + '): duplicate color ID "' + entry.existingId +
          '" is used by more than one color. Give each color a unique ID, or remove the ID from one of them so a new one can be generated, then save again.');
      } else {
        usedColorIds.add(entry.existingId);
      }
    }

    // مرّة تانية: الموجود بيعدّي زي ما هو، والمفقود بيتولّد من الاسم مع
    // تجنّب أي تعارض مع الموجود أو المولّد قبله (لاحقة -2، -3...)
    const colors = colorEntries.map((entry, idx) => {
      if (entry.existingId) return { id: entry.existingId, name: entry.name, hex: entry.hex };
      const baseId = slugify(entry.name) || 'c' + (idx + 1);
      let id = baseId;
      let suffix = 2;
      while (usedColorIds.has(id)) id = baseId + '-' + suffix++;
      usedColorIds.add(id);
      return { id, name: entry.name, hex: entry.hex };
    });

    // المقاسات الفعلية: مقاسات المنتج، ولو فاضية نستخدم الافتراضية — عشان
    // المتغيرات متتحذفش بصمت لما المنتج معتمد على المقاسات الافتراضية
    const effectiveSizes = sizes.length ? sizes : DEFAULT_SIZES.slice();
    const vres = normalizeVariants(raw.variants, colors, effectiveSizes, { strict: true });
    for (const e of vres.errors) {
      errors.push('Product "' + (title || slug) + '" (' + slug + '): ' + e);
    }
    const variants = vres.variants;

    const images = [];
    (Array.isArray(raw.images) ? raw.images : []).forEach((src) => {
      const s = String(src || '').trim();
      if (!s || s.length > 500) return;
      if (!/^(https?:\/\/|\/assets\/|\/uploads\/|assets\/)/i.test(s)) return;
      if (images.indexOf(s) === -1) images.push(s);
    });

    out.push({
      slug: slug,
      title: title,
      titleEn: str(raw.titleEn, 120),
      subtitle: str(raw.subtitle, 160),
      subtitleEn: str(raw.subtitleEn, 160),
      description: str(raw.description, 1200),
      descriptionEn: str(raw.descriptionEn, 1200),
      price: price,
      offers: offers,
      sizes: effectiveSizes,
      colors: colors,
      variants: variants,
      images: images,
      active: raw.active !== false
    });
  }
  return { list: out, errors };
}

/* المنتجات اللي بتظهر في اللوحة: المحفوظة، وإلا النسخة المدمجة */
async function currentProducts() {
  let list = BUNDLED;
  try {
    const raw = await pstore.readProductsRaw();
    if (raw && raw.length) list = raw;
  } catch (e) {
    console.error('[admin] read failed:', e && e.message);
  }
  /* كمّل الحقول الناقصة من العروض والافتراضيات قبل ما تتعرض في اللوحة */
  return list.map(withEffectiveDefaults);
}

/* إعدادات المتجر الحالية، ومنها اختيارات البانر */
async function currentStoreSettings() {
  try {
    return await loadStore();
  } catch (e) {
    console.error('[admin] settings read failed:', e && e.message);
    return STORE;
  }
}

/* ───────────── عرض/تصدير الطلبات ───────────── */

/* حالات الطلب الوحيدة في النظام كله — مفيش غير التلاتة دول:
   pending = لم يتم الاستلام، received = تم الاستلام،
   returned = مرتجع. */
const ORDER_STATUSES = ['pending', 'received', 'returned'];

function orderJson(o) {
  return {
    orderId: o.orderId,
    at: o.at,
    name: o.name,
    phone: o.phone,
    governorate: o.governorateLabel || o.governorate,
    address: o.address,
    notes: o.notes || '',
    items: Array.isArray(o.items) ? o.items : [],
    total: o.total,
    /* الطلبات القديمة معندهاش حقل status مخزّن: بنعرضها pending
       كقيمة عرض افتراضية بس — المستند المخزّن نفسه مش بيتعدّل
       ولا بيُعاد كتابته، والحالة الحقيقية بتتكتب بس لما الأدمن
       يغيّر حالة الطلب ده فعليًا من اللوحة. */
    status: o.status || 'pending'
  };
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return '"' + s.replace(/"/g, '""') + '"';
}

function fmtDate(d) {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit'
    }).format(new Date(d));
  } catch (e) { return String(d || ''); }
}

function ordersCsv(orders) {
  const head = ['رقم الطلب', 'التاريخ', 'الاسم', 'التليفون', 'المحافظة', 'العنوان', 'المنتجات', 'العدد', 'الإجمالي (ج.م)', 'ملاحظات'];
  const lines = [head.map(csvCell).join(',')];
  for (const o of orders) {
    const items = (Array.isArray(o.items) ? o.items : [])
      .map((i) => `${i.title} - مقاس ${i.size} - ${i.color} - عدد ${i.qty} - ${i.price} ج.م`)
      .join(' + ');
    const qty = (Array.isArray(o.items) ? o.items : []).reduce((a, i) => a + (Number(i.qty) || 0), 0);
    lines.push([
      o.orderId, fmtDate(o.at), o.name, o.phone,
      o.governorateLabel || o.governorate, o.address,
      items, qty, o.total, o.notes || ''
    ].map(csvCell).join(','));
  }
  return lines.join('\r\n');
}

module.exports = async function handler(req, res) {
  const q = queryOf(req);
  /* البوابة السرية: من غير الـ gate الصح (بييجي من الـ rewrite بتاع
     المسار السري في vercel.json) نرجع 404 كأن اللوحة مش موجودة خالص */
  if (String(q.gate || '') !== ADMIN_SLUG) return notFound(res);
  const action = String(q.action || '');
  /* طلب JSON (fetch) ولا فورم متصفح عادي؟ بنحدد من الـ headers مش من
     المسار، عشان الـ rewrite على Vercel بيغير req.url */
  const headers = req.headers || {};
  const isApi = String(headers['content-type'] || '').indexOf('application/json') !== -1 ||
    String(headers['accept'] || '').indexOf('application/json') !== -1;

  /* ---------- API ---------- */
  if (action === 'state') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    const settings = await currentStoreSettings();
    return sendJson(res, 200, {
      ok: true,
      products: await currentProducts(),
      heroProductSlugs: Array.isArray(settings.heroProductSlugs) ? settings.heroProductSlugs : [],
      storage: pstore.storageMode(),
      ordersDb: db.dbConfigured()
    });
  }

  /* ---------- الطلبات (من قاعدة البيانات) ---------- */
  if (action === 'orders') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    if (!db.dbConfigured()) return sendJson(res, 200, { ok: true, db: false, orders: [] });
    try {
      const d = await db.getDb();
      const orders = d ? await d.recentOrders(100) : [];
      return sendJson(res, 200, { ok: true, db: true, orders: orders.map(orderJson) });
    } catch (e) {
      console.error('[admin] orders:', e && e.message);
      return sendJson(res, 500, { ok: false, error: 'db' });
    }
  }

  /* ---------- تغيير حالة طلب ---------- */
  if (action === 'order-status' && req.method === 'POST') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    if (!db.dbConfigured()) return sendJson(res, 400, { ok: false, error: 'no-db' });
    const raw = await readBody(req);
    const body = parseBody(raw, req);
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim() : '';
    const status = typeof body.status === 'string' ? body.status.trim() : '';
    if (!orderId || ORDER_STATUSES.indexOf(status) === -1) {
      return sendJson(res, 400, {
        ok: false, error: 'invalid',
        message: 'orderId is required and status must be one of: pending, received, returned.'
      });
    }
    try {
      const d = await db.getDb();
      if (!d || typeof d.updateOrderStatus !== 'function') {
        return sendJson(res, 500, { ok: false, error: 'db' });
      }
      const r = await d.updateOrderStatus(orderId, status);
      if (!r || !r.matched) {
        return sendJson(res, 404, { ok: false, error: 'not-found', message: 'Order not found.' });
      }
      return sendJson(res, 200, { ok: true, orderId, status });
    } catch (e) {
      console.error('[admin] order-status:', e && e.message);
      return sendJson(res, 500, { ok: false, error: 'db' });
    }
  }

  if (action === 'orders.csv') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    if (!db.dbConfigured()) return sendJson(res, 400, { ok: false, error: 'no-db' });
    try {
      const d = await db.getDb();
      const orders = d ? await d.recentOrders(1000) : [];
      const csv = ordersCsv(orders);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="redline-orders.csv"');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return res.end('\uFEFF' + csv); // BOM عشان Excel يقرا العربي صح
    } catch (e) {
      console.error('[admin] orders.csv:', e && e.message);
      return sendJson(res, 500, { ok: false, error: 'db' });
    }
  }

  if (action === 'login' && req.method === 'POST') {
    const raw = await readBody(req);
    const body = parseBody(raw, req);
    if (!auth.configured()) {
      if (isApi) return sendJson(res, 500, { ok: false, error: 'setup' });
      return sendHtml(res, 200, renderLogin({ setupMissing: true }));
    }
    if (auth.rateLimited(auth.clientIp(req))) {
      if (isApi) return sendJson(res, 429, { ok: false, error: 'rate' });
      return sendHtml(res, 429, renderLogin({ error: 'محاولات كتير. استنى ربع ساعة وجرب تاني.' }));
    }
    if (!auth.checkPassword(body.password)) {
      if (isApi) return sendJson(res, 401, { ok: false, error: 'password' });
      return sendHtml(res, 401, renderLogin({ error: 'كلمة السر غلط' }));
    }
    if (isApi) return sendJson(res, 200, { ok: true }, auth.makeCookie());
    return redirect(res, '/' + ADMIN_SLUG, auth.makeCookie());
  }

  if (action === 'logout') {
    if (isApi) return sendJson(res, 200, { ok: true }, auth.clearCookie());
    return redirect(res, '/' + ADMIN_SLUG, auth.clearCookie());
  }

  if (action === 'save' && req.method === 'POST') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    if (pstore.storageMode() === 'local' && process.env.VERCEL) {
      return sendJson(res, 500, { ok: false, error: 'storage' });
    }
    const raw = await readBody(req);
    const body = parseBody(raw, req);
    const normalized = normalizeList(body.products);
    if (normalized.errors.length) {
      return sendJson(res, 400, {
        ok: false,
        error: 'variants',
        message: 'Validation failed and nothing was saved. ' + normalized.errors.join(' '),
        details: normalized.errors
      });
    }
    const list = normalized.list;
    if (!list.length) return sendJson(res, 400, { ok: false, error: 'empty' });

    const heroWasSent = Array.isArray(body.heroProductSlugs);
    let heroWriteNeeded = heroWasSent;
    if (heroWasSent && !db.dbConfigured()) {
      /* من غير قاعدة بيانات (وضع Blob — زي بيئة Preview) اختيارات البانر
         بتتقرا من إعدادات ثابتة ومفيش مخزن إعدادات يتكتب فيه تعديلها.
         اللوحة بتبعت heroProductSlugs مع كل حفظ، فبنرفض الحفظ بس لو
         الاختيارات اتغيّرت فعلاً عن المخزّنة؛ أما حفظ المنتجات نفسه
         فبيتكتب على Blob عادي ولازم يعدّي. */
      const settings = await currentStoreSettings();
      const availableSlugs = new Set(list.map((p) => p.slug));
      /* بنقارن الطرفين بعد تنقيح متماثل: الـ slugs المخزّنة ممكن
         تحمل قيم قديمة (منتج اتمسح، تكرار، مسافات) واللوحة ماتقدرش
         تعبّر إلا عن منتجات موجودة، فالفرق الشكلي ده مش تغيير
         فعلي في اختيار البانر وماينفعش يمنع حفظ المنتجات. */
      const canonicalSlugs = (arr) => [...new Set(
        (Array.isArray(arr) ? arr : [])
          .filter((slug) => typeof slug === 'string')
          .map((slug) => slug.trim())
          .filter((slug) => availableSlugs.has(slug))
      )].slice(0, 4);
      const currentSlugs = canonicalSlugs(settings.heroProductSlugs);
      const sentSlugs = canonicalSlugs(body.heroProductSlugs);
      if (JSON.stringify(sentSlugs) !== JSON.stringify(currentSlugs)) {
        return sendJson(res, 500, { ok: false, error: 'settings-storage' });
      }
      heroWriteNeeded = false;
    }

    try {
      await pstore.writeProductsRaw(list);

      if (heroWriteNeeded) {
        const settings = await currentStoreSettings();
        const availableSlugs = new Set(list.map((p) => p.slug));
        const heroProductSlugs = [...new Set(
          body.heroProductSlugs
            .filter((slug) => typeof slug === 'string')
            .map((slug) => slug.trim())
            .filter((slug) => availableSlugs.has(slug))
        )].slice(0, 4);

        const d = await db.getDb();
        if (!d || typeof d.writeSettings !== 'function') {
          return sendJson(res, 500, { ok: false, error: 'settings-storage' });
        }
        await d.writeSettings({ ...settings, heroProductSlugs });
      }

      return sendJson(res, 200, { ok: true, products: list });
    } catch (e) {
      console.error('[admin] save failed:', e && e.message);
      return sendJson(res, 500, { ok: false, error: 'storage' });
    }
  }

  if (action === 'upload' && req.method === 'POST') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    const raw = await readBody(req);
    const body = parseBody(raw, req);
    const dataUrl = String(body.data || '');
    const m = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return sendJson(res, 400, { ok: false, error: 'format' });
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) return sendJson(res, 400, { ok: false, error: 'size' });
    const ext = m[1].indexOf('png') !== -1 ? 'png' : (m[1].indexOf('webp') !== -1 ? 'webp' : 'jpg');
    const name = 'p-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.' + ext;
    try {
      const url = await pstore.uploadImage(buf, m[1], name);
      return sendJson(res, 200, { ok: true, url: url });
    } catch (e) {
      console.error('[admin] upload failed:', e && e.message);
      return sendJson(res, 500, { ok: false, error: 'storage' });
    }
  }

  /* ---------- الصفحة ---------- */
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method' });
  if (!auth.configured()) return sendHtml(res, 200, renderLogin({ setupMissing: true }));
  if (!auth.isAuthed(req)) {
    const err = q.e === '1' ? 'كلمة السر غلط' : '';
    return sendHtml(res, 200, renderLogin({ error: err }));
  }
  let products = [];
  try { products = await currentProducts(); } catch (e) { products = BUNDLED; }
  const settings = await currentStoreSettings();
  return sendHtml(res, 200, renderPanel({
    products: products,
    heroProductSlugs: Array.isArray(settings.heroProductSlugs) ? settings.heroProductSlugs : [],
    storeName: STORE.storeName,
    storageMode: pstore.storageMode(),
    ordersDb: db.dbConfigured()
  }));
};

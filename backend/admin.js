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
const { STORE, slugify, normalizeFallback, loadStore } = require('./store');
const db = require('./db');
const { normalizeVariants, sizeToken } = require('./variant-normalize');
const notify = require('./notifications');

/* القيم الافتراضية للمتجر: بتتملّي بيها حقول المنتج الناقصة في اللوحة،
   عشان الحفظ ميمسحش السعر ولا المقاسات ولا الألوان */
const DEFAULTS = STORE.defaults || {};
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
  /* المقاسات الفاضية بتفضل فاضية: مفيش استبدال صامت بـ 32-44،
     والحفظ هيطلب مقاسات صريحة بخطأ واضح. */
  if (!(Array.isArray(out.colors) && out.colors.length) && DEFAULT_COLORS.length) {
    out.colors = DEFAULT_COLORS.map((c) => ({ ...c }));
  }
  return out;
}
const BUNDLED = require('../data/products.json');

const MAX_PRODUCTS = 60;
const MAX_IMAGE_BYTES = 1024 * 1024;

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
  /* أكتر من الحد = خطأ صريح ورفض للحفظ كله — ممنوع نقصّ
     القائمة بصمت ونرمي منتجات من آخرها */
  if (Array.isArray(list) && list.length > MAX_PRODUCTS) {
    return {
      list: [],
      code: 'too-many-products',
      errors: ['Catalog has ' + list.length + ' products; the maximum is ' + MAX_PRODUCTS +
        '. Nothing was saved and nothing was truncated. Remove products, then save again.']
    };
  }
  for (const raw of (Array.isArray(list) ? list : [])) {
    if (!raw || typeof raw !== 'object') continue;
    const title = str(raw.title, 120);
    // ممنوع نرمي منتج عنده عروض سليمة حتى لو الـ price ناقص — ناخده من أول عرض
    const price = Math.round(num(raw.price)) || firstOfferPrice(raw.offers);
    if (!title) continue;
    if (!(price > 0)) {
      errors.push('Product "' + title + '": a valid explicit price is required; ' +
        'no default price is applied. Set the price, then save again.');
      continue;
    }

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
    const invalidSizes = [];
    (Array.isArray(raw.sizes) ? raw.sizes : []).forEach((s) => {
      const t = sizeToken(s);
      if (t === null) invalidSizes.push(String(s));
      else if (sizes.indexOf(t) === -1) sizes.push(t);
    });
    if (invalidSizes.length) {
      errors.push('Product "' + title + '" (' + slug + '): invalid size(s) ' +
        invalidSizes.join(', ') + '. Use numeric sizes (e.g. 32, 100, 132) ' +
        'or letter sizes (S, M, L, XL, 2XL), then save again.');
    }
    if (!sizes.length) {
      errors.push('Product "' + title + '" (' + slug + '): at least one valid size ' +
        'is required; empty sizes are not replaced with defaults. ' +
        'Add sizes, then save again.');
    }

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

    // المقاسات الفعلية هي مقاسات المنتج الصريحة فقط؛ الفاضية/غير
    // الصالحة خطأ حفظ صريح فوق، مش افتراضي صامت.
    const effectiveSizes = sizes;
    const vres = normalizeVariants(raw.variants, colors, effectiveSizes, { strict: true });
    for (const e of vres.errors) {
      errors.push('Product "' + (title || slug) + '" (' + slug + '): ' + e);
    }
    const variants = vres.variants;

    const images = [];
    (Array.isArray(raw.images) ? raw.images : []).forEach((src) => {
      const s = String(src || '').trim();
      if (!s || s.length > 500) return;
      if (!/^(https?:\/\/|\/assets\/|\/uploads\/|\/api\/media\/|assets\/)/i.test(s)) return;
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
      sizeChart: require('./size-finder').normalizeChart(raw.sizeChart, effectiveSizes),
      colors: colors,
      variants: variants,
      images: images,
      active: raw.active !== false,
      /* undefined = اللوحة ما بعتتش تصنيف، فيتحافظ على المخزّن */
      categoryId: raw.categoryId === undefined ? undefined : (raw.categoryId || null),
      typeId: raw.typeId === undefined ? undefined : (raw.typeId || null)
    });
  }
  return { list: out, errors };
}

/* المنتجات اللي بتظهر في اللوحة: المحفوظة، وإلا النسخة المدمجة */
async function currentProducts() {
  const state = await currentCatalogState();
  return state.products;
}

/* حالة الكتالوج كاملة مع إصدارها التفاؤلي: الإصدار من
   catalog_meta (0 لو لسه مفيش حفظ)، والمنتجات معاد تجميعها
   من products + variants. من غير قاعدة بيانات بنعرض المدمج
   للقراءة بس والإصدار null. */
async function currentCatalogState() {
  let list = BUNDLED;
  let version = null;
  let supported = false;
  if (db.dbConfigured()) {
    try {
      const d = await db.getDb();
      if (d) {
        const raw = await d.readCatalog();
        if (raw.list && raw.list.length) list = raw.list;
        version = raw.version;
        supported = true;
      }
    } catch (e) {
      console.error('[admin] read failed:', e && e.message);
    }
  }
  /* كمّل الحقول الناقصة من العروض والافتراضيات قبل ما تتعرض في اللوحة */
  return { products: list.map(withEffectiveDefaults), catalogVersion: version, concurrencySupported: supported };
}

/* إعدادات المتجر الحالية، ومنها اختيارات البانر */
async function currentStoreSettings() {
  const state = await currentSettingsState();
  return state.settings;
}

/* الإعدادات مع إصدارها: القيمة المدمجة بالافتراضيات زي
   currentStoreSettings بالظبط، والإصدار من مستند الإعدادات
   نفسه (null بره وضع قاعدة البيانات). */
async function currentSettingsState() {
  let settings;
  try {
    settings = await loadStore();
  } catch (e) {
    console.error('[admin] settings read failed:', e && e.message);
    settings = STORE;
  }
  let version = null;
  if (db.dbConfigured()) {
    try {
      const d = await db.getDb();
      if (d && typeof d.readSettingsState === 'function') {
        const raw = await d.readSettingsState();
        version = raw.version;
      }
    } catch (e) {
      console.error('[admin] settings state read failed:', e && e.message);
    }
  }
  return { settings, settingsVersion: version };
}

function validVersion(v) {
  return Number.isInteger(v) && v >= 0 ? v : null;
}

const CONFLICT_MESSAGE = 'The catalog changed in another session after this panel was loaded. ' +
  'Nothing from this save was written over it. Reload the panel, review the current data, and save again.';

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
    status: o.status || 'pending',
    receivedAt: o.receivedAt || null,
    stockState: o.stockState || null
  };
}

function csvCell(v) {
  let s = String(v == null ? '' : v);
  /* حماية من حقن صيغ جداول البيانات (CSV formula injection):
     حقول العميل (الاسم/العنوان/الملاحظات) بتيجي من نموذج طلب
     عام، ولو قيمة نصية بدأت بـ = أو + أو - أو @ (بعد مسافات
     محتملة) بتتحول لصيغة حية لما الأدمن يفتح التصدير في
     Excel/Sheets. بنسبقها بـ ' عشان تتقرا كنص حرفي زي ما هي.
     القيم الرقمية الحقيقية (الإجمالي/العدد) مش بتتلمس. */
  if (typeof v === 'string' && /^\s*[=+\-@\t\r]/.test(s)) s = "'" + s;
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
  const head = ['رقم الطلب', 'التاريخ', 'الاسم', 'التليفون', 'المحافظة', 'العنوان', 'المنتجات', 'العدد', 'الإجمالي (ج.م)', 'ملاحظات', 'الحالة', 'تاريخ الاستلام'];
  const lines = [head.map(csvCell).join(',')];
  for (const o of orders) {
    const items = (Array.isArray(o.items) ? o.items : [])
      .map((i) => `${i.title} - مقاس ${i.size} - ${i.color} - عدد ${i.qty} - ${i.linePrice !== undefined ? i.linePrice : i.price} ج.م`)
      .join(' + ');
    const qty = (Array.isArray(o.items) ? o.items : []).reduce((a, i) => a + (Number(i.qty) || 0), 0);
    lines.push([
      o.orderId, fmtDate(o.at), o.name, o.phone,
      o.governorateLabel || o.governorate, o.address,
      items, qty, o.total, o.notes || '',
      o.status || 'pending', o.receivedAt ? fmtDate(o.receivedAt) : ''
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
    const catalogState = await currentCatalogState();
    const settingsState = await currentSettingsState();
    const settings = settingsState.settings;
    let taxonomy = { categories: [], clothingTypes: [] };
    if (db.dbConfigured()) {
      try {
        const d = await db.getDb();
        if (d) taxonomy = await d.readTaxonomy();
      } catch (e) { console.error('[admin] taxonomy:', e && e.message); }
    }
    return sendJson(res, 200, {
      ok: true,
      products: catalogState.products,
      heroProductSlugs: Array.isArray(settings.heroProductSlugs) ? settings.heroProductSlugs : [],
      catalogVersion: catalogState.catalogVersion,
      settingsVersion: settingsState.settingsVersion,
      concurrency: catalogState.concurrencySupported ? 'optimistic' : 'unsupported',
      storage: db.dbConfigured() ? 'mongodb' : 'none',
      ordersDb: db.dbConfigured(),
      categories: taxonomy.categories,
      clothingTypes: taxonomy.clothingTypes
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
      if (!d || typeof d.transitionOrder !== 'function') {
        return sendJson(res, 500, { ok: false, error: 'db' });
      }
      const r = await d.transitionOrder(orderId, status, 'admin');
      if (!r.ok && r.error === 'not-found') {
        return sendJson(res, 404, { ok: false, error: 'not-found', message: 'Order not found.' });
      }
      if (!r.ok && r.error === 'stock') {
        return sendJson(res, 409, {
          ok: false, error: 'stock',
          message: 'Not enough counted stock to move this order out of returned. Nothing was changed.'
        });
      }
      if (!r.ok) {
        return sendJson(res, 409, { ok: false, error: r.error || 'conflict', message: CONFLICT_MESSAGE });
      }
      return sendJson(res, 200, { ok: true, orderId, status });
    } catch (e) {
      console.error('[admin] order-status:', e && e.message);
      return sendJson(res, 500, { ok: false, error: 'db' });
    }
  }

  /* ---------- تقارير الخادم (received بس لصافي المبيعات) ---------- */
  if (action === 'reports') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    if (!db.dbConfigured()) return sendJson(res, 200, { ok: true, db: false, reports: null });
    try {
      const d = await db.getDb();
      const days = Math.min(90, Math.max(1, parseInt(q.days, 10) || 30));
      const reports = d ? await d.reports({ days }) : null;
      return sendJson(res, 200, { ok: true, db: true, reports });
    } catch (e) {
      console.error('[admin] reports:', e && e.message);
      return sendJson(res, 500, { ok: false, error: 'db' });
    }
  }

  /* ---------- الأقسام وأنواع الملابس ---------- */
  if (action === 'taxonomy') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    if (!db.dbConfigured()) {
      return sendJson(res, 200, { ok: true, db: false, categories: [], clothingTypes: [] });
    }
    try {
      const d = await db.getDb();
      const taxonomy = d ? await d.readTaxonomy() : { categories: [], clothingTypes: [] };
      return sendJson(res, 200, { ok: true, db: true, ...taxonomy });
    } catch (e) {
      console.error('[admin] taxonomy:', e && e.message);
      return sendJson(res, 500, { ok: false, error: 'db' });
    }
  }

  if (action === 'taxonomy-save' && req.method === 'POST') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    /* Phase 1 safety freeze: taxonomy has no UI consumer and the old
       save/delete path was neither validated nor concurrency-safe.
       Reads above remain available; editing fails explicitly before
       parsing a payload, opening the DB, or writing/deleting records. */
    return sendJson(res, 503, {
      ok: false,
      error: 'taxonomy-unavailable',
      message: 'Taxonomy editing is temporarily unavailable until a validated, ' +
        'concurrency-safe implementation and UI are available.'
    });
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

  /* ---------- إشعارات التليفون (Web Push) ---------- */
  if (action.indexOf('push-') === 0) {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    const cfg = notify.vapidConfig();
    if (action === 'push-public-key') {
      return sendJson(res, 200, { ok: true, configured: cfg.configured, publicKey: cfg.publicKey || null });
    }
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method' });
    if (!db.dbConfigured()) return sendJson(res, 400, { ok: false, error: 'no-db' });
    const body = parseBody(await readBody(req), req);
    try {
      const d = await db.getDb();
      if (action === 'push-subscribe') {
        if (!notify.validSubscription(body.subscription)) {
          return sendJson(res, 400, { ok: false, error: 'invalid-subscription' });
        }
        await d.upsertPushSubscription(notify.subscriptionDoc(
          body.subscription, headers['user-agent']));
        return sendJson(res, 200, { ok: true, configured: cfg.configured });
      }
      if (action === 'push-unsubscribe') {
        const endpoint = String(body.endpoint || '');
        if (endpoint) await d.deletePushSubscription(endpoint);
        return sendJson(res, 200, { ok: true });
      }
      if (action === 'push-test') {
        if (!cfg.configured) return sendJson(res, 200, { ok: false, error: 'not-configured' });
        const r = await notify.sendToAll(d, {
          title: 'Redline 🔔', body: 'الإشعارات شغالة — ده إشعار تجريبي',
          tag: 'test', url: '/rl-ops-7k2x9/react'
        });
        return sendJson(res, 200, { ok: true, sent: r.sent });
      }
      return sendJson(res, 404, { ok: false, error: 'unknown-action' });
    } catch (e) {
      console.error('[admin] push:', e && e.message);
      return sendJson(res, 500, { ok: false, error: 'push' });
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
      auth.recordFailedLogin(auth.clientIp(req));
      if (isApi) return sendJson(res, 401, { ok: false, error: 'password' });
      return sendHtml(res, 401, renderLogin({ error: 'كلمة السر غلط' }));
    }
    auth.clearFailedLogins(auth.clientIp(req));
    if (isApi) return sendJson(res, 200, { ok: true }, auth.makeCookie());
    return redirect(res, '/' + ADMIN_SLUG, auth.makeCookie());
  }

  /* تسجيل الخروج POST بس: رابط GET خارجي مايقدرش يخرج الأدمن
     (الكوكي SameSite=Lax بيتبعت مع التنقل العلوي). العميلان
     (اللوحة القديمة وReact) بيستخدموا POST أصلًا. */
  if (action === 'logout') {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method' });
    if (isApi) return sendJson(res, 200, { ok: true }, auth.clearCookie());
    return redirect(res, '/' + ADMIN_SLUG, auth.clearCookie());
  }

  if (action === 'save' && req.method === 'POST') {
    if (!auth.isAuthed(req)) return sendJson(res, 401, { ok: false, error: 'auth' });
    if (!db.dbConfigured()) {
      /* مفيش Blob/ملف محلي بعد إعادة التصميم: الحفظ محتاج قاعدة */
      return sendJson(res, 500, { ok: false, error: 'storage' });
    }
    const raw = await readBody(req);
    const body = parseBody(raw, req);
    const normalized = normalizeList(body.products);
    if (normalized.errors.length) {
      return sendJson(res, 400, {
        ok: false,
        error: normalized.code || 'variants',
        message: 'Validation failed — nothing was saved. Each line below names the product and the exact variant to fix: ' +
          'open that product in the editor, fix the value or delete that variant, then save again. ' +
          normalized.errors.join(' '),
        details: normalized.errors
      });
    }
    const list = normalized.list;
    if (!list.length) {
      return sendJson(res, 400, {
        ok: false, error: 'empty',
        message: 'The catalog is empty; at least one product is required. Nothing was saved.'
      });
    }

    /* حماية التزامن التفاؤلي (وضع قاعدة البيانات بس): الحفظ
       لازم يحمل إصدار الكتالوج اللي اللوحة اتحمّلت بيه، وإصدار
       الإعدادات لو البانر جاي معاه. غياب الإصدار أو قدمه =
       تعارض صريح 409 من غير أي كتابة — مفيش تجاوز صامت. */
    const expectedCatalogVersion = validVersion(body.catalogVersion);
    const expectedSettingsVersion = validVersion(body.settingsVersion);
    if (expectedCatalogVersion === null ||
        (Array.isArray(body.heroProductSlugs) && expectedSettingsVersion === null)) {
      return sendJson(res, 409, {
        ok: false,
        error: 'conflict',
        message: CONFLICT_MESSAGE
      });
    }

    const heroWriteNeeded = Array.isArray(body.heroProductSlugs);

    try {
      let newCatalogVersion = expectedCatalogVersion;
      let newSettingsVersion = expectedSettingsVersion;

      {
        /* فحص الإصدار (catalog_meta CAS) قبل أي كتابة: تعارض =
           صفر كتابات. الـ diff نفسه في طبقة البيانات. */
        const d0 = await db.getDb();
        if (!d0) return sendJson(res, 500, { ok: false, error: 'storage' });
        let wr;
        try {
          wr = await d0.saveCatalog(list, { expectedVersion: expectedCatalogVersion });
        } catch (e) {
          if (e && e.code === 'sku-duplicate') {
            return sendJson(res, 400, { ok: false, error: 'variants', message: e.message });
          }
          throw e;
        }
        if (!wr.ok) {
          if (wr.conflict) {
            return sendJson(res, 409, {
              ok: false,
              error: 'conflict',
              message: CONFLICT_MESSAGE
            });
          }
          return sendJson(res, 500, { ok: false, error: 'storage' });
        }
        newCatalogVersion = wr.version;
      }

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
        if (typeof d.writeSettingsIfVersion === 'function') {
          const sw = await d.writeSettingsIfVersion({ ...settings, heroProductSlugs }, expectedSettingsVersion);
          if (!sw.ok) {
            if (sw.conflict) {
              /* المنتجات اتحفظت فعليًا (وإصدارها اتقدّم)، بس
                 اختيار البانر ده ما اتكتبش فوق اختيار أحدث —
                 بنقول ده صراحة بدل ما ندّعي فشل أو نجاح كامل. */
              return sendJson(res, 409, {
                ok: false,
                error: 'conflict',
                message: 'Your products were saved, but the hero selection changed in another session and was not overwritten. ' +
                  'Reload the panel and save the hero selection again.',
                catalogVersion: newCatalogVersion
              });
            }
            return sendJson(res, 500, { ok: false, error: 'settings-storage' });
          }
          newSettingsVersion = sw.version;
        } else {
          await d.writeSettings({ ...settings, heroProductSlugs });
        }
      }

      return sendJson(res, 200, {
        ok: true,
        products: list,
        catalogVersion: newCatalogVersion,
        settingsVersion: newSettingsVersion
      });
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
    /* البايتات الفعلية لازم تطابق نوع الصورة المعلن (magic
       bytes) — النوع المعلن لوحده مش دليل إن المحتوى صورة. */
    const magicOk =
      (m[1] === 'image/png'
        ? buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
          buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
        : m[1] === 'image/webp'
          ? buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP'
          : buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff);
    if (!magicOk) return sendJson(res, 400, { ok: false, error: 'format' });
    const ext = m[1].indexOf('png') !== -1 ? 'png' : (m[1].indexOf('webp') !== -1 ? 'webp' : 'jpg');
    const name = 'p-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.' + ext;
    try {
      if (!db.dbConfigured()) return sendJson(res, 500, { ok: false, error: 'storage' });
      const d = await db.getDb();
      if (!d) return sendJson(res, 500, { ok: false, error: 'storage' });
      const media = await d.putMedia(buf, { kind: 'product', contentType: m[1], filename: name });
      return sendJson(res, 200, { ok: true, url: media.url, mediaId: media.id });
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
  let catalogState = { products: BUNDLED, catalogVersion: null };
  try { catalogState = await currentCatalogState(); } catch (e) { /* النسخة المدمجة */ }
  const settingsState = await currentSettingsState();
  const settings = settingsState.settings;
  return sendHtml(res, 200, renderPanel({
    products: catalogState.products,
    heroProductSlugs: Array.isArray(settings.heroProductSlugs) ? settings.heroProductSlugs : [],
    catalogVersion: catalogState.catalogVersion,
    settingsVersion: settingsState.settingsVersion,
    storeName: STORE.storeName,
    storageMode: db.dbConfigured() ? 'mongodb' : 'none',
    ordersDb: db.dbConfigured()
  }));
};

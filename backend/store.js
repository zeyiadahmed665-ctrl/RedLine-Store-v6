'use strict';
/* =========================================================
   store.js — مصدر المنتجات وقت التشغيل (Runtime data layer)
   المنتجات بتيجي من قاعدة البيانات الجديدة (products + variants
   منفصلة، بتتجمع في الكود)، ومعاها fallback قراءة فقط على
   data/products.json المدمجة لو القاعدة فاضية/مش متاحة.
   مفيش Blob، ومفيش ترحيل أو بذر عند القراءة أبدًا.
   ========================================================= */
const STORE = require('../data/store.json');
const FALLBACK_RAW = require('../data/products.json');
const { normalizeVariants, sizeToken } = require('./variant-normalize');
const database = require('./db');

const D = STORE.defaults || {};

/* ───────────────────────── نصوص وأرقام ───────────────────────── */

const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

function normalizeDigits(v) {
  return String(v == null ? '' : v).replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => AR_DIGITS[d] || d);
}
function toNumber(v) {
  const s = normalizeDigits(v).replace(/[^\d.]/g, '');
  if (!s) return null;
  const n = parseFloat(s);
  return isFinite(n) ? n : null;
}
function splitList(v) {
  return String(v == null ? '' : v)
    .split(/[,\u060C;\n\r|]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}
/* ───────────────────── تحويل الاسم لرابط (slug) ───────────────────── */

const TRANSLIT = {
  'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ٱ': 'a', 'ب': 'b', 'ت': 't', 'ث': 'th',
  'ج': 'g', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'س': 's',
  'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f',
  'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'و': 'w', 'ي': 'y',
  'ى': 'a', 'ة': 'a', 'ء': '', 'ئ': 'e', 'ؤ': 'o',
  '\u064B': '', '\u064C': '', '\u064D': '', '\u064E': '', '\u064F': '',
  '\u0650': '', '\u0651': '', '\u0652': '', '\u0640': ''
};

function slugify(input) {
  const s = String(input == null ? '' : input).trim().toLowerCase();
  let out = '';
  for (const ch of s) out += Object.prototype.hasOwnProperty.call(TRANSLIT, ch) ? TRANSLIT[ch] : ch;
  out = out
    .normalize('NFKD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  if (out.length > 60) out = out.slice(0, 60).replace(/-+$/, '');
  return out;
}

/* ───────────────────────── روابط الصور ───────────────────────── */

function isHttpUrl(u) {
  return /^https?:\/\/[^\s]+$/i.test(String(u || '').trim());
}
function isGoogleImage(u) {
  return /^https?:\/\/(drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com|lh3\.googleusercontent\.com|lh[3-6]\.googleusercontent\.com)\//i.test(String(u || ''));
}
// لينك مشاركة Drive -> رابط صورة مباشر
function driveToDirect(url) {
  const u = String(url || '').trim();
  const m =
    u.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]{10,})/) ||
    u.match(/drive\.google\.com\/(?:open|uc|thumbnail)\?(?:[^#]*&)?id=([A-Za-z0-9_-]{10,})/) ||
    u.match(/drive\.usercontent\.google\.com\/download\?(?:[^#]*&)?id=([A-Za-z0-9_-]{10,})/);
  if (!m) return u;
  return 'https://lh3.googleusercontent.com/d/' + m[1] + '=w1600';
}
function normalizeImage(src) {
  const v = String(src || '').trim();
  if (!v) return '';
  if (/^(https?:)?\/\//i.test(v) || v.indexOf('data:') === 0) return driveToDirect(v);
  return '/' + v.replace(/^\/+/, '');
}
function normalizeImages(raw) {
  const lines = String(raw == null ? '' : raw).split(/[\n\r]+/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (const line of lines) {
    for (const part of line.split(/[\s]+/).filter(Boolean)) {
      if (!isHttpUrl(part) && !/^assets\//.test(part)) continue;
      const url = normalizeImage(part);
      if (url) out.push(url);
    }
  }
  return [...new Set(out)];
}

/* ───────────────────────── الألوان ───────────────────────── */

const COLOR_HEX = {
  'كحلي': '#22304d', 'navy': '#22304d',
  'بيج': '#d6bd9b', 'beige': '#d6bd9b',
  'اسود': '#151515', 'أسود': '#151515', 'black': '#151515',
  'رمادي': '#8b9096', 'grey': '#8b9096', 'gray': '#8b9096',
  'رمادي فاتح': '#c6c9ce', 'light grey': '#c6c9ce', 'light gray': '#c6c9ce',
  'رمادي غامق': '#4b5057', 'dark grey': '#4b5057',
  'زيتي': '#6b7048', 'olive': '#6b7048', 'كارجو': '#6b7048', 'cargo': '#6b7048',
  'ابيض': '#f2f0ea', 'أبيض': '#f2f0ea', 'white': '#f2f0ea',
  'بني': '#6b4a32', 'brown': '#6b4a32',
  'ازرق': '#1f4f8f', 'أزرق': '#1f4f8f', 'blue': '#1f4f8f',
  'اخضر': '#2f5d43', 'أخضر': '#2f5d43', 'green': '#2f5d43',
  'احمر': '#a51f2a', 'أحمر': '#a51f2a', 'red': '#a51f2a',
  'جملي': '#b08d57', 'camel': '#b08d57'
};
const DEFAULT_COLORS = Array.isArray(D.colors) ? D.colors : [];

function normalizeColors(raw) {
  const names = splitList(raw);
  if (!names.length) return DEFAULT_COLORS.slice();
  return names.map((name, i) => {
    const key = name.trim().toLowerCase();
    const known = DEFAULT_COLORS.find(
      (c) => String(c.name || '').toLowerCase() === key || String(c.id || '').toLowerCase() === key
    );
    if (known) return known;
    return {
      id: slugify(name) || 'c' + (i + 1),
      name,
      hex: COLOR_HEX[key] || COLOR_HEX[name.trim()] || '#8b9096'
    };
  });
}

/* ───────────────────────── عروض الكمية ───────────────────────── */

// "2=1200, 3=1750" | "2:1200 / 3:1750" | "2 قطعة 1200، 3 قطع 1750"
function parseOffers(raw) {
  const s = normalizeDigits(String(raw == null ? '' : raw));
  if (!s.trim()) return [];
  const out = [];
  const re = /(\d+)\s*(?:قطعة|قطع|حبة|pcs?|x)?\s*[=:>\-\u2013\u2014×*]\s*(\d+(?:\.\d+)?)/gi;
  let m;
  while ((m = re.exec(s))) {
    const qty = parseInt(m[1], 10);
    const price = parseFloat(m[2]);
    if (qty > 1 && isFinite(price) && price > 0) out.push({ qty, price });
  }
  return out;
}

/* ───────────────── المقاسات (بما فيها المدى زي 32-44) ───────────────── */

// "32,34,36" | "32 - 44" | "32–44" | "من 32 لـ 44" | أرقام عربية
function parseSizes(raw) {
  const list = Array.isArray(raw) ? raw.join(',') : raw;
  const tokens = splitList(list);
  const out = [];
  for (const token of tokens) {
    const s = normalizeDigits(token);
    // مدى مقاسات: 32-44 / 32 – 44 / 32 لـ 44 / 32 to 44
    const range = s.match(/^(\d+)\s*(?:-|\u2013|\u2014|to|\u0644|\u0625\u0644\u0649|\u0627\u0644\u0649)\s*(\d+)$/i);
    if (range) {
      let a = Number(range[1]);
      let b = Number(range[2]);
      if (a > b) { const t = a; a = b; b = t; }
      const step = (a % 2 === 0 && b % 2 === 0) ? 2 : 1;
      for (let n = a; n <= b && out.length < 40; n += step) { const t = sizeToken(n); if (t !== null) out.push(t); }
      continue;
    }
    const t = sizeToken(s);
    if (t !== null) out.push(t);
  }
  return [...new Set(out)];
}

/* ───────────────── بناء المنتج (شكل الموقع) ───────────────── */

function buildProduct(fields) {
  // عروض الكمية من المنتج نفسه فقط: مفيش عروض افتراضية بتتحقن
  // (كانت بتعيد تسعير أي منتج غير 650 صامتًا). منتج بلا سعر
  // صريح = بلا عروض، وبيتفلتر بره normalizeFallback.
  const offers = [];
  const base = toNumber(fields.price);
  if (base && base > 0) offers.push({ qty: 1, price: base });

  const extras = Array.isArray(fields.extraOffers) ? fields.extraOffers : [];

  for (const o of extras) {
    if (!offers.some((x) => x.qty === o.qty)) offers.push(o);
  }
  offers.sort((a, b) => a.qty - b.qty);

  // المقاسات من المنتج نفسه فقط: الفاضية/غير الصالحة ما بتتحولش
  // لافتراضي 32-44 (الحفظ من اللوحة بيرفضها بخطأ صريح).
  const sizes = parseSizes(Array.isArray(fields.sizes) ? fields.sizes : []);

  // جدول المقاسات الرقمي يظهر فقط لو فيه مقاسات رقمية مطابقة؛
  // منتج المقاسات الحرفية ما يعرضش جدولًا رقميًا.
  /* جدول المنتج من الأدمن لو اتحط، وإلا جدول مقاسات المتجر
     الموجود أصلًا (data/store.json) — مفيش أرقام مخترعة. */
  const ownChart = require('./size-finder').normalizeChart(fields.sizeChart, sizes);
  const chart = ownChart.length ? ownChart : (Array.isArray(D.sizeChart) ? D.sizeChart : []);
  const sizeChart = chart.filter((r) => sizes.indexOf(Number(r.size)) !== -1);

  // نفس قاعدة اللوحة بالظبط (variant-normalize): المتغيرات السليمة بتعدّي
  // كاملة، وغير السليمة بتستبعد هنا بس عشان الموقع ميقعش من بيانات قديمة —
  // الحفظ من اللوحة هو اللي بيرفضها بخطأ واضح
  const variants = normalizeVariants(
    fields.variants,
    Array.isArray(fields.colors) ? fields.colors : [],
    sizes,
    { strict: false }
  ).variants;

  return {
    id: fields.id || null,
    categoryId: fields.categoryId || null,
    typeId: fields.typeId || null,
    slug: fields.slug,
    title: fields.title,
    // النصوص الإنجليزية (اختيارية) — بتترجع للعربي لو فاضية
    en: {
      title: String(fields.titleEn || '').trim(),
      subtitle: String(fields.subtitleEn || '').trim(),
      description: String(fields.descriptionEn || '').trim()
    },
    active: fields.active !== false,
    subtitle: fields.subtitle || '',
    description: fields.description || '',
    images: fields.images && fields.images.length ? fields.images : ['/assets/img/placeholder.svg'],
    offers,
    price: offers.length ? offers[0].price : 0,
    colors: fields.colors,
    variants,
    sizes,
    sizeChart,
    sizeNote: D.sizeNote || '',
    badge: fields.badge || ''
  };
}


/* ───────────────── fallback من data/products.json ───────────────── */

function normalizeFallback(raw) {
  const seen = new Map();
  const out = [];
  for (const p of raw || []) {
    if (!p || !p.title) continue;
    let slug = slugify(p.slug) || slugify(p.title) || 'product';
    if (seen.has(slug)) {
      const n = seen.get(slug) + 1;
      seen.set(slug, n);
      slug = slug + '-' + n;
    } else {
      seen.set(slug, 1);
    }
    const offers = (Array.isArray(p.offers) && p.offers.length ? p.offers : [{ qty: 1, price: p.price }])
      .map((o) => ({ qty: Number(o.qty), price: Number(o.price) }))
      .filter((o) => o.qty > 0 && o.price > 0)
      .sort((a, b) => a.qty - b.qty);
    out.push(
      buildProduct({
        id: p.id || null,
        categoryId: p.categoryId || null,
        typeId: p.typeId || null,
        slug,
        title: p.title,
        price: offers.length ? offers[0].price : 0,
        extraOffers: offers.filter((o) => o.qty !== 1),
        colors: p.colors || DEFAULT_COLORS,
        variants: Array.isArray(p.variants) ? p.variants : [],
        sizes: Array.isArray(p.sizes) ? p.sizes : [],
        sizeChart: Array.isArray(p.sizeChart) ? p.sizeChart : [],
        images: (p.images || []).map(normalizeImage).filter(Boolean),
        subtitle: p.subtitle || '',
        description: p.description || '',
        titleEn: p.titleEn || p.title_en || '',
        subtitleEn: p.subtitleEn || p.subtitle_en || '',
        descriptionEn: p.descriptionEn || p.description_en || '',
        active: p.active !== false,
        badge: p.badge || ''
      })
    );
  }
  return out.filter((p) => p.offers.length);
}

async function loadStore() {
  if (!database.dbConfigured()) return STORE;

  try {
    const d = await database.getDb();
    if (!d) return STORE;

    const saved = await d.readSettings();
    if (saved && typeof saved === 'object') {
      return Object.assign({}, STORE, saved);
    }
    /* مفيش بذر عند القراءة: غياب مستند الإعدادات = افتراضيات
       مدمجة في الكود بس، والبذر الصريح مسؤولية setup-db.js. */
    return STORE;
  } catch (err) {
    console.warn('[store] إعدادات المتجر:', (err && err.message) || err);
    return STORE;
  }
}

async function loadProducts() {
  /* ١) منتجات لوحة التحكم — الأولوية الأولى */
  let loadFailed = false;
  try {
    if (database.dbConfigured()) {
      const d = await database.getDb();
      const raw = d ? (await d.readCatalog()).list : [];
      if (raw && raw.length) {
        const live = normalizeFallback(raw).filter((p) => p.active !== false);
        if (live.length) return { products: live, source: 'admin', error: null, stale: false };
      }
    }
  } catch (err) {
    loadFailed = true;
    console.warn('[store] منتجات لوحة التحكم:', (err && err.message) || err);
  }

  const fallback = normalizeFallback(FALLBACK_RAW).filter((p) => p.active !== false);
  /* الاحتياطي بسبب خطأ قراءة بيتميّز بعلامة عامة (من غير تسريب
     رسالة الاستثناء) عشان سقوط الكتالوج مايبقاش صامت؛ الاحتياطي
     بسبب كتالوج فاضي مش خطأ وبيفضل error:null. */
  return {
    products: fallback,
    source: 'fallback',
    error: loadFailed ? 'catalog-load-failed' : null,
    stale: false
  };
}

async function getProduct(slug) {
  const { products, source, error } = await loadProducts();
  const want = String(slug || '').trim().toLowerCase().replace(/\/+$/, '');
  const product = products.find((p) => p.slug === want) || null;
  return { product, products, source, error };
}

/* المخزون العام المعروض للعميل (طلب المالك: Live Stock):
   لكل variant لون×مقاس العدد المتاح وحالته فقط:
   state='in' متاح محسوب، 'out' محسوب ونفد (available=0)،
   'uncounted' موجود لكن غير محسوب/غير متتبع (available=null)،
   'inactive' تركيبة معطلة. غياب التركيبة من القائمة أصلًا =
   غير موجودة في بيانات المنتج (الواجهة تميّزها عن غير المحسوبة،
   ومنتج legacy بلا variants قائمته فارغة فكله غير متتبع).
   لا SKU ولا حدود تنبيه ولا أي حقل داخلي بيطلع بره. */
function publicStockOf(product) {
  const variants = product && Array.isArray(product.variants) ? product.variants : [];
  return variants.map((v) => {
    const counted = !v.needsStockCount &&
      typeof v.stock === 'number' && Number.isFinite(v.stock);
    const available = counted ? Math.max(0, Math.floor(v.stock)) : null;
    const state = v.active === false ? 'inactive'
      : !counted ? 'uncounted'
      : available > 0 ? 'in' : 'out';
    return {
      colorId: v.colorId,
      size: v.size,
      available: state === 'inactive' ? null : available,
      state
    };
  });
}

module.exports = {
  STORE,
  loadStore,
  loadProducts,
  getProduct,
  publicStockOf,
  normalizeFallback,
  slugify,
  driveToDirect,
  isGoogleImage,
  normalizeImage,
  normalizeImages,
  parseOffers,
  parseSizes,
  normalizeColors,
  toNumber
};

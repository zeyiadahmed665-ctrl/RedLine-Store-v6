/* =========================================================
   variantUtils.js — أدوات اللوحة (نسخ طبق الأصل من منطق
   السكربت القديم في backend/admin-render.js عشان سلوك
   المتغيرات والمقاسات والألوان يفضل متطابق مع الخادم)
   ========================================================= */

export function money(n) {
  return (Number(n) || 0).toLocaleString('en-US') + ' ج.م';
}

export function offersText(p) {
  const o = p.offers || [];
  if (!o.length) return '';
  return o.map((x) => x.qty + ' بـ ' + (Number(x.price) || 0).toLocaleString('en-US')).join(' · ');
}

/* slugOf: نسخة العميل القديمة (لإنشاء slug منتج جديد من الاسم) */
export function slugOf(s) {
  const map = { 'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'g', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'و': 'w', 'ي': 'y', 'ى': 'a', 'ة': 'a', 'ء': '', 'ئ': 'e', 'ؤ': 'o' };
  let out = '';
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    out += (map[ch] !== undefined ? map[ch] : ch);
  }
  return out.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

/* sizeToken: نفس قاعدة الخادم الموحدة (backend/variant-normalize.js):
   الرقم الصحيح 1..999 بيبقى رقم، والنص الرقمي الصحيح بيتحول لرقم،
   والمقاس الحرفي القياسي (XS..6XL) بيبقى uppercase — أي حاجة غير
   كده بترجع null. المقاسات الحرفية المخزّنة على منتجات موجودة
   (M/L/XL/2XL/3XL) لازم تعدّي زي ما هي بدل ما تسقط بصمت. */
export const LETTER_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL'];
export function sizeToken(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 && value <= 999 ? value : null;
  }
  if (typeof value === 'string') {
    const t = value.trim();
    if (/^\d+$/.test(t)) {
      const n = Number(t);
      return n >= 1 && n <= 999 ? n : null;
    }
    const u = t.toUpperCase();
    return LETTER_SIZES.indexOf(u) !== -1 ? u : null;
  }
  return null;
}

/* parseSizesDetailed: نفس منطق اللوحة القديمة — أرقام مفصولة
   بفواصل أو مدى زي 32-44، وكمان مقاسات حرفية قياسية زي
   M,L,XL,2XL — لكن التوكنات غير الصالحة بتتسمّى في invalid
   بدل ما تسقط بصمت، عشان المحرر يرفض ويقول إيه الغلط.
   المقاسات الصالحة بتتحسب بنفس الطريقة بالظبط زي قبل كده. */
export function parseSizesDetailed(v) {
  const out = [];
  const invalid = [];
  const norm = (s) => String(s).replace(/[\u0660-\u0669\u06F0-\u06F9]/g,
    (d) => String(d.charCodeAt(0) & 0xF));
  String(v || '').split(/[,\u060C;\n\r|]+/).forEach((rawTok) => {
    const original = rawTok.trim();
    const tok = norm(original);
    if (!tok) return;
    const r = tok.match(/^(\d+)\s*(?:-|–|—|to|ل)\s*(\d+)$/i);
    if (r) {
      let a = +r[1];
      let b = +r[2];
      if (a > b) { const t = a; a = b; b = t; }
      if (a < 1 || b > 999) { invalid.push(original); return; }
      const st = (a % 2 === 0 && b % 2 === 0) ? 2 : 1;
      for (let n = a; n <= b && out.length < 40; n += st) {
        const t = sizeToken(n);
        if (t !== null) out.push(t);
      }
      return;
    }
    const t = sizeToken(tok);
    if (t !== null) out.push(t);
    else invalid.push(original);
  });
  return { sizes: out.filter((t, i, a) => a.indexOf(t) === i), invalid };
}

/* نسخة مكتفية ذاتيًا بنفس قواعد parseSizesDetailed (من غير
   قائمة invalid) — خليهما متطابقتين عند أي تعديل */
export function parseSizes(v) {
  const out = [];
  const norm = (s) => String(s).replace(/[\u0660-\u0669\u06F0-\u06F9]/g,
    (d) => String(d.charCodeAt(0) & 0xF));
  String(v || '').split(/[,\u060C;\n\r|]+/).forEach((rawTok) => {
    const tok = norm(rawTok.trim());
    if (!tok) return;
    const r = tok.match(/^(\d+)\s*(?:-|–|—|to|ل)\s*(\d+)$/i);
    if (r) {
      let a = +r[1];
      let b = +r[2];
      if (a > b) { const t = a; a = b; b = t; }
      if (a < 1 || b > 999) return;
      const st = (a % 2 === 0 && b % 2 === 0) ? 2 : 1;
      for (let n = a; n <= b && out.length < 40; n += st) {
        const t = sizeToken(n);
        if (t !== null) out.push(t);
      }
      return;
    }
    const t = sizeToken(tok);
    if (t !== null) out.push(t);
  });
  return out.filter((t, i, a) => a.indexOf(t) === i);
}

/* بناء عروض المحرر: سعر قطعة/قطعتين/3 قطع من حقول الإدخال،
   مع الحفاظ على أي عرض موجود بكمية أكبر من 3 زي ما هو
   بالظبط (المحرر ملوش حقل ليه، فحذفه بصمت فقدان بيانات).
   حقل قطعتين/3 قطع الفاضي معناه إلغاء العرض قصدًا، لكن أي
   قيمة مكتوبة غير صالحة (صفر/سالب/مش رقم) خطأ صريح بدل ما
   العرض يسقط بصمت. بيرجع { offers } أو { error } بالعربي. */
export function buildEditorOffers({ price, price2Raw, price3Raw, existingOffers }) {
  const offers = [{ qty: 1, price }];
  const fields = [
    { qty: 2, raw: price2Raw, label: 'سعر قطعتين' },
    { qty: 3, raw: price3Raw, label: 'سعر 3 قطع' }
  ];
  for (const f of fields) {
    const raw = String(f.raw == null ? '' : f.raw).trim();
    if (raw === '') continue;
    const n = Number(raw);
    if (!isFinite(n) || !(n > 0)) {
      return { error: f.label + ' مش صالح («' + raw + '») — اكتب رقم أكبر من صفر أو سيب الحقل فاضي لإلغاء العرض' };
    }
    offers.push({ qty: f.qty, price: n });
  }
  (Array.isArray(existingOffers) ? existingOffers : []).forEach((o) => {
    if (o && typeof o === 'object' && Number(o.qty) > 3) offers.push({ ...o });
  });
  return { offers };
}

/* مسار صورة نسبي (assets/...) بيتحل غلط تحت مسار الأدمن
   (/rl-ops-7k2x9/react/assets/... = 404) — بنخليه من جذر
   الموقع. أي مسار مطلق أو رابط كامل بيعدّي زي ما هو. */
export function adminImageSrc(src) {
  const s = String(src == null ? '' : src).trim();
  if (/^\.?\/?assets\//i.test(s) && s.charAt(0) !== '/') return '/' + s.replace(/^\.\//, '');
  return s;
}

/* منتج تالف في القائمة (null أو قيمة مش كائن): اللوحة تعرض
   صف تحذير بدل ما تنهار على p.images */
export function isProductObject(p) {
  return !!p && typeof p === 'object' && !Array.isArray(p);
}

/* اختيار البانر: المنتج المتوقف ما يختارش جديد، لكن لو هو
   مختار أصلًا لازم يقدر يتشال (إلغاء الاختيار دايمًا متاح) */
export function heroToggleBlocked({ active, selected, selectedCount }) {
  if (selected) return false;
  return active === false || selectedCount >= 4;
}

/* ---------- متغيرات المنتج (لون × مقاس) ---------- */

export function variantKey(colorId, size) {
  const t = sizeToken(size);
  return String(colorId || '') + ':' + (t === null ? String(size) : t);
}

/* Stored data can contain damaged variant entries (null, or any
   non-object value). The editor must never crash on them and never
   silently drop them — exactly like the legacy panel. */
export function isVariantObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/* Exact mirror of slugify() in backend/store.js, including the full
   Arabic TRANSLIT table. Used ONLY to generate IDs for colors that do
   not have one yet, so a client-generated ID is the same ID the
   server would produce. */
export function serverSlugify(input) {
  const map = { 'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'g', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh', 'ف': 'f', 'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'و': 'w', 'ي': 'y', 'ى': 'a', 'ة': 'a', 'ء': '', 'ئ': 'e', 'ؤ': 'o' };
  map[String.fromCharCode(0x0671)] = 'a';
  [0x064B, 0x064C, 0x064D, 0x064E, 0x064F, 0x0650, 0x0651, 0x0652, 0x0640].forEach((cp) => { map[String.fromCharCode(cp)] = ''; });
  const s = String(input == null ? '' : input).trim().toLowerCase();
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    out += (map[ch] !== undefined ? map[ch] : ch);
  }
  out = out.normalize('NFKD')
    .replace(new RegExp('[' + String.fromCharCode(0x0300) + '-' + String.fromCharCode(0x036F) + ']', 'g'), '')
    .replace(/[^a-z0-9]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
  if (out.length > 60) out = out.slice(0, 60).replace(/-+$/, '');
  return out;
}

/* Existing color IDs are preserved EXACTLY — never re-slugged. Only a
   color with no ID gets a generated one, using the server's rules. */
export function resolveColorIds(colors) {
  const used = Object.create(null);
  (colors || []).forEach((c, idx) => {
    const existing = c.id == null ? '' : String(c.id);
    if (existing.trim()) { c.id = existing; used[c.id] = 1; return; }
    const base = serverSlugify(c.name || '') || ('c' + (idx + 1));
    let id = base;
    let n = 2;
    while (used[id]) id = base + '-' + (n++);
    used[id] = 1;
    c.id = id;
  });
  return colors || [];
}

export function colorMapById(colors) {
  const byId = Object.create(null);
  (colors || []).forEach((c) => { if (c && c.id) byId[c.id] = c; });
  return byId;
}

/* Raw count input (stock / low-stock threshold): the exact typed value
   passes through untouched (whitespace-trimmed only) so the server's
   strict validator sees what the admin actually typed. Empty = null.
   No flooring, clamping, or conversion: "5.5" reaches the server as
   "5.5" and is rejected there — never silently repaired here. */
export function rawCountValue(rawValue) {
  const raw = String(rawValue == null ? '' : rawValue).trim();
  return raw === '' ? null : raw;
}

/* Stock entry rules: empty = not counted yet. A valid non-negative
   whole number = counted now, unless it is the unchanged value of an
   already-counted variant (keeps its original timestamp). Anything
   else is passed through unchanged with the variant's original
   metadata — the strict server validator rejects the whole save. */
export function applyStockEdit(orig, rawValue, nowIso) {
  const raw = rawCountValue(rawValue);
  if (raw === null) return { stock: null, needsStockCount: true, stockCountedAt: null };
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 0) {
    if (orig && Number(orig.stock) === n && orig.needsStockCount === false && orig.stockCountedAt) {
      return { stock: n, needsStockCount: false, stockCountedAt: orig.stockCountedAt };
    }
    return { stock: n, needsStockCount: false, stockCountedAt: nowIso };
  }
  return {
    stock: raw,
    needsStockCount: orig ? orig.needsStockCount !== false : true,
    stockCountedAt: orig && orig.stockCountedAt ? orig.stockCountedAt : null
  };
}

/* Adds only the missing color x size combinations. Existing variants
   are never modified, reordered, or duplicated. New variants start
   uncounted. Mutates and returns the count added (legacy semantics —
   callers pass a working copy). */
export function generateMissingVariants(work) {
  resolveColorIds(work.colors || []);
  if (!Array.isArray(work.variants)) work.variants = [];
  const have = {};
  work.variants.forEach((v) => { if (isVariantObject(v)) have[variantKey(v.colorId, v.size)] = 1; });
  let added = 0;
  (work.colors || []).forEach((c) => {
    (work.sizes || []).forEach((sz) => {
      const key = variantKey(c.id, sz);
      if (!have[key]) {
        const t = sizeToken(sz);
        work.variants.push({ colorId: c.id, size: t === null ? sz : t, sku: '', stock: null, lowStockThreshold: null, active: true, needsStockCount: true, stockCountedAt: null });
        have[key] = 1;
        added++;
      }
    });
  });
  return added;
}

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

/* parseSizes: نفس منطق اللوحة القديمة — أرقام مفصولة بفواصل أو مدى زي 32-44 */
export function parseSizes(v) {
  const out = [];
  String(v || '').split(/[,\u060C;\n\r|]+/).forEach((tok) => {
    tok = tok.trim();
    if (!tok) return;
    const r = tok.match(/(\d{2})\s*(?:-|–|—|to|ل)\s*(\d{2})/);
    if (r) {
      let a = +r[1];
      let b = +r[2];
      if (a > b) { const t = a; a = b; b = t; }
      const st = (a % 2 === 0 && b % 2 === 0) ? 2 : 1;
      for (let n = a; n <= b && out.length < 40; n += st) out.push(n);
      return;
    }
    const one = tok.match(/(\d{2})/);
    if (one) out.push(+one[1]);
  });
  return out.filter((n, i, a) => n > 0 && n < 100 && a.indexOf(n) === i);
}

/* ---------- متغيرات المنتج (لون × مقاس) ---------- */

export function variantKey(colorId, size) {
  return String(colorId || '') + ':' + Number(size);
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
        work.variants.push({ colorId: c.id, size: Number(sz), sku: '', stock: null, lowStockThreshold: null, active: true, needsStockCount: true, stockCountedAt: null });
        have[key] = 1;
        added++;
      }
    });
  });
  return added;
}

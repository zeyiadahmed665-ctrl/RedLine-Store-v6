/* دوال نصوص خالصة (من غير Next) — منقولة من render.js القديم */

export const num = (n) => Number(n).toLocaleString('en-US');
export const money = (n, lang) => num(n) + ' ' + (lang === 'en' ? 'EGP' : 'ج.م');
export const currencyOf = (lang) => (lang === 'en' ? 'EGP' : 'ج.م');

// store.json ممكن يكون فيه بلوك "en" بيرجع للنص العربي لو النص الإنجليزي فاضي
export function storeText(store, lang, key, fallback) {
  if (lang === 'en' && store && store.en && store.en[key] != null && String(store.en[key]).trim() !== '') {
    return store.en[key];
  }
  return store && store[key] != null ? store[key] : (fallback || '');
}

export function tickerItems(store, lang) {
  const ar = Array.isArray(store.ticker) ? store.ticker : [];
  const en = lang === 'en' && store.en && Array.isArray(store.en.ticker) ? store.en.ticker : null;
  if (!en) return ar;
  return ar.map((item, i) => (en[i] != null && String(en[i]).trim() !== '' ? en[i] : item));
}

export function featureItems(store, lang) {
  const ar = Array.isArray(store.features) ? store.features : [];
  const en = lang === 'en' && store.en && Array.isArray(store.en.features) ? store.en.features : null;
  if (!en) return ar;
  return ar.map((f, i) => {
    const e = en[i];
    const text = e && e.text != null && String(e.text).trim() !== '' ? e.text : f.text;
    return { icon: (e && e.icon) || f.icon, text };
  });
}

export function shippingText(store, lang) {
  const ar = (store.shipping && store.shipping.text) || 'شحن مجاني';
  if (lang === 'en' && store.en && store.en.shipping && store.en.shipping.text) return store.en.shipping.text;
  return ar;
}

export function sizeNote(store, lang, fallback) {
  if (lang === 'en' && store.en && store.en.sizeNote) return store.en.sizeNote;
  return fallback || '';
}

// نصوص المنتج حسب اللغة
export function loc(p, lang) {
  const en = p.en || {};
  const pick = (v, ar) => (lang === 'en' && v && String(v).trim() !== '' ? v : ar);
  return {
    title: pick(en.title, p.title),
    subtitle: pick(en.subtitle, p.subtitle),
    description: pick(en.description, p.description)
  };
}

// كل لينكات الموقع بتحمل ?lang=en في النسخة الإنجليزية عشان اللغة تفضل مع التنقل
export function linkFor(lang, p) {
  const path = String(p || '/');
  return lang === 'en' ? path + (path.indexOf('?') === -1 ? '?lang=en' : '&lang=en') : path;
}

export function makeUrls(baseUrl, lang) {
  const BASE = String(baseUrl || '').replace(/\/+$/, '');
  const abs = (p) => {
    const v = String(p || '').replace(/^\/+/, '');
    if (/^https?:\/\//i.test(v)) return v;
    return BASE ? BASE + '/' + v : '/' + v;
  };
  const pageUrl = (p) => (BASE ? BASE + p : p);
  const altUrl = (p, other) => {
    const path = String(p || '/');
    if (other !== 'en') return pageUrl(path);
    return pageUrl(path + (path.indexOf('?') === -1 ? '?lang=en' : '&lang=en'));
  };
  // صور جوجل درايف بتمر على /api/img عشان معاينة اللينك تبقى من نفس الدومين
  const ogImage = (img) => {
    const raw = String(img || '/assets/img/og-default.png');
    if (/^(https?:)?\/\/(drive\.google\.com|lh[3-6]\.googleusercontent\.com|docs\.google\.com)/i.test(raw)) {
      return abs('/api/img?u=' + encodeURIComponent(raw));
    }
    return abs(raw);
  };
  return { abs, pageUrl, altUrl, ogImage, selfUrl: (p) => altUrl(p, lang) };
}

// الملحوظة بتتقسم لعنوان (ملحوظة / Note) والنص، عشان العنوان يظهر بارز
export function splitNote(note) {
  const s = String(note || '').trim();
  const m = s.match(/^(ملحوظة|ملاحظة|note)\s*[:：]\s*/i);
  return m ? s.slice(m[0].length) : s;
}

// ترتيب جدول المقاسات تصاعدياً من الأصغر للأكبر
export function sortChart(chart) {
  return (Array.isArray(chart) ? chart.slice() : []).sort((a, b) => Number(a.size) - Number(b.size));
}

// مسار صورة نسبي (assets/...) بيتحل غلط تحت مسارات متداخلة
// (/product/<slug>/assets/... = 404) — بنخليه من جذر الموقع.
// أي مسار مطلق أو رابط كامل أو data: بيعدّي زي ما هو.
export function assetSrc(src) {
  const s = String(src == null ? '' : src).trim();
  if (/^\.?\/?assets\//i.test(s) && s.charAt(0) !== '/') return '/' + s.replace(/^\.\//, '');
  return s;
}

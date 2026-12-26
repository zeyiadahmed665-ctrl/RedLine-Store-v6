/* أدوات السيرفر: اللغة، الدومين، وتحميل المتجر والمنتجات (مرة واحدة في الطلب) */
import { cache } from 'react';
import { headers } from 'next/headers';
import i18n from '../../backend/i18n.js';
import storeLib from '../../backend/store.js';
import dbLib from '../../backend/db.js';
import { loc, makeUrls } from './text.js';

export async function getLang() {
  const h = await headers();
  return h.get('x-rl-lang') === 'en' ? 'en' : 'ar';
}

export async function getBaseUrl() {
  const h = await headers();
  const rawHost = String(h.get('x-forwarded-host') || h.get('host') || '').split(',')[0].trim();
  if (!rawHost) return '';
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(rawHost);
  const proto = String(h.get('x-forwarded-proto') || (isLocal ? 'http' : 'https')).split(',')[0].trim();
  return proto + '://' + rawHost;
}

export async function getUrls(lang) {
  return makeUrls(await getBaseUrl(), lang);
}

export const makeT = (lang) => (key, vars) => i18n.t(lang, key, vars);

export const getStore = cache(async () => {
  try { return await storeLib.loadStore(); } catch (e) {
    console.error('[store]', e);
    return storeLib.STORE;
  }
});

export const getProducts = cache(async () => {
  try { return (await storeLib.loadProducts()).products; } catch (e) {
    console.error('[products]', e);
    return [];
  }
});

export const getProductBySlug = cache(async (slug) => {
  try { return await storeLib.getProduct(slug); } catch (e) {
    console.error('[product]', e);
    return { product: null, products: [] };
  }
});

/* اللي بيتبعت للمتصفح: منتجات بلغة الصفحة + قاموس نصوص اللغة */
export function clientData({ store, products, lang }) {
  const list = (products || []).map((p) => {
    const l = loc(p, lang);
    return {
      slug: p.slug,
      title: l.title,
      subtitle: l.subtitle,
      price: p.price,
      offers: p.offers,
      images: p.images,
      sizes: p.sizes,
      sizeChart: p.sizeChart || [],
      // المتاح فقط لكل لون×مقاس (null = غير محسوب/غير متتبع)
      stock: storeLib.publicStockOf(p),
      colors: (p.colors || []).map((c) => ({ id: c.id, name: i18n.colorName(c, lang), hex: c.hex }))
    };
  });
  const colors = {};
  for (const p of list) for (const c of p.colors) colors[c.id] = c.name;
  return {
    store,
    products: list,
    lang,
    currency: lang === 'en' ? 'EGP' : 'ج.م',
    t: i18n.dict(lang),
    colors,
    // لو قاعدة البيانات متظبطة الطلب بيروح لـ /api/order، غير كده الفورم بيطلع رسالة واضحة
    ordersUrl: dbLib.dbConfigured() ? '/api/order' : ''
  };
}

export const govName = (g, lang) => i18n.governorateName(g, lang);
export const dirOf = (lang) => i18n.dirOf(lang);

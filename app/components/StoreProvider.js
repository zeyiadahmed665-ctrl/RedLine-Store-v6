'use client';
/* =========================================================
   StoreProvider — حالة المتجر في المتصفح (السلة، اختيارات المنتج،
   الدروار، التوست، المودال). منقول من frontend/assets/js/app.js
   القديم بنفس السلوك بالظبط.
   ========================================================= */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';

const CART_KEY = 'redline_cart_v2';
const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

export default function StoreProvider({ data, children }) {
  const { store, products, lang, currency, t: dict, colors: colorMap, ordersUrl } = data;
  const pathname = usePathname() || '/';

  const T = useCallback((key, vars) => {
    let s = dict[key] != null ? dict[key] : '';
    if (vars) s = String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? '' : String(vars[k])));
    return s;
  }, [dict]);
  const money = useCallback((n) => Number(n).toLocaleString('en-US') + ' ' + currency, [currency]);
  const link = useCallback((p) => {
    const path = String(p || '/');
    return lang === 'en' ? path + (path.indexOf('?') === -1 ? '?lang=en' : '&lang=en') : path;
  }, [lang]);

  const productBySlug = useCallback((slug) => products.find((p) => p.slug === slug) || null, [products]);
  const priceFor = useCallback((slug, qty) => {
    const p = productBySlug(slug);
    if (!p) return 0;
    // نفس قاعدة السيرفر: عرض بنفس الكمية بالظبط، وإلا 0 (مفيش رجوع لسعر القطعة)
    const hit = p.offers.find((o) => Number(o.qty) === Number(qty));
    return hit && Number(hit.price) > 0 ? Number(hit.price) : 0;
  }, [productBySlug]);

  /* ---------- الصفحة الحالية ---------- */
  const m = pathname.match(/^\/product\/([^/?#]+)/);
  const slug = m ? decodeURIComponent(m[1]) : '';
  const pageType = slug ? 'product' : 'home';
  const product = slug ? productBySlug(slug) : null;

  /* ---------- توست ---------- */
  const [toast, setToast] = useState({ msg: '', hidden: true, on: false });
  const toastTimers = useRef([]);
  const showToast = useCallback((msg) => {
    toastTimers.current.forEach(clearTimeout);
    toastTimers.current = [];
    setToast({ msg, hidden: false, on: false });
    requestAnimationFrame(() => setToast((s) => ({ ...s, on: true })));
    toastTimers.current.push(setTimeout(() => {
      setToast((s) => ({ ...s, on: false }));
      toastTimers.current.push(setTimeout(() => setToast((s) => ({ ...s, hidden: true })), 250));
    }, 2400));
  }, []);

  /* ---------- اختيارات المنتج ---------- */
  const [sel, setSel] = useState({
    qty: product && product.offers[0] ? Number(product.offers[0].qty) : 1,
    color: null, colorName: '', size: null
  });
  const setQty = (qty) => setSel((s) => ({ ...s, qty: Number(qty) }));
  const setColor = (id, name) => setSel((s) => ({ ...s, color: id, colorName: name }));
  const sizeTokenOf = (size) => (/^\d+$/.test(String(size).trim()) ? Number(size) : String(size).trim().toUpperCase());
  const setSize = (size) => setSel((s) => ({ ...s, size: sizeTokenOf(size) }));

  /* ---------- السلة (محفوظة في localStorage) ---------- */
  const [cart, setCart] = useState([]);
  const [cartLoaded, setCartLoaded] = useState(false);
  useEffect(() => {
    try {
      const arr = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      if (Array.isArray(arr)) {
        setCart(arr.filter((l) => l && l.slug && Number(l.qty) > 0 && productBySlug(l.slug)));
      }
    } catch (e) { /* مفيش سلة محفوظة */ }
    setCartLoaded(true);
  }, [productBySlug]);
  useEffect(() => {
    if (!cartLoaded) return;
    try { localStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch (e) { /* الخصوصية مقفولة */ }
  }, [cart, cartLoaded]);

  const cartCount = cart.reduce((a, l) => a + Number(l.qty), 0);
  const cartTotal = cart.reduce((a, l) => a + priceFor(l.slug, l.qty), 0);
  const colorLabel = (line) => colorMap[line.color] || line.colorName || '';
  const lineTitle = (line) => {
    const p = productBySlug(line.slug);
    return p ? p.title : (line.title || '');
  };
  const maxQtyOf = (slugX) => {
    const p = productBySlug(slugX);
    return p && p.offers.length ? p.offers[p.offers.length - 1].qty : 3;
  };

  const addToCart = () => {
    if (!sel.color) { showToast(T('toast.pickColor')); return false; }
    if (!sel.size) { showToast(T('toast.pickSize')); return false; }
    if (!product) return false;
    const idx = cart.findIndex((l) => l.slug === slug && l.color === sel.color && String(l.size) === String(sel.size));
    const maxQty = maxQtyOf(slug);
    if (idx > -1) {
      const next = Number(cart[idx].qty) + Number(sel.qty);
      if (next > maxQty) { showToast(T('toast.maxQty', { n: maxQty })); return false; }
      if (!priceFor(slug, next)) { showToast(T('toast.qtyNA')); return false; }
      setCart(cart.map((l, i) => (i === idx ? { ...l, qty: next } : l)));
    } else {
      setCart([...cart, {
        slug, title: product.title, color: sel.color, colorName: sel.colorName,
        size: sel.size, qty: Number(sel.qty)
      }]);
    }
    showToast(T('toast.added'));
    return true;
  };

  const changeLine = (i, act) => {
    const line = cart[i];
    if (!line) return;
    if (act === 'plus') {
      const next = Number(line.qty) + 1;
      const maxQty = maxQtyOf(line.slug);
      if (next > maxQty || !priceFor(line.slug, next)) { showToast(T('toast.maxQtyShort', { n: maxQty })); return; }
      setCart(cart.map((l, k) => (k === i ? { ...l, qty: next } : l)));
    } else if (act === 'minus') {
      if (Number(line.qty) - 1 < 1) setCart(cart.filter((_, k) => k !== i));
      else setCart(cart.map((l, k) => (k === i ? { ...l, qty: Number(l.qty) - 1 } : l)));
    } else if (act === 'del') {
      setCart(cart.filter((_, k) => k !== i));
    }
  };

  // السطور اللي هتتبعت: السلة لو فيها حاجة، وإلا اختيار صفحة المنتج الحالي
  const currentLines = () => {
    if (cart.length) return cart.slice();
    if (pageType !== 'product' || !sel.color || !sel.size) return [];
    return [{
      slug, title: product ? product.title : '', color: sel.color, colorName: sel.colorName,
      size: sel.size, qty: Number(sel.qty)
    }];
  };

  /* ---------- الدروار ---------- */
  const [drawerShown, setDrawerShown] = useState(false);
  const [drawerOn, setDrawerOn] = useState(false);
  const openDrawer = () => {
    setDrawerShown(true);
    requestAnimationFrame(() => setDrawerOn(true));
  };
  const closeDrawer = () => {
    setDrawerOn(false);
    setTimeout(() => setDrawerShown(false), 220);
  };

  const [sizeModal, setSizeModal] = useState(false);

  /* ---------- واتساب ---------- */
  const waLink = (text) => 'https://wa.me/' + store.whatsapp + '?text=' + encodeURIComponent(text);
  const inquiryLink = () => waLink(T('order.inquiryMsg', { store: store.storeName || 'RedLine' }));

  const value = {
    store, lang, products, ordersUrl, pageType, slug, product,
    T, money, link, priceFor, productBySlug, colorLabel, lineTitle,
    sel, setQty, setColor, setSize,
    cart, setCart, cartCount, cartTotal, addToCart, changeLine, currentLines,
    drawerShown, drawerOn, openDrawer, closeDrawer,
    sizeModal, setSizeModal,
    toast, showToast, waLink, inquiryLink
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

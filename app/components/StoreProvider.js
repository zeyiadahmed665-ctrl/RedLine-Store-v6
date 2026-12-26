'use client';
/* =========================================================
   StoreProvider — حالة المتجر في المتصفح (السلة، اختيارات المنتج،
   الدروار، التوست، المودال). منقول من frontend/assets/js/app.js
   القديم بنفس السلوك بالظبط.
   ========================================================= */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import quantity from '../../backend/quantity.js';
import cardAdd from '../../backend/card-add.js';

const CART_KEY = 'redline_cart_v2';
const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

export default function StoreProvider({ data, children }) {
  const { store, lang, currency, t: dict, colors: colorMap, ordersUrl } = data;
  /* المنتجات حالة قابلة للتحديث: بعد نجاح طلب (أو رفض مخزون)
     بنعيد جلب المتاح من الخادم بدل تخمين خصم محلي */
  const [products, setProducts] = useState(data.products);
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
return quantity.priceForQty(p.offers, qty);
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

  /* ---------- المخزون المتاح (Live Stock) ---------- */
  /* المتاح للون×مقاس: رقم لما محسوب، وnull لما غير محسوب/
     غير متتبع أو مفيش variant — الواجهة ما تقيّدش وقتها */
  const stockOf = useCallback((slugX, colorId, size) => {
    const p = productBySlug(slugX);
    if (!p || !colorId || size === null || size === undefined) return null;
    const hit = (p.stock || []).find((v) =>
      v.colorId === colorId && String(v.size) === String(size));
    return hit ? hit.available : null;
  }, [productBySlug]);

  /* حالة تركيبة بعينها: in/out/uncounted/inactive/missing.
     منتج legacy بلا variants = uncounted (قابل للبيع غير متتبع)؛
     تركيبة غائبة من منتج له variants = missing صراحة. */
  const stockStateOf = useCallback((slugX, colorId, size) => {
    const p = productBySlug(slugX);
    if (!p || size === null || size === undefined) return { state: 'missing', available: null };
    const list = p.stock || [];
    if (!list.length) return { state: 'uncounted', available: null };
    const hit = list.find((v) =>
      v.colorId === colorId && String(v.size) === String(size));
    if (!hit) return { state: 'missing', available: null };
    return { state: hit.state || (hit.available === null ? 'uncounted' : hit.available > 0 ? 'in' : 'out'), available: hit.available };
  }, [productBySlug]);

  /* إعادة جلب المتاح من الخادم (المرجع النهائي MongoDB) */
  const refreshStock = useCallback(() => {
    fetch('/api/products?fresh=' + Date.now(), { cache: 'no-store' })
      .then((r) => r.json())
      .then((out) => {
        if (!out || !Array.isArray(out.products)) return;
        const bySlug = {};
        for (const p of out.products) bySlug[p.slug] = p.stock || [];
        setProducts((prev) => prev.map((p) =>
          bySlug[p.slug] ? { ...p, stock: bySlug[p.slug] } : p));
      })
      .catch(() => { /* العرض القديم يفضل، والخادم بيحسم عند الطلب */ });
  }, []);

  /* ---------- اختيارات المنتج ---------- */
  const [sel, setSel] = useState({
    qty: product && product.offers[0] ? Number(product.offers[0].qty) : 1,
    color: null, colorName: '', size: null
  });
  /* الكمية دايمًا كمية عرض حقيقية لا تتجاوز المتاح المعروف */
  const clampSelQty = (s) => {
    if (!product) return s;
    const available = stockOf(slug, s.color, s.size);
    const clamped = quantity.clampQty(product.offers, available, s.qty);
    return { ...s, qty: clamped || quantity.offerQtys(product.offers)[0] || 1 };
  };
  const setQty = (qty) => setSel((s) => clampSelQty({ ...s, qty: Number(qty) }));
  const stepSelQty = (dir) => setSel((s) => {
    if (!product) return s;
    const available = stockOf(slug, s.color, s.size);
    const next = quantity.stepQty(product.offers, available, s.qty, dir);
    return next ? { ...s, qty: next } : s;
  });
  const setColor = (id, name) => setSel((s) => clampSelQty({ ...s, color: id, colorName: name }));
  const sizeTokenOf = (size) => (/^\d+$/.test(String(size).trim()) ? Number(size) : String(size).trim().toUpperCase());
  const setSize = (size) => setSel((s) => clampSelQty({ ...s, size: sizeTokenOf(size) }));

  /* ---------- اختيار متعدد التركيبات (Multi-Variant) ---------- */
  /* pending: خريطة "colorId|size" -> كمية لمنتج الصفحة الحالي.
     ما بتضيعش صامتًا: بتندمج في السلة عند الإضافة أو الطلب. */
  const [pending, setPending] = useState({});
  useEffect(() => {
    if (!product) return;
    try {
      const q = new URLSearchParams(location.search).get('size');
      if (q && product.sizes.some((s) => String(s) === String(q))) {
        setSel((s) => ({ ...s, size: sizeTokenOf(q) }));
        showToast('مقاسك ' + q + ' — اختار اللون واطلب');
      }
    } catch (e) {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);
  const [pendingSlug, setPendingSlug] = useState('');
  const [failedCombo, setFailedCombo] = useState(null);
  useEffect(() => {
    if (pendingSlug !== slug) { setPending({}); setPendingSlug(slug); setFailedCombo(null); }
  }, [slug, pendingSlug]);
  const pendingKey = (colorId, size) => colorId + '|' + String(size);
  const pendingQtyOf = (colorId, size) => pending[pendingKey(colorId, size)] || 0;
  const stepPending = (colorId, size, dir) => {
    if (!product) return;
    const st = stockStateOf(slug, colorId, size);
    if (st.state === 'missing' || st.state === 'inactive') return;
    const cur = pendingQtyOf(colorId, size);
    const totalPending = Object.values(pending).reduce((a,b)=>a+Number(b||0),0);
    if (dir > 0 && totalPending >= Number(sel.qty || 1)) { showToast('وصلت للكمية اللي اخترتها فوق: ' + sel.qty); return; }
    const next = quantity.stepCellQty(product.offers, st.available, cur, dir);
    if (next === cur) {
      if (dir > 0) showToast(st.available !== null && cur >= st.available
        ? T('toast.stockMax', { n: st.available }) : T('toast.qtyNA'));
      return;
    }
    setFailedCombo(null);
    setPending((prev) => {
      const out = { ...prev };
      if (next > 0) out[pendingKey(colorId, size)] = next;
      else delete out[pendingKey(colorId, size)];
      return out;
    });
  };
  const pendingLines = useCallback(() => {
    if (!product || pendingSlug !== slug) return [];
    const colorOrder = (product.colors.length ? product.colors : [{ id: '', name: '' }]);
    const lines = [];
    for (const c of colorOrder) {
      for (const size of product.sizes) {
        const qty = pending[c.id + '|' + String(size)] || 0;
        if (qty > 0) lines.push({
          slug, title: product.title, color: c.id, colorName: c.name,
          size, qty: Number(qty)
        });
      }
    }
    return lines;
  }, [product, pending, pendingSlug, slug]);
  const clearPending = useCallback(() => { setPending({}); setFailedCombo(null); }, []);
  /* مسح المعلقة اللي دخلت الطلب فعلًا بس: المتعارضة المستبعدة
     تفضل في الشبكة عشان العميل يعدّلها، ما تضيعش مع النجاح */
  const clearPendingFor = useCallback((lines) => {
    setPending((prev) => {
      const out = { ...prev };
      for (const l of lines || []) delete out[pendingKey(l.color, l.size)];
      return out;
    });
  }, []);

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
  /* سطور سلة قديمة كميتها لم تعد مسعّرة: تعليم للعرض ومنع
     إرسال فقط — السلة نفسها لا تُحذف ولا تُعدَّل صامتًا */
  const isPricedLine = useCallback((line) => {
    const p = productBySlug(line && line.slug);
    return quantity.isPricedQty(p ? p.offers : [], line && line.qty);
  }, [productBySlug]);
  const cartIssuesList = quantity.cartIssues(cart, (line) => {
    const p = productBySlug(line.slug);
    return p ? p.offers : [];
  });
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
    const available = stockOf(slug, sel.color, sel.size);
    if (available !== null && Number(sel.qty) > available) {
      showToast(available > 0 ? T('toast.stockMax', { n: available }) : T('product.stockOut'));
      return false;
    }
    const idx = cart.findIndex((l) => l.slug === slug && l.color === sel.color && String(l.size) === String(sel.size));
    if (idx > -1) {
      /* الدمج يفحص مجموع الكمية ضد المتاح والسعر، مش الإضافة لوحدها */
      const check = quantity.cartMergeCheck(cart[idx].qty, sel.qty, product.offers, available);
      if (!check.ok) {
        showToast(check.reason === 'stock'
          ? T('toast.stockMax', { n: available }) : T('toast.qtyNA'));
        return false;
      }
      setCart(cart.map((l, i) => (i === idx ? { ...l, qty: check.next } : l)));
    } else {
      setCart([...cart, {
        slug, title: product.title, color: sel.color, colorName: sel.colorName,
        size: sel.size, qty: Number(sel.qty)
      }]);
    }
    showToast(T('toast.added'));
    return true;
  };

  /* زر كارت الرئيسية: يضيف فقط لو تركيبة واحدة قابلة للبيع
     بلا غموض؛ غير كده يرجع choose والواجهة تفتح المنتج. */
  const addFromCard = (cardSlug) => {
    const p = productBySlug(cardSlug);
    if (!p) return 'choose';
    const decision = cardAdd.decideCardAdd(p, cart, (colorId, size) =>
      stockStateOf(cardSlug, colorId, size));
    if (decision.action === 'choose') return 'choose';
    if (decision.action === 'blocked') {
      showToast(decision.reason === 'stock' && decision.available !== null
        ? T('toast.stockMax', { n: decision.available }) : T('toast.qtyNA'));
      return 'blocked';
    }
    const line = {
      slug: cardSlug, title: p.title, color: decision.colorId,
      colorName: decision.colorName, size: decision.size, qty: decision.nextQty
    };
    const idx = cart.findIndex((l) => l.slug === cardSlug &&
      l.color === decision.colorId && String(l.size) === String(decision.size));
    setCart(idx > -1 ? cart.map((l, i) => (i === idx ? line : l)) : [...cart, line]);
    showToast(T('toast.added'));
    return 'added';
  };

  /* إضافة كل الاختيارات المعلقة للسلة: الكل أو لا شيء،
     وعند فشل تركيبة تفضل الاختيارات مكانها مع رسالة باسمها */
  const addAllToCart = () => {
    const lines = pendingLines();
    if (!lines.length) { showToast(T('toast.pickCombo')); return false; }
    let nextCart = cart.slice();
    for (const line of lines) {
      const p = productBySlug(line.slug);
      const available = stockOf(line.slug, line.color, line.size);
      const idx = nextCart.findIndex((l) => l.slug === line.slug &&
        l.color === line.color && String(l.size) === String(line.size));
      const check = quantity.cartMergeCheck(
        idx > -1 ? nextCart[idx].qty : 0, line.qty, p ? p.offers : [], available);
      if (!check.ok) {
        showToast(check.reason === 'stock'
          ? T('toast.comboStockMax', { color: line.colorName, size: line.size, n: available })
          : T('toast.qtyNA'));
        return false;
      }
      if (idx > -1) nextCart[idx] = { ...nextCart[idx], qty: check.next };
      else nextCart.push(line);
    }
    if (nextCart.length > 20) { showToast(T('order.errTooMany')); return false; }
    setCart(nextCart);
    clearPending();
    showToast(T('toast.added'));
    return true;
  };

  const changeLine = (i, act) => {
    const line = cart[i];
    if (!line) return;
    const p = productBySlug(line.slug);
    const offers = p ? p.offers : [];
    const available = stockOf(line.slug, line.color, line.size);
    if (act === 'plus' || act === 'minus') {
      /* خطوات بين كميات العروض المسعّرة فقط: النقص لا يهبط
         على كمية بلا عرض فيبقى سعر السطر صفرًا */
      const next = quantity.stepCellQty(offers, available, Number(line.qty), act === 'plus' ? 1 : -1);
      if (next === Number(line.qty)) {
        if (act === 'plus') showToast(available !== null && Number(line.qty) >= available
          ? T('toast.stockMax', { n: available }) : T('toast.maxQtyShort', { n: maxQtyOf(line.slug) }));
        return;
      }
      if (next < 1) setCart(cart.filter((_, k) => k !== i));
      else setCart(cart.map((l, k) => (k === i ? { ...l, qty: next } : l)));
    } else if (act === 'del') {
      setCart(cart.filter((_, k) => k !== i));
    }
  };

  /* ترتيب قانوني ثابت قبل بصمة idempotency: منتج ثم ترتيب
     اللون ثم المقاس كما تُعرض في صفحة المنتج */
  const rankOfLine = (l) => {
    const p = productBySlug(l.slug);
    const colors = p && p.colors.length ? p.colors : [{ id: '' }];
    const ci = colors.findIndex((c) => c.id === l.color);
    const si = p ? p.sizes.findIndex((x) => String(x) === String(l.size)) : -1;
    return [l.slug, ci === -1 ? 999 : ci, si === -1 ? 999 : si, String(l.size)];
  };
  // السطور اللي هتتبعت: السلة + الاختيارات المعلقة الصالحة
  // مدموجة بترتيب قانوني. المعلقة المتعارضة بعد الدمج (كمية
  // غير مسعّرة أو فوق المتاح أو تركيبة غائبة) تُستبعد من
  // الطلب وتُرجع conflicts برسالة باسمها: لا سعر صفر في
  // الملخص، لا رفض لطلب سلة صالح، ولا فقد صامت للمعلقة.
  const checkoutLines = () => {
    const pendingNow = pageType === 'product' ? pendingLines() : [];
    const resolved = quantity.resolveCartPending(cart, pendingNow, ({ line, cartQty, pendingQty }) => {
      const p = productBySlug(line.slug);
      const st = stockStateOf(line.slug, line.color, line.size);
      if (st.state === 'missing' || st.state === 'inactive') {
        return { ok: false, reason: 'missing-combination' };
      }
      const check = quantity.cartMergeCheck(cartQty, pendingQty, p ? p.offers : [], st.available);
      if (check.ok) return check;
      return { ok: false, reason: check.reason === 'stock' ? 'insufficient' : 'unpriced-quantity' };
    });
    let lines = resolved.lines;
    if (!lines.length && !resolved.conflicts.length &&
        pageType === 'product' && sel.color && sel.size) {
      lines = [{
        slug, title: product ? product.title : '', color: sel.color, colorName: sel.colorName,
        size: sel.size, qty: Number(sel.qty)
      }];
    }
    return {
      lines: quantity.canonicalLines(lines, rankOfLine),
      acceptedPending: resolved.acceptedPending,
      conflicts: resolved.conflicts
    };
  };
  const currentLines = () => checkoutLines().lines;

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
    sel, setQty, stepSelQty, setColor, setSize, stockOf, stockStateOf, refreshStock,
    pending, pendingQtyOf, stepPending, pendingLines, clearPending, clearPendingFor, addAllToCart,
    failedCombo, setFailedCombo,
    cart, setCart, cartCount, cartTotal, isPricedLine, cartIssuesList,
    addToCart, addFromCard, changeLine, currentLines, checkoutLines,
    drawerShown, drawerOn, openDrawer, closeDrawer,
    sizeModal, setSizeModal,
    toast, showToast, waLink, inquiryLink
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

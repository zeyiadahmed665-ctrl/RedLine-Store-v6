'use client';
/* =========================================================
   AdminApp — الجذر بتاع لوحة التحكم React
   بيدير حالة الجلسة (دخول/لوحة)، تحميل الحالة من نفس
   endpoint الحالي (?action=state)، الحفظ، والمحرر.
   اللوحة القديمة لسه شغالة على /rl-ops-7k2x9 كنسخة احتياطية.
   ========================================================= */
import { useCallback, useEffect, useRef, useState } from 'react';
import LoginForm from './LoginForm';
import Dashboard from './Dashboard';
import ProductEditor from './ProductEditor';
import { fetchState, saveCatalog, logout as apiLogout } from '../lib/adminApi';
import { slugOf } from '../lib/variantUtils';
import '../admin.css';

export default function AdminApp() {
  const [phase, setPhase] = useState('loading'); // loading | login | panel
  const [products, setProducts] = useState([]);
  const [heroProductSlugs, setHeroProductSlugs] = useState([]);
  const [catalogVersion, setCatalogVersion] = useState(null);
  const [settingsVersion, setSettingsVersion] = useState(null);
  const [storage, setStorage] = useState('');
  const [ordersDb, setOrdersDb] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [editor, setEditor] = useState(null); // { index, product } | null
  const [toastMsg, setToastMsg] = useState('');
  const toastTimer = useRef(null);

  const toast = useCallback((msg) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(''), 2200);
  }, []);

  /* بيرجع 'ok' / 'auth' / 'error' عشان شاشة الدخول تفرّق بين
     كلمة سر غلط وفشل تحميل بعد دخول ناجح */
  const loadState = useCallback(async () => {
    try {
      const { status, data } = await fetchState();
      if (status === 401 || (data && data.error === 'auth')) { setPhase('login'); return 'auth'; }
      if (!data || !data.ok) { setPhase('login'); return 'error'; }
      setProducts(Array.isArray(data.products) ? data.products : []);
      setHeroProductSlugs(Array.isArray(data.heroProductSlugs) ? data.heroProductSlugs.slice(0, 4) : []);
      setCatalogVersion(Number.isInteger(data.catalogVersion) ? data.catalogVersion : null);
      setSettingsVersion(Number.isInteger(data.settingsVersion) ? data.settingsVersion : null);
      setStorage(data.storage || '');
      setOrdersDb(!!data.ordersDb);
      setDirty(false);
      setSaveError(null);
      setPhase('panel');
      return 'ok';
    } catch (e) {
      setPhase('login');
      return 'error';
    }
  }, []);

  useEffect(() => { loadState(); }, [loadState]);

  useEffect(() => {
    if (!dirty) return undefined;
    const handler = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  async function handleLogout() {
    if (dirty && !window.confirm('في تعديلات مش محفوظة — تسجل خروج وتضيّعها؟')) return;
    try { await apiLogout(); } catch (e) { /* بنخرج محليًا على أي حال */ }
    setPhase('login');
  }

  function handleToggleHero(slug, checked) {
    const idx = heroProductSlugs.indexOf(slug);
    if (checked && idx === -1) {
      if (heroProductSlugs.length >= 4) { toast('مسموح باختيار 4 منتجات فقط'); return; }
      setHeroProductSlugs([...heroProductSlugs, slug]);
      setDirty(true);
    } else if (!checked && idx !== -1) {
      setHeroProductSlugs(heroProductSlugs.filter((s) => s !== slug));
      setDirty(true);
    }
  }

  function handleDelete(i) {
    const p = products[i];
    if (!p) return;
    if (!window.confirm('تحذف "' + (p.title || 'المنتج') + '"؟')) return;
    const removedSlug = p.slug;
    setProducts(products.filter((_, k) => k !== i));
    setHeroProductSlugs(heroProductSlugs.filter((s) => s !== removedSlug));
    setDirty(true);
  }

  function handleApply(p) {
    if (!p.slug) p.slug = slugOf(p.title);
    if (editor && editor.index >= 0) {
      setProducts(products.map((x, k) => (k === editor.index ? p : x)));
    } else {
      setProducts([...products, p]);
    }
    const wasEdit = !!(editor && editor.index >= 0);
    setDirty(true);
    setEditor(null);
    toast((wasEdit ? 'اتعدل' : 'اتضاف') + ' — متنساش تضغط حفظ');
  }

  async function handleSave() {
    if (saving) return;
    setSaving(true);
    try {
      const { data } = await saveCatalog(products, heroProductSlugs, catalogVersion, settingsVersion);
      if (!data || !data.ok) {
        if (data && data.error === 'variants') {
          const lines = (data.details && data.details.length) ? data.details : [data.message || 'invalid variants'];
          setSaveError(lines);
          toast('صلّح أخطاء المتغيرات الأول');
        } else if (data && data.error === 'conflict') {
          setSaveError([
            'تعارض في الحفظ: الكتالوج اتغيّر في جلسة تانية بعد ما فتحت اللوحة، وحفظك ما اتكتبش فوقه.',
            'أعد تحميل اللوحة، راجع البيانات الحالية، وبعدين احفظ من جديد.'
          ]);
          if (Number.isInteger(data.catalogVersion)) setCatalogVersion(data.catalogVersion);
          toast('حصل تعارض — أعد التحميل الأول');
        } else if (data && data.error === 'auth') {
          setPhase('login');
        } else if (data && data.error === 'empty') {
          setSaveError(['الكتالوج فاضي — لازم منتج واحد على الأقل عشان الحفظ يتم. مفيش حاجة اتحفظت.']);
          toast('الكتالوج فاضي — مفيش حاجة اتحفظت');
        } else if (data && data.error === 'too-many-products') {
          setSaveError(['عدد المنتجات أكبر من الحد المسموح (60 منتج) — مفيش حاجة اتحفظت ولا اتقصّت. قلّل العدد واحفظ تاني.']);
          toast('المنتجات أكتر من 60 — مفيش حاجة اتحفظت');
        } else {
          toast(data && data.error === 'storage' ? 'التخزين مش متظبط' : 'مش اتحفظ، جرب تاني');
        }
        return;
      }
      setSaveError(null);
      if (Number.isInteger(data.catalogVersion)) setCatalogVersion(data.catalogVersion);
      if (Number.isInteger(data.settingsVersion)) setSettingsVersion(data.settingsVersion);
      setProducts(Array.isArray(data.products) ? data.products : products);
      setDirty(false);
      toast('تم الحفظ — التغييرات ظاهرة على الموقع');
    } catch (e) {
      toast('مش اتحفظ، جرب تاني');
    } finally {
      setSaving(false);
    }
  }

  function handleDiscard() {
    if (dirty && !window.confirm('تلغي التعديلات اللي مش محفوظة؟')) return;
    window.location.reload();
  }

  return (
    <div className="rl-admin" dir="rtl">
      {phase === 'loading' ? (
        <div className="login"><div className="box"><p>بيحمل...</p></div></div>
      ) : phase === 'login' ? (
        <LoginForm onSuccess={loadState} />
      ) : (
        <Dashboard
          products={products}
          heroProductSlugs={heroProductSlugs}
          storage={storage}
          ordersDb={ordersDb}
          dirty={dirty}
          saving={saving}
          saveError={saveError}
          onToggleHero={handleToggleHero}
          onAdd={() => setEditor({ index: -1, product: null })}
          onEdit={(i) => setEditor({ index: i, product: products[i] })}
          onDelete={handleDelete}
          onSave={handleSave}
          onDiscard={handleDiscard}
          onLogout={handleLogout}
        />
      )}
      {editor ? (
        <ProductEditor
          key={editor.index + ':' + (editor.product ? editor.product.slug || '' : 'new')}
          product={editor.product}
          isNew={editor.index < 0}
          onClose={() => setEditor(null)}
          onApply={handleApply}
          toast={toast}
        />
      ) : null}
      <div className={'toast' + (toastMsg ? ' on' : '')}>{toastMsg}</div>
    </div>
  );
}

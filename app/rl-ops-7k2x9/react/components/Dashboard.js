'use client';
/* =========================================================
   Dashboard — هيكل لوحة التحكم بعد الدخول
   الشريط العلوي + بانر التخزين + البانر الرئيسي + المنتجات
   + شريط الحفظ + الطلبات. الحفظ بيروح لنفس endpoint الحالي.
   ========================================================= */
import { useCallback, useEffect, useRef, useState } from 'react';
import HeroSelector from './HeroSelector';
import Products from './Products';
import Orders from './Orders';
import StatsCards from './StatsCards';
import Customers from './Customers';
import { fetchOrders } from '../lib/adminApi';

export default function Dashboard({
  products, heroProductSlugs, storage, ordersDb,
  dirty, saving, saveError,
  onToggleHero, onAdd, onEdit, onDelete, onSave, onDiscard, onLogout
}) {
  const errRef = useRef(null);
  const [orders, setOrders] = useState(null);
  const [ordersFailed, setOrdersFailed] = useState(false);

  const loadOrders = useCallback(async () => {
    try {
      const { data } = await fetchOrders();
      if (!data || !data.ok) { setOrdersFailed(true); return; }
      setOrdersFailed(false);
      setOrders(data.orders || []);
    } catch (e) {
      setOrdersFailed(true);
    }
  }, []);

  useEffect(() => { if (ordersDb) loadOrders(); }, [ordersDb, loadOrders]);

  useEffect(() => {
    if (saveError && errRef.current) {
      errRef.current.scrollIntoView({ block: 'center' });
    }
  }, [saveError]);

  return (
    <>
      <div className="top">
        <div className="brand">RED<span>LINE</span></div>
        <span className="tag">لوحة التحكم</span>
        <span className="sp" />
        <a className="btn btn-ghost btn-sm" href="/" target="_blank" rel="noopener">افتح الموقع ↗</a>
        <button className="btn btn-ghost btn-sm" type="button" onClick={onLogout}>خروج</button>
      </div>
      <div className="wrap">
        {storage === 'mongodb' ? (
          <div className="banner ok"><b>قاعدة البيانات متصلة:</b> المنتجات والطلبات بتتحفظ في MongoDB، والصور على Vercel Blob.</div>
        ) : storage === 'local' ? (
          <div className="banner"><b>وضع التجربة:</b> التخزين السحابي مش متظبط، فالتعديلات بتتحفظ على السيرفر المحلي بس. على Vercel لازم تضيف <b>MONGODB_URI</b> أو <b>BLOB_READ_WRITE_TOKEN</b>.</div>
        ) : null}

        <StatsCards products={products} ordersDb={ordersDb} orders={orders} />

        <HeroSelector products={products} heroProductSlugs={heroProductSlugs} onToggle={onToggleHero} />

        <Products products={products} onAdd={onAdd} onEdit={onEdit} onDelete={onDelete} />

        {saveError ? (
          <div className="banner err" ref={errRef} style={{ marginTop: 14 }}>
            {'أخطاء في المتغيرات — مفيش حاجة اتحفظت:\n' + saveError.join('\n')}
          </div>
        ) : null}

        <div className="savebar">
          <span className={'st' + (dirty ? ' dirty' : '')}>{dirty ? 'في تعديلات مش محفوظة' : 'كل حاجة محفوظة'}</span>
          <button className="btn btn-ghost" type="button" onClick={onDiscard}>إلغاء التعديلات</button>
          <button className="btn btn-primary" type="button" disabled={!dirty || saving} onClick={onSave}>
            {saving ? 'بنحفظ...' : 'حفظ التغييرات'}
          </button>
        </div>

        <Orders ordersDb={ordersDb} orders={orders} failed={ordersFailed} onReload={loadOrders} />

        <Customers ordersDb={ordersDb} orders={orders} />
      </div>
    </>
  );
}

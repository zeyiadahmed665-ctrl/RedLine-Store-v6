'use client';
/* =========================================================
   Dashboard — هيكل لوحة التحكم بعد الدخول (شريط جانبي داكن
   + تنقّل بين الأقسام: لوحة التحكم / المنتجات / الأوردرات /
   العملاء / التقارير — بنفس هوية التصميم المرجعي).

   كل قسم بيشتغل بنفس الـ endpoints الحالية:
   - المنتجات: المحرر والمتغيرات والبانر وشريط الحفظ زي ما هي.
   - الأوردرات/العملاء/التقارير: من حمولة ?action=orders.
   الحفظ بيروح لنفس endpoint الحالي من غير أي تغيير خادم.
   ========================================================= */
import { useCallback, useEffect, useRef, useState } from 'react';
import HeroSelector from './HeroSelector';
import Products from './Products';
import Orders from './Orders';
import StatsCards from './StatsCards';
import SalesChart from './SalesChart';
import LatestOrders from './LatestOrders';
import TopProducts from './TopProducts';
import Customers from './Customers';
import Reports from './Reports';
import { fetchOrders, updateOrderStatus } from '../lib/adminApi';
import { statusCounts, ORDER_STATUSES } from '../lib/stats';
import StatusChip from './StatusChip';
import WelcomeBanner from './WelcomeBanner';
import NotificationsButton from './NotificationsButton';

/* رسائل رفض تغيير الحالة بالعربي حسب كود خطأ الخادم */
const STATUS_ERROR_TEXT = {
  auth: 'انتهت الجلسة — سجل الدخول تاني وحاول مرة كمان',
  'no-db': 'الطلبات مش مربوطة بقاعدة بيانات، فتغيير الحالة مش متاح في الوضع ده',
  invalid: 'الحالة المطلوبة مش صالحة',
  'not-found': 'الطلب ده مش موجود في قاعدة البيانات',
  stock: 'المخزون المعدود مش كفاية لنقل الطلب ده من «مرتجع» — مفيش حاجة اتغيّرت. عدّ المخزون الأول وبعدين حاول تاني',
  conflict: 'حصل تعارض: الطلب اتغيّر في جلسة تانية — حدّث القائمة وراجع الحالة الحالية وبعدين حاول تاني',
  db: 'حصلت مشكلة في قاعدة البيانات'
};

const NAV = [
  { key: 'dashboard', label: 'لوحة التحكم', icon: 'M12 3 4 7v10l8 4 8-4V7l-8-4ZM4 7l8 4 8-4M12 11v10' },
  { key: 'products', label: 'المنتجات', icon: 'M12 3 4 7v10l8 4 8-4V7l-8-4ZM4 7l8 4 8-4M12 11v10' },
  { key: 'orders', label: 'الأوردرات', icon: 'M8 3h8l1 2h3v16H4V5h3l1-2ZM8 3a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2M8 11h8M8 15h5' },
  { key: 'customers', label: 'العملاء', icon: 'M16 19a5 5 0 0 0-8 0M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19 19a4 4 0 0 0-3-3.7M17.5 4.3a3.5 3.5 0 0 1 0 6.4' },
  { key: 'reports', label: 'التقارير', icon: 'M4 20V10M10 20V4M16 20v-7M21 20H3' }
];

const TITLES = {
  dashboard: 'لوحة التحكم',
  products: 'المنتجات',
  orders: 'الأوردرات',
  customers: 'العملاء',
  reports: 'التقارير'
};

export default function Dashboard({
  products, heroProductSlugs, storage, ordersDb,
  dirty, saving, saveError,
  onToggleHero, onAdd, onEdit, onDelete, onSave, onDiscard, onLogout
}) {
  const errRef = useRef(null);
  const [section, setSection] = useState('dashboard');
  const [orders, setOrders] = useState(null);
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);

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

  /* تغيير حالة طلب: بنبعت للخادم الأول، والحالة المحلية مش
     بتتحدّث غير بعد ما الـ API يأكد الحفظ — عند الرفض بنرجع
     رسالة السبب والحالة القديمة بتفضل زي ما هي. */
  const handleOrderStatus = useCallback(async (orderId, nextStatus) => {
    try {
      const { data } = await updateOrderStatus(orderId, nextStatus);
      if (!data || !data.ok) {
        const code = data && data.error;
        return { ok: false, message: STATUS_ERROR_TEXT[code] || 'الخادم رفض التغيير — الحالة متغيّرتش' };
      }
      setOrders((prev) => (Array.isArray(prev)
        ? prev.map((o) => (o && o.orderId === data.orderId ? { ...o, status: data.status } : o))
        : prev));
      return { ok: true };
    } catch (e) {
      return { ok: false, message: 'معرفناش نوصل للخادم — الحالة متغيّرتش' };
    }
  }, []);

  useEffect(() => {
    if (saveError && errRef.current) {
      errRef.current.scrollIntoView({ block: 'center' });
    }
  }, [saveError]);

  const pendingCount = ordersDb && Array.isArray(orders) ? statusCounts(orders).pending || 0 : 0;
  const goSection = (key) => { setSection(key); setSideOpen(false); };

  const storageBanner = storage === 'mongodb' ? (
    <div className="banner ok"><b>قاعدة البيانات متصلة:</b> المنتجات والطلبات والصور بتتحفظ في MongoDB.</div>
  ) : storage === 'none' || storage === 'local' ? (
    <div className="banner"><b>وضع القراءة بس:</b> قاعدة البيانات مش متظبطة، فالمتجر بيعرض البيانات المدمجة والحفظ مش متاح. لازم تضيف <b>MONGODB_URI</b> (قاعدة redline_store).</div>
  ) : null;

  return (
    <div className={'shell' + (sideOpen ? ' side-open' : '')}>
      <button type="button" className="side-scrim" aria-label="اقفل القائمة" onClick={() => setSideOpen(false)} />
      <aside className="sidebar">
        <div className="side-brand">
          <img className="side-logo" src="/assets/img/logo-white.png" alt="RedLine" />
          <small>Admin Panel · لوحة التحكم</small>
        </div>
        <nav className="side-nav">
          {NAV.map((item) => (
            <button
              key={item.key}
              type="button"
              className={'side-item' + (section === item.key ? ' on' : '')}
              onClick={() => goSection(item.key)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={item.icon} />
              </svg>
              <span>{item.label}</span>
              {item.key === 'products' && dirty ? (
                <span className="side-badge" title="في تعديلات مش محفوظة">!</span>
              ) : null}
              {item.key === 'orders' && ordersDb && Array.isArray(orders) && orders.length ? (
                <span className="side-badge">{orders.length}</span>
              ) : null}
            </button>
          ))}
          <button type="button" className="side-item logout" onClick={onLogout}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3" />
            </svg>
            <span>تسجيل الخروج</span>
          </button>
        </nav>
        <div className="side-foot">
          <a className="help-card" href="/" target="_blank" rel="noopener">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 13a8 8 0 0 1 16 0M3 16a2 2 0 0 1 2-2h1v6H5a2 2 0 0 1-2-2v-2Zm18 0a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2v-2ZM19 20a3 3 0 0 1-3 2h-3" />
            </svg>
            <b>محتاج مساعدة؟</b>
            <span>افتح المتجر <i>←</i></span>
          </a>
        </div>
      </aside>

      <div className="main">
        <div className="main-head">
          <button type="button" className="burger" aria-label="القائمة" onClick={() => setSideOpen(true)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
          </button>
          <h1>{TITLES[section]}</h1>
          <span className="tag">لوحة التحكم</span>
          <img className="head-logo" src="/assets/img/logo-white.png" alt="RedLine" />
          <span className="sp" />
          {dirty ? <span className="tag warn">في تعديلات مش محفوظة</span> : null}
          <button type="button" className="bell" aria-label="طلبات لسه ما اتسلمتش" title="طلبات لسه ما اتسلمتش" onClick={() => goSection('orders')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9ZM10 20a2.2 2.2 0 0 0 4 0" />
            </svg>
            {pendingCount ? <span className="n">{pendingCount}</span> : null}
          </button>
          <span className="admin-chip">
            <span className="ava" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="8" r="3.6" /><path d="M5 20a7 7 0 0 1 14 0" /></svg>
            </span>
            <span className="who">Admin</span>
            <span className="chev">▾</span>
          </span>
        </div>

        <div className="content">
          {section !== 'dashboard' ? storageBanner : null}

          {section === 'dashboard' ? (
            <>
              <WelcomeBanner />
          <NotificationsButton />
              {!ordersDb ? (
                <div className="banner">
                  أرقام المبيعات والعملاء والأوردرات بتتحسب من الطلبات المسجلة في قاعدة البيانات — تسجيل الطلبات مش متظبط لسه (MongoDB)، فالأقسام دي هتظهر فاضية لحد ما يتربط.
                </div>
              ) : null}
              <StatsCards products={products} ordersDb={ordersDb} orders={orders} />
              {storageBanner}
              {ordersDb && orders === null ? (
                <div className="banner">بيحمل بيانات الطلبات...</div>
              ) : (
                <>
                  <SalesChart orders={ordersDb ? orders : null} />
                  <div className="dash-grid">
                    <LatestOrders orders={ordersDb ? orders : null} onOpenOrders={() => goSection('orders')} />
                    <TopProducts orders={ordersDb ? orders : null} products={products} />
                  </div>
                  {ordersDb && Array.isArray(orders) && orders.length ? (
                    <div className="card" style={{ marginTop: 14 }}>
                      <h3 style={{ margin: '0 0 10px', fontSize: 14 }}>توزيع الطلبات حسب الحالة (آخر 100 طلب)</h3>
                      <div className="schips" style={{ margin: 0 }}>
                        {ORDER_STATUSES.map((s) => (
                          <span key={s.key} className="schip" style={{ cursor: 'default' }}>
                            <StatusChip order={{ status: s.key }} />{' '}
                            <span className="schip-n">{statusCounts(orders)[s.key] || 0}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </>
          ) : null}

          {section === 'products' ? (
            <>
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
            </>
          ) : null}

          {section === 'orders' ? (
            <Orders ordersDb={ordersDb} orders={orders} failed={ordersFailed} onReload={loadOrders} onStatusChange={handleOrderStatus} />
          ) : null}

          {section === 'customers' ? (
            <Customers ordersDb={ordersDb} orders={orders} />
          ) : null}

          {section === 'reports' ? (
            <Reports ordersDb={ordersDb} orders={orders} />
          ) : null}
        </div>
      </div>

      <nav className="bottom-nav" aria-label="تنقل الأدمن">
        {NAV.map((item) => (
          <button
            key={item.key}
            type="button"
            className={'bn-item' + (section === item.key ? ' on' : '')}
            onClick={() => goSection(item.key)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d={item.icon} />
            </svg>
            <span>{item.label}</span>
            {item.key === 'orders' && pendingCount ? <span className="bn-badge">{pendingCount}</span> : null}
            {item.key === 'products' && dirty ? <span className="bn-badge">!</span> : null}
          </button>
        ))}
      </nav>
    </div>
  );
}

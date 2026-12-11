'use client';
/* =========================================================
   StatsCards — 3 كروت مؤشرات زي الصورة المرجعية بالظبط:
   إجمالي المنتجات / إجمالي الأوردرات / إجمالي العملاء.
   كل الأرقام حقيقية من حمولات الـ APIs الحالية (المنتجات +
   آخر 100 طلب) — مفيش نسب مئوية مخترعة: السطر اللي تحت
   الرقم معلومة حقيقية (متاح للبيع / مصدر الرقم).
   ========================================================= */
import { uniqueCustomerKeys } from '../lib/stats';
import { isProductObject } from '../lib/variantUtils';

function Icon({ kind }) {
  const paths = {
    users: 'M16 19a5 5 0 0 0-8 0M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19 19a4 4 0 0 0-3-3.7M17.5 4.3a3.5 3.5 0 0 1 0 6.4',
    cart: 'M3 4h2l2.4 11.2A2 2 0 0 0 9.4 17h7.9a2 2 0 0 0 2-1.6L20.6 8H6.1M10 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM17.5 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
    box: 'M12 3 4 7v10l8 4 8-4V7l-8-4ZM4 7l8 4 8-4M12 11v10'
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[kind] || paths.box} />
    </svg>
  );
}

export default function StatsCards({ products, ordersDb, orders }) {
  const list = Array.isArray(products) ? products : [];
  const valid = list.filter(isProductObject);
  const corruptCount = list.length - valid.length;
  const activeProducts = valid.filter((p) => p.active !== false).length;
  const hasOrders = ordersDb && Array.isArray(orders);
  const ordersValue = !ordersDb ? '—' : hasOrders ? orders.length : '...';
  const customersValue = !ordersDb ? '—' : hasOrders ? uniqueCustomerKeys(orders).size : '...';
  const ordersSub = ordersDb ? 'من آخر 100 طلب' : 'الطلبات مش مربوطة بقاعدة بيانات';

  const cards = [
    {
      key: 'products', icon: 'box', label: 'إجمالي المنتجات',
      value: valid.length,
      sub: activeProducts + ' متاح للبيع' + (corruptCount ? ' · ⚠ ' + corruptCount + ' منتج تالف' : '')
    },
    { key: 'orders', icon: 'cart', label: 'إجمالي الأوردرات', value: ordersValue, sub: ordersSub },
    { key: 'customers', icon: 'users', label: 'إجمالي العملاء', value: customersValue, sub: ordersSub }
  ];

  return (
    <div className="stats dash">
      {cards.map((c) => (
        <div className="card stat2" key={c.key}>
          <div className="stat2-top">
            <span className="stat2-ic"><Icon kind={c.icon} /></span>
          </div>
          <div className="stat2-main">
            <div className="stat2-num">{c.value}</div>
            <div className="stat2-label">{c.label}</div>
            <div className="stat2-sub">{c.sub}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

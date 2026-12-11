'use client';
/* =========================================================
   StatsCards — كروت مؤشرات الداشبورد
   بتتحسب كلها في المتصفح من البيانات اللي الـ APIs الحالية
   بترجعها أصلًا (قائمة المنتجات + الطلبات) — مفيش أي
   تغيير في الخادم ولا قاعدة البيانات، ومفيش أرقام مخترعة:
   - إجمالي العملاء = تليفونات فريدة في الطلبات الحقيقية.
   - إجمالي الأوردرات والمبيعات من نفس الحمولة.
   - الشريط المصغّر تحت المبيعات/الأوردرات هو آخر 7 أيام فعليًا.
   توزيع الطلبات حسب الحالة (pending/received/returned) بيظهر
   في كارت لوحده تحت الكروت دي في قسم لوحة التحكم.
   ========================================================= */
import { totalSales, uniqueCustomerKeys, salesLastNDays, fmtMoney } from '../lib/stats';
import { isProductObject } from '../lib/variantUtils';

function MiniBars({ days, field }) {
  const max = Math.max.apply(null, days.map((d) => d[field]).concat([0]));
  if (max <= 0) return null;
  return (
    <div className="spark" aria-hidden="true">
      {days.map((d) => (
        <span
          key={d.key}
          style={{ height: Math.max(12, Math.round((d[field] / max) * 100)) + '%' }}
        />
      ))}
    </div>
  );
}

function Icon({ kind }) {
  const paths = {
    users: 'M16 19a5 5 0 0 0-8 0M12 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM19 19a4 4 0 0 0-3-3.7M17.5 4.3a3.5 3.5 0 0 1 0 6.4',
    cart: 'M3 4h2l2.4 11.2A2 2 0 0 0 9.4 17h7.9a2 2 0 0 0 2-1.6L20.6 8H6.1M10 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2ZM17.5 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
    money: 'M12 3v18M16.5 6.5c-.7-1-2.3-1.6-4.5-1.6-2.8 0-4.5 1.4-4.5 3.3 0 4.6 9.3 2.5 9.3 6.5 0 2-1.9 3.3-4.8 3.3-2.3 0-4-0.7-4.8-1.9',
    box: 'M12 3 4 7v10l8 4 8-4V7l-8-4ZM4 7l8 4 8-4M12 11v10'
  };
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[kind] || paths.box} />
    </svg>
  );
}

export default function StatsCards({ products, ordersDb, orders }) {
  const list = Array.isArray(products) ? products : [];
  const valid = list.filter(isProductObject);
  const corruptCount = list.length - valid.length;
  const totalProducts = valid.length;
  const activeProducts = valid.filter((p) => p.active !== false).length;
  const hasOrders = ordersDb && Array.isArray(orders);
  const days = hasOrders ? salesLastNDays(orders, 7) : [];

  const cards = [];
  if (ordersDb) {
    cards.push({
      key: 'customers', icon: 'users', tone: 'violet', label: 'العملاء (من آخر 100 طلب)',
      value: hasOrders ? uniqueCustomerKeys(orders).size : '...'
    });
    cards.push({
      key: 'orders', icon: 'cart', tone: 'green', label: 'الأوردرات (آخر 100 طلب)',
      value: hasOrders ? orders.length : '...',
      spark: hasOrders ? <MiniBars days={days} field="allCount" /> : null
    });
    cards.push({
      key: 'sales', icon: 'money', tone: 'red', label: 'المبيعات المستلمة (من آخر 100 طلب)',
      value: hasOrders ? fmtMoney(totalSales(orders)) + ' ج.م' : '...',
      spark: hasOrders ? <MiniBars days={days} field="total" /> : null
    });
  }
  cards.push({
    key: 'products', icon: 'box', tone: 'blue', label: 'إجمالي المنتجات',
    value: totalProducts,
    sub: activeProducts + ' متاح للبيع' + (corruptCount ? ' · ⚠ ' + corruptCount + ' منتج تالف' : '')
  });

  return (
    <div className="stats dash">
      {cards.map((c) => (
        <div className="card stat2" key={c.key}>
          <div className="stat2-top">
            <span className={'stat2-ic ' + c.tone}><Icon kind={c.icon} /></span>
            <div className="stat2-main">
              <div className="stat2-label">{c.label}</div>
              <div className="stat2-num">{c.value}</div>
              {c.sub ? <div className="stat2-sub">{c.sub}</div> : null}
            </div>
          </div>
          {c.spark}
        </div>
      ))}
    </div>
  );
}

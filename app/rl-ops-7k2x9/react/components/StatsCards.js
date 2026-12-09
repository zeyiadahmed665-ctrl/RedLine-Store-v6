'use client';
/* =========================================================
   StatsCards — كروت إحصائيات بسيطة
   بتتحسب كلها في المتصفح من البيانات اللي الـ APIs الحالية
   بترجعها أصلًا (قائمة المنتجات + الطلبات) — مفيش أي
   تغيير في الخادم ولا قاعدة البيانات.
   ========================================================= */

export default function StatsCards({ products, ordersDb, orders }) {
  const totalProducts = products.length;
  const activeProducts = products.filter((p) => p.active !== false).length;

  let ordersCount = null;
  let salesTotal = null;
  let customersCount = null;
  if (ordersDb && Array.isArray(orders)) {
    ordersCount = orders.length;
    salesTotal = orders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const seen = new Set();
    orders.forEach((o) => { if (o.phone) seen.add(String(o.phone)); });
    customersCount = seen.size;
  }

  const cards = [
    { label: 'إجمالي المنتجات', value: totalProducts },
    { label: 'منتجات متاحة للبيع', value: activeProducts }
  ];
  if (ordersDb) {
    cards.push({ label: 'الطلبات', value: ordersCount == null ? '...' : ordersCount });
    cards.push({ label: 'إجمالي المبيعات (ج.م)', value: salesTotal == null ? '...' : salesTotal.toLocaleString('en-US') });
    cards.push({ label: 'العملاء', value: customersCount == null ? '...' : customersCount });
  }

  return (
    <div className="stats">
      {cards.map((c) => (
        <div className="card stat" key={c.label}>
          <div className="stat-num">{c.value}</div>
          <div className="stat-label">{c.label}</div>
        </div>
      ))}
    </div>
  );
}

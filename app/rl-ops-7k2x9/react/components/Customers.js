'use client';
/* =========================================================
   Customers — قائمة العملاء (قراءة فقط)
   مشتقة بالكامل في المتصفح من بيانات الطلبات الحالية:
   تجميع الطلبات برقم التليفون. مفيش جدول عملاء في قاعدة
   البيانات ومفيش أي كتابة — عرض بس.
   ========================================================= */

function deriveCustomers(orders) {
  const byKey = new Map();
  (orders || []).forEach((o) => {
    const key = String(o.phone || o.name || '').trim();
    if (!key) return;
    let c = byKey.get(key);
    if (!c) {
      c = { name: o.name || '', phone: o.phone || '', orders: 0, total: 0, lastAt: null };
      byKey.set(key, c);
    }
    c.orders += 1;
    c.total += Number(o.total) || 0;
    if (o.name) c.name = o.name;
    const at = o.at ? new Date(o.at).getTime() : NaN;
    if (isFinite(at) && (c.lastAt === null || at > c.lastAt)) c.lastAt = at;
  });
  return Array.from(byKey.values()).sort((a, b) => b.total - a.total);
}

export default function Customers({ ordersDb, orders }) {
  if (!ordersDb || !Array.isArray(orders) || !orders.length) return null;
  const customers = deriveCustomers(orders);
  if (!customers.length) return null;

  return (
    <>
      <div className="toolbar" style={{ marginTop: 30 }}>
        <h1>العملاء</h1>
        <span className="count">{customers.length} عميل — من الطلبات المسجلة (عرض فقط)</span>
      </div>
      <div className="oscroll">
        <table className="otable">
          <thead>
            <tr><th>العميل</th><th>التليفون</th><th>عدد الطلبات</th><th>إجمالي المشتريات (ج.م)</th><th>آخر طلب</th></tr>
          </thead>
          <tbody>
            {customers.map((c, i) => {
              let last = '';
              if (c.lastAt !== null) {
                try { last = new Date(c.lastAt).toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo' }); } catch (e) { last = ''; }
              }
              return (
                <tr key={c.phone || i}>
                  <td>{c.name}</td>
                  <td><a href={'tel:' + c.phone} dir="ltr">{c.phone}</a></td>
                  <td>{c.orders}</td>
                  <td><b>{c.total.toLocaleString('en-US')}</b></td>
                  <td>{last}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

'use client';
/* =========================================================
   Orders — قائمة الطلبات الأخيرة (قراءة فقط) + تحميل CSV
   البيانات من نفس endpoint الحالي ?action=orders وبتترفع
   لحالة Dashboard عشان تتشارك مع الإحصائيات والعملاء.
   ========================================================= */
import { ordersCsvUrl } from '../lib/adminApi';

export default function Orders({ ordersDb, orders, failed, onReload }) {
  if (!ordersDb) {
    return (
      <>
        <div className="toolbar" style={{ marginTop: 30 }}><h1>الطلبات</h1></div>
        <div className="banner" style={{ background: '#fff' }}>
          تسجيل الطلبات في قاعدة البيانات مش متظبط لسه. بعد ما تعمل إعداد MongoDB (دليل <b>docs/guide-db-ar.md</b>) الطلبات هتظهر هنا وتقدر تحمّلها Excel.
        </div>
      </>
    );
  }

  return (
    <>
      <div className="toolbar" style={{ marginTop: 30 }}>
        <h1>الطلبات</h1>
        <span className="count">
          {orders === null ? '' : (orders.length ? orders.length + ' طلب' : 'مفيش طلبات')}
        </span>
        <span className="sp" />
        <button className="btn btn-ghost" type="button" onClick={onReload}>تحديث</button>
        <a className="btn btn-primary" href={ordersCsvUrl()} download>تحميل Excel (CSV)</a>
      </div>
      {failed ? (
        <div className="banner">معرفناش نجيب الطلبات — جرب تحديث.</div>
      ) : orders === null ? (
        <div className="banner" style={{ background: '#fff' }}>بيحمل...</div>
      ) : !orders.length ? (
        <div className="banner" style={{ background: '#fff' }}>مفيش طلبات لسه. أول ما حد يطلب من الموقع هيظهر هنا.</div>
      ) : (
        <div className="oscroll">
          <table className="otable">
            <thead>
              <tr><th>الطلب</th><th>العميل</th><th>العنوان</th><th>المنتجات</th><th>الإجمالي ج.م</th></tr>
            </thead>
            <tbody>
              {orders.map((o, i) => {
                let when = '';
                try { when = new Date(o.at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' }); } catch (e) { when = ''; }
                return (
                  <tr key={o.orderId || i}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <b>{o.orderId}</b><br />
                      <span style={{ fontSize: 11, color: '#71717a' }}>{when}</span>
                    </td>
                    <td>
                      {o.name || ''}<br />
                      <a href={'tel:' + (o.phone || '')} dir="ltr">{o.phone || ''}</a>
                    </td>
                    <td>
                      {o.governorate || ''}<br />
                      <span style={{ fontSize: 11.5, color: '#52525b' }}>{o.address || ''}</span>
                      {o.notes ? (<><br /><span style={{ fontSize: 11.5, color: '#8a5a00' }}>{o.notes}</span></>) : null}
                    </td>
                    <td>
                      {(o.items || []).map((it, k) => (
                        <span key={k}>
                          {it.title} × {it.qty} (مقاس {it.size}{it.color ? ' - ' + it.color : ''})
                          {k < (o.items || []).length - 1 ? <br /> : null}
                        </span>
                      ))}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}><b>{(Number(o.total) || 0).toLocaleString('en-US')}</b></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

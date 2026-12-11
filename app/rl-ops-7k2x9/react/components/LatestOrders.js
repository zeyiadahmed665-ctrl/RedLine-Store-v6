'use client';
/* =========================================================
   LatestOrders — أحدث 5 طلبات في الداشبورد
   من حمولة الطلبات الحقيقية، بنفس الحقول المخزّنة فعليًا.
   ========================================================= */
import { latestOrders, fmtMoney } from '../lib/stats';
import StatusChip from './StatusChip';

export default function LatestOrders({ orders, onOpenOrders }) {
  const latest = latestOrders(orders || [], 5);

  return (
    <div className="card panel">
      <div className="panel-head">
        <h2>أحدث الأوردرات</h2>
        {onOpenOrders ? (
          <button className="btn btn-ghost btn-sm" type="button" onClick={onOpenOrders}>عرض الكل ←</button>
        ) : null}
      </div>
      {!latest.length ? (
        <div className="empty">مفيش طلبات لسه. أول ما حد يطلب من الموقع هيظهر هنا.</div>
      ) : (
        <div className="oscroll">
          <table className="otable plain">
            <thead>
              <tr><th>#</th><th>العميل</th><th>المبلغ</th><th>الحالة</th><th>التاريخ</th></tr>
            </thead>
            <tbody>
              {latest.map((o, i) => {
                let when = '';
                try { when = new Date(o.at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch (e) { when = ''; }
                return (
                  <tr key={o.orderId || i}>
                    <td style={{ whiteSpace: 'nowrap' }}><b>{o.orderId}</b></td>
                    <td>{o.name || ''}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtMoney(o.total)} ج.م</td>
                    <td><StatusChip order={o} /></td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 11.5, color: 'var(--muted)' }}>{when}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

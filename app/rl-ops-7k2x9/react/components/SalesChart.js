'use client';
/* =========================================================
   SalesChart — رسم أعمدة لمبيعات آخر 7 أيام
   SVG/CSS نقي من غير أي مكتبة رسوم، والبيانات من الطلبات
   الحقيقية (salesLastNDays). أيام بصفر بتترسم صفر فعلًا.
   ========================================================= */
import { salesLastNDays, fmtMoney } from '../lib/stats';

function dayLabel(key) {
  if (!key) return '';
  try {
    const d = new Date(key + 'T12:00:00Z');
    return new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'short' }).format(d);
  } catch (e) { return ''; }
}

export default function SalesChart({ orders }) {
  const days = salesLastNDays(orders || [], 7);
  const max = Math.max.apply(null, days.map((d) => d.total).concat([0]));
  const weekTotal = days.reduce((a, d) => a + d.total, 0);

  return (
    <div className="card panel">
      <div className="panel-head">
        <h2>المبيعات المستلمة — آخر 7 أيام</h2>
        <span className="count">الإجمالي: {fmtMoney(weekTotal)} ج.م · من آخر 100 طلب</span>
      </div>
      {weekTotal === 0 ? (
        <div className="empty">مفيش مبيعات مستلمة في آخر 7 أيام (من آخر 100 طلب).</div>
      ) : (
        <div className="bars" role="img" aria-label="رسم بياني لمبيعات آخر 7 أيام">
          {days.map((d) => (
            <div className="bar-col" key={d.key}>
              <div className="bar-val">{d.total ? fmtMoney(d.total) : ''}</div>
              <div className="bar-track">
                <div
                  className="bar-fill"
                  style={{ height: max > 0 ? Math.max(3, Math.round((d.total / max) * 100)) + '%' : '0%' }}
                  title={d.key + ': ' + fmtMoney(d.total) + ' ج.م'}
                />
              </div>
              <div className="bar-day">{dayLabel(d.key)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

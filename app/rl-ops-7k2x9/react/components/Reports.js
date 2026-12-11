'use client';
/* =========================================================
   Reports — تقارير المبيعات والأوردرات
   كل الأرقام من حمولة الطلبات الحقيقية (?action=orders):
   مبيعات يومية لآخر 7/30 يوم، ملخص طلبات (عدد/إجمالي/متوسط
   قيمة الطلب/عملاء/قطع)، وتصدير CSV بيتولّد في المتصفح من
   نفس الحمولة — بالإضافة لرابط CSV السيرفر اللي لسه موجود.
   ========================================================= */
import { useMemo, useState } from 'react';
import { ordersCsvUrl } from '../lib/adminApi';
import {
  salesLastNDays, totalSales, totalItemsQty, avgOrderValue,
  uniqueCustomerKeys, ordersToCsv, fmtMoney, cairoDayKey
} from '../lib/stats';

function dayLabel(key) {
  if (!key) return '';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo', weekday: 'short', day: '2-digit', month: '2-digit'
    }).format(new Date(key + 'T12:00:00Z'));
  } catch (e) { return key; }
}

export default function Reports({ ordersDb, orders }) {
  const [period, setPeriod] = useState(7);

  const days = useMemo(
    () => (Array.isArray(orders) ? salesLastNDays(orders, period) : []),
    [orders, period]
  );
  const periodKeys = useMemo(() => new Set(days.map((d) => d.key)), [days]);
  const periodOrders = useMemo(
    () => (Array.isArray(orders) ? orders.filter((o) => periodKeys.has(cairoDayKey(o && o.at))) : []),
    [orders, periodKeys]
  );

  function downloadClientCsv() {
    const csv = ordersToCsv(orders || []);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = 'redline-orders-report.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
  }

  if (!ordersDb) {
    return (
      <>
        <div className="banner" style={{ background: '#fff' }}>
          التقارير بتتحسب من الطلبات المسجلة، وتسجيل الطلبات في قاعدة البيانات مش متظبط لسه (MongoDB).
        </div>
      </>
    );
  }
  if (!Array.isArray(orders)) {
    return (
      <>
        <div className="banner" style={{ background: '#fff' }}>بيحمل...</div>
      </>
    );
  }

  const maxDay = Math.max.apply(null, days.map((d) => d.total).concat([0]));
  const summary = [
    { label: 'طلبات الفترة (كل الحالات)', value: periodOrders.length },
    { label: 'مبيعات الفترة المستلمة (ج.م)', value: fmtMoney(totalSales(periodOrders)) },
    { label: 'متوسط قيمة الطلب المستلم (ج.م)', value: fmtMoney(avgOrderValue(periodOrders)) },
    { label: 'عملاء الفترة (كل الحالات)', value: uniqueCustomerKeys(periodOrders).size },
    { label: 'قطع مباعة مستلمة في الفترة', value: totalItemsQty(periodOrders) },
    { label: 'الطلبات المحمّلة (آخر 100 كحد أقصى)', value: orders.length },
    { label: 'مبيعات المحمّلة المستلمة (ج.م)', value: fmtMoney(totalSales(orders)) }
  ];

  return (
    <>
      <div className="toolbar">
        <span className="count">من آخر 100 طلب محمّل — المبيعات للمستلم فقط</span>
        <span className="sp" />
        <button className="btn btn-ghost" type="button" onClick={downloadClientCsv} disabled={!orders.length}>
          تصدير CSV للطلبات المعروضة (آخر 100)
        </button>
        <a className="btn btn-primary" href={ordersCsvUrl()} download>تحميل CSV من الخادم (آخر 1000 طلب)</a>
      </div>

      <div className="schips" role="group" aria-label="فترة التقرير">
        {[7, 30].map((n) => (
          <button
            key={n}
            type="button"
            className={'schip' + (period === n ? ' on' : '')}
            onClick={() => setPeriod(n)}
          >
            آخر {n} يوم
          </button>
        ))}
      </div>

      {!orders.length ? (
        <div className="banner" style={{ background: '#fff' }}>مفيش طلبات مسجلة لسه، فمفيش أرقام تتعرض في التقارير.</div>
      ) : (
        <>
          <div className="stats dash">
            {summary.map((s) => (
              <div className="card stat2" key={s.label}>
                <div className="stat2-label">{s.label}</div>
                <div className="stat2-num">{s.value}</div>
              </div>
            ))}
          </div>

          <div className="card panel">
            <div className="panel-head">
              <h2>المبيعات اليومية المستلمة — آخر {period} يوم (من آخر 100 طلب)</h2>
            </div>
            <div className="oscroll">
              <table className="otable plain">
                <thead>
                  <tr><th>اليوم</th><th>التاريخ</th><th>طلبات مستلمة</th><th>المبيعات المستلمة ج.م</th><th></th></tr>
                </thead>
                <tbody>
                  {days.slice().reverse().map((d) => (
                    <tr key={d.key}>
                      <td>{dayLabel(d.key)}</td>
                      <td dir="ltr" style={{ textAlign: 'left' }}>{d.key}</td>
                      <td>{d.count}</td>
                      <td><b>{fmtMoney(d.total)}</b></td>
                      <td style={{ width: '38%' }}>
                        {d.total > 0 && maxDay > 0 ? (
                          <div className="rbar"><span style={{ width: Math.max(3, Math.round((d.total / maxDay) * 100)) + '%' }} /></div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}

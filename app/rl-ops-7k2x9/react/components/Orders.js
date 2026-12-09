'use client';
/* =========================================================
   Orders — قسم الطلبات: بحث وتصفية وتفاصيل
   البيانات من نفس endpoint الحالي ?action=orders.
   البحث والتصفية بيشتغلوا على حقول حقيقية من الحمولة
   (الاسم/التليفون/رقم الطلب، المحافظة، التاريخ).

   ⚠️ حالات الطلبات: الـ Backend الحالي معندوش أي endpoint
   لتحديث حالة الطلب، والطلبات نفسها بتتحفظ من غير حقل
   status. عشان كده الحالات هنا عرض وتصفية على المخزّن
   فعليًا بس — مفيش أي زر أو حفظ وهمي للحالة.
   ========================================================= */
import { useMemo, useState } from 'react';
import { ordersCsvUrl } from '../lib/adminApi';
import { filterOrders, governoratesOf, statusCounts, ORDER_STATUSES, fmtMoney } from '../lib/stats';
import StatusChip from './StatusChip';

function fmtWhen(at) {
  try { return new Date(at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' }); } catch (e) { return ''; }
}

export default function Orders({ ordersDb, orders, failed, onReload }) {
  const [q, setQ] = useState('');
  const [gov, setGov] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState('all');
  const [openId, setOpenId] = useState(null);

  const govs = useMemo(() => governoratesOf(orders || []), [orders]);
  const counts = useMemo(() => statusCounts(orders || []), [orders]);
  const filtered = useMemo(
    () => filterOrders(orders || [], { q, governorate: gov, from, to, status }),
    [orders, q, gov, from, to, status]
  );

  if (!ordersDb) {
    return (
      <>
        <div className="toolbar"><h1>الأوردرات</h1></div>
        <div className="banner" style={{ background: '#fff' }}>
          تسجيل الطلبات في قاعدة البيانات مش متظبط لسه. بعد ما تعمل إعداد MongoDB (دليل <b>docs/guide-db-ar.md</b>) الطلبات هتظهر هنا وتقدر تحمّلها Excel.
        </div>
      </>
    );
  }

  const statusChips = [{ key: 'all', label: 'الكل' }]
    .concat(ORDER_STATUSES)
    .concat([{ key: 'none', label: 'بدون حالة محفوظة' }]);

  return (
    <>
      <div className="toolbar">
        <h1>الأوردرات</h1>
        <span className="count">
          {orders === null ? '' : (filtered.length + ' من ' + orders.length + ' طلب')}
        </span>
        <span className="sp" />
        <button className="btn btn-ghost" type="button" onClick={onReload}>تحديث</button>
        <a className="btn btn-primary" href={ordersCsvUrl()} download>تحميل Excel (CSV)</a>
      </div>

      <div className="banner" style={{ background: '#fff' }}>
        <b>حالات الطلبات</b> (جديد، مقبول، قيد التجهيز، تم الشحن، تم التسليم، ملغي) لسه مش بتتحفظ في قاعدة البيانات —
        الـ Backend الحالي معندوش تحديث لحالة الطلب، فالطلبات الحالية بتظهر «بدون حالة محفوظة».
        تفعيل تحديث الحالة محتاج إضافة Backend صغيرة (حقل حالة + action تحديث) — لسه ما اتعملتش.
      </div>

      <div className="ofilters card">
        <input
          type="text"
          className="osearch"
          placeholder="ابحث بالاسم أو التليفون أو رقم الطلب..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select value={gov} onChange={(e) => setGov(e.target.value)} aria-label="المحافظة">
          <option value="">كل المحافظات</option>
          {govs.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        <label className="odate">من <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="odate">إلى <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>

      <div className="schips" role="group" aria-label="تصفية بالحالة">
        {statusChips.map((s) => {
          const n = s.key === 'all' ? (orders || []).length : (counts[s.key] || 0);
          return (
            <button
              key={s.key}
              type="button"
              className={'schip' + (status === s.key ? ' on' : '')}
              onClick={() => setStatus(s.key)}
            >
              {s.label} <span className="schip-n">{n}</span>
            </button>
          );
        })}
      </div>

      {failed ? (
        <div className="banner">معرفناش نجيب الطلبات — جرب تحديث.</div>
      ) : orders === null ? (
        <div className="banner" style={{ background: '#fff' }}>بيحمل...</div>
      ) : !orders.length ? (
        <div className="banner" style={{ background: '#fff' }}>مفيش طلبات لسه. أول ما حد يطلب من الموقع هيظهر هنا.</div>
      ) : !filtered.length ? (
        <div className="banner" style={{ background: '#fff' }}>مفيش طلبات مطابقة للبحث أو التصفية الحالية.</div>
      ) : (
        <div className="oscroll">
          <table className="otable">
            <thead>
              <tr><th>الطلب</th><th>العميل</th><th>العنوان</th><th>المنتجات</th><th>الحالة</th><th>الإجمالي ج.م</th><th></th></tr>
            </thead>
            <tbody>
              {filtered.map((o, i) => {
                const key = o.orderId || String(i);
                const open = openId === key;
                return [
                  (
                    <tr key={key} className={open ? 'orow open' : 'orow'}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <b>{o.orderId}</b><br />
                        <span style={{ fontSize: 11, color: '#71717a' }}>{fmtWhen(o.at)}</span>
                      </td>
                      <td>
                        {o.name || ''}<br />
                        <a href={'tel:' + (o.phone || '')} dir="ltr">{o.phone || ''}</a>
                      </td>
                      <td>
                        {o.governorate || ''}<br />
                        <span style={{ fontSize: 11.5, color: '#52525b' }}>{o.address || ''}</span>
                      </td>
                      <td>
                        {(o.items || []).map((it, k) => (
                          <span key={k}>
                            {it.title} × {it.qty}
                            {k < (o.items || []).length - 1 ? <br /> : null}
                          </span>
                        ))}
                      </td>
                      <td><StatusChip order={o} /></td>
                      <td style={{ whiteSpace: 'nowrap' }}><b>{fmtMoney(o.total)}</b></td>
                      <td>
                        <button
                          className="btn btn-ghost btn-sm"
                          type="button"
                          onClick={() => setOpenId(open ? null : key)}
                        >
                          {open ? 'إخفاء' : 'التفاصيل'}
                        </button>
                      </td>
                    </tr>
                  ),
                  open ? (
                    <tr key={key + '-d'} className="odetails">
                      <td colSpan={7}>
                        <div className="odgrid">
                          <div>
                            <h3>بيانات العميل</h3>
                            <p><b>الاسم:</b> {o.name || '—'}</p>
                            <p><b>التليفون:</b> <a href={'tel:' + (o.phone || '')} dir="ltr">{o.phone || '—'}</a></p>
                            <p><b>المحافظة:</b> {o.governorate || '—'}</p>
                            <p><b>العنوان:</b> {o.address || '—'}</p>
                            {o.notes ? <p><b>ملاحظات:</b> {o.notes}</p> : null}
                            <p><b>الحالة:</b> <StatusChip order={o} /></p>
                          </div>
                          <div>
                            <h3>بنود الطلب</h3>
                            <table className="otable plain">
                              <thead>
                                <tr><th>المنتج</th><th>المقاس</th><th>اللون</th><th>العدد</th><th>السعر ج.م</th></tr>
                              </thead>
                              <tbody>
                                {(o.items || []).map((it, k) => (
                                  <tr key={k}>
                                    <td>{it.title}</td>
                                    <td>{it.size}</td>
                                    <td>{it.color || '—'}</td>
                                    <td>{it.qty}</td>
                                    <td>{fmtMoney(it.price)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <p className="odtotal">الإجمالي: <b>{fmtMoney(o.total)} ج.م</b></p>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

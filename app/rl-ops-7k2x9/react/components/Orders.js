'use client';
/* =========================================================
   Orders — قسم الطلبات: بحث وتصفية وتفاصيل وتغيير حالة
   البيانات من نفس endpoint الحالي ?action=orders، وتغيير
   الحالة من ?action=order-status. البحث والتصفية بيشتغلوا
   على حقول حقيقية من الحمولة (الاسم/التليفون/رقم الطلب،
   المحافظة، التاريخ، الحالة المخزّنة).

   حالات الطلبات تلاتة بس: pending (لم يتم الاستلام) /
   received (تم الاستلام) / returned (مرتجع). تغيير الحالة
   بيتبعت للخادم الأول، والحالة المحلية مش بتتحدّث غير بعد
   نجاح الـ API — لو الخادم رفض، الحالة القديمة بتفضل زي
   ما هي وبتظهر رسالة خطأ واضحة بسبب الرفض. مفيش نجاح وهمي.
   ========================================================= */
import { useMemo, useState } from 'react';
import { ordersCsvUrl } from '../lib/adminApi';
import { filterOrders, governoratesOf, statusCounts, statusOf, ORDER_STATUSES, fmtMoney } from '../lib/stats';
import StatusChip from './StatusChip';

function fmtWhen(at) {
  try { return new Date(at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' }); } catch (e) { return ''; }
}

/* اختيار الحالة: chip بالحالة الحالية + قائمة بالتالت حالات.
   أثناء الحفظ القائمة بتتعطّل، والقيمة المعروضة بتفضل الحالة
   المخزّنة لحد ما الخادم يأكد التغيير. */
function StatusControl({ order, busy, onChange }) {
  const current = statusOf(order);
  return (
    <span className="ostat">
      <StatusChip order={order} />
      <select
        className="ostat-sel"
        value={current}
        disabled={busy}
        aria-label="تغيير حالة الطلب"
        onChange={(e) => { if (e.target.value !== current) onChange(order, e.target.value); }}
      >
        {ORDER_STATUSES.map((s) => (
          <option key={s.key} value={s.key}>{s.label}</option>
        ))}
      </select>
      {busy ? <span className="ostat-busy">بيحفظ...</span> : null}
    </span>
  );
}

export default function Orders({ ordersDb, orders, failed, onReload, onStatusChange }) {
  const [q, setQ] = useState('');
  const [gov, setGov] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState('all');
  const [openId, setOpenId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [statusMsg, setStatusMsg] = useState(null);

  async function handleStatusChange(order, nextStatus) {
    if (!onStatusChange || busyId) return;
    setBusyId(order.orderId);
    setStatusMsg(null);
    const result = await onStatusChange(order.orderId, nextStatus);
    setBusyId(null);
    if (result && result.ok) {
      setStatusMsg({ ok: true, text: 'اتحفظت حالة الطلب ' + order.orderId + ': ' + (ORDER_STATUSES.find((s) => s.key === nextStatus) || {}).label });
    } else {
      setStatusMsg({ ok: false, text: 'حالة الطلب ' + order.orderId + ' متغيّرتش: ' + ((result && result.message) || 'حصلت مشكلة، جرب تاني') });
    }
  }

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

  const statusChips = [{ key: 'all', label: 'الكل' }].concat(ORDER_STATUSES);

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

      {statusMsg ? (
        <div className={'banner' + (statusMsg.ok ? ' ok' : ' err')} role={statusMsg.ok ? 'status' : 'alert'}>
          {statusMsg.text}
        </div>
      ) : null}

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
                      <td>
                        <StatusControl order={o} busy={busyId === o.orderId} onChange={handleStatusChange} />
                      </td>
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
                            <p><b>الحالة:</b>{' '}
                              <StatusControl order={o} busy={busyId === o.orderId} onChange={handleStatusChange} />
                            </p>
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

'use client';
/* =========================================================
   Customers — قائمة العملاء + سجل طلبات كل عميل
   مشتقة بالكامل في المتصفح من بيانات الطلبات الحالية:
   تجميع الطلبات برقم التليفون (lib/stats.deriveCustomers).
   مفيش جدول عملاء في قاعدة البيانات ومفيش أي كتابة — عرض بس.
   ========================================================= */
import { useState } from 'react';
import { deriveCustomers, fmtMoney } from '../lib/stats';

function fmtDay(at) {
  if (!at) return '';
  try { return new Date(at).toLocaleDateString('ar-EG', { timeZone: 'Africa/Cairo' }); } catch (e) { return ''; }
}

export default function Customers({ ordersDb, orders }) {
  const [openPhone, setOpenPhone] = useState(null);

  if (!ordersDb) {
    return (
      <>
        <div className="toolbar"><h1>العملاء</h1></div>
        <div className="banner" style={{ background: '#fff' }}>
          بيانات العملاء بتتشتق من الطلبات المسجلة، وتسجيل الطلبات في قاعدة البيانات مش متظبط لسه (MongoDB).
        </div>
      </>
    );
  }
  if (!Array.isArray(orders) || !orders.length) {
    return (
      <>
        <div className="toolbar"><h1>العملاء</h1></div>
        <div className="banner" style={{ background: '#fff' }}>مفيش طلبات لسه، فمفيش عملاء يتعرضوا. العملاء بيظهروا هنا تلقائيًا من الطلبات المسجلة.</div>
      </>
    );
  }

  const customers = deriveCustomers(orders);
  if (!customers.length) {
    return (
      <>
        <div className="toolbar"><h1>العملاء</h1></div>
        <div className="banner" style={{ background: '#fff' }}>مفيش عملاء قابلين للاشتقاق من الطلبات الحالية.</div>
      </>
    );
  }

  return (
    <>
      <div className="toolbar">
        <h1>العملاء</h1>
        <span className="count">{customers.length} عميل — من الطلبات المسجلة (عرض فقط)</span>
      </div>
      <div className="oscroll">
        <table className="otable">
          <thead>
            <tr><th>العميل</th><th>التليفون</th><th>عدد الطلبات</th><th>إجمالي المشتريات (ج.م)</th><th>آخر طلب</th><th></th></tr>
          </thead>
          <tbody>
            {customers.map((c, i) => {
              const key = c.phone || String(i);
              const open = openPhone === key;
              return [
                (
                  <tr key={key} className={open ? 'orow open' : 'orow'}>
                    <td>{c.name}</td>
                    <td><a href={'tel:' + c.phone} dir="ltr">{c.phone}</a></td>
                    <td>{c.ordersCount}</td>
                    <td><b>{fmtMoney(c.total)}</b></td>
                    <td>{fmtDay(c.lastAt ? new Date(c.lastAt).toISOString() : null)}</td>
                    <td>
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        onClick={() => setOpenPhone(open ? null : key)}
                      >
                        {open ? 'إخفاء السجل' : 'سجل الطلبات'}
                      </button>
                    </td>
                  </tr>
                ),
                open ? (
                  <tr key={key + '-h'} className="odetails">
                    <td colSpan={6}>
                      <h3 className="odh">طلبات {c.name || c.phone}</h3>
                      <table className="otable plain">
                        <thead>
                          <tr><th>رقم الطلب</th><th>التاريخ</th><th>عدد القطع</th><th>الإجمالي ج.م</th></tr>
                        </thead>
                        <tbody>
                          {c.history.map((h, k) => (
                            <tr key={h.orderId || k}>
                              <td><b>{h.orderId}</b></td>
                              <td>{fmtDay(h.at)}</td>
                              <td>{h.itemsCount}</td>
                              <td>{fmtMoney(h.total)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                ) : null
              ];
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

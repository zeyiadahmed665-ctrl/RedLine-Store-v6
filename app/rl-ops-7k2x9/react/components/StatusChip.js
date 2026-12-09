'use client';
/* =========================================================
   StatusChip — عرض حالة الطلب المخزّنة فعليًا
   الحالات تلاتة بس (pending/received/returned) والـ API
   بيرجع status دايمًا — الطلبات القديمة من غير حقل مخزّن
   بتظهر pending كقيمة عرض افتراضية من الخادم نفسه.
   ========================================================= */
import { statusOf, statusLabel } from '../lib/stats';

export default function StatusChip({ order }) {
  const s = statusOf(order);
  return <span className={'stchip st-' + s}>{statusLabel(s)}</span>;
}

'use client';
/* =========================================================
   StatusChip — عرض حالة الطلب المخزّنة فعليًا
   الطلبات الحالية معندهاش حقل حالة في قاعدة البيانات، فاللي
   معندوش حالة بيظهر «بدون حالة محفوظة» — مش بنخترع حالة.
   ========================================================= */
import { statusOf, statusLabel } from '../lib/stats';

export default function StatusChip({ order }) {
  const s = statusOf(order);
  if (!s) return <span className="stchip st-none">بدون حالة محفوظة</span>;
  return <span className={'stchip st-' + s}>{statusLabel(s)}</span>;
}

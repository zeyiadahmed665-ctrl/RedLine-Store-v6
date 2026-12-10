'use strict';
/* =========================================================
   quantity.js — حدود اختيار الكمية في واجهة المنتج.

   قاعدة التسعير الخادمية: كمية بلا عرض مطابق بالضبط تُرفض
   (backend/order.js linePrice). عشان كده الكميات القابلة
   للاختيار هي كميات العروض الفعلية فقط، مقيدة بالمخزون
   المتاح للمقاس/اللون المختار لما يكون محسوبًا ومعروفًا:
     maxSelectable = أكبر كمية عرض <= المخزون المتاح
   مخزون غير معروف (available === null: غير محسوب أو غير
   متتبع) = لا قيد من الواجهة، والخادم هو المرجع النهائي.
   منتج بسعر قطعة فقط (عرض qty=1 وحده) كميته القابلة
   للاختيار 1 فقط — مفيش اختراع سعر لكمية أكبر.
   ========================================================= */

function offerQtys(offers) {
  const seen = new Set();
  const out = [];
  for (const o of Array.isArray(offers) ? offers : []) {
    const q = Number(o && o.qty);
    if (Number.isInteger(q) && q >= 1 && Number(o.price) > 0 && !seen.has(q)) {
      seen.add(q);
      out.push(q);
    }
  }
  return out.sort((a, b) => a - b);
}

/* الكميات المسموحة فعلًا: عروض حقيقية لا تتجاوز المخزون المعروف */
function selectableQtys(offers, available) {
  const qtys = offerQtys(offers);
  if (available === null || available === undefined) return qtys;
  const stock = Number(available);
  if (!Number.isFinite(stock)) return qtys;
  return qtys.filter((q) => q <= stock);
}

function maxSelectable(offers, available) {
  const list = selectableQtys(offers, available);
  return list.length ? list[list.length - 1] : 0;
}

/* أقرب كمية مسموحة لا تتجاوز المطلوب؛ 0 لو مفيش أي كمية مسموحة
   (مخزون معروف أقل من أصغر عرض، أو نفد) */
function clampQty(offers, available, qty) {
  const list = selectableQtys(offers, available);
  if (!list.length) return 0;
  const want = Number(qty) || list[0];
  let best = list[0];
  for (const q of list) if (q <= want) best = q;
  return best;
}

/* خطوة +/− بين كميات العروض المسموحة فقط */
function stepQty(offers, available, qty, dir) {
  const list = selectableQtys(offers, available);
  if (!list.length) return 0;
  const cur = clampQty(offers, available, qty);
  const i = list.indexOf(cur);
  const next = dir > 0 ? Math.min(i + 1, list.length - 1) : Math.max(i - 1, 0);
  return list[next];
}

module.exports = { offerQtys, selectableQtys, maxSelectable, clampQty, stepQty };

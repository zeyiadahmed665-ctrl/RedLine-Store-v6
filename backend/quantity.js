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
function priceForQty(offers, qty) {
  const list = (Array.isArray(offers) ? offers : []).filter(o=>Number(o.qty)>=1&&Number(o.price)>0).sort((a,b)=>a.qty-b.qty);
  const q = Number(qty);
  if (!list.length || !Number.isInteger(q) || q < 1) return 0;
  const exact = list.find(o=>Number(o.qty)===q);
  if (exact) return Number(exact.price);
  const last = list[list.length-1];
  if (q < Number(last.qty) || list.length < 3) return 0;
  const extraUnit = Math.max(0, Number(list[0].price) - 50);
  return Number(last.price) + (q - Number(last.qty)) * extraUnit;
}
function selectableQtys(offers, available) {
  if (!offerQtys(offers).length) return [];
  let max = 20;
  if (available !== null && available !== undefined && Number.isFinite(Number(available))) max = Math.min(max, Number(available));
  return Array.from({length: Math.max(0,max)}, (_,i)=>i+1);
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

/* خطوة خلية اختيار متعدد: 0 ثم كميات العروض المسموحة */
function stepCellQty(offers, available, qty, dir) {
  const list = [0, ...selectableQtys(offers, available)];
  const cur = Number(qty) || 0;
  let i = list.indexOf(cur);
  if (i === -1) { // كمية قديمة فوق المتاح: النقص يرجع لأكبر مسموحة
    if (dir < 0) return list[list.length - 1];
    return cur;
  }
  const next = dir > 0 ? Math.min(i + 1, list.length - 1) : Math.max(i - 1, 0);
  return list[next];
}

/* دمج سطور متطابقة (نفس منتج+لون+مقاس) قبل التسعير/الهوية */
function lineKeyOf(l) {
  return [l && l.slug, l && (l.colorId != null ? l.colorId : l.color),
    String(l && l.size)].join('|');
}
function mergeIdenticalLines(lines) {
  const byKey = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    if (!l) continue;
    const k = lineKeyOf(l);
    if (byKey.has(k)) byKey.get(k).qty += Number(l.qty) || 0;
    else byKey.set(k, { ...l, qty: Number(l.qty) || 0 });
  }
  return [...byKey.values()];
}

/* ترتيب قانوني ثابت: rankOf بيرجع مصفوفة مفاتيح مقارنة */
function canonicalLines(lines, rankOf) {
  return (Array.isArray(lines) ? lines.slice() : []).sort((a, b) => {
    const ra = rankOf(a) || [];
    const rb = rankOf(b) || [];
    for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
      if (ra[i] < rb[i]) return -1;
      if (ra[i] > rb[i]) return 1;
    }
    return 0;
  });
}

/* فحص دمج سلة: الكمية بعد الدمج لازم تكون كمية عرض مسعّرة
   ولا تتجاوز المتاح المعروف */
function cartMergeCheck(existingQty, addQty, offers, available) {
  const next = (Number(existingQty) || 0) + (Number(addQty) || 0);
  if (available !== null && available !== undefined &&
      Number.isFinite(Number(available)) && next > Number(available)) {
    return { ok: false, next, reason: 'stock' };
  }
  if (!priceForQty(offers, next)) {
    return { ok: false, next, reason: 'unpriced' };
  }
  return { ok: true, next, reason: null };
}

/* دمج سلة + اختيارات معلقة عند الشراء: كل تركيبة معلقة
   تُفحص بعد دمجها مع سطر السلة المطابق (سعر + مخزون عبر
   validate). الصالحة تندمج، والمتعارضة تُستبعد من الطلب
   وتُرجع في conflicts برسالتها — لا تُفقد صامتًا ولا تُفشل
   طلب سلة صالح، والسلة نفسها لا تُمس أبدًا هنا. */
function resolveCartPending(cart, pending, validate) {
  const cartLines = Array.isArray(cart) ? cart : [];
  const acceptedPending = [];
  const conflicts = [];
  for (const line of Array.isArray(pending) ? pending : []) {
    if (!line) continue;
    const match = cartLines.find((l) => lineKeyOf(l) === lineKeyOf(line));
    const cartQty = match ? Number(match.qty) || 0 : 0;
    const pendingQty = Number(line.qty) || 0;
    const mergedQty = cartQty + pendingQty;
    const check = validate
      ? validate({ line, cartQty, pendingQty, mergedQty })
      : { ok: true, reason: null };
    if (check && check.ok) acceptedPending.push(line);
    else conflicts.push({ ...line, cartQty, pendingQty, mergedQty, reason: (check && check.reason) || 'invalid' });
  }
  return {
    lines: mergeIdenticalLines([...cartLines, ...acceptedPending]),
    acceptedPending,
    conflicts
  };
}

/* كمية مسعّرة = كمية عرض فعلية بسعر موجب (نفس قاعدة الخادم) */
function isPricedQty(offers, qty) {
  return priceForQty(offers, qty) > 0;
}

/* سطور سلة قديمة كميتها لم تعد من كميات العروض: تُعلَّم
   للعرض والتحذير فقط — السطور نفسها لا تُحذف ولا تُعدَّل،
   والعميل يصلّح الكمية أو يحذف السطر بنفسه.
   offersOf(line) ترجع عروض منتج السطر الحالية. */
function cartIssues(lines, offersOf) {
  const issues = [];
  for (const line of Array.isArray(lines) ? lines : []) {
    if (!line) continue;
    if (!isPricedQty(offersOf ? offersOf(line) : [], line.qty)) {
      issues.push({ ...line, reason: 'unpriced-quantity' });
    }
  }
  return issues;
}

module.exports = {
  offerQtys, priceForQty, selectableQtys, maxSelectable, clampQty, stepQty,
  stepCellQty, lineKeyOf, mergeIdenticalLines, canonicalLines, cartMergeCheck,
  resolveCartPending, isPricedQty, cartIssues
};

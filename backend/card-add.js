'use strict';
/* قرار زر الإضافة من كارت الرئيسية: لا تخمين لون/مقاس.
   يضيف فقط عندما توجد تركيبة واحدة قابلة للبيع بكمية عرض
   مسعّرة ضمن المخزون المعروف، وبعد فحص دمجها مع السلة. */
const quantity = require('./quantity.js');

function decideCardAdd(product, cart, stockStateOf) {
  if (!product || !Array.isArray(product.sizes) || !product.sizes.length ||
      !quantity.offerQtys(product.offers).length) return { action: 'choose' };
  const colors = Array.isArray(product.colors) && product.colors.length
    ? product.colors : [{ id: '', name: '' }];
  const candidates = [];
  for (const color of colors) {
    for (const size of product.sizes) {
      const st = stockStateOf ? stockStateOf(color.id, size)
        : { state: 'uncounted', available: null };
      if (st.state === 'missing' || st.state === 'inactive' || st.state === 'out') continue;
      const selectable = quantity.selectableQtys(product.offers, st.available);
      if (!selectable.length) continue;
      candidates.push({
        colorId: color.id, colorName: color.name || '', size,
        qty: selectable[0], available: st.available
      });
    }
  }
  if (candidates.length !== 1) return { action: 'choose', candidates: candidates.length };
  const c = candidates[0];
  const existing = (Array.isArray(cart) ? cart : []).find((l) =>
    l.slug === product.slug && l.color === c.colorId && String(l.size) === String(c.size));
  const check = quantity.cartMergeCheck(existing ? existing.qty : 0, c.qty,
    product.offers, c.available);
  if (!check.ok) return { action: 'blocked', reason: check.reason, available: c.available, ...c };
  return { action: 'add', nextQty: check.next, ...c };
}
module.exports = { decideCardAdd };

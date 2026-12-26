'use client';
/* أجزاء صفحة المنتج التفاعلية: العروض، اللون، المقاس، إضافة للسلة، نسخ اللينك، جدول المقاسات */
import { useStore } from './StoreProvider';
import { LinkIcon, ChevronDown } from './Icons';
import SizeNote from './SizeNote';
import { sortChart } from '../lib/text';
import quantity from '../../backend/quantity.js';

export function CopyLinkButton() {
  const { T, showToast } = useStore();
  const copy = () => {
    let url = location.origin + location.pathname.replace(/\/+$/, '');
    if (location.search) url += location.search;
    let settled = false;
    const done = () => { if (settled) return; settled = true; showToast(T('toast.copied')); };
    const fallback = () => {
      if (settled) return;
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(ta);
      if (ok) done(); else { settled = true; showToast(T('toast.link', { url })); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, fallback);
      setTimeout(() => { if (!settled) fallback(); }, 700);
    } else fallback();
  };
  return (
    <button className="copy-btn" id="copyLink" type="button" onClick={copy}>
      <LinkIcon />
      {T('product.copy')}
    </button>
  );
}

export function OffersBlock() {
  const { product, T, money, waLink, sel, stepSelQty, priceFor, slug } = useStore();
  if (!product || !product.offers.length) return null;
  const first = product.offers[0].price;
  const qty = Number(sel.qty) || product.offers[0].qty;
  const total = priceFor(slug, qty);
  const save = first * qty - total;
  const label = qty === 1 ? T('product.qty1') : (qty === 2 ? T('product.qty2') : T('product.qtyN', { n: qty }));
  return (
    <section className="block">
      <div className="block-head"><h2>{T('product.qty')}</h2><span className="hint">{T('product.qtyHint')}</span></div>
      <div className="offers" id="offers">
        <div className="offer is-on">
          <span className="offer-main">
            <span className="offer-title">{label}</span>
            <span className={'offer-sub' + (save > 0 ? ' is-save' : '')}>
              {save > 0 ? T('product.save', { amount: money(save) }) : T('product.basePrice')}
            </span>
          </span>
          <span className="qty-ctrl">
            <button type="button" aria-label="-" onClick={() => stepSelQty(-1)}>−</button>
            <span>{qty}</span>
            <button type="button" aria-label="+" onClick={() => stepSelQty(1)}>+</button>
          </span>
          <span className="offer-price">{money(total)}</span>
        </div>
      </div>
      <p className="mini-note">
        {T('product.bulkAsk')} <a href={waLink(T('product.waBulk', { title: product.title }))} id="bulkWhats">{T('product.bulkLink')}</a>
      </p>
    </section>
  );
}

export function ColorsBlock() {
  const { product, T, sel, setColor } = useStore();
  if (!product || !product.colors.length) return null;
  return (
    <section className="block colors-block">
      <div className="block-head">
        <h2>{T('product.color')}</h2>
        <span className={'chosen' + (sel.color ? ' is-set' : '')} id="colorChosen">{sel.color ? sel.colorName : T('product.pickColor')}</span>
      </div>
      <div className="colors" id="colors">
        {product.colors.map((c) => (
          <button type="button" key={c.id} className={'color' + (sel.color === c.id ? ' is-on' : '')}
            data-color={c.id} data-name={c.name} aria-label={c.name} onClick={() => setColor(c.id, c.name)}>
            <span className="color-dot" style={{ background: c.hex }} />
            <span className="color-name">{c.name}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function SizesBlock({ hasChart }) {
  const { product, T, sel, setSize, setSizeModal } = useStore();
  if (!product || !product.sizes.length) return null;
  return (
    <section className="block sizes-block">
      <div className="block-head">
        <h2>{T('product.size')}</h2>
        {hasChart ? <button className="link-btn" id="openSizes" type="button" onClick={() => setSizeModal(true)}>{T('product.sizeChart')}</button> : null}
      </div>
      <div className="sizes" id="sizes">
        {product.sizes.map((s) => (
          <button type="button" key={s} className={'size' + (String(sel.size) === String(s) ? ' is-on' : '')} data-size={s} onClick={() => setSize(s)}>{s}</button>
        ))}
      </div>
      <label className="size-select">
        <select value={sel.size || ''} aria-label={T('product.size')} onChange={(e) => { if (e.target.value) setSize(e.target.value); }}>
          <option value="" disabled>{T('product.chooseSize')}</option>
          {product.sizes.map((s) => (<option key={s} value={s}>{s}</option>))}
        </select>
        <ChevronDown />
      </label>
      <p className="mini-note">{T('product.sizeUnsure')} {hasChart ? T('product.sizeUnsureChart') : T('product.sizeUnsureWa')}</p>
    </section>
  );
}

/* اختيار الكمية بأزرار +/− بين كميات العروض الفعلية فقط،
   مقيدة بالمتاح للمقاس/اللون المختار، مع الإجمالي الحي */
export function QuantityBlock() {
  const { product, slug, T, money, sel, stepSelQty, stockOf, priceFor } = useStore();
  if (!product || !product.offers.length) return null;
  const picked = !!(sel.color && sel.size);
  const available = stockOf(slug, sel.color, sel.size);
  const maxSel = quantity.maxSelectable(product.offers, available);
  const qtys = quantity.offerQtys(product.offers);
  const total = priceFor(slug, sel.qty);
  const stockText = !picked
    ? T('product.stockPick')
    : available === null
      ? ''
      : available > 0
        ? T('product.stockAvailable', { n: available })
        : T('product.stockOut');
  return (
    <section className="block qty-block">
      <div className="block-head"><h2>{T('product.qty')}</h2></div>
      <div className="qty-stepper">
        <button type="button" className="qty-btn" aria-label="−"
          disabled={sel.qty <= qtys[0]} onClick={() => stepSelQty(-1)}>−</button>
        <span className="qty-value" aria-live="polite">{sel.qty}</span>
        <button type="button" className="qty-btn" aria-label="+"
          disabled={!maxSel || sel.qty >= maxSel} onClick={() => stepSelQty(1)}>+</button>
        <span className="qty-total">{T('product.qtyTotal')}: <strong>{money(total)}</strong></span>
      </div>
      {stockText ? <p className={'stock-line' + (picked && available === 0 ? ' is-out' : '')}>{stockText}</p> : null}
    </section>
  );
}

export function AddButton() {
  const { T, addToCart } = useStore();
  return (
    <section className="block">
      <button className="btn btn-outline" id="addBtn" type="button" onClick={addToCart}>{T('product.add')}</button>
    </section>
  );
}

export function SizeModal({ chart, note }) {
  const { T, sizeModal, setSizeModal } = useStore();
  if (!chart.length) return null;
  return (
    <div className="modal" id="sizeModal" hidden={!sizeModal} onClick={(e) => { if (e.target === e.currentTarget) setSizeModal(false); }}>
      <div className="modal-card">
        <div className="drawer-head">
          <h2>{T('product.sizeChart')}</h2>
          <button className="icon-btn" id="closeSizes" type="button" aria-label={T('cart.close')} onClick={() => setSizeModal(false)}>✕</button>
        </div>
        <div className="table-wrap">
          <table className="size-table">
            <thead><tr><th>{T('size.header')}</th><th>{T('size.weight')}</th><th>{T('size.height')}</th></tr></thead>
            <tbody id="sizeTableBody2">
              {sortChart(chart).map((r, i) => (
                <tr key={i}><td className="size-cell">{r.size}</td><td className="num" dir="ltr">{r.weight}</td><td className="num" dir="ltr">{r.height}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <SizeNote note={note} label={T('size.noteLabel')} className="is-modal" />
      </div>
    </div>
  );
}

/* اختيار متعدد التركيبات: كل الألوان ظاهرة ومفتوحة دائمًا،
   وتحت كل لون جميع مقاساته مباشرة بلا أكورديون أو أسهم.
   خلية لكل مقاس فيها المتاح وحالته وعدّاد كمية مستقل بين
   كميات العروض الفعلية و0 مقيدًا بمخزون الخلية. الإجمالي
   الحي مجموع أسعار سطور الخلايا (تسعير Per-line). */
export function MultiVariantBlock() {
  const s = useStore();
  const { product, slug, T, money, priceFor, stockStateOf, sel,
    pendingQtyOf, stepPending, pendingLines, addAllToCart, failedCombo } = s;
  if (!product || !product.sizes.length || !product.offers.length) return null;
  const colors = product.colors.length ? product.colors : [{ id: '', name: '', hex: '#8b9096' }];
  const lines = pendingLines();
  const pieces = lines.reduce((a, l) => a + Number(l.qty), 0);
  const total = lines.reduce((a, l) => a + priceFor(slug, l.qty), 0);
  const stockText = (st) => st.state === 'in' ? T('product.cellAvailable', { n: st.available })
    : st.state === 'out' ? T('product.cellOut')
    : st.state === 'missing' ? T('product.cellMissing')
    : st.state === 'inactive' ? T('product.cellInactive')
    : T('product.cellUncounted');
  return (
    <section className="block multi-block">
      <div className="block-head"><h2>{T('product.multiTitle')}</h2><span className="hint">{T('product.multiHint')}</span></div>
      {colors.map((c) => {
        const colorPieces = product.sizes.reduce(
          (a, size) => a + pendingQtyOf(c.id, size), 0);
        return (
          <div className="multi-color" key={c.id || 'none'}>
            <div className="multi-color-head">
              <span className="color-dot" style={{ background: c.hex }} />
              <span className="multi-color-name">{c.name || T('product.color')}</span>
              {colorPieces > 0 ? <span className="multi-color-count">{colorPieces}</span> : null}
            </div>
            <div className="multi-cells">
              {product.sizes.map((size) => {
                const st = stockStateOf(slug, c.id, size);
                const qty = pendingQtyOf(c.id, size);
                const blocked = st.state === 'missing' || st.state === 'inactive' || st.state === 'out';
                const maxSel = quantity.maxSelectable(product.offers, st.available);
                const failed = failedCombo && failedCombo.slug === slug &&
                  failedCombo.colorId === c.id && String(failedCombo.size) === String(size);
                return (
                  <div className={'multi-cell' + (qty > 0 ? ' is-on' : '') + (sel && String(sel.size) === String(size) ? ' is-recommended' : '') +
                    (blocked ? ' is-blocked' : '') + (failed ? ' is-failed' : '')}
                    key={String(size)} aria-disabled={blocked || undefined}>
                    <span className="multi-cell-size">{size}</span>
                    <span className={'multi-cell-stock is-' + st.state}>{stockText(st)}</span>
                    <span className="qty-stepper multi-stepper">
                      <button type="button" className="qty-btn" aria-label="−"
                        disabled={blocked || qty <= 0} onClick={() => stepPending(c.id, size, -1)}>−</button>
                      <span className="qty-value" aria-live="polite">{qty}</span>
                      <button type="button" className="qty-btn" aria-label="+"
                        disabled={blocked || !maxSel || qty >= maxSel}
                        onClick={() => stepPending(c.id, size, 1)}>+</button>
                    </span>
                    <span className="multi-cell-price">
                      {qty > 0 ? money(priceFor(slug, qty)) : ''}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {product.sizeChart && product.sizeChart.length ? (
        <p className="mini-note" style={{ textAlign: 'center', margin: '14px 0' }}>
          <a href={'/size-finder?product=' + encodeURIComponent(slug)} style={{ color: '#f20d18', fontWeight: 700, fontSize: 16 }}>
            عايز تعرف مقاسك؟ دوس هنا
          </a>
        </p>
      ) : null}
      {sel && sel.size ? <p className="mini-note">مقاسك المترشح: <strong>{sel.size}</strong> — اختار اللون من خانات المقاس ده واطلب.</p> : null}
      <p className="mini-note">{T('product.offerRule')}</p>
      <div className="multi-total">
        <span>{T('product.selectedPieces', { n: pieces })}</span>
        <span className="qty-total">{T('product.qtyTotal')}: <strong>{money(total)}</strong></span>
      </div>
      <button className="btn btn-outline" type="button" disabled={!pieces} onClick={addAllToCart}>
        {T('product.addAll', { n: pieces })}
      </button>
    </section>
  );
}

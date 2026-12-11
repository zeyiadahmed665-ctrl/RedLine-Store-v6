'use client';
import { useStore } from './StoreProvider';
import SafeImg from './SafeImg';

export default function CartDrawer() {
  const s = useStore();
  const { T, money, cart, cartTotal, cartIssuesList, drawerShown, drawerOn, closeDrawer, toast } = s;
  const hasUnpriced = !!(cartIssuesList && cartIssuesList.length);

  const goCheckout = () => {
    if (!cart.length) { s.showToast(T('toast.cartEmpty')); return; }
    closeDrawer();
    setTimeout(() => {
      const order = document.getElementById('order');
      if (order) order.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => { const f = document.getElementById('fName'); if (f) f.focus(); }, 400);
    }, 200);
  };

  return (
    <>
      <div className={'overlay' + (drawerOn ? ' is-open' : '')} id="overlay" hidden={!drawerShown} onClick={closeDrawer} />
      <aside className={'drawer' + (drawerOn ? ' is-open' : '')} id="drawer" aria-label={T('cart.title')} aria-hidden={drawerOn ? 'false' : 'true'}>
        <div className="drawer-head">
          <h2>{T('cart.title')}</h2>
          <button className="icon-btn" id="closeDrawer" type="button" aria-label={T('cart.close')} onClick={closeDrawer}>✕</button>
        </div>
        <div className="drawer-body" id="cartItems">
          {!cart.length ? (
            <p className="cart-empty">
              {T('cart.empty').split('<br>').map((part, i) => (i === 0 ? part : <span key={i}><br />{part}</span>))}
            </p>
          ) : cart.map((l, i) => {
            const product = s.productBySlug(l.slug);
            const priced = s.isPricedLine ? s.isPricedLine(l) : true;
            return (
              <div className={'cart-line' + (priced ? '' : ' is-unpriced')} key={l.slug + '|' + l.color + '|' + l.size}>
                <SafeImg className="cart-line-thumb" src={product ? product.images[0] : ''} alt="" />
                <div className="cart-line-main">
                  <div className="cart-line-title">{s.lineTitle(l)}</div>
                  <div className="cart-line-meta">{T('cart.meta', { color: s.colorLabel(l), size: l.size })}</div>
                  {priced
                    ? <div className="cart-line-price">{money(s.priceFor(l.slug, l.qty))}</div>
                    : <div className="cart-line-warning" role="note">{T('cart.unpricedLine', { qty: l.qty })}</div>}
                  <div className="qty">
                    <button type="button" aria-label={T('cart.minus')} onClick={() => s.changeLine(i, 'minus')}>−</button>
                    <span>{l.qty}</span>
                    <button type="button" aria-label={T('cart.plus')} onClick={() => s.changeLine(i, 'plus')}>+</button>
                  </div>
                  <button className="cart-remove" type="button" onClick={() => s.changeLine(i, 'del')}>{T('cart.remove')}</button>
                </div>
              </div>
            );
          })}
        </div>
        <div className="drawer-foot">
          <div className="drawer-total"><span>{T('cart.total')}{hasUnpriced ? ' — ' + T('cart.totalIncomplete') : ''}</span><b id="cartTotal">{money(cartTotal)}</b></div>
          <p className="mini-note" id="cartShip">{T('cart.freeShipping')}</p>
          <button className="btn btn-primary" id="goCheckout" type="button" onClick={goCheckout}>{T('cart.checkout')}</button>
        </div>
      </aside>
      <div className={'toast' + (toast.on ? ' is-on' : '')} id="toast" hidden={toast.hidden}>{toast.msg}</div>
    </>
  );
}

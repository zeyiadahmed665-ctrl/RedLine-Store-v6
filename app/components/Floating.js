'use client';
import { useStore } from './StoreProvider';
import { CartIcon, WaIcon } from './Icons';

export default function Floating() {
  const { store, product, T, waLink, cartCount, openDrawer } = useStore();
  const href = waLink(product
    ? T('product.waAsk', { title: product.title })
    : T('product.waAskStore', { store: store.storeName || 'RedLine' }));
  return (
    <div className="floating">
      <a className="fab fab-wa" id="fabWa" href={href} aria-label={T('product.bulkLink')} title={T('wa.title')}><WaIcon /></a>
      <button className="fab fab-cart" id="fabCart" type="button" aria-label={T('cart.aria')} onClick={openDrawer}>
        <CartIcon />
        <span className="cart-badge" id="fabBadge" hidden={cartCount === 0}>{cartCount}</span>
      </button>
    </div>
  );
}

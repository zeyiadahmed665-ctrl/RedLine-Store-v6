'use client';
import Link from 'next/link';
import { useStore } from './StoreProvider';
import { CartIcon, WaIcon, HomeIcon, GridIcon } from './Icons';

export default function Floating() {
  const { store, product, T, waLink, cartCount, openDrawer, link } = useStore();
  const href = waLink(product
    ? T('product.waAsk', { title: product.title })
    : T('product.waAskStore', { store: store.storeName || 'RedLine' }));
  return (
    <>
      <div className="floating">
        <a className="fab fab-wa" id="fabWa" href={href} aria-label={T('product.bulkLink')} title={T('wa.title')}><WaIcon /></a>
        <button className="fab fab-cart" id="fabCart" type="button" aria-label={T('cart.aria')} onClick={openDrawer}>
          <CartIcon />
          <span className="cart-badge" id="fabBadge" hidden={cartCount === 0}>{cartCount}</span>
        </button>
      </div>
      <nav className="store-bottom-nav" aria-label={T('nav.home')}>
        <Link href={link('/')}><HomeIcon /><span>{T('nav.home')}</span></Link>
        <a href={link('/') + '#products'}><GridIcon /><span>{T('home.products')}</span></a>
        <button type="button" onClick={openDrawer}>
          <CartIcon /><span>{T('cart.title')}</span>
          <span className="cart-badge" hidden={cartCount === 0}>{cartCount}</span>
        </button>
        <a href={href}><WaIcon /><span>{T('nav.whatsapp')}</span></a>
      </nav>
    </>
  );
}

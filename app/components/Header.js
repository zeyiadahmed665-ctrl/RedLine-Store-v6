'use client';
import Link from 'next/link';
import { useStore } from './StoreProvider';
import { CartIcon, BagIcon, BackIcon, SearchIcon } from './Icons';

export default function Header() {
  const { store, lang, T, link, cartCount, openDrawer, product } = useStore();
  const other = lang === 'en' ? 'ar' : 'en';
  return (
    <header className={'header' + (product ? ' is-product' : '')}>
      {product ? (
        <Link className="back-btn" href={link('/')} aria-label={T('product.back')}><BackIcon /></Link>
      ) : null}
      <Link className="brand" href={link('/')} aria-label={store.storeName}>
        <img className="brand-logo" src="/assets/img/logo-white.png" alt={store.storeName || 'Red Line'} width="150" height="31" />
      </Link>
      <nav className="store-nav" aria-label={T('nav.home')}>
        <Link href={link('/')}>{T('nav.home')}</Link>
        <a href={link('/') + '#products'}>{T('home.products')}</a>
        <a href="#order">{T('nav.order')}</a>
      </nav>
      <div className="header-actions">
        <a className="header-search" href={link('/') + '#products'} aria-label={T('home.search')}><SearchIcon /></a>
        <a className="lang-btn" id="langBtn" href={`?lang=${other}`} hrefLang={other} lang={other}
          aria-label={T('langSwitchAria')} title={T('langSwitchTitle')}>{T('langSwitchLabel')}</a>
        <button className="cart-btn" id="cartBtn" type="button" aria-label={T('cart.aria')} onClick={openDrawer}>
          <span className="ic-cart"><CartIcon /></span>
          <span className="ic-bag"><BagIcon /></span>
          <span className="cart-badge" id="cartBadge" hidden={cartCount === 0}>{cartCount}</span>
        </button>
      </div>
    </header>
  );
}

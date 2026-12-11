'use client';
/* قايمة المنتجات في الرئيسية: بحث + ترتيب بالسعر + مفضلة (محفوظة في المتصفح) */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import SafeImg from './SafeImg';
import { useStore } from './StoreProvider';
import { SearchIcon, SlidersIcon, HeartIcon, CartIcon } from './Icons';

const FAV_KEY = 'redline_favs_v1';
const SORTS = ['none', 'asc', 'desc'];

export default function HomeShop({ items, countLabel }) {
  const { T, addFromCard } = useStore();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('none');
  const [favs, setFavs] = useState([]);

  useEffect(() => {
    try {
      const arr = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
      if (Array.isArray(arr)) setFavs(arr.filter((x) => typeof x === 'string'));
    } catch (e) { /* مفيش مفضلة محفوظة */ }
  }, []);

  const toggleFav = (slug) => {
    setFavs((cur) => {
      const next = cur.includes(slug) ? cur.filter((s) => s !== slug) : [...cur, slug];
      try { localStorage.setItem(FAV_KEY, JSON.stringify(next)); } catch (e) { /* الخصوصية مقفولة */ }
      return next;
    });
  };

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = needle ? items.filter((p) => p.title.toLowerCase().includes(needle)) : items.slice();
    if (sort === 'asc') list.sort((a, b) => a.price - b.price);
    if (sort === 'desc') list.sort((a, b) => b.price - a.price);
    return list;
  }, [items, q, sort]);

  const nextSort = () => setSort((s) => SORTS[(SORTS.indexOf(s) + 1) % SORTS.length]);
  const sortLabel = sort === 'asc' ? T('home.sortAsc') : (sort === 'desc' ? T('home.sortDesc') : '');

  return (
    <section className="block shop" id="products">
      <div className="block-head"><h2>{T('home.products')}</h2><span className="hint">{countLabel}</span></div>

      <div className="shop-tools">
        <label className="search-box">
          <SearchIcon />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder={T('home.search')} aria-label={T('home.search')} enterKeyHint="search" />
        </label>
        <button className={'sort-btn' + (sort !== 'none' ? ' is-on' : '')} type="button"
          aria-label={T('home.sort')} title={T('home.sort')} onClick={nextSort}>
          <SlidersIcon />
        </button>
      </div>
      {sortLabel ? <p className="sort-note">{sortLabel}</p> : null}

      {shown.length ? (
        <div className={'grid' + (items.length === 1 ? ' grid-single' : '')}>
          {shown.map((p) => {
            const on = favs.includes(p.slug);
            return (
              <div className="card-wrap" key={p.slug}>
                <Link className="card" href={p.href}>
                  <SafeImg src={p.image} alt={p.title} loading="lazy" />
                  <div className="card-body">
                    <span className="card-title">{p.title}</span>
                    <span className="card-price">{p.priceLabel}</span>
                    <span className="card-cta">{T('home.view')}</span>
                  </div>
                </Link>
                <button className="card-add-btn" type="button" onClick={() => {
                  if (addFromCard(p.slug) === 'choose') window.location.href = p.href;
                }}><CartIcon />{T('product.add')}</button>
                <button className={'fav-btn' + (on ? ' is-on' : '')} type="button" aria-pressed={on}
                  aria-label={on ? T('home.unfav') : T('home.fav')} onClick={() => toggleFav(p.slug)}>
                  <HeartIcon />
                </button>
              </div>
            );
          })}
        </div>
      ) : <p className="shop-empty">{T('home.noResults')}</p>}
    </section>
  );
}

'use client';
import { useRef, useState, useEffect, useCallback } from 'react';
import { useStore } from './StoreProvider';
import SafeImg from './SafeImg';
import { ArrowNext, ArrowPrev } from './Icons';

export default function Gallery({ images, title, badge }) {
  const { T } = useStore();
  const wrap = useRef(null);
  const [active, setActive] = useState(0);

  const currentIndex = useCallback(() => {
    const el = wrap.current;
    if (!el) return 0;
    const box = el.getBoundingClientRect();
    const mid = box.left + box.width / 2;
    let best = 0, bestDist = Infinity;
    Array.from(el.children).forEach((kid, i) => {
      const r = kid.getBoundingClientRect();
      const d = Math.abs((r.left + r.width / 2) - mid);
      if (d < bestDist) { bestDist = d; best = i; }
    });
    return best;
  }, []);

  const sync = useCallback(() => setActive(currentIndex()), [currentIndex]);
  useEffect(() => {
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [sync]);

  const goTo = (i) => {
    const kids = wrap.current ? wrap.current.children : [];
    if (!kids.length) return;
    const k = Math.max(0, Math.min(i, kids.length - 1));
    kids[k].scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  };

  return (
    <section className="gallery">
      <div className="carousel" id="carousel" ref={wrap} onScroll={sync}>
        {images.map((src, i) => (
          <div className="slide" key={i}>
            <SafeImg src={src} alt={T('product.imageAlt', { title, n: i + 1 })} loading={i === 0 ? undefined : 'lazy'} />
          </div>
        ))}
      </div>
      <div className="dots" id="dots">
        {images.map((_, i) => (
          <span key={i} className={'dot' + (i === active ? ' active' : '')} role="button" tabIndex={-1}
            aria-label={String(i + 1)} onClick={() => goTo(i)} />
        ))}
      </div>
      {images.length > 1 && (
        <div className="gallery-nav">
          <button className="gallery-arrow prev" id="prevSlide" type="button" aria-label={T('product.prev')} onClick={() => goTo(currentIndex() - 1)}><ArrowPrev /></button>
          <button className="gallery-arrow next" id="nextSlide" type="button" aria-label={T('product.next')} onClick={() => goTo(currentIndex() + 1)}><ArrowNext /></button>
        </div>
      )}
      {badge ? <span className="gallery-badge">{badge}</span> : null}
    </section>
  );
}

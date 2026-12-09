'use client';
/* =========================================================
   HeroSelector — اختيار منتجات البانر الرئيسي
   لحد 4 منتجات، وترتيب الاختيار هو ترتيب العرض في البانر.
   المنتج لازم يكون متاح للبيع وعنده صورة.
   ========================================================= */

export default function HeroSelector({ products, heroProductSlugs, onToggle }) {
  const choices = products.filter((p) => p && p.slug && p.images && p.images[0]);

  return (
    <section className="card hero-admin">
      <div className="hero-admin-head">
        <h2>منتجات البانر الرئيسي</h2>
        <span className="count">{heroProductSlugs.length} / 4 منتجات مختارة</span>
      </div>
      <div className="hero-admin-grid">
        {!choices.length ? (
          <div className="empty" style={{ gridColumn: '1/-1' }}>أضف منتجات متاحة بصور عشان تقدر تختارها للبانر.</div>
        ) : choices.map((p) => {
          const isSelected = heroProductSlugs.indexOf(p.slug) !== -1;
          const disabled = p.active === false;
          const blocked = disabled || (!isSelected && heroProductSlugs.length >= 4);
          return (
            <label
              key={p.slug}
              className={'hero-admin-item' + (isSelected ? ' selected' : '') + (disabled ? ' disabled' : '')}
            >
              <input
                type="checkbox"
                checked={isSelected}
                disabled={blocked}
                onChange={(e) => onToggle(p.slug, e.target.checked)}
              />
              <img
                src={p.images[0]}
                alt=""
                onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }}
              />
              <span className="name">
                {p.title || 'منتج بدون اسم'}
                {disabled ? (<><br /><small>متوقف</small></>) : null}
              </span>
            </label>
          );
        })}
      </div>
      <div className="hero-admin-note">اختار لحد 4 منتجات. لازم المنتج يكون متاح للبيع وعنده صورة. ترتيب الاختيار هو ترتيب العرض في البانر.</div>
    </section>
  );
}

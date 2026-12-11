'use client';
/* =========================================================
   TopProducts — أكثر المنتجات مبيعًا
   التجميع من بنود الطلبات الحقيقية (كمية وإيراد سطر)،
   والصورة بتتلقط من كتالوج المنتجات لو الـ slug معروف.
   ========================================================= */
import { topProducts, fmtMoney } from '../lib/stats';
import { adminImageSrc, isProductObject } from '../lib/variantUtils';

const PLACEHOLDER = '/assets/img/placeholder.svg';

export default function TopProducts({ orders, products }) {
  const top = topProducts(orders || [], 5);
  const bySlug = new Map((products || []).filter((p) => isProductObject(p) && p.slug).map((p) => [p.slug, p]));

  return (
    <div className="card panel">
      <div className="panel-head">
        <h2>أكثر المنتجات مبيعًا</h2>
        <span className="count">مستلم فقط · من آخر 100 طلب</span>
      </div>
      {!top.length ? (
        <div className="empty">مفيش مبيعات مسجلة لسه عشان نحسب الأكثر مبيعًا.</div>
      ) : (
        <div className="toplist">
          {top.map((t, i) => {
            const p = t.slug ? bySlug.get(t.slug) : null;
            const img = p && p.images && p.images[0] ? adminImageSrc(p.images[0]) : PLACEHOLDER;
            return (
              <div className="toprow" key={t.key}>
                <span className="toprank">{i + 1}</span>
                <img
                  src={img}
                  alt=""
                  onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = PLACEHOLDER; }}
                />
                <div className="topinfo">
                  <div className="topname">{t.title}</div>
                  <div className="topmeta">{t.qty} مبيعة · {fmtMoney(t.revenue)} ج.م</div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

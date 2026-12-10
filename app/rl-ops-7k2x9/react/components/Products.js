'use client';
/* =========================================================
   Products — قائمة المنتجات + العدّاد + أزرار تعديل/حذف
   ========================================================= */
import { money, offersText } from '../lib/variantUtils';

const PLACEHOLDER = '/assets/img/placeholder.svg';

export default function Products({ products, onAdd, onEdit, onDelete }) {
  return (
    <>
      <div className="toolbar">
        <h1>المنتجات</h1>
        <span className="count">{products.length} منتج</span>
        <span className="sp" />
        <button className="btn btn-primary" type="button" onClick={onAdd}>＋ منتج جديد</button>
      </div>
      <div className="grid">
        {!products.length ? (
          <div className="card empty">مفيش منتجات لسه. اضغط «＋ منتج جديد» وزوّد أول منتج.</div>
        ) : products.map((p, i) => {
          const img = (p.images && p.images[0]) ? p.images[0] : PLACEHOLDER;
          return (
            <div className="card pcard" key={p.slug || i}>
              <img
                src={img}
                alt=""
                onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = PLACEHOLDER; }}
              />
              <div className="info">
                <div className="nm">{p.title || 'منتج جديد'}</div>
                <div className="meta">{p.offers && p.offers.length ? offersText(p) : ''}</div>
                <div className="price">
                  {money(p.price)}{' '}
                  <span className={'chip ' + (p.active === false ? 'off' : 'on')}>
                    {p.active === false ? 'متوقف' : 'متاح'}
                  </span>
                </div>
                <div className="acts">
                  <button className="btn btn-ghost btn-sm" type="button" onClick={() => onEdit(i)}>تعديل</button>
                  <button className="btn btn-danger btn-sm" type="button" onClick={() => onDelete(i)}>حذف</button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

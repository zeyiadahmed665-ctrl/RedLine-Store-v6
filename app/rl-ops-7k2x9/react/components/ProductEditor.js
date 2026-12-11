'use client';
/* =========================================================
   ProductEditor — نافذة تعديل/إضافة منتج
   بتشتغل على نسخة عمل (work) من المنتج، وكل عملية تركيبية
   (حذف صورة/لون/متغير، توليد تركيبات) بتجمع القيم الحالية
   الأول بنفس قواعد collect() في اللوحة القديمة — خصوصًا
   تمرير قيم المخزون الخام زي ما هي للتحقق الصارم على الخادم.
   ========================================================= */
import { useEffect, useRef, useState } from 'react';
import VariantsTable from './VariantsTable';
import { uploadImage } from '../lib/adminApi';
import {
  parseSizesDetailed, buildEditorOffers, adminImageSrc,
  isVariantObject, rawCountValue, applyStockEdit, generateMissingVariants
} from '../lib/variantUtils';

/* تجهيز نسخة العمل: بنضيف لكل متغير سليم حقول الإدخال الخام
   (_stockRaw / _lowRaw) — دي حقول واجهة بس وبتتشال قبل الحفظ */
function makeWork(product) {
  const base = product ? JSON.parse(JSON.stringify(product)) : {
    title: '', titleEn: '', subtitle: '', subtitleEn: '', description: '', descriptionEn: '',
    price: '', offers: [],
    sizes: [32, 34, 36, 38, 40, 42, 44],
    colors: [{ name: 'كحلي', hex: '#22304d' }, { name: 'أسود', hex: '#151515' }],
    images: [], active: true, variants: []
  };
  if (!Array.isArray(base.images)) base.images = [];
  if (!Array.isArray(base.colors)) base.colors = [];
  if (!Array.isArray(base.variants)) base.variants = [];
  base.variants = base.variants.map((v) => (isVariantObject(v) ? {
    ...v,
    _stockRaw: v.stock == null ? '' : String(v.stock),
    _lowRaw: v.lowStockThreshold == null ? '' : String(v.lowStockThreshold)
  } : v));
  return base;
}

function offerPrice(work, qty) {
  const o = (work.offers || []).find((x) => +x.qty === qty);
  return o ? o.price : '';
}

/* جمع قيم المتغيرات من حقول الإدخال — نفس collect() القديم:
   applyStockEdit للمخزون و rawCountValue لحد التنبيه */
function collectVariant(v, nowIso) {
  const st = applyStockEdit(v, v._stockRaw != null ? v._stockRaw : '', nowIso);
  const low = rawCountValue(v._lowRaw != null ? v._lowRaw : '');
  return {
    ...v,
    sku: String(v.sku || '').trim(),
    stock: st.stock,
    lowStockThreshold: low,
    needsStockCount: st.needsStockCount,
    stockCountedAt: st.stockCountedAt,
    _stockRaw: st.stock == null ? '' : String(st.stock),
    _lowRaw: low == null ? '' : String(low)
  };
}

/* الحصاد: تطبيق collectVariant على كل متغير سليم. المتغيرات
   التالفة بتعدّي زي ما هي في مواضعها الأصلية — مبتتحذفش بصمت */
function harvest(work) {
  const nowIso = new Date().toISOString();
  return {
    ...work,
    images: (work.images || []).slice(),
    colors: (work.colors || []).map((c) => ({ ...c })),
    variants: (work.variants || []).map((v) => (isVariantObject(v) ? collectVariant(v, nowIso) : v))
  };
}

/* إزالة حقول الواجهة قبل ما المنتج يرجع لقائمة المنتجات */
function stripVariant(v) {
  return {
    colorId: v.colorId,
    size: v.size,
    sku: v.sku,
    stock: v.stock,
    lowStockThreshold: v.lowStockThreshold,
    active: v.active !== false,
    needsStockCount: v.needsStockCount,
    stockCountedAt: v.stockCountedAt
  };
}

export default function ProductEditor({ product, isNew, onClose, onApply, toast }) {
  const [work, setWork] = useState(() => makeWork(product));
  const [sizesText, setSizesText] = useState(() => (makeWorkSizes(product)));
  const [price2, setPrice2] = useState(() => offerPrice(makeWork(product), 2));
  const [price3, setPrice3] = useState(() => offerPrice(makeWork(product), 3));
  const fileRef = useRef(null);
  /* لقطة الحالة الابتدائية عشان قفل المحرر بعد تعديل يطلب تأكيد */
  const [initialSnapshot] = useState(() => JSON.stringify({
    work: makeWork(product),
    sizesText: makeWorkSizes(product),
    price2: offerPrice(makeWork(product), 2),
    price3: offerPrice(makeWork(product), 3)
  }));

  function isModified() {
    return JSON.stringify({ work, sizesText, price2, price3 }) !== initialSnapshot;
  }
  const [closePrompt, setClosePrompt] = useState(false);
  function requestClose() {
    if (isModified()) { setClosePrompt(true); return; }
    onClose();
  }
  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') requestClose(); }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  function makeWorkSizes(p) {
    // منتج موجود بمقاسات فاضية يفضل فاضي (الحفظ هيطلب مقاسات
    // صريحة) — مفيش استبدال صامت بـ 32-44. قالب المنتج الجديد
    // بس هو اللي بيبدأ بمقاسات ظاهرة قابلة للتعديل.
    if (!p) return [32, 34, 36, 38, 40, 42, 44].join(',');
    return (Array.isArray(p.sizes) ? p.sizes : []).join(',');
  }

  /* عملية تركيبية: احصد الأول، بعدين عدّل — زي اللوحة القديمة */
  function structural(mutator) {
    setWork((prev) => {
      const w = harvest(prev);
      mutator(w);
      return w;
    });
  }

  function updateField(field, value) {
    setWork((prev) => ({ ...prev, [field]: value }));
  }

  function handleVariantChange(k, patch) {
    setWork((prev) => ({
      ...prev,
      variants: prev.variants.map((v, i) => (i === k && isVariantObject(v) ? { ...v, ...patch } : v))
    }));
  }

  function handleRemoveVariant(k) {
    structural((w) => { w.variants.splice(k, 1); });
  }

  function handleGenerate() {
    const parsed = parseSizesDetailed(sizesText);
    if (parsed.invalid.length) {
      toast('مقاسات مش صالحة: ' + parsed.invalid.join('، ') + ' — صلّحها الأول');
      return;
    }
    let added = 0;
    setWork((prev) => {
      const w = harvest(prev);
      w.sizes = parsed.sizes;
      added = generateMissingVariants(w);
      w.variants = w.variants.map((v) => (isVariantObject(v) && v._stockRaw == null ? {
        ...v,
        _stockRaw: v.stock == null ? '' : String(v.stock),
        _lowRaw: v.lowStockThreshold == null ? '' : String(v.lowStockThreshold)
      } : v));
      return w;
    });
    /* التوست بعد تحديث الحالة — added بيتحسب جوه الـ updater */
    setTimeout(() => toast(added ? 'اتضاف ' + added + ' متغير جديد — لسه متعدّوش' : 'مفيش تركيبات ناقصة'), 0);
  }

  function handleFiles(e) {
    const files = Array.prototype.slice.call(e.target.files || []);
    e.target.value = '';
    files.forEach(processFile);
  }

  function processFile(file) {
    if (!/^image\//.test(file.type)) { toast('الملف مش صورة'); return; }
    toast('بنرفع الصورة...');
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        const max = 1400;
        let w = img.width;
        let h = img.height;
        if (w > max || h > max) { const r = Math.min(max / w, max / h); w = Math.round(w * r); h = Math.round(h * r); }
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        const data = cv.toDataURL('image/jpeg', 0.85);
        try {
          const { data: res } = await uploadImage(file.name, data);
          if (!res || !res.ok) throw new Error((res && res.error) || 'upload');
          structural((wk) => { wk.images = [...wk.images, res.url]; });
          toast('تم رفع الصورة');
        } catch (err) {
          toast('الصورة مترفعتش، جرب تاني');
        }
      };
      img.onerror = () => toast('الصورة مش مقروءة');
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function apply() {
    const w = harvest(work);
    const p = { ...w };
    p.title = String(w.title || '').trim();
    p.titleEn = String(w.titleEn || '').trim();
    p.subtitle = String(w.subtitle || '').trim();
    p.subtitleEn = String(w.subtitleEn || '').trim();
    p.description = String(w.description || '').trim();
    p.descriptionEn = String(w.descriptionEn || '').trim();
    p.price = Number(w.price) || 0;
    const built = buildEditorOffers({
      price: p.price, price2Raw: price2, price3Raw: price3, existingOffers: w.offers
    });
    if (built.error) { toast(built.error); return false; }
    p.offers = built.offers;
    const parsedSizes = parseSizesDetailed(sizesText);
    if (parsedSizes.invalid.length) {
      toast('مقاسات مش صالحة: ' + parsedSizes.invalid.join('، ') + ' — اكتب أرقام أو S/M/L/XL');
      return false;
    }
    p.sizes = parsedSizes.sizes;
    p.colors = (w.colors || [])
      .filter((c) => c && String(c.name || '').trim())
      .map((c) => ({ id: c.id || '', name: String(c.name).trim(), hex: c.hex || '#888888' }));
    p.variants = (w.variants || []).map((v) => (isVariantObject(v) ? stripVariant(v) : v));
    p.active = w.active !== false;
    p.images = w.images || [];

    if (!p.title) { toast('اكتب اسم المنتج'); return false; }
    if (!(p.price > 0)) { toast('اكتب سعر صح'); return false; }
    if (!p.sizes.length) { toast('اكتب مقاسات صحيحة (أرقام أو S/M/L/XL)'); return false; }
    if (isNew && !p.images.length) { toast('ضيف صورة واحدة على الأقل'); return false; }
    onApply(p);
    return true;
  }

  return (
    <div className="ov" onClick={(e) => { if (e.target === e.currentTarget) requestClose(); }}>
      <div className="dlg">
        <div className="dlg-head">
          <h2>{isNew ? 'منتج جديد' : 'تعديل المنتج'}</h2>
          <button className="btn btn-ghost btn-sm" type="button" onClick={requestClose}>✕</button>
        </div>
        <div className="dlg-body">
          <div className="f">
            <label>صور المنتج</label>
            <div className="thumbs">
              {work.images.length ? work.images.map((src, k) => (
                <div className="thumb" key={k}>
                  <img src={adminImageSrc(src)} alt="" />
                  {k === 0 ? <span className="main">الرئيسية</span> : null}
                  <button className="x" type="button" title="حذف" onClick={() => structural((w) => { w.images.splice(k, 1); })}>✕</button>
                  <span className="mv">
                    {k > 0 ? (
                      <button type="button" title="قبل" onClick={() => structural((w) => { const t = w.images[k - 1]; w.images[k - 1] = w.images[k]; w.images[k] = t; })}>›</button>
                    ) : null}
                    {k < work.images.length - 1 ? (
                      <button type="button" title="بعد" onClick={() => structural((w) => { const t = w.images[k + 1]; w.images[k + 1] = w.images[k]; w.images[k] = t; })}>‹</button>
                    ) : null}
                  </span>
                </div>
              )) : <span style={{ fontSize: 12, color: 'var(--muted)' }}>مفيش صور لسه</span>}
            </div>
            <label className="upload">
              ＋ أضف صور
              <input ref={fileRef} type="file" accept="image/*" multiple onChange={handleFiles} />
            </label>
            <div className="hint">أول صورة هي اللي تظهر في اللستة. الصور بتتصغّر أوتوماتيك قبل الرفع.</div>
            {!isNew && !work.images.length ? <div className="hint" style={{ color: '#b45309' }}>تنبيه: المنتج ده بلا صورة ومش هيظهر في الصفحة الرئيسية — تقدر تعدّل وتحفظ عادي، وضيف صورة لما تجهز.</div> : null}
          </div>

          <div className="row2">
            <div className="f"><label>اسم المنتج</label><input type="text" value={work.title || ''} placeholder="بنطلون كارجو كحلي" onChange={(e) => updateField('title', e.target.value)} /></div>
            <div className="f"><label>الاسم بالإنجليزي (اختياري)</label><input type="text" value={work.titleEn || ''} placeholder="Navy cargo pants" onChange={(e) => updateField('titleEn', e.target.value)} /></div>
          </div>
          <div className="row2">
            <div className="f"><label>سطر تحت الاسم</label><input type="text" value={work.subtitle || ''} placeholder="قطن متين - مقاسات 32 لـ 44" onChange={(e) => updateField('subtitle', e.target.value)} /></div>
            <div className="f"><label>السطر بالإنجليزي (اختياري)</label><input type="text" value={work.subtitleEn || ''} onChange={(e) => updateField('subtitleEn', e.target.value)} /></div>
          </div>
          <div className="f"><label>الوصف</label><textarea placeholder="التفاصيل اللي هتظهر تحت الصور" value={work.description || ''} onChange={(e) => updateField('description', e.target.value)} /></div>
          <div className="f"><label>الوصف بالإنجليزي (اختياري)</label><textarea value={work.descriptionEn || ''} onChange={(e) => updateField('descriptionEn', e.target.value)} /></div>

          <div className="row2">
            <div className="f"><label>سعر القطعة الواحدة</label><input type="number" min="1" step="1" value={work.price == null ? '' : work.price} onChange={(e) => updateField('price', e.target.value)} /></div>
            <div className="f"><label>سعر قطعتين</label><input type="text" inputMode="numeric" value={price2} onChange={(e) => setPrice2(e.target.value)} /></div>
          </div>
          <div className="row2">
            <div className="f"><label>سعر 3 قطع</label><input type="text" inputMode="numeric" value={price3} onChange={(e) => setPrice3(e.target.value)} /></div>
            <div className="f">
              <label>المقاسات</label>
              <input type="text" value={sizesText} onChange={(e) => setSizesText(e.target.value)} />
              <div className="hint">اكتب 32,34,36 أو مدى زي 32-44 أو مقاسات حرفية زي M,L,XL,2XL</div>
            </div>
          </div>

          <div className="f">
            <label>الألوان</label>
            <div className="colors">
              {work.colors.length ? work.colors.map((c, k) => (
                <div className="crow" key={k}>
                  <input
                    type="text" placeholder="اسم اللون (مثلاً كحلي)" value={c.name || ''}
                    onChange={(e) => setWork((prev) => ({ ...prev, colors: prev.colors.map((x, i) => (i === k ? { ...x, name: e.target.value } : x)) }))}
                  />
                  <input
                    type="color" value={c.hex || '#888888'}
                    onChange={(e) => setWork((prev) => ({ ...prev, colors: prev.colors.map((x, i) => (i === k ? { ...x, hex: e.target.value } : x)) }))}
                  />
                  <button className="btn btn-ghost btn-sm" type="button" onClick={() => structural((w) => { w.colors.splice(k, 1); })}>✕</button>
                </div>
              )) : <span style={{ fontSize: 12, color: 'var(--muted)' }}>مفيش ألوان</span>}
            </div>
            <button className="btn btn-ghost btn-sm" type="button" style={{ marginTop: 8 }}
              onClick={() => structural((w) => { w.colors.push({ name: '', hex: '#888888' }); })}>
              ＋ أضف لون
            </button>
          </div>

          <VariantsTable
            variants={work.variants}
            colors={work.colors}
            onVariantChange={handleVariantChange}
            onRemoveVariant={handleRemoveVariant}
            onGenerate={handleGenerate}
          />

          <div className="f">
            <label className="toggle">
              <input type="checkbox" checked={work.active !== false} onChange={(e) => updateField('active', e.target.checked)} />
              {' '}متاح للبيع (ظاهر في الموقع)
            </label>
          </div>
        </div>
        <div className="dlg-foot">
          <button className="btn btn-ghost" type="button" onClick={requestClose}>إلغاء</button>
          <button className="btn btn-primary" type="button" onClick={apply}>تمام</button>
        </div>
        {closePrompt ? (
          <div className="close-prompt" role="alertdialog" aria-label="تعديلات غير مطبقة" style={{ borderTop: '1px solid var(--line)', padding: '12px 16px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontWeight: 800 }}>في تعديلات مش مطبقة — تعمل إيه؟</span>
            <button className="btn btn-primary btn-sm" type="button" onClick={() => { apply(); }}>طبّق واقفل</button>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => { setClosePrompt(false); onClose(); }}>اقفل دون تطبيق</button>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => setClosePrompt(false)}>ارجع للتعديل</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

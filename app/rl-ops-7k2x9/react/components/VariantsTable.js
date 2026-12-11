'use client';
/* =========================================================
   VariantsTable — جدول متغيرات المنتج (لون × مقاس)
   SKU / مخزون / حد تنبيه / حالة العدّ / متاح لكل متغير.
   القيم الخام بتعدّي زي ما اتكتبت بالظبط — التحقق الصارم
   بيحصل على الخادم، والمتصفح عمره ما بيصلّح قيمة بصمت.
   المتغير التالف (قيمة مخزّنة مش كائن) بيظهر صف تحذير
   مقفول وبيفضل محفوظ في مكانه لحد ما الأدمن يمسحه بنفسه.
   ========================================================= */
import { isVariantObject, colorMapById } from '../lib/variantUtils';

export default function VariantsTable({ variants, colors, onVariantChange, onRemoveVariant, onGenerate }) {
  const list = variants || [];
  const colorById = colorMapById(colors || []);

  const uncounted = list.filter((v) => isVariantObject(v) && (v.needsStockCount !== false || v.stock == null)).length;
  const orphans = list.filter((v) => isVariantObject(v) && !colorById[v.colorId]).length;
  const corrupt = list.filter((v) => !isVariantObject(v)).length;

  return (
    <div className="f">
      <label>متغيرات المنتج (لون × مقاس)</label>
      <div className="vsummary">
        {list.length} متغير{uncounted ? ' · ' + uncounted + ' لسه متعدّش' : ''}
      </div>
      {list.length ? (
        <div className="oscroll">
          <table className="vtable">
            <thead>
              <tr><th>اللون</th><th>المقاس</th><th>SKU</th><th>المخزون</th><th>حد التنبيه</th><th>حالة العدّ</th><th>متاح</th><th></th></tr>
            </thead>
            <tbody>
              {list.map((v, k) => {
                if (!isVariantObject(v)) {
                  return (
                    <tr className="orphan" key={k}>
                      <td colSpan={7}>
                        <b>⚠ متغير تالف</b>
                        <div style={{ fontSize: 10.5 }}>قيمة مخزّنة مش صالحة — مش هتتعدّل ولا هتتحذف لوحدها</div>
                      </td>
                      <td><button className="btn btn-ghost btn-sm" type="button" onClick={() => onRemoveVariant(k)}>✕</button></td>
                    </tr>
                  );
                }
                const c = colorById[v.colorId];
                const isUncounted = v.needsStockCount !== false || v.stock == null;
                const low = !isUncounted && v.lowStockThreshold != null && Number(v.stock) <= Number(v.lowStockThreshold);
                return (
                  <tr key={k} className={c ? (isUncounted ? 'uncounted' : '') : 'orphan'}>
                    <td>
                      {c ? c.name : (
                        <><b>⚠ لون محذوف</b><div style={{ fontSize: 10.5 }}>{v.colorId || ''}</div></>
                      )}
                    </td>
                    <td>{v.size}</td>
                    <td>
                      <input
                        type="text" className="vsku" placeholder="SKU"
                        value={v.sku || ''}
                        onChange={(e) => onVariantChange(k, { sku: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        type="number" className="vnum" min="0" step="1" placeholder="متعدّش"
                        value={v._stockRaw != null ? v._stockRaw : (v.stock == null ? '' : String(v.stock))}
                        onChange={(e) => onVariantChange(k, { _stockRaw: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        type="number" className="vnum" min="0" step="1"
                        value={v._lowRaw != null ? v._lowRaw : (v.lowStockThreshold == null ? '' : String(v.lowStockThreshold))}
                        onChange={(e) => onVariantChange(k, { _lowRaw: e.target.value })}
                      />
                    </td>
                    <td>
                      {isUncounted ? (
                        <span className="chip warn">لسه متعدّش</span>
                      ) : (
                        <>
                          <span className="chip ok">اتعدّ</span>
                          {v.stockCountedAt ? (
                            <div style={{ fontSize: 10.5, color: 'var(--muted)' }}>{String(v.stockCountedAt).slice(0, 10)}</div>
                          ) : null}
                        </>
                      )}
                      {low ? <> <span className="chip warn">مخزون قليل</span></> : null}
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        checked={v.active !== false}
                        onChange={(e) => onVariantChange(k, { active: e.target.checked })}
                        style={{ width: 18, height: 18, accentColor: 'var(--red)' }}
                      />
                    </td>
                    <td><button className="btn btn-ghost btn-sm" type="button" onClick={() => onRemoveVariant(k)}>✕</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div style={{ fontSize: 12, color: 'var(--muted)' }}>مفيش متغيرات لسه — ولّد التركيبات من الألوان والمقاسات.</div>
      )}
      <button className="btn btn-ghost btn-sm" type="button" onClick={onGenerate} style={{ marginTop: 8 }}>
        ＋ توليد التركيبات الناقصة
      </button>
      <div className="hint">
        التوليد بيضيف الناقص بس ومبيغيّرش أي متغير موجود. المتغير الجديد بيبدأ «لسه متعدّش» (مخزونه فاضي) لحد ما تكتب مخزونه بنفسك — وكتابة أي رقم، حتى صفر، بتسجّله كمعدود بتاريخ دلوقتي. الصفر المعدود بيظهر كرقم 0، واللي متعدّش بيظهر مكانه «متعدّش».
      </div>
      {orphans ? (
        <div className="vwarn">⚠ فيه {orphans} متغير مربوط بلون مش موجود على المنتج. الحفظ هيترفض لحد ما ترجّع اللون أو تحذف المتغير — المتغيرات مش هتتحذف ولا هتتنقل لوحدها.</div>
      ) : null}
      {corrupt ? (
        <div className="vwarn">⚠ فيه {corrupt} متغير تالف في البيانات المخزّنة. المتغيرات دي مش هتتعدّل ولا هتتحذف لوحدها — والحفظ هيترفض من الخادم لحد ما تحذفها بنفسك بعلامة ✕ أو تصلّح البيانات.</div>
      ) : null}
    </div>
  );
}

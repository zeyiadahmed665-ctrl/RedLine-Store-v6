'use strict';
/* =========================================================
   variant-normalize.js — توحيد معالجة متغيرات المنتج (لون × مقاس)

   مصدر واحد للحقيقة بيستخدمه مسار الحفظ في لوحة التحكم
   (backend/admin.js) ومسار التشغيل/العرض (backend/store.js)،
   عشان المسارين مينحرفوش عن بعض تاني.

   القواعد:
   - المتغير السليم بيعدّي زي ما هو، بما فيه:
       sku, stock, lowStockThreshold, active,
       needsStockCount, stockCountedAt
   - needsStockCount: لو جاي boolean بيتحفظ زي ما هو. لو مش
     موجود بنستنتجه: المخزون اللي لسه متعدّش (stock === null)
     يبقى needsStockCount = true.
   - stockCountedAt: بيتحفظ زي ما هو (نص أو null).
   - stock و lowStockThreshold في وضع strict (حفظ اللوحة): أي
     قيمة موجودة لازم تكون عدداً صحيحاً غير سالب — السالب أو
     العشري أو غير الرقمي (نص مش رقم، boolean، كائن، NaN)
     بيرجع خطأ واضح والحفظ بيترفض، بدل ما يتحول بصمت لـ null
     أو يتقرب لأسفل. الفاضي أو null معناه «لسه متعدّش»
     وبيبقى null. في وضع التشغيل (strict = false) التسامح
     القديم بتاع optionalCount زي ما هو بالظبط.
   - المتغير اليتيم (لون أو مقاس مش موجود على المنتج) أو
     المكرر (نفس اللون × المقاس مرتين):
       strict = true  (حفظ اللوحة): بيرجع خطأ واضح في errors
                      والحفظ كله بيترفض — مفيش حذف صامت أبداً.
       strict = false (التشغيل): بيستبعد المتغير غير السليم
                      عشان الموقع ميقعش بسبب بيانات قديمة،
                      ونتائج المتغيرات السليمة مطابقة تماماً
                      لنتائج وضع strict.
   ========================================================= */

function str(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
function num(v) {
  const n = Number(String(v == null ? '' : v).replace(/[^\d.]/g, ''));
  return isFinite(n) ? n : 0;
}
function optionalCount(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/* فحص صارم لقيمة عدّ (stock / lowStockThreshold) في مسار الحفظ:
   القيمة الموجودة لازم تكون عدداً صحيحاً غير سالب بالقيمة —
   النص الرقمي الصحيح (زي "5") بيُقبل وبيتحول لرقم، زي ما
   optionalCount بيتعامل مع المدخلات الرقمية أصلاً. أي حاجة
   غير كده (سالب، عشري زي 5.5 أو "5.5"، نص غير رقمي، boolean،
   كائن، NaN، Infinity) بترجع ok: false وبتتحول لخطأ حفظ.
   null / undefined / النص الفاضي = «لسه متعدّش» → value: null. */
function strictCount(value) {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value === 'string' && value.trim() === '') return { ok: true, value: null };
  if (typeof value !== 'number' && typeof value !== 'string') return { ok: false };
  if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return { ok: false };
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return { ok: false };
  return { ok: true, value: n === 0 ? 0 : n };
}

/* المقاس في النظام ده ممكن يكون رقماً (مقاسات البنطلونات 32..44) أو
   مقاساً حرفياً قياسياً (XS..6XL): منتجات موجودة مخزّنة بمقاسات
   حرفية (M/L/XL/2XL/3XL)، والحفظ لازم يحافظ عليها وعلى متغيراتها
   بدل ما يرفضها أو يستبدلها بالمقاسات الافتراضية. التوحيد:
   الرقم الصحيح 1..999 بيبقى رقم، والنص الرقمي الصحيح بيتحول لرقم،
   والمقاس الحرفي بيبقى uppercase. أي حاجة غير كده (عشري، نص مشوه
   زي 32abc، قيمة فاضية، boolean، كائن) بترجع null — مفيش تقريب
   ولا استخراج أرقام من نص مشوه. */
const LETTER_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL', '6XL'];
function sizeToken(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 && value <= 999 ? value : null;
  }
  if (typeof value === 'string') {
    const t = value.trim();
    if (/^\d+$/.test(t)) {
      const n = Number(t);
      return n >= 1 && n <= 999 ? n : null;
    }
    const u = t.toUpperCase();
    return LETTER_SIZES.indexOf(u) !== -1 ? u : null;
  }
  return null;
}

/* فحص صارم لمقاس المتغير في مسار الحفظ: لازم يكون مقاساً سليماً
   بقاعدة sizeToken — رقم صحيح موجب أو مقاس حرفي قياسي — من غير
   تقريب أو استخراج أرقام من نص مشوه. */
function strictSize(value) {
  const t = sizeToken(value);
  return t === null ? { ok: false } : { ok: true, value: t };
}

function normalizeVariants(rawVariants, colors, sizes, options) {
  const strict = !!(options && options.strict);
  const colorIds = new Set(
    (Array.isArray(colors) ? colors : []).map((c) => c && String(c.id || '')).filter(Boolean)
  );
  const sizeSet = new Set(
    (Array.isArray(sizes) ? sizes : []).map((s) => sizeToken(s)).filter((t) => t !== null)
  );

  const out = [];
  const errors = [];
  const seen = new Set();

  (Array.isArray(rawVariants) ? rawVariants : []).forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') {
      if (strict) errors.push('Variant #' + (i + 1) + ' is not a valid variant object. Fix or remove it before saving.');
      return;
    }

    const colorId = str(raw.colorId, 60);
    const checkedSize = strict ? strictSize(raw.size) : null;
    /* وضع التشغيل كمان بيستخدم sizeToken: المقاس الحرفي (M/L/XL)
       لازم يعدّي كما هو بدل ما يتحول لصفر ويستبعد بصمت. */
    const size = strict
      ? (checkedSize.ok ? checkedSize.value : null)
      : sizeToken(raw.size);
    const sku = str(raw.sku, 80);
    const label = 'Variant #' + (i + 1) +
      ' (colorId "' + (colorId || '?') + '", size ' + (size || str(raw.size, 20) || '?') + (sku ? ', SKU "' + sku + '"' : '') + ')';

    if (!colorId || !colorIds.has(colorId)) {
      if (strict) {
        errors.push(label + ' references a color that no longer exists on this product. ' +
          'Restore that color, reassign the variant to an existing color, or delete the variant before saving.');
      }
      return;
    }
    if (strict && !checkedSize.ok) {
      errors.push(label + ' has an invalid size. Size must be a positive whole number or a standard letter size (XS, S, M, L, XL, 2XL, 3XL, 4XL, 5XL, 6XL).');
      return;
    }
    const sizeKnown = size !== null && sizeSet.has(size);
    if (!sizeKnown) {
      if (strict) {
        errors.push(label + ' references a size that no longer exists on this product. ' +
          'Restore that size, reassign the variant to an existing size, or delete the variant before saving.');
      }
      return;
    }

    const key = colorId + ':' + size;
    if (seen.has(key)) {
      if (strict) {
        errors.push(label + ' duplicates another variant with the same color and size. ' +
          'Keep only one variant for each color × size combination.');
      }
      return;
    }
    seen.add(key);

    let stock;
    let lowStockThreshold;
    if (strict) {
      const sc = strictCount(raw.stock);
      const tc = strictCount(raw.lowStockThreshold);
      let countsValid = true;
      if (!sc.ok) {
        errors.push(label + ' has an invalid stock value. Stock must be a non-negative whole number, ' +
          'or left empty if it has not been counted yet.');
        countsValid = false;
      }
      if (!tc.ok) {
        errors.push(label + ' has an invalid low-stock threshold. The threshold must be a non-negative whole number, ' +
          'or left empty.');
        countsValid = false;
      }
      if (!countsValid) return;
      stock = sc.value;
      lowStockThreshold = tc.value;
    } else {
      stock = optionalCount(raw.stock);
      lowStockThreshold = optionalCount(raw.lowStockThreshold);
    }

    const needsStockCount = typeof raw.needsStockCount === 'boolean'
      ? raw.needsStockCount
      : stock === null;
    const stockCountedAt = (raw.stockCountedAt === null || raw.stockCountedAt === undefined || raw.stockCountedAt === '')
      ? null
      : str(raw.stockCountedAt, 40) || null;

    out.push({
      colorId,
      size,
      sku,
      stock,
      lowStockThreshold,
      active: raw.active !== false,
      needsStockCount,
      stockCountedAt
    });
  });

  return { variants: out, errors };
}

module.exports = { normalizeVariants, sizeToken, LETTER_SIZES };

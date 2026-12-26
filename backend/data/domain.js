'use strict';
/* =========================================================
   backend/data/domain.js — منطق المجال فوق بدائيات المحوّل

   مكتوب مرة واحدة ويشتغل على الذاكرة وMongoDB بنفس الشكل.
   مفيش معاملات متعددة المستندات: حركات المخزون بتتكتب نيةً
   في دفتر inventory_movements قبل ما تتحرك، والعلامة على
   الـ variant بتتختم ذريًا مع تغيير المخزون نفسه، فأي انهيار
   بين الخصم وإدخال الطلب قابل للاسترداد بالضبط مرة واحدة
   (recoverInventory) — التعويض الفوري مسار سريع فوق الدفتر.
   ========================================================= */
const crypto = require('crypto');
const {
  ORDER_STATUSES, RATE_CAP_PER_ROLLING_HOUR, RATE_WINDOW_MS, MAX_IMAGE_BYTES,
  MOVEMENT_LEASE_MS, DEDUPE_LEASE_MS, RECOVERY_THROTTLE_MS,
  MOVEMENT_MARK_RETENTION_MS,
  cairoDayKey, cairoDateKey
} = require('./interface');
const {
  idStr, dateToIso, productDocToAdmin, adminToProductFields, variantKey, stable
} = require('./mapping');

/* ───────────────────── قراءة/حفظ الكتالوج (ذرّية + سياج) ─────────────────────
   لقطة committed هي السلطة + pending مرحّلة + materialization
   مسيّجة بالـ epoch بعد الالتزام، من غير معاملات متعددة
   المستندات:
     1. claim: CAS على catalog_meta بشرط version=المتوقع ولا
        pending وfenceEpoch=المرصود — بيزيد fenceEpoch ذريًا
        وpending.epoch = الجديد، وpending.after = الهدف
        المرحّل. مفيش أي كتابة منتج/variant قبل الـ flip.
     2. patch: pending→applying + لقطة before (آخر committed،
        أو إعادة بناء legacy من الحي لو لسه مفيش لقطة).
     3. flip: CAS واحد {saveId+epoch+baseVersion} على مستند
        meta بيبدّل version+1 وcommitted=after و
        committedEpoch=epoch وpending→materializing. دي نقطة
        الالتزام الوحيدة والقرّاء بيتبدلوا قديم→جديد ذريًا
        بقراءة مستند meta واحد.
     4. materialization: كتابة الإسقاط الحي (products/variants)
        كلها مسيّجة: fence {saveId, epoch} لازم يطابق pending
        الحالي وcatalogEpoch المستند الهدف <= epoch. الحذف
        tombstone مش فيزيائي. ثلاثية مخزون variant ما بتتغيرش
        إلا بتسوية exactly-once بعلامة حتمية مربوطة بـ
        committedEpoch، فإعادة الـ materialization بعد انهيار
        no-op للثلاثية وخصومات الطلبات تنجو. كل مستندات
        الإسقاط بتتختم catalogEpoch=epoch عند الاكتمال.
     5. clear pending مشروط saveId+epoch، وبعده audit (بس لو
        الحائز ده هو اللي مسح).
   القرّاء: committed snapshot حصرًا (مع دمج ثلاثية المخزون
   الحية الحالية لكل variant)، أثناء claimed/applying/
   recovering القديمة وأثناء materializing الجديدة. مفيش
   قراءة حقول كتالوج حية أبدًا ومفيش fallback حي.
   الاسترجاع بعد انتهاء lease: takeover بيزيد fenceEpoch
   تاني. قبل الـ flip: ختم سياج على كل الإسقاط + مسح pending
   (مفيش rollback لأنه مفيش كتابات إسقاط حصلت). بعد الـ flip:
   إعادة materialization للـ committed بالـ epoch الجديد.
   الحفظ التالي ما يقدرش يبدأ طول ما pending موجود (شامل
   materializing) فمفيش حفظ بيسبق اكتمال إسقاط اللي قبله.
   مواقع كتابة البروتوكول كلها مسيّجة: claim/patch/flip/
   clear/takeover (meta) + upsert/tombstone منتج وvariant +
   تسوية مخزون + fenceCatalogDocs. الكتابات المباشرة من غير
   fence (upsert/delete الفيزيائية) للبذرة/الإعداد/الاختبارات
   بس ومسار المجال ما بيستخدمهاش. */
const CATALOG_SAVE_LEASE_MS = 60 * 1000;

function cloneJson(v) {
  return v === null || v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function pendingLeaseExpired(pending, now) {
  return !!pending &&
    new Date(pending.leaseExpiresAt).getTime() <= (now || new Date()).getTime();
}

function ownershipLostError() {
  const e = new Error('catalog save ownership lost (lease taken over)');
  e.code = 'catalog-save-ownership-lost';
  return e;
}

function isFencedError(e) {
  return !!e && (e.code === 'catalog-fenced' ||
    e.code === 'catalog-save-ownership-lost');
}

/* تجديد مهلة الحائز أثناء materialization طويل؛ فقدان الملكية
   بيوقف الكتابات فورًا. التجديد نفسه patch مشروط saveId+epoch. */
function leaseRenewer(adapter, saveId, epoch, leaseMs) {
  let last = Date.now();
  return async function maybeRenew() {
    if (Date.now() - last < leaseMs / 3) return;
    const r = await adapter.patchCatalogPending(saveId, epoch, {
      leaseExpiresAt: new Date(Date.now() + leaseMs)
    });
    if (!r.ok) throw ownershipLostError();
    last = Date.now();
  };
}

/* ثلاثية المخزون بشكل موحّد للمقارنة والتسوية */
function stockTrioOf(v) {
  const stock = !v || v.stock === undefined ? null : v.stock;
  return {
    stock,
    needsStockCount: v && typeof v.needsStockCount === 'boolean'
      ? v.needsStockCount : stock === null,
    stockCountedAt: v && v.stockCountedAt
      ? new Date(v.stockCountedAt).toISOString() : null
  };
}

function catalogStockAdjustmentMark(committedEpoch, slug, colorId, size) {
  return 'catalog-stock:' + committedEpoch + ':' + slug + '|' + colorId + '|' + size;
}

/* إعادة بناء legacy من الإسقاط الحي (قبل أول لقطة committed
   بس): tombstones مستبعدة. */
async function readLiveCatalog(adapter) {
  const [products, variants] = await Promise.all([
    adapter.listProductDocs(),
    adapter.listVariantDocs()
  ]);
  const byProduct = new Map();
  for (const v of variants) {
    if (v.catalogDeleted === true) continue;
    const k = String(v.productId);
    if (!byProduct.has(k)) byProduct.set(k, []);
    byProduct.get(k).push(v);
  }
  return products
    .filter((p) => p.catalogDeleted !== true)
    .map((p) => productDocToAdmin(p, byProduct.get(String(p._id)) || []));
}

function productComparable(fields) {
  return stable({
    ...fields,
    images: fields.images.map((img) => ({
      mediaId: idStr(img.mediaId), externalUrl: img.externalUrl, sort: img.sort
    })),
    categoryId: idStr(fields.categoryId), typeId: idStr(fields.typeId)
  });
}

/* تجهيز لقطة الهدف المرحّلة: حلّ id/categoryId/typeId من
   اللقطة السابقة عند غيابها في الحمولة (اللوحة الحالية لا
   ترسل category/type دايمًا)، وإصدار لكل منتج بدلالات
   الـ diff القديمة (المتغير +1 والثابت زي ما هو)، وتطبيع
   variants. اللقطة دي هي اللي هتبقى committed عند الـ flip
   فالقرّاء يشوفوا شكل كامل ثابت. */
function resolveSnapshot(adminList, beforeList) {
  const beforeBySlug = new Map();
  (beforeList || []).forEach((p, i) => beforeBySlug.set(p.slug, { p, i }));
  return adminList.map((p, i) => {
    const beforeEntry = beforeBySlug.get(p.slug) || null;
    const before = beforeEntry ? beforeEntry.p : null;
    const fields = adminToProductFields(p, i, before);
    let version;
    if (!before) {
      version = 1;
    } else {
      const beforeFields = adminToProductFields(
        before,
        Number.isInteger(before.sortOrder) ? before.sortOrder : beforeEntry.i,
        before
      );
      const changed = productComparable(fields) !== productComparable(beforeFields) ||
        beforeEntry.i !== i;
      const beforeVersion = Number.isInteger(before.version) ? before.version : 0;
      version = changed ? beforeVersion + 1 : beforeVersion;
    }
    return {
      ...cloneJson(p),
      id: p.id || (before && before.id) || null,
      titleEn: p.titleEn || '',
      subtitle: p.subtitle || '',
      subtitleEn: p.subtitleEn || '',
      description: p.description || '',
      descriptionEn: p.descriptionEn || '',
      badge: p.badge || '',
      offers: Array.isArray(p.offers) ? cloneJson(p.offers) : [],
      sizes: Array.isArray(p.sizes) ? p.sizes.slice() : [],
      sizeChart: Array.isArray(p.sizeChart) ? cloneJson(p.sizeChart) : [],
      colors: Array.isArray(p.colors) ? cloneJson(p.colors) : [],
      images: Array.isArray(p.images) ? p.images.slice() : [],
      active: p.active !== false,
      sortOrder: i,
      categoryId: fields.categoryId,
      typeId: fields.typeId,
      version,
      variants: (p.variants || []).map((v) => ({
        colorId: v.colorId,
        size: v.size,
        sku: v.sku || '',
        ...stockTrioOf(v),
        lowStockThreshold: v.lowStockThreshold === undefined ? null : v.lowStockThreshold,
        active: v.active !== false
      }))
    };
  });
}

/* ───────────────────── materialization الإسقاط الحي ─────────────────────
   بيكتب الإسقاط كله من اللقطة الملتزمة: tombstone للي مش في
   الهدف أولًا (بيحرر SKU لإعادة الاستخدام)، بعدين upsert
   الهدف. كل كتابة بالـ fence. المستندات الثابتة دلاليًا
   بتتكتب ختم epoch بس (version/updatedAt ثابتين) فبعد
   الاكتمال كل مستند حي catalogEpoch >= epoch الحائز وحائز
   أقدم مسيّج على كل مستند. changed = تغييرات دلالية بس
   (حقول/tombstone/تسوية مخزون مطبقة)، مش أختام epoch.
   idempotent: إعادة التشغيل بعد انهيار بتكمل من غير ما
   تعيد تسوية مخزون أو تلغي خصم طلب. */
async function materializeCatalog(adapter, options) {
  const opts = options || {};
  const before = opts.before || [];
  const after = opts.after || [];
  const fence = opts.fence;
  const committedEpoch = opts.committedEpoch;
  const onWrite = opts.onWrite || (async () => {});

  const beforeVariants = new Map();
  for (const p of before) {
    for (const v of (p.variants || [])) {
      beforeVariants.set(p.slug + '|' + variantKey(v.colorId, v.size), v);
    }
  }
  const afterSlugs = new Set(after.map((p) => p.slug));
  const afterVariantKeys = new Set();
  for (const p of after) {
    for (const v of (p.variants || [])) {
      afterVariantKeys.add(p.slug + '|' + variantKey(v.colorId, v.size));
    }
  }

  const [liveProducts, liveVariants] = await Promise.all([
    adapter.listProductDocs(),
    adapter.listVariantDocs()
  ]);
  const liveProductBySlug = new Map(liveProducts.map((p) => [p.slug, p]));
  const variantsByProduct = new Map();
  for (const v of liveVariants) {
    const k = String(v.productId);
    if (!variantsByProduct.has(k)) variantsByProduct.set(k, []);
    variantsByProduct.get(k).push(v);
  }

  const now = new Date();
  let changed = 0;
  try {
    /* ١) tombstone variants مش في الهدف (أو يتيمة تحت منتج
       اتعاد إنشاؤه بمعرّف مختلف) */
    for (const v of liveVariants) {
      const key = v.productSlug + '|' + variantKey(v.colorId, v.size);
      const liveProduct = liveProductBySlug.get(v.productSlug) || null;
      const orphan = afterSlugs.has(v.productSlug) &&
        (!liveProduct || String(v.productId) !== String(liveProduct._id));
      if (!afterVariantKeys.has(key) || orphan) {
        await onWrite();
        await adapter.tombstoneVariantDoc(idStr(v._id), fence);
        if (v.catalogDeleted !== true) changed++;
      }
    }
    /* ٢) tombstone منتجات مش في الهدف */
    for (const p of liveProducts) {
      if (!afterSlugs.has(p.slug)) {
        await onWrite();
        await adapter.tombstoneProductDoc(p.slug, fence);
        if (p.catalogDeleted !== true) changed++;
      }
    }
    /* ٣) upsert الهدف منتجًا منتجًا مع variants بتاعته */
    for (let i = 0; i < after.length; i++) {
      const p = after[i];
      const existing = liveProductBySlug.get(p.slug) || null;
      const fields = adminToProductFields(p, i, existing);
      const semantic = !existing || existing.catalogDeleted === true ||
        productComparable(fields) !== productComparable(adminToProductFields(
          productDocToAdmin(existing, []), existing.sortOrder || 0, existing
        )) || (existing.sortOrder || 0) !== i;
      await onWrite();
      const productDoc = await adapter.upsertProductDoc({
        ...fields,
        version: Number.isInteger(p.version)
          ? p.version
          : (existing && Number.isInteger(existing.version) ? existing.version : 0) +
            (semantic ? 1 : 0),
        createdAt: existing && existing.createdAt ? existing.createdAt : now,
        updatedAt: semantic ? now : (existing && existing.updatedAt ? existing.updatedAt : now)
      }, fence);
      if (semantic) changed++;

      const storedVariants = variantsByProduct.get(String(productDoc._id)) || [];
      const storedByKey = new Map(
        storedVariants.map((v) => [variantKey(v.colorId, v.size), v]));
      for (const v of (p.variants || [])) {
        const key = variantKey(v.colorId, v.size);
        const stored = storedByKey.get(key) || null;
        const beforeVariant = beforeVariants.get(p.slug + '|' + key) || null;
        const trioTarget = stockTrioOf(v);
        /* تسوية ثلاثية بس لو الأدمن قصد يغيّرها (هدف != قبل)
           أو variant جديد/راجع من tombstone؛ غير كده الثلاثية
           الحية (خصومات طلبات) لا تُلمس */
        const needsAdjustment = !beforeVariant || !stored ||
          stored.catalogDeleted === true ||
          stable(trioTarget) !== stable(stockTrioOf(beforeVariant));
        const mark = catalogStockAdjustmentMark(committedEpoch, p.slug, v.colorId, v.size);
        const markPresent = !!stored && Array.isArray(stored.stockAdjustmentMarks) &&
          stored.stockAdjustmentMarks.indexOf(mark) !== -1;
        const attrsSemantic = !stored || stored.catalogDeleted === true ||
          stored.productSlug !== p.slug ||
          (stored.sku || '') !== (v.sku || '') ||
          (stored.lowStockThreshold === undefined ? null : stored.lowStockThreshold) !==
            (v.lowStockThreshold === undefined ? null : v.lowStockThreshold) ||
          (stored.active !== false) !== (v.active !== false);
        const trioSemantic = needsAdjustment && !markPresent &&
          (!stored || stable(trioTarget) !== stable(stockTrioOf(stored)));
        const semanticV = attrsSemantic || trioSemantic;
        await onWrite();
        await adapter.upsertVariantDoc({
          productId: String(productDoc._id),
          productSlug: p.slug,
          colorId: v.colorId,
          size: v.size,
          sku: v.sku || '',
          stock: trioTarget.stock,
          lowStockThreshold: v.lowStockThreshold === undefined ? null : v.lowStockThreshold,
          active: v.active !== false,
          needsStockCount: trioTarget.needsStockCount,
          stockCountedAt: trioTarget.stockCountedAt
            ? new Date(trioTarget.stockCountedAt) : null,
          version: (stored && Number.isInteger(stored.version) ? stored.version : 0) +
            (semanticV ? 1 : 0),
          createdAt: stored && stored.createdAt ? stored.createdAt : now,
          updatedAt: semanticV ? now : (stored && stored.updatedAt ? stored.updatedAt : now)
        }, fence, needsAdjustment ? { mark, ...trioTarget } : null);
        if (semanticV) changed++;
      }
    }
  } catch (e) {
    if (e && typeof e === 'object') e.catalogChanged = changed;
    throw e;
  }
  return changed;
}

/* استرجاع حفظ منهار بعد انتهاء lease: takeover واحد يكسب
   (fenceEpoch بيزيد) والباقي takeover-conflict. قبل الـ flip
   ختم سياج + مسح بس؛ بعد الـ flip إعادة materialization
   للـ committed. idempotent وتكراره no-op. */
async function recoverCatalog(adapter, options) {
  const leaseMs = (options && options.leaseMs) || CATALOG_SAVE_LEASE_MS;
  const meta = await adapter.getCatalogMeta();
  const pending = meta.pending;
  if (!pending) return { ok: true, recovered: false, version: meta.version, changed: 0 };
  const now = new Date();
  if (!pendingLeaseExpired(pending, now)) {
    return { ok: false, recovered: false, reason: 'in-flight', version: meta.version };
  }
  const recoveryId = crypto.randomBytes(12).toString('hex');
  const state = pending.state === 'materializing' ? 'materializing' : 'recovering';
  const takeover = await adapter.takeoverCatalogPending(pending.saveId, meta.fenceEpoch, {
    ...pending,
    saveId: recoveryId,
    state,
    claimedAt: now,
    leaseExpiresAt: new Date(now.getTime() + leaseMs)
  }, now);
  if (!takeover.ok) {
    return { ok: false, recovered: false, reason: 'takeover-conflict', version: meta.version };
  }
  const epoch = takeover.epoch;
  const fence = { saveId: recoveryId, epoch };
  try {
    let changed = 0;
    let stamped = 0;
    if (state === 'materializing') {
      const after = Array.isArray(meta.committed) ? meta.committed : (pending.after || []);
      changed = await materializeCatalog(adapter, {
        before: pending.before || [],
        after,
        fence,
        committedEpoch: meta.committedEpoch,
        onWrite: leaseRenewer(adapter, recoveryId, epoch, leaseMs)
      });
    } else {
      /* مفيش كتابات إسقاط حصلت قبل الـ flip: ختم السياج على
         كل المستندات بيقفل الباب على الحائز القديم نهائيًا */
      stamped = (await adapter.fenceCatalogDocs(fence)).stamped;
    }
    const cleared = await adapter.clearCatalogPending(recoveryId, epoch);
    if (!cleared.ok) throw ownershipLostError();
    if (state === 'materializing') {
      await adapter.insertAudit({
        at: new Date(), actor: 'system', action: 'catalog-materialization-recovery',
        entity: 'catalog', entityId: null,
        details: {
          changed, catalogVersion: meta.version,
          epoch, committedEpoch: meta.committedEpoch
        }
      }).catch(() => {});
    }
    return {
      ok: true, recovered: true, version: meta.version, changed, stamped, epoch, state
    };
  } catch (e) {
    /* pending بيبقى بمهلته: المحاولة الجاية بعد انتهائها
       بتكمل (الـ materialization والختم idempotent) */
    return {
      ok: false, recovered: false,
      reason: isFencedError(e) ? 'ownership-lost' : 'recovery-failed',
      version: meta.version, error: e
    };
  }
}

async function readCatalog(adapter) {
  let meta = await adapter.getCatalogMeta();
  if (meta.pending && pendingLeaseExpired(meta.pending)) {
    const r = await recoverCatalog(adapter).catch(() => null);
    if (r && r.ok && r.recovered) meta = await adapter.getCatalogMeta();
    /* فشل/تعارض استرجاع: اللقطة committed تحت هي الحكم دايمًا */
  }
  if (Array.isArray(meta.committed)) {
    const list = cloneJson(meta.committed);
    /* دمج ثلاثية المخزون الحية الحالية بس (خصومات طلبات)؛
       كل حقول الكتالوج من اللقطة. variant لسه ما اتعملوش
       materialization بيحتفظ بثلاثية اللقطة. */
    const liveVariants = await adapter.listVariantDocs();
    const trioByKey = new Map();
    for (const v of liveVariants) {
      if (v.catalogDeleted === true) continue;
      trioByKey.set(v.productSlug + '|' + variantKey(v.colorId, v.size), stockTrioOf(v));
    }
    let liveIdBySlug = null;
    if (list.some((p) => !p.id)) {
      liveIdBySlug = new Map(
        (await adapter.listProductDocs())
          .filter((p) => p.catalogDeleted !== true)
          .map((p) => [p.slug, idStr(p._id)])
      );
    }
    for (const p of list) {
      if (!p.id && liveIdBySlug && liveIdBySlug.has(p.slug)) p.id = liveIdBySlug.get(p.slug);
      for (const v of (p.variants || [])) {
        const trio = trioByKey.get(p.slug + '|' + variantKey(v.colorId, v.size));
        if (trio) {
          v.stock = trio.stock;
          v.needsStockCount = trio.needsStockCount;
          v.stockCountedAt = trio.stockCountedAt;
        }
      }
    }
    return {
      list, version: meta.version,
      fenceEpoch: meta.fenceEpoch, committedEpoch: meta.committedEpoch
    };
  }
  /* قبل أول حفظ: إعادة بناء legacy من الحي (tombstones بره) */
  return {
    list: await readLiveCatalog(adapter), version: meta.version,
    fenceEpoch: meta.fenceEpoch, committedEpoch: meta.committedEpoch
  };
}

/* ───────────────────── حفظ الكتالوج ─────────────────────
   عقد U1 حرفيًا: رمز قديم/مفقود عند طبقة الإدارة = 409، وهنا
   expectedVersion مختلف عن الملتزم أو حفظ جارٍ = {conflict}
   بصفر كتابات حفظ. الالتزام عند الـ flip؛ فشل materialization
   بعده ما يلغيش الالتزام: بنعيد المحاولة وبعدين نرجع ok مع
   materializationPending وlease مقصّرة فالاسترجاع يكمل. */
async function saveCatalog(adapter, adminList, options) {
  const opts = options || {};
  const expected = opts.expectedVersion; // null/undefined = فرض (بذرة/توافق)
  const leaseMs = opts.leaseMs || CATALOG_SAVE_LEASE_MS;

  /* SKU غير الفاضي فريد على مستوى الكتالوج كله (الفهرس الجزئي
     في MongoDB خط دفاع تاني). الفحص قبل أي كتابة. */
  const seenSku = new Map();
  for (const p of adminList) {
    for (const v of (p.variants || [])) {
      const sku = String((v && v.sku) || '').trim();
      if (!sku) continue;
      if (seenSku.has(sku)) {
        const e = new Error(
          'Duplicate SKU "' + sku + '" is used by more than one variant ' +
          '(' + seenSku.get(sku) + ' and ' + p.slug + '). SKUs must be unique; nothing was saved.'
        );
        e.code = 'sku-duplicate';
        throw e;
      }
      seenSku.set(sku, p.slug);
    }
  }

  let claimInfo = null;
  for (let attempt = 0; attempt < 3 && !claimInfo; attempt++) {
    const meta = await adapter.getCatalogMeta();
    if (expected !== null && expected !== undefined && expected !== meta.version) {
      return { ok: false, conflict: true, version: meta.version };
    }
    if (meta.pending) {
      if (!pendingLeaseExpired(meta.pending)) {
        return { ok: false, conflict: true, version: meta.version };
      }
      const r = await recoverCatalog(adapter, { leaseMs });
      if (!r.ok) {
        if (r.reason === 'in-flight' || r.reason === 'takeover-conflict' ||
            r.reason === 'ownership-lost') {
          return { ok: false, conflict: true, version: meta.version };
        }
        throw r.error || new Error('catalog recovery failed; save not attempted');
      }
      continue;
    }
    const before = Array.isArray(meta.committed)
      ? cloneJson(meta.committed)
      : await readLiveCatalog(adapter);
    const after = resolveSnapshot(adminList, before);
    const saveId = crypto.randomBytes(12).toString('hex');
    const claimedAt = new Date();
    const pending = {
      saveId,
      baseVersion: meta.version,
      targetVersion: meta.version + 1,
      state: 'claimed',
      claimedAt,
      leaseExpiresAt: new Date(claimedAt.getTime() + leaseMs),
      before: null,
      after: cloneJson(after)
    };
    let claim;
    try {
      claim = await adapter.claimCatalogSave(meta.version, meta.fenceEpoch, pending);
    } catch (e) {
      /* نتيجة غير مؤكدة: الـ manifest هو الحكم */
      const check = await adapter.getCatalogMeta().catch(() => null);
      if (!check || !check.pending || check.pending.saveId !== saveId) throw e;
      claim = { ok: true, epoch: check.pending.epoch };
    }
    if (claim.ok) {
      claimInfo = {
        saveId, epoch: claim.epoch, baseVersion: meta.version, before, after
      };
    }
    /* claim فشل: إعادة قراءة — إصدار اتحرك/pending ظهر = conflict
       في اللفة الجاية، وfenceEpoch بس اتحرك = إعادة claim */
  }
  if (!claimInfo) {
    const meta = await adapter.getCatalogMeta().catch(() => null);
    return { ok: false, conflict: true, version: meta ? meta.version : 0 };
  }

  const { saveId, epoch, baseVersion, before, after } = claimInfo;
  const fence = { saveId, epoch };

  try {
    const patched = await adapter.patchCatalogPending(saveId, epoch, {
      state: 'applying',
      before: cloneJson(before),
      leaseExpiresAt: new Date(Date.now() + leaseMs)
    });
    if (!patched.ok) throw ownershipLostError();

    let flip;
    try {
      flip = await adapter.flipCatalogSave(
        saveId, epoch, baseVersion, cloneJson(after), cloneJson(before),
        new Date(Date.now() + leaseMs)
      );
    } catch (e) {
      /* flip غير مؤكد: الإصدار+committedEpoch في meta هما الحكم */
      const check = await adapter.getCatalogMeta().catch(() => null);
      if (check && check.version === baseVersion + 1 &&
          check.committedEpoch === epoch) {
        flip = { ok: true, version: baseVersion + 1 };
      } else if (check && check.pending &&
          check.pending.saveId === saveId && check.pending.epoch === epoch) {
        throw e; /* ما التزمش ولسه إحنا الحائز: إجهاض تحت */
      } else {
        throw ownershipLostError();
      }
    }
    if (!flip.ok) throw ownershipLostError();
  } catch (e) {
    /* إجهاض قبل الالتزام: مفيش كتابات إسقاط حصلت فمفيش
       rollback؛ مسح pending بس لو لسه إحنا الحائز */
    const check = await adapter.getCatalogMeta().catch(() => null);
    if (check && check.pending && check.pending.saveId === saveId &&
        check.pending.epoch === epoch) {
      await adapter.clearCatalogPending(saveId, epoch).catch(() => {});
    }
    if (isFencedError(e)) {
      const current = await adapter.getCatalogMeta().catch(() => null);
      return { ok: false, conflict: true, version: current ? current.version : baseVersion };
    }
    throw e;
  }

  /* ملتزم من هنا: materialization مسيّجة مع إعادة محاولة
     للأعطال العابرة؛ الفشل المستمر/السياج بيخلي pending
     للاسترجاع والحفظ ناجح منطقيًا */
  let changed = 0;
  let materialized = false;
  for (let attempt = 0; attempt < 3 && !materialized; attempt++) {
    try {
      changed += await materializeCatalog(adapter, {
        before, after, fence, committedEpoch: epoch,
        onWrite: leaseRenewer(adapter, saveId, epoch, leaseMs)
      });
      materialized = true;
    } catch (e) {
      if (e && Number.isInteger(e.catalogChanged)) changed += e.catalogChanged;
      if (isFencedError(e)) break;
      if (attempt === 2) {
        console.error('[saveCatalog] materialization failed, pending left for recovery:',
          e && e.message);
      }
    }
  }
  if (!materialized) {
    await adapter.patchCatalogPending(saveId, epoch, {
      leaseExpiresAt: new Date()
    }).catch(() => {});
    return {
      ok: true, version: baseVersion + 1, changed, epoch, materializationPending: true
    };
  }

  const cleared = await adapter.clearCatalogPending(saveId, epoch)
    .catch(() => ({ ok: false }));
  if (!cleared.ok) {
    return {
      ok: true, version: baseVersion + 1, changed, epoch, materializationPending: true
    };
  }

  await adapter.insertAudit({
    at: new Date(), actor: 'admin', action: 'catalog-save', entity: 'catalog',
    entityId: null,
    details: { products: adminList.length, changed, catalogVersion: baseVersion + 1, epoch }
  }).catch(() => {});

  return { ok: true, version: baseVersion + 1, changed, epoch };
}

/* ───────────────────── التصنيف ───────────────────── */

function taxonomyToAdmin(categories, types) {
  return {
    categories: categories.map((c) => ({
      id: idStr(c._id), slug: c.slug, name: c.name, nameEn: c.nameEn || '',
      active: c.active !== false, sortOrder: c.sortOrder || 0
    })),
    clothingTypes: types.map((t) => ({
      id: idStr(t._id), categoryId: idStr(t.categoryId), slug: t.slug,
      name: t.name, nameEn: t.nameEn || '',
      active: t.active !== false, sortOrder: t.sortOrder || 0
    }))
  };
}

async function readTaxonomy(adapter) {
  const [categories, types] = await Promise.all([
    adapter.listCategories(), adapter.listClothingTypes()
  ]);
  return taxonomyToAdmin(categories, types);
}

/* Taxonomy editing is intentionally frozen in Phase 1. The previous
   save/delete implementation had no validation, versioning, fencing,
   or atomicity, and there is no UI consumer yet. Reads remain available;
   writes/deletes fail explicitly before touching the adapter, so an
   empty or multi-record payload cannot partially modify taxonomy data.
   The preview seed uses fixed adapter upserts directly and does not use
   this general editing surface. */
const TAXONOMY_UNAVAILABLE_MESSAGE =
  'Taxonomy editing is temporarily unavailable until a validated, ' +
  'concurrency-safe implementation and UI are available.';

function taxonomyUnavailable() {
  return {
    ok: false,
    error: 'taxonomy-unavailable',
    message: TAXONOMY_UNAVAILABLE_MESSAGE
  };
}

async function deleteClothingType(adapter, typeId) {
  void adapter;
  void typeId;
  return taxonomyUnavailable();
}

async function saveTaxonomy(adapter, payload) {
  void adapter;
  void payload;
  return taxonomyUnavailable();
}

/* ───────────────────── الوسائط ───────────────────── */

async function putMedia(adapter, buffer, meta) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    const e = new Error('empty media'); e.code = 'media-empty'; throw e;
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    const e = new Error('media exceeds 4MiB cap'); e.code = 'media-size'; throw e;
  }
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const { doc, created } = await adapter.insertMedia({
    kind: (meta && meta.kind) || 'product',
    filename: String((meta && meta.filename) || ''),
    contentType: String((meta && meta.contentType) || 'image/jpeg'),
    size: buffer.length,
    sha256,
    data: buffer,
    width: (meta && meta.width) || null,
    height: (meta && meta.height) || null,
    alt: String((meta && meta.alt) || ''),
    createdAt: new Date()
  });
  return { id: idStr(doc._id), url: '/api/media/' + idStr(doc._id), sha256, created };
}

/* ───────────────────── العملاء ───────────────────── */

/* تحديث العميل عند كل طلب مسجل — upsert ذري واحد في المحوّل
   (applyCustomerOrder): ordersCount بيزيد بواحد من غير سباق
   قراءة-تعديل-كتابة، أول/آخر طلب والعناوين بتتدمج في نفس
   العملية. المجاميع المالية مش مخزنة على العميل: مشتقة من
   الطلبات في computeReports وreceived بس اللي بيتحسب مالًا،
   فطلب pending بيعدّ في ordersCount وقائمة العملاء ومش بيعدّ
   في spent — القاعدة دي ما اتغيرتش، الذرّية بس. */
async function upsertCustomerFromOrder(adapter, order) {
  const now = order.at instanceof Date ? order.at : new Date(order.at);
  await adapter.applyCustomerOrder({
    phone: order.phone,
    name: order.name,
    governorate: order.governorate,
    address: order.address,
    at: now,
    orderId: order.orderId
  });
}

/* ───────────────── دفتر حركات المخزون ─────────────────
   سجل لكل عملية×variant (مش لكل عملية ببنود مضمّنة: الحالة
   والمطالبة والاسترداد لكل خط لوحده، والتقدم الجزئي مرئي).
   _id حتمي من operationId+epoch+variantId+kind، وoperationId
   نفسه مشتق من idempotencyKey لو موجود فإعادة المحاولة بنفس
   المفتاح بتستأنف نفس الحركات بدل خصم تاني.
   آلة الحالة:
     intended ──apply──▶ applied ──order/transition ثبت──▶ committed
     intended ──fence──▶ aborted   (المخزون ما اتحركش ومستحيل)
     applied  ──حركة عكسية طبّقت──▶ reversed
   النية بتتكتب قبل الحركة، والعلامة على الـ variant بتتختم
   في نفس تحديث المخزون الذري: الاسترداد يقدر دايمًا يعرف هل
   المخزون اتحرك، وإعادة تطبيق نفس الحركة no-op، والتسييج
   بيقفل الباب على مالك zombie رجع بعد انتهاء lease.
   الحركة العكسية/الإصلاحية سجلات مستقلة (reversal/fix)
   بمعرّفات حتمية مشتقة من الحركة الأصلية، فانهيار أثناء
   التعويض نفسه قابل للاسترداد بنفس القواعد. */

function movementIdFor(operationId, epoch, variantId, kind) {
  return 'mv_' + crypto.createHash('sha256')
    .update([operationId, epoch || 0, variantId, kind].join('|'))
    .digest('hex').slice(0, 32);
}

function ledgerCtx(options, now) {
  const opts = options || {};
  return {
    now: now || opts.now || new Date(),
    leaseMs: opts.leaseMs || MOVEMENT_LEASE_MS,
    ownerToken: opts.ownerToken || crypto.randomBytes(12).toString('hex')
  };
}

function movementDoc(fields, ctx) {
  const kind = fields.kind;
  return {
    _id: movementIdFor(fields.operationId, fields.epoch, fields.variantId, kind),
    operationId: fields.operationId,
    context: fields.context,
    epoch: fields.epoch || 0,
    orderId: fields.orderId || null,
    dedupeKey: fields.dedupeKey || null,
    idempotencyKey: fields.idempotencyKey || null,
    variantId: String(fields.variantId),
    productSlug: fields.productSlug || null,
    colorId: fields.colorId || null,
    size: fields.size === undefined ? null : fields.size,
    kind,
    qty: fields.qty,
    delta: kind === 'deduct' ? -fields.qty : fields.qty,
    state: 'intended',
    reverses: fields.reverses || null,
    reversedBy: null,
    reason: null,
    fromVersion: fields.fromVersion === undefined ? null : fields.fromVersion,
    targetStatus: fields.targetStatus || null,
    ownerToken: ctx.ownerToken,
    leaseExpiresAt: new Date(ctx.now.getTime() + ctx.leaseMs),
    heartbeatAt: ctx.now,
    prunedAt: null,
    createdAt: ctx.now,
    updatedAt: ctx.now
  };
}

/* إدخال النية أو استئناف حركة موجودة: النهائية ترجع زي ما هي،
   والجارية بتتطالب لو lease منتهية أو إحنا مالكها، ولو مالك
   حي تاني ماسكها ترجع busy. */
async function ensureMovement(adapter, fields, ctx) {
  const doc = movementDoc(fields, ctx);
  const { created, doc: existing } = await adapter.insertMovement(doc);
  if (created) return { movement: existing, busy: false };
  const m = existing;
  if (['committed', 'aborted', 'reversed'].indexOf(m.state) !== -1) {
    return { movement: m, busy: false, terminal: true };
  }
  if (m.ownerToken === ctx.ownerToken) return { movement: m, busy: false };
  const claim = await adapter.transitionMovement(m._id, ['intended', 'applied'], {
    ownerToken: ctx.ownerToken,
    leaseExpiresAt: new Date(ctx.now.getTime() + ctx.leaseMs),
    heartbeatAt: ctx.now,
    updatedAt: ctx.now
  }, { onlyIfLeaseExpiredBefore: ctx.now });
  if (!claim.matched) return { movement: claim.doc || m, busy: true };
  return { movement: claim.doc, busy: false };
}

async function setMovementState(adapter, movement, expectedStates, setFields, ctx) {
  /* CAS على مالك الحركة كما رُصد عند اتخاذ القرار: لو الاسترداد
     استولى (ownerToken اتغيّر) فختم zombie قديم يفشل بدل ما
     يكتب فوق مطالبة الحاسم. الحقول نفسها قد تنقل الملكية لـ ctx. */
  const r = await adapter.transitionMovement(movement._id, expectedStates, {
    ...setFields, updatedAt: ctx.now
  }, movement.ownerToken ? { ownerToken: movement.ownerToken } : undefined);
  return r;
}

/* تطبيق الحركة على المخزون (علامة+دلتا ذريًا في المحوّل) ثم
   نقل الدفتر لـ applied. 'already' نجاح: المخزون اتحرك قبل
   كده بنفس الحركة (انهيار بعد التطبيق قبل ختم الدفتر). */
async function applyMovement(adapter, movement, ctx) {
  if (movement.state === 'applied') return { ok: true, movement };
  if (movement.state !== 'intended') {
    return { ok: false, reason: movement.state, movement };
  }
  const r = await adapter.applyStockMovement(
    movement.variantId, movement._id, movement.delta,
    { requireCounted: movement.kind === 'deduct' && movement.context !== 'reversal' }
  );
  if (r.applied || r.reason === 'already') {
    const t = await setMovementState(adapter, movement, ['intended'], {
      state: 'applied', ownerToken: ctx.ownerToken,
      leaseExpiresAt: new Date(ctx.now.getTime() + ctx.leaseMs),
      heartbeatAt: ctx.now
    }, ctx);
    const doc = t.matched ? t.doc : await adapter.getMovement(movement._id);
    return { ok: true, movement: doc || movement };
  }
  if (r.reason === 'fenced') {
    await setMovementState(adapter, movement, ['intended'], {
      state: 'aborted', reason: 'fenced'
    }, ctx).catch(() => {});
  }
  return { ok: false, reason: r.reason, movement };
}

/* إجهاض نية لم تتحرك: التسييج الذري على الـ variant هو الحكم —
   لو العلامة المطبقة موجودة فالمخزون اتحرك والإجهاض مستحيل
   (لازم عكس). variant مفقود = مفيش مخزون يتحرك أصلًا. */
async function abortMovement(adapter, movement, ctx, reason) {
  if (movement.state === 'aborted') return { ok: true, movement };
  if (movement.state !== 'intended') return { ok: false, reason: movement.state, movement };
  const r = await adapter.fenceStockMovement(movement.variantId, movement._id);
  if (r.fenced || r.reason === 'fenced' || r.reason === 'missing') {
    const t = await setMovementState(adapter, movement, ['intended'], {
      state: 'aborted', reason: reason || r.reason || 'aborted'
    }, ctx);
    return { ok: true, movement: t.doc || movement };
  }
  /* reason 'already': المخزون اتحرك فعلًا */
  const t = await setMovementState(adapter, movement, ['intended'], {
    state: 'applied', ownerToken: ctx.ownerToken,
    leaseExpiresAt: new Date(ctx.now.getTime() + ctx.leaseMs),
    heartbeatAt: ctx.now
  }, ctx);
  return { ok: false, reason: 'already', movement: t.doc || movement };
}

/* عكس حركة مطبقة بحركة عكسية مستقلة حتمية المعرّف: تطبيقها
   بالضبط مرة واحدة بالعلامات، والأصلية بتتختم reversed بس
   بعد ما العكسية تطبق. انهيار في النص بيكمله الاسترداد. */
async function reverseMovement(adapter, movement, ctx) {
  if (movement.state === 'reversed') return { ok: true, movement };
  if (movement.state === 'intended') {
    const aborted = await abortMovement(adapter, movement, ctx, 'unwound');
    if (aborted.ok) return aborted;
    movement = aborted.movement; /* طلعت مطبقة فعلًا */
  }
  if (movement.state !== 'applied') {
    return { ok: false, reason: movement.state, movement };
  }
  const revFields = {
    operationId: 'rev:' + movement._id,
    context: 'reversal',
    epoch: 0,
    orderId: movement.orderId,
    dedupeKey: movement.dedupeKey,
    idempotencyKey: movement.idempotencyKey,
    variantId: movement.variantId,
    productSlug: movement.productSlug,
    colorId: movement.colorId,
    size: movement.size,
    kind: movement.kind === 'deduct' ? 'restock' : 'deduct',
    qty: movement.qty,
    reverses: movement._id,
    fromVersion: movement.fromVersion,
    targetStatus: movement.targetStatus
  };
  const ensured = await ensureMovement(adapter, revFields, ctx);
  if (ensured.busy) return { ok: false, reason: 'busy', movement };
  const rev = ensured.movement;
  if (rev.state === 'intended' || rev.state === 'applied') {
    const applied = await applyMovement(adapter, rev, ctx);
    if (!applied.ok) return { ok: false, reason: applied.reason, movement };
    await setMovementState(adapter, applied.movement, ['applied'], {
      state: 'committed'
    }, ctx).catch(() => {});
  } else if (rev.state !== 'committed') {
    return { ok: false, reason: 'reversal-' + rev.state, movement };
  }
  const t = await setMovementState(adapter, movement, ['applied'], {
    state: 'reversed', reversedBy: rev._id
  }, ctx);
  return { ok: true, movement: t.doc || movement };
}

/* فك مجموعة حركات (تعويض): المطبق يتعكس والنية تجهض. */
async function unwindMovements(adapter, movements, ctx) {
  const results = [];
  for (const m of movements) {
    const fresh = await adapter.getMovement(m._id).catch(() => null);
    const cur = fresh || m;
    if (['committed', 'aborted', 'reversed'].indexOf(cur.state) !== -1) {
      results.push({ ok: true, movement: cur });
      continue;
    }
    results.push(await reverseMovement(adapter, cur, ctx).catch((e) => ({
      ok: false, reason: 'error:' + (e && e.message), movement: cur
    })));
  }
  return results;
}

async function commitMovements(adapter, movements, ctx, orderId) {
  for (const m of movements) {
    const setFields = { state: 'committed' };
    if (orderId) setFields.orderId = orderId;
    await setMovementState(adapter, m, ['applied'], setFields, ctx).catch(() => {});
  }
}

/* حركة إصلاحية: طلب ثبت لكن خصمه اتعكس/اجهض (مالك zombie
   أدخل الطلب بعد استرداد) — خصم تعويضي حتمي بالضبط مرة. */
async function fixMovement(adapter, movement, orderId, ctx) {
  const ensured = await ensureMovement(adapter, {
    operationId: 'fix:' + movement._id,
    context: 'fix',
    epoch: 0,
    orderId: orderId || movement.orderId,
    dedupeKey: movement.dedupeKey,
    idempotencyKey: movement.idempotencyKey,
    variantId: movement.variantId,
    productSlug: movement.productSlug,
    colorId: movement.colorId,
    size: movement.size,
    kind: movement.kind,
    qty: movement.qty,
    reverses: movement._id,
    fromVersion: movement.fromVersion,
    targetStatus: movement.targetStatus
  }, ctx);
  if (ensured.busy) return { ok: false, reason: 'busy' };
  const fix = ensured.movement;
  if (fix.state === 'committed') return { ok: true, movement: fix, already: true };
  if (fix.state === 'intended' || fix.state === 'applied') {
    const applied = await applyMovement(adapter, fix, ctx);
    if (!applied.ok) return { ok: false, reason: applied.reason };
    await setMovementState(adapter, applied.movement, ['applied'], {
      state: 'committed', orderId: orderId || movement.orderId
    }, ctx).catch(() => {});
    return { ok: true, movement: applied.movement };
  }
  return { ok: false, reason: fix.state };
}

/* إصلاح خصومات طلب موجود اتعكست/اجهضت — بيتنادى عند إعادة
   تشغيل idempotency وعند الاسترداد. best-effort. */
async function repairOrderMovements(adapter, operationId, orderId, ctx) {
  if (!operationId) return { fixed: 0 };
  const movements = await adapter.listMovementsByOperation(operationId);
  const relevant = movements.filter((m) => m.context === 'order-create');
  const maxEpoch = relevant.length
    ? Math.max(...relevant.map((m) => m.epoch || 0)) : 0;
  let fixed = 0;
  for (const m of relevant) {
    /* epoch أقدم معكوس استُبدل بمحاولة أحدث: إصلاحه خصم مزدوج */
    if ((m.epoch || 0) !== maxEpoch) continue;
    if (m.state === 'aborted' || m.state === 'reversed') {
      const r = await fixMovement(adapter, m, orderId, ctx).catch(() => null);
      if (r && r.ok && !r.already) fixed++;
    }
  }
  return { fixed };
}

/* إصلاح آثار انتقال ثبت بعد ما الاسترداد عكسها (zombie أكمل
   الانتقال بعد عكس restock/rededuct): حركة fix حتمية لكل حركة
   انتقال معكوسة/مجهضة، exactly-once بالعلامات. */
async function repairTransitionMovements(adapter, operationId, orderId, ctx) {
  const movements = await adapter.listMovementsByOperation(operationId);
  const relevant = movements.filter(
    (m) => m.context === 'order-return' || m.context === 'order-rededuct');
  const maxEpoch = relevant.length
    ? Math.max(...relevant.map((m) => m.epoch || 0)) : 0;
  let fixed = 0;
  for (const m of relevant) {
    if ((m.epoch || 0) !== maxEpoch) continue;
    if (m.state === 'aborted' || m.state === 'reversed') {
      const r = await fixMovement(adapter, m, orderId, ctx).catch(() => null);
      if (r && r.ok && !r.already) fixed++;
    }
  }
  return { fixed };
}

/* حسم حركة واحدة منتهية lease في الاسترداد: هل أثرها على
   المخزون يقف (الطلب/الانتقال ثبت) ولا يتعكس/يجهض. */
async function resolveMovement(adapter, movement, ctx, summary) {
  const m = movement;
  if (m.context === 'reversal' || m.context === 'fix') {
    const applied = await applyMovement(adapter, m, ctx);
    if (!applied.ok) {
      summary.errors.push({ movementId: m._id, reason: applied.reason });
      return;
    }
    await setMovementState(adapter, applied.movement, ['applied'], {
      state: 'committed'
    }, ctx).catch(() => {});
    summary.committed++;
    if (m.context === 'reversal' && m.reverses) {
      const original = await adapter.getMovement(m.reverses).catch(() => null);
      if (original && original.state === 'applied') {
        await setMovementState(adapter, original, ['applied'], {
          state: 'reversed', reversedBy: m._id
        }, ctx).catch(() => {});
        summary.reversed++;
      }
    }
    return;
  }

  let stand = false;
  let superseded = false;
  let order = null;
  if (m.context === 'order-create') {
    if (m.idempotencyKey) {
      order = await adapter.findOrderByIdempotencyKey(m.idempotencyKey);
    }
    if (!order && m.orderId) order = await adapter.findOrderById(m.orderId);
    stand = !!order;
  } else { /* order-return / order-rededuct */
    order = m.orderId ? await adapter.findOrderById(m.orderId) : null;
    if (!order) {
      stand = false;
    } else if ((order.version || 0) === (m.fromVersion || 0)) {
      stand = false; /* الانتقال ما ثبتش */
    } else if ((order.version || 0) === (m.fromVersion || 0) + 1) {
      stand = order.status === m.targetStatus;
    } else {
      /* انتقالات لاحقة عدّت: ما نحرّكش مخزون قديم، بنختم بس */
      superseded = true;
      stand = m.state === 'applied';
    }
  }

  if (superseded && m.state === 'intended') {
    const aborted = await abortMovement(adapter, m, ctx, 'superseded');
    if (aborted.ok) summary.aborted++;
    else summary.errors.push({ movementId: m._id, reason: aborted.reason });
    return;
  }

  if (stand) {
    if (m.state === 'intended') {
      const applied = await applyMovement(adapter, m, ctx);
      if (!applied.ok) {
        if (applied.reason === 'fenced' && order) {
          const fixed = await fixMovement(adapter, m, order.orderId, ctx);
          if (fixed.ok) { summary.fixed++; return; }
          summary.errors.push({ movementId: m._id, reason: fixed.reason });
          return;
        }
        summary.errors.push({ movementId: m._id, reason: applied.reason });
        return;
      }
      await setMovementState(adapter, applied.movement, ['applied'], {
        state: 'committed', orderId: order ? order.orderId : m.orderId
      }, ctx).catch(() => {});
    } else {
      await setMovementState(adapter, m, ['applied'], {
        state: 'committed', orderId: order ? order.orderId : m.orderId
      }, ctx).catch(() => {});
    }
    summary.committed++;
    if (order && m.context === 'order-create') {
      const repaired = await repairOrderMovements(
        adapter, m.operationId, order.orderId, ctx).catch(() => ({ fixed: 0 }));
      summary.fixed += repaired.fixed;
    }
    return;
  }

  /* ما يقفش: نية تجهض ومطبق يتعكس */
  if (m.state === 'intended') {
    const aborted = await abortMovement(adapter, m, ctx, 'recovered');
    if (aborted.ok) { summary.aborted++; return; }
    if (aborted.reason !== 'already') {
      summary.errors.push({ movementId: m._id, reason: aborted.reason });
      return;
    }
    const reversed = await reverseMovement(adapter, aborted.movement, ctx);
    if (reversed.ok) summary.reversed++;
    else summary.errors.push({ movementId: m._id, reason: reversed.reason });
    return;
  }
  const reversed = await reverseMovement(adapter, m, ctx);
  if (reversed.ok) summary.reversed++;
  else summary.errors.push({ movementId: m._id, reason: reversed.reason });
}

/* مسح استرداد idempotent وآمن للتكرار والتزامن: المطالبة
   بانتقال lease مشروط فمسحين متزامنين واحد بس يحسم الحركة،
   والعلامات/المعرّفات الحتمية بتخلي أي سباق تاني no-op.
   بيحرر كمان مطالبات تكرار منتهية lease بلا عملية حية،
   وبيقلّم علامات الحركات النهائية الأقدم من فترة الاحتفاظ. */
async function recoverInventory(adapter, options) {
  const opts = options || {};
  const ctx = ledgerCtx(opts, opts.now);
  const summary = {
    examined: 0, committed: 0, reversed: 0, aborted: 0, fixed: 0,
    dedupeReleased: 0, pruned: 0, busy: 0, errors: []
  };
  const incomplete = await adapter.listIncompleteMovements(ctx.now, opts.limit || 200);
  summary.examined = incomplete.length;
  for (const m of incomplete) {
    const claim = await adapter.transitionMovement(m._id, ['intended', 'applied'], {
      ownerToken: ctx.ownerToken,
      leaseExpiresAt: new Date(ctx.now.getTime() + ctx.leaseMs),
      heartbeatAt: ctx.now,
      updatedAt: ctx.now
    }, { onlyIfLeaseExpiredBefore: ctx.now }).catch(() => ({ matched: 0 }));
    if (!claim.matched) { summary.busy++; continue; }
    await resolveMovement(adapter, claim.doc, ctx, summary).catch((e) => {
      summary.errors.push({ movementId: m._id, reason: 'error:' + (e && e.message) });
    });
  }

  const expiredClaims = await adapter.listExpiredDedupeClaims(ctx.now, opts.limit || 200)
    .catch(() => []);
  for (const claimDoc of expiredClaims) {
    try {
      if (claimDoc.operationId) {
        const movements = await adapter.listMovementsByOperation(claimDoc.operationId);
        const live = movements.some(
          (x) => x.state === 'intended' || x.state === 'applied');
        if (live) continue;
      }
      let order = null;
      if (claimDoc.idempotencyKey) {
        order = await adapter.findOrderByIdempotencyKey(claimDoc.idempotencyKey);
      }
      if (order) {
        const done = await adapter.completeDedupe(
          claimDoc._id, claimDoc.claimToken, order.orderId, ctx.now);
        if (done.ok) summary.dedupeReleased++;
      } else {
        const deleted = await adapter.deleteDedupe(claimDoc._id, claimDoc.claimToken);
        if (deleted.deleted) summary.dedupeReleased++;
      }
    } catch (e) {
      summary.errors.push({ dedupeKey: claimDoc._id, reason: 'error:' + (e && e.message) });
    }
  }

  if (opts.prune !== false) {
    const retention = opts.retentionMs || MOVEMENT_MARK_RETENTION_MS;
    const cutoff = new Date(ctx.now.getTime() - retention);
    const terminal = await adapter.listTerminalMovementsBefore(cutoff, opts.limit || 200)
      .catch(() => []);
    const byVariant = new Map();
    for (const m of terminal) {
      if (!byVariant.has(m.variantId)) byVariant.set(m.variantId, []);
      byVariant.get(m.variantId).push(m);
    }
    for (const [variantId, movements] of byVariant) {
      await adapter.pruneMovementMarks(
        variantId, movements.map((x) => x._id)).catch(() => {});
      for (const m of movements) {
        const t = await adapter.transitionMovement(
          m._id, ['committed', 'aborted', 'reversed'],
          { prunedAt: ctx.now, updatedAt: ctx.now }).catch(() => ({ matched: 0 }));
        if (t.matched) summary.pruned++;
      }
    }
  }
  return summary;
}

let lastRecoveryAttemptAt = 0;
/* تشغيل انتهازي مخنوق على مدخل مسار الطلب: مفيش cron مضمون
   في بيئة serverless، فأول طلب بعد فترة الخنق بيحسم أي عملية
   منهارة منتهية lease قبل ما يبدأ. الفشل هنا ما يعطّلش الطلب. */
async function maybeRecoverInventory(adapter, options) {
  const opts = options || {};
  if (opts.skipRecovery) return null;
  const now = opts.now || new Date();
  const throttle = opts.recoveryThrottleMs || RECOVERY_THROTTLE_MS;
  if (now.getTime() - lastRecoveryAttemptAt < throttle) return null;
  lastRecoveryAttemptAt = now.getTime();
  return recoverInventory(adapter, { ...opts, now }).catch(() => null);
}

/* ───────────────────── وضع الطلب ─────────────────────
   المدخل بنود متحقق منها ومسعّرة على السيرفر (backend/order.js).
   الترتيب: استرداد انتهازي → idempotency/استئناف عملية →
   حجز معدل متدحرج → مطالبة تكرار بـ lease → نية دفتر لكل
   variant محسوب → تطبيق علامة+خصم ذري → رقم تسلسلي → تجديد
   lease وفحص ملكية → إدخال الطلب → ختم الحركات committed →
   عميل → إكمال المطالبة. أي فشل بيفك الحركات فوق الدفتر
   (عكس/إجهاض)، وانهيار العملية في أي نقطة بيحسمه الاسترداد
   أو إعادة المحاولة بنفس idempotencyKey.
   أهلية variant/SKU/محسوب من لقطة committed لو موجودة:
   غايب/معطّل فيها = 'invalid'، ومحسوب فيها وحي ناقص/
   tombstone/تسويته ما وصلتش = 'busy' fail closed. غير
   محسوب في اللقطة بيعدّي من غير تتبع. من غير لقطة (بذرة
   مباشرة) السلوك الحي القديم. مخزون محسوب غير كافٍ:
   رفض بخطأ 'stock'. */
async function placeOrder(adapter, input, options) {
  const opts = options || {};
  const now = opts.now || input.at || new Date();
  const ctx = ledgerCtx(opts, now);
  const dedupeLeaseMs = opts.dedupeLeaseMs || DEDUPE_LEASE_MS;

  await maybeRecoverInventory(adapter, { ...opts, now });

  if (input.idempotencyKey) {
    const prior = await adapter.findOrderByIdempotencyKey(input.idempotencyKey);
    if (prior) {
      /* المفتاح مربوط بهوية الطلب (رقم + بنود): إعادة بنفس المفتاح
         وحمولة مختلفة ليست retry — رفض بدل إرجاع طلب غريب/تجاهل
         صامت لطلب جديد. نفس المحاولة الحقيقية نفس الرقم والبنود. */
      if (prior.phone !== input.phone || prior.itemsKey !== input.itemsKey) {
        return { ok: false, error: 'invalid' };
      }
      /* إصلاح خصم اتعكس بعد ما الطلب ثبت (سباق zombie/استرداد) */
      await repairOrderMovements(
        adapter, prior.stockOperationId, prior.orderId, ctx).catch(() => {});
      return { ok: true, id: prior.orderId, duplicate: true, idempotent: true };
    }
  }

  /* هوية العملية: مشتقة من idempotencyKey فإعادة المحاولة
     بتستأنف نفس الحركات؛ من غير مفتاح كل محاولة عملية جديدة
     وحمايتها مطالبة التكرار + الاسترداد. epoch بيزيد لما
     محاولة سابقة اتحسمت نهائيًا (اتعكست/اجهضت) من غير طلب. */
  const dedupeKey = input.phone + '|' + input.itemsKey;
  let operationId;
  let epoch = 0;
  let resume = false;
  let priorMovements = [];
  if (input.idempotencyKey) {
    operationId = 'idem:' + input.idempotencyKey;
    priorMovements = await adapter.listMovementsByOperation(operationId);
    const live = priorMovements.filter(
      (m) => m.state === 'intended' || m.state === 'applied');
    if (live.length) {
      const leaseActive = live.some((m) => m.leaseExpiresAt &&
        new Date(m.leaseExpiresAt).getTime() > now.getTime() &&
        m.ownerToken !== ctx.ownerToken);
      if (leaseActive) return { ok: false, error: 'busy' };
      /* استئناف عملية حية بنفس المفتاح لازم يكون نفس الرقم والبنود؛
         هوية مختلفة لا تركب فوق خصم العملية الأصلية. */
      if (live.some((m) => m.dedupeKey && m.dedupeKey !== dedupeKey)) {
        return { ok: false, error: 'invalid' };
      }
      resume = true;
      epoch = Math.max(...live.map((m) => m.epoch || 0));
    } else if (priorMovements.length) {
      epoch = Math.max(...priorMovements.map((m) => m.epoch || 0)) + 1;
    }
  } else {
    operationId = 'attempt:' + crypto.randomBytes(12).toString('hex');
  }

  /* تخطيط البنود قبل حجز المعدل/مطالبة التكرار (قراءات بس):
     أهلية الـ variant وSKU وكونه محسوب من لقطة committed
     حصرًا لو موجودة — الإسقاط الحي أثناء حفظ/materialization
     ممكن يكون جزئي فما يتحكمش في البيع. الحي بيستخدم لهوية
     الخصم بس. محسوب في اللقطة وحي مفقود/tombstone/تسوية
     ثلاثيته لسه ما اتطبقتش = busy (fail closed، لا مرور غير
     متعقَّب ولا خصم). غايب/معطّل في اللقطة = invalid بنفس
     دلالات handler الطلبات. من غير لقطة (بذرة مباشرة في
     اختبارات) السلوك الحي القديم. نقطة خطية القرار قراءة
     meta دي. */
  let catalogMeta = null;
  if (typeof adapter.getCatalogMeta === 'function') {
    try {
      catalogMeta = await adapter.getCatalogMeta();
    } catch (e) {
      /* A read failure is not evidence that no committed snapshot
         exists. Fail closed before rate/dedupe/stock/order writes;
         never fall back to live projections on a meta error. A
         successfully read meta with committed=null keeps the intended
         legacy/direct-seed initialization behavior below. */
      return { ok: false, error: 'busy' };
    }
  }
  const committedList = catalogMeta && Array.isArray(catalogMeta.committed)
    ? catalogMeta.committed : null;
  const committedBySlug = committedList
    ? new Map(committedList.map((p) => [p.slug, p])) : null;
  const pendingBeforeVariants = new Map();
  if (catalogMeta && catalogMeta.pending &&
      catalogMeta.pending.state === 'materializing' &&
      Array.isArray(catalogMeta.pending.before)) {
    for (const p of catalogMeta.pending.before) {
      for (const v of (p.variants || [])) {
        pendingBeforeVariants.set(p.slug + '|' + variantKey(v.colorId, v.size), v);
      }
    }
  }

  const items = [];
  const planByVariant = new Map();
  for (const it of input.items) {
    const liveAny = typeof adapter.findVariantWithTombstone === 'function'
      ? await adapter.findVariantWithTombstone(it.slug, it.colorId, it.size)
      : await adapter.findVariant(it.slug, it.colorId, it.size);
    const live = liveAny && liveAny.catalogDeleted !== true ? liveAny : null;
    const candidateId = liveAny ? idStr(liveAny._id) : null;
    /* استئناف: حركة موجودة تعني الخصم متعقَّب وبتتجاوز فحص
       أهلية جديد (الطلب الأصلي اتقبل خلاص) */
    const existingMovement = candidateId && priorMovements.find(
      (m) => (m.epoch || 0) === epoch && m.variantId === candidateId &&
        m.context === 'order-create');

    let sku = it.sku || '';
    let variantId = null;
    let counted = false;
    let snapshotCounted = false;

    if (committedBySlug) {
      const product = committedBySlug.get(it.slug) || null;
      if (!existingMovement && (!product || product.active === false)) {
        return { ok: false, error: 'invalid' };
      }
      const snapVariants = product && Array.isArray(product.variants)
        ? product.variants : [];
      const snapVariant = snapVariants.find((v) =>
        v && v.colorId === it.colorId && String(v.size) === String(it.size)) || null;
      if (!existingMovement && snapVariants.length &&
          (!snapVariant || snapVariant.active === false)) {
        return { ok: false, error: 'invalid' };
      }
      if (snapVariant) {
        sku = snapVariant.sku || sku;
        snapshotCounted = snapVariant.stock !== null &&
          snapVariant.stock !== undefined && !!snapVariant.stockCountedAt;
        if (snapshotCounted && !existingMovement) {
          if (!live) return { ok: false, error: 'busy' };
          const liveCounted = live.stock !== null && live.stock !== undefined &&
            !!live.stockCountedAt;
          if (!liveCounted) return { ok: false, error: 'busy' };
          /* تسوية ثلاثية ملتزمة لسه ما وصلتش للحي: الخصم من
             ثلاثية قديمة ممكن يبيع فوق المخزون الجديد */
          const beforeVariant = pendingBeforeVariants.get(
            it.slug + '|' + variantKey(it.colorId, it.size));
          if (beforeVariant &&
              stable(stockTrioOf(snapVariant)) !== stable(stockTrioOf(beforeVariant))) {
            const mark = catalogStockAdjustmentMark(
              catalogMeta.committedEpoch, it.slug, it.colorId, it.size);
            const marks = Array.isArray(live.stockAdjustmentMarks)
              ? live.stockAdjustmentMarks : [];
            if (marks.indexOf(mark) === -1) return { ok: false, error: 'busy' };
          }
        }
        counted = snapshotCounted;
        variantId = live ? idStr(live._id) : candidateId;
      } else {
        variantId = live ? idStr(live._id) : null;
      }
    } else if (live) {
      variantId = idStr(live._id);
      sku = live.sku || sku;
      counted = live.stock !== null && live.stock !== undefined &&
        !!live.stockCountedAt;
    }

    const itemIndex = items.length;
    items.push({
      productId: it.productId || null,
      variantId,
      slug: it.slug,
      title: it.title,
      colorId: it.colorId,
      color: it.color,
      size: it.size,
      sku,
      qty: it.qty,
      offerQty: it.qty,
      unitPrice: Math.round((it.linePrice / it.qty) * 100) / 100,
      linePrice: it.linePrice,
      price: it.linePrice, // توافق: الإحصائيات والتصدير القديم بيقروا price
      imageMediaId: it.imageMediaId || null,
      imageUrl: it.imageUrl || '',
      stockTracked: counted || !!existingMovement
    });
    if (variantId && (counted || existingMovement)) {
      const plan = planByVariant.get(variantId) || {
        qty: 0, slug: it.slug, colorId: it.colorId, size: it.size,
        itemIndexes: [], snapshotCounted
      };
      plan.qty += it.qty;
      plan.snapshotCounted = plan.snapshotCounted || snapshotCounted;
      plan.itemIndexes.push(itemIndex);
      planByVariant.set(variantId, plan);
    }
  }

  if (resume) {
    /* الاستئناف لازم يكون نفس الطلب: مجموعة variants مختلفة
       تحت نفس المفتاح تسيب حركات أصلية معلّقة فوق طلب جديد */
    const liveVariantIds = new Set(priorMovements
      .filter((m) => (m.epoch || 0) === epoch &&
        (m.state === 'intended' || m.state === 'applied'))
      .map((m) => m.variantId));
    const planVariantIds = new Set(planByVariant.keys());
    const sameSet = liveVariantIds.size === planVariantIds.size &&
      [...liveVariantIds].every((id) => planVariantIds.has(id));
    if (!sameSet) return { ok: false, error: 'busy' };
  }

  /* حد المعدل القديم بالحرف: أقصى 4 طلبات مسجلة لنفس الرقم
     في آخر 60 دقيقة متدحرجة (حد شامل). الحجز الذري هنا بيعدّ
     الطلبات المسجلة + الجارية؛ ولو الطلب ده ما اتسجلش
     (تكرار/busy/مخزون/فشل إدخال) الحجز بيتحرر، فالمستهلَك
     فعليًا هو المسجل بس زي العدّ القديم من مجموعة الطلبات.
     ترتيب الفحص قبل مطالبة التكرار زي القديم: عند السقف حتى
     التكرار بياخد 'rate'. الاستئناف بنفس idempotencyKey ما
     بيحجزش تاني: المحاولة الأصلية حجزت خلاص. */
  let releaseRate = async () => {};
  if (!resume) {
    const rateToken = crypto.randomBytes(12).toString('hex');
    const rate = await adapter.tryReserveRateSlot(
      input.phone, RATE_CAP_PER_ROLLING_HOUR, RATE_WINDOW_MS, now, rateToken
    );
    if (!rate.ok) return { ok: false, error: 'rate' };
    releaseRate = () =>
      adapter.releaseRateSlot(input.phone, rateToken).catch(() => {});
  }

  let claim;
  try {
    claim = await adapter.claimDedupe(dedupeKey, now, {
      operationId,
      idempotencyKey: input.idempotencyKey || null,
      leaseMs: dedupeLeaseMs,
      claimToken: ctx.ownerToken
    });
  } catch (e) {
    await releaseRate();
    throw e;
  }
  if (!claim.claimed) {
    await releaseRate(); /* تكرار/busy ما بيستهلكش من الحد — زي القديم */
    const existing = claim.existing || {};
    if (existing.orderId) return { ok: true, id: existing.orderId, duplicate: true };
    /* مطالبة جارية لطلب لسه ما اتسجلش: العميل يعيد المحاولة */
    return { ok: false, error: 'busy' };
  }
  const claimToken = claim.token;

  const movements = []; // حركات epoch الحالي
  let orderInserted = null;
  const compensate = async () => {
    if (orderInserted) return;
    await unwindMovements(adapter, movements, ctx).catch(() => {});
    await adapter.deleteDedupe(dedupeKey, claimToken).catch(() => {});
    await releaseRate(); /* طلب لم يُسجل لا يستهلك من حد المعدل */
  };

  try {
    /* نية الدفتر أولًا لكل variant، بعدين التطبيق الذري */
    for (const [variantId, plan] of planByVariant) {
      const ensured = await ensureMovement(adapter, {
        operationId, context: 'order-create', epoch,
        dedupeKey, idempotencyKey: input.idempotencyKey || null,
        variantId, productSlug: plan.slug, colorId: plan.colorId,
        size: plan.size, kind: 'deduct', qty: plan.qty
      }, ctx);
      if (ensured.busy) {
        await compensate();
        return { ok: false, error: 'busy' };
      }
      if (ensured.movement.qty !== plan.qty) {
        /* نفس idempotencyKey بكمية مختلفة: مش نفس الطلب،
           وما نفكش خصم العملية الأصلية من هنا */
        await adapter.deleteDedupe(dedupeKey, claimToken).catch(() => {});
        await releaseRate();
        return { ok: false, error: 'busy' };
      }
      movements.push(ensured.movement);
      plan.movement = ensured.movement;
    }

    let appliedCount = 0;
    for (const [variantId, plan] of planByVariant) {
      const movement = plan.movement;
      if (movement.state === 'committed') { appliedCount++; continue; }
      if (movement.state === 'aborted' || movement.state === 'reversed') {
        /* اتحسمت ضدنا قبل ما نوصل (استرداد سبقنا): ما ندخلش طلب */
        await compensate();
        return { ok: false, error: 'busy' };
      }
      const applied = await applyMovement(adapter, movement, ctx);
      if (applied.ok) {
        plan.movement = applied.movement;
        const idx = movements.findIndex((m) => m._id === movement._id);
        if (idx !== -1) movements[idx] = applied.movement;
        appliedCount++;
        continue;
      }
      if (applied.reason === 'insufficient') {
        await compensate();
        /* تفاصيل التركيبة الفاشلة للواجهة (متوافقة رجعيًا:
           error يفضل 'stock' وfailedLine إضافة اختيارية) */
        return {
          ok: false, error: 'stock',
          failedLine: {
            slug: plan.slug, colorId: plan.colorId,
            size: plan.size, reason: 'insufficient'
          }
        };
      }
      if (applied.reason === 'uncounted' || applied.reason === 'missing') {
        if (plan.snapshotCounted) {
          /* محسوب في اللقطة الملتزمة: fail closed بدل مرور
             غير متعقَّب فوق materialization ناقصة */
          await compensate();
          return { ok: false, error: 'busy' };
        }
        /* الـ variant بقى غير محسوب/اختفى بين التخطيط والتطبيق:
           البند يعدّي غير متعقَّب زي القاعدة القديمة */
        await abortMovement(adapter, movement, ctx, applied.reason).catch(() => {});
        for (const i of plan.itemIndexes) items[i].stockTracked = false;
        continue;
      }
      /* fenced أو غيره: مالك تاني حسم العملية */
      await compensate();
      return { ok: false, error: 'busy' };
    }

    const itemsTotal = items.reduce((a, i) => a + i.linePrice, 0);
    const stockState = appliedCount ? 'deducted' : 'untracked';

    /* رقم الطلب: الاستئناف بيعيد استخدام الرقم المختوم على
       الحركات لو الانهيار حصل بعد التخصيص */
    let allocatedOrderId = null;
    for (const m of movements) if (m.orderId) allocatedOrderId = m.orderId;

    let order = null;
    let lastErr = null;
    for (let attempt = 0; attempt < 3 && !order; attempt++) {
      let orderId = allocatedOrderId;
      if (!orderId) {
        const dayKey = cairoDayKey(now);
        let seq;
        try {
          seq = await adapter.nextOrderSeq(dayKey);
        } catch (e) {
          await compensate();
          return { ok: false, error: 'busy' };
        }
        orderId = 'RL-' + dayKey + '-' + String(seq).padStart(3, '0');
        allocatedOrderId = orderId;
      }

      /* ختم الرقم على الحركات وتجديد leases وفحص الملكية قبل
         الإدخال: لو فقدنا المطالبة أو حركة اتحسمت ضدنا ما
         ندخلش طلب فوق خصم اتعكس */
      let ownershipOk = true;
      for (const m of movements) {
        if (m.state !== 'applied') continue;
        const t = await adapter.transitionMovement(m._id, ['applied'], {
          orderId, ownerToken: ctx.ownerToken,
          leaseExpiresAt: new Date(now.getTime() + ctx.leaseMs),
          heartbeatAt: now, updatedAt: now
        }).catch(() => ({ matched: 0 }));
        if (!t.matched) ownershipOk = false;
        else m.orderId = orderId;
      }
      const renewed = await adapter.renewDedupe(
        dedupeKey, claimToken, now, dedupeLeaseMs).catch(() => ({ ok: false }));
      if (!ownershipOk || !renewed.ok) {
        await compensate();
        if (input.idempotencyKey) {
          const prior = await adapter.findOrderByIdempotencyKey(input.idempotencyKey)
            .catch(() => null);
          if (prior) {
            return { ok: true, id: prior.orderId, duplicate: true, idempotent: true };
          }
        }
        return { ok: false, error: 'busy' };
      }

      const doc = {
        orderId,
        idempotencyKey: input.idempotencyKey || null,
        stockOperationId: operationId,
        at: now,
        status: 'pending',
        receivedAt: null,
        statusHistory: [{ status: 'pending', at: now, actor: 'customer' }],
        stockState,
        name: input.name,
        phone: input.phone,
        governorate: input.governorate,
        governorateLabel: input.governorateLabel,
        address: input.address,
        notes: input.notes || '',
        items,
        itemsKey: input.itemsKey,
        itemsTotal,
        shippingFee: 0,
        discountTotal: 0,
        total: itemsTotal,
        lang: input.lang || 'ar',
        pageUrl: input.pageUrl || '',
        version: 1
      };
      try {
        await adapter.insertOrderDoc(doc);
        order = doc;
        orderInserted = doc;
      } catch (e) {
        lastErr = e;
        /* نتيجة غير مؤكدة (انقطاع بعد ما الإدخال ثبت): الفحص
           بالمفتاح/الرقم هو الحكم قبل أي تعويض */
        let landed = null;
        if (input.idempotencyKey) {
          landed = await adapter.findOrderByIdempotencyKey(input.idempotencyKey)
            .catch(() => null);
        }
        if (!landed) {
          landed = await adapter.findOrderById(orderId).catch(() => null);
          if (landed && landed.stockOperationId !== operationId) landed = null;
        }
        if (landed) {
          if (landed.stockOperationId === operationId) {
            order = landed;
            orderInserted = landed;
            break;
          }
          /* توأم بنفس المفتاح سبقنا: خصمنا زيادة ويتعكس */
          await compensate();
          return { ok: true, id: landed.orderId, duplicate: true, idempotent: true };
        }
        if (!(e && e.code === 11000)) break;
        /* تعارض orderId: رقم جديد ونحاول تاني (الخصم حصل مرة واحدة) */
        allocatedOrderId = null;
      }
    }
    if (!order) {
      await compensate();
      if (lastErr) console.error('[placeOrder] insert:', lastErr.message);
      return { ok: false, error: 'busy' };
    }

    await commitMovements(adapter, movements, ctx, order.orderId);
    /* لو الاسترداد عكس الخصم بين فحص الملكية والإدخال (zombie
       صحي وأدخل الطلب) فالطلب ثبت والخصم لازم يقف: إصلاح
       تعويضي حتمي exactly-once قبل إرجاع النجاح. */
    await repairOrderMovements(adapter, operationId, order.orderId, ctx)
      .catch(() => {});
    await upsertCustomerFromOrder(adapter, order).catch((e) => {
      console.error('[placeOrder] customer upsert:', e && e.message);
    });
    await adapter.completeDedupe(dedupeKey, claimToken, order.orderId, now)
      .catch(() => {});
    return { ok: true, id: order.orderId };
  } catch (e) {
    await compensate();
    throw e;
  }
}

/* ───────────────────── تغيير حالة الطلب ─────────────────────
   pending→received: receivedAt=الآن، من غير مخزون.
   →returned (من pending/received): إعادة مخزون البنود المتتبعة
     مرة واحدة (stockState deducted→restocked)، receivedAt يفضل.
   returned→pending/received: إعادة خصم شرطية؛ فشل = رفض 'stock'
     من غير أي تغيير. returned→received بيستبدل receivedAt.
   received→pending: receivedAt يفضل، من غير مخزون.
   نفس الحالة: no-op ناجح (طلب قديم received من غير receivedAt
     ما بيختلقش تاريخ).
   آثار المخزون بتمر على الدفتر زي إنشاء الطلب: operationId
   مشتق من orderId+fromVersion+target فإعادة محاولة نفس
   الانتقال بعد انهيار بتستأنف نفس الحركات، وانهيار أثناء
   الاسترداد/إعادة الخصم بيحسمه recoverInventory بالضبط مرة. */
async function transitionOrder(adapter, orderId, nextStatus, actor, options) {
  if (ORDER_STATUSES.indexOf(nextStatus) === -1) {
    return { ok: false, error: 'invalid' };
  }
  const opts = options || {};
  const now = opts.now || new Date();
  const ctx = ledgerCtx(opts, now);

  let order = await adapter.findOrderById(orderId);
  if (!order) return { ok: false, error: 'not-found', matched: 0 };

  /* حسم حركات غير مكتملة للطلب ده قبل أي انتقال جديد: المنتهية
     lease بتتحسم دلوقتي، والحية لعملية تانية = conflict (إعادة
     المحاولة بعدها آمنة) بدل تراكم آثار فوق بعض. */
  if (!opts.skipRecovery) {
    const existing = await adapter.listMovementsByOrder(orderId).catch(() => []);
    const incomplete = existing.filter(
      (m) => m.state === 'intended' || m.state === 'applied');
    if (incomplete.length) {
      const myOperationId = 'transition:' + orderId + ':' +
        (Number.isInteger(order.version) ? order.version : 0) + ':' + nextStatus;
      const foreignLive = incomplete.some((m) =>
        m.operationId !== myOperationId && m.leaseExpiresAt &&
        new Date(m.leaseExpiresAt).getTime() > now.getTime() &&
        m.ownerToken !== ctx.ownerToken);
      if (foreignLive) return { ok: false, error: 'conflict', matched: 0 };
      const summary = {
        examined: 0, committed: 0, reversed: 0, aborted: 0, fixed: 0,
        dedupeReleased: 0, pruned: 0, busy: 0, errors: []
      };
      for (const m of incomplete) {
        if (m.operationId === myOperationId) continue; /* هنستأنفها تحت */
        if (m.leaseExpiresAt &&
            new Date(m.leaseExpiresAt).getTime() > now.getTime()) continue;
        const claim = await adapter.transitionMovement(
          m._id, ['intended', 'applied'], {
            ownerToken: ctx.ownerToken,
            leaseExpiresAt: new Date(now.getTime() + ctx.leaseMs),
            heartbeatAt: now, updatedAt: now
          }, { onlyIfLeaseExpiredBefore: now }).catch(() => ({ matched: 0 }));
        if (claim.matched) {
          await resolveMovement(adapter, claim.doc, ctx, summary).catch(() => {});
        }
      }
      order = await adapter.findOrderById(orderId) || order;
    }
  }

  const from = order.status || 'pending';
  if (from === nextStatus) {
    return { ok: true, orderId, status: nextStatus, matched: 1, modified: 0, noop: true };
  }

  const items = Array.isArray(order.items) ? order.items : [];
  const tracked = items.filter((i) => i && i.stockTracked && (i.variantId || i.slug));
  const resolveVariant = async (item) => {
    /* هوية المخزون بالـ variantId شامل tombstone: حذف variant
       من الكتالوج ما يمنعش استرداد/إعادة خصم طلب قديم */
    if (item.variantId) {
      const byId = typeof adapter.findVariantById === 'function'
        ? await adapter.findVariantById(item.variantId).catch(() => null)
        : await adapter.findVariant(item.slug, item.colorId, item.size)
          .catch(() => null);
      return { variantId: String(item.variantId), variant: byId };
    }
    const v = typeof adapter.findVariantWithTombstone === 'function'
      ? await adapter.findVariantWithTombstone(item.slug, item.colorId, item.size)
      : await adapter.findVariant(item.slug, item.colorId, item.size);
    return { variantId: v ? idStr(v._id) : null, variant: v };
  };

  const expectedVersion = Number.isInteger(order.version) ? order.version : 0;
  const operationId = 'transition:' + orderId + ':' + expectedVersion + ':' + nextStatus;
  const movements = [];
  let transitionLanded = false;
  const undoEffects = async () => {
    if (transitionLanded) return;
    await unwindMovements(adapter, movements, ctx).catch(() => {});
  };

  let stockState = order.stockState || 'untracked';
  const needsRestock = nextStatus === 'returned' && stockState === 'deducted';
  const needsRededuct = from === 'returned' && stockState === 'restocked';
  if (needsRestock || needsRededuct) {
    const planByVariant = new Map();
    for (const item of tracked) {
      const { variantId, variant } = await resolveVariant(item);
      if (!variantId) continue;
      if (needsRededuct) {
        /* إعادة الخصم للمحسوب بس زي قبل كده */
        const counted = variant && variant.stock !== null &&
          variant.stock !== undefined && variant.stockCountedAt;
        if (!counted) continue;
      }
      const plan = planByVariant.get(variantId) || {
        qty: 0, slug: item.slug, colorId: item.colorId, size: item.size
      };
      plan.qty += item.qty;
      planByVariant.set(variantId, plan);
    }

    /* محاولة انتقال سابقة اتحسمت نهائيًا ضدنا (اتعكست بعد
       انهيار) = epoch جديد؛ الجارية بتستأنف نفس epoch */
    const priorOpMovements = await adapter.listMovementsByOperation(operationId)
      .catch(() => []);
    const livePrior = priorOpMovements.filter(
      (m) => m.state === 'intended' || m.state === 'applied');
    const epoch = livePrior.length
      ? Math.max(...livePrior.map((m) => m.epoch || 0))
      : (priorOpMovements.length
        ? Math.max(...priorOpMovements.map((m) => m.epoch || 0)) + 1
        : 0);

    for (const [variantId, plan] of planByVariant) {
      const ensured = await ensureMovement(adapter, {
        operationId,
        context: needsRestock ? 'order-return' : 'order-rededuct',
        epoch,
        orderId,
        idempotencyKey: order.idempotencyKey || null,
        variantId, productSlug: plan.slug, colorId: plan.colorId,
        size: plan.size,
        kind: needsRestock ? 'restock' : 'deduct',
        qty: plan.qty,
        fromVersion: expectedVersion,
        targetStatus: nextStatus
      }, ctx);
      if (ensured.busy) {
        await undoEffects();
        return { ok: false, error: 'conflict', matched: 0 };
      }
      movements.push(ensured.movement);
      plan.movement = ensured.movement;
    }

    let appliedCount = 0;
    for (const plan of planByVariant.values()) {
      const movement = plan.movement;
      if (movement.state === 'committed') { appliedCount++; continue; }
      if (movement.state === 'aborted' || movement.state === 'reversed') {
        await undoEffects();
        return { ok: false, error: 'conflict', matched: 0 };
      }
      const applied = await applyMovement(adapter, movement, ctx);
      if (applied.ok) {
        plan.movement = applied.movement;
        const idx = movements.findIndex((m) => m._id === movement._id);
        if (idx !== -1) movements[idx] = applied.movement;
        appliedCount++;
        continue;
      }
      if (needsRededuct && applied.reason === 'insufficient') {
        await undoEffects();
        return { ok: false, error: 'stock', matched: 1 };
      }
      if (needsRestock &&
          (applied.reason === 'uncounted' || applied.reason === 'missing')) {
        /* variant اختفى/بقى غير محسوب: الاسترداد مستحيل وبيتختم
           aborted بدل ما يفضل معلّق — زي تجاهل الفشل قبل كده */
        await abortMovement(adapter, movement, ctx, applied.reason).catch(() => {});
        continue;
      }
      await undoEffects();
      return {
        ok: false,
        error: needsRededuct ? 'stock' : 'conflict',
        matched: needsRededuct ? 1 : 0
      };
    }
    stockState = needsRestock
      ? 'restocked'
      : (appliedCount ? 'deducted' : 'untracked');
  }

  const setFields = {
    status: nextStatus,
    stockState,
    statusHistory: (Array.isArray(order.statusHistory) ? order.statusHistory : [])
      .concat([{ status: nextStatus, at: now, actor: actor || 'admin' }]),
    version: expectedVersion + 1
  };
  if (nextStatus === 'received' && from !== 'received') {
    setFields.receivedAt = now;
  }
  /* receivedAt في باقي الانتقالات لا يُلمس أصلًا (حفظ/غياب قديم) */

  let r;
  try {
    r = await adapter.updateOrderConditional(orderId, expectedVersion, setFields);
  } catch (e) {
    /* نتيجة غير مؤكدة: لو الانتقال ثبت ما نفكش المخزون */
    const after = await adapter.findOrderById(orderId).catch(() => null);
    if (after && (after.version || 0) > expectedVersion &&
        after.status === nextStatus) {
      transitionLanded = true;
      await commitMovements(adapter, movements, ctx, orderId);
      await repairTransitionMovements(adapter, operationId, orderId, ctx)
        .catch(() => {});
      return { ok: true, orderId, status: nextStatus, matched: 1, modified: 1 };
    }
    await undoEffects();
    throw e;
  }
  if (!r.matched) {
    await undoEffects();
    return { ok: false, error: 'conflict', matched: 0 };
  }
  transitionLanded = true;
  await commitMovements(adapter, movements, ctx, orderId);
  /* انتقال ثبت بعد عكس الاسترداد لأثره: إصلاح تعويضي قبل النجاح */
  await repairTransitionMovements(adapter, operationId, orderId, ctx)
    .catch(() => {});

  await adapter.insertAudit({
    at: now, actor: actor || 'admin', action: 'order-status', entity: 'order',
    entityId: orderId, details: { from, to: nextStatus, stockState }
  }).catch(() => {});

  return { ok: true, orderId, status: nextStatus, matched: 1, modified: 1 };
}

/* ───────────────────── التقارير ─────────────────────
   صافي المبيعات/الوحدات/AOV/الأكثر مبيعًا/إجماليات العملاء:
   received بس. عدّ الطلبات وتوزيع الحالات والأحدث وقائمة
   العملاء: الكل. الدلاء اليومية بيوم القاهرة لـ receivedAt.
   received قديم من غير receivedAt: في إجماليات كل الوقت،
   خارج المؤرخ، وبيتعد لوحده legacyReceivedNoDate. */
function computeReports(orders, options) {
  const days = (options && options.days) || 30;
  const now = (options && options.now) || new Date();
  const all = Array.isArray(orders) ? orders : [];
  const statusOf = (o) => o.status || 'pending';
  const received = all.filter((o) => statusOf(o) === 'received');
  const lineRevenue = (i) => Number(i.linePrice !== undefined ? i.linePrice : i.price) || 0;

  const netSales = received.reduce((a, o) => a + (Number(o.total) || 0), 0);
  const units = received.reduce((a, o) =>
    a + (o.items || []).reduce((x, i) => x + (Number(i.qty) || 0), 0), 0);

  const byProduct = new Map();
  for (const o of received) {
    for (const i of (o.items || [])) {
      const key = i.slug || i.title || '?';
      const cur = byProduct.get(key) || { slug: i.slug || null, title: i.title || key, qty: 0, revenue: 0 };
      cur.qty += Number(i.qty) || 0;
      cur.revenue += lineRevenue(i);
      byProduct.set(key, cur);
    }
  }

  const customerTotals = new Map(); // received بس
  for (const o of received) {
    const cur = customerTotals.get(o.phone) ||
      { phone: o.phone, name: o.name || '', orders: 0, spent: 0, lastReceivedAt: null };
    cur.orders += 1;
    cur.spent += Number(o.total) || 0;
    if (o.receivedAt && (!cur.lastReceivedAt || new Date(o.receivedAt) > new Date(cur.lastReceivedAt))) {
      cur.lastReceivedAt = o.receivedAt;
    }
    customerTotals.set(o.phone, cur);
  }

  const customersAll = new Map(); // كل الطلبات
  for (const o of all) {
    const cur = customersAll.get(o.phone) ||
      { phone: o.phone, name: o.name || '', orders: 0, lastOrderAt: null };
    cur.orders += 1;
    cur.name = o.name || cur.name;
    if (o.at && (!cur.lastOrderAt || new Date(o.at) > new Date(cur.lastOrderAt))) {
      cur.lastOrderAt = o.at;
    }
    customersAll.set(o.phone, cur);
  }

  const legacy = received.filter((o) => !o.receivedAt);

  const daily = [];
  const dailyByKey = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const key = cairoDateKey(d);
    const bucket = { date: key, orders: 0, sales: 0, units: 0 };
    daily.push(bucket);
    dailyByKey.set(key, bucket);
  }
  for (const o of received) {
    if (!o.receivedAt) continue;
    const bucket = dailyByKey.get(cairoDateKey(new Date(o.receivedAt)));
    if (!bucket) continue;
    bucket.orders += 1;
    bucket.sales += Number(o.total) || 0;
    bucket.units += (o.items || []).reduce((x, i) => x + (Number(i.qty) || 0), 0);
  }

  const statusDistribution = { pending: 0, received: 0, returned: 0 };
  for (const o of all) statusDistribution[statusOf(o)] = (statusDistribution[statusOf(o)] || 0) + 1;

  return {
    totalOrders: all.length,
    statusDistribution,
    receivedOrders: received.length,
    netSales,
    units,
    averageOrderValue: received.length ? Math.round((netSales / received.length) * 100) / 100 : 0,
    legacyReceivedNoDate: {
      orders: legacy.length,
      sales: legacy.reduce((a, o) => a + (Number(o.total) || 0), 0)
    },
    topProducts: [...byProduct.values()].sort((a, b) => b.qty - a.qty || b.revenue - a.revenue),
    customerTotals: [...customerTotals.values()].sort((a, b) => b.spent - a.spent),
    customers: [...customersAll.values()]
      .sort((a, b) => new Date(b.lastOrderAt || 0) - new Date(a.lastOrderAt || 0)),
    latestOrders: all.slice()
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, 10)
      .map((o) => ({
        orderId: o.orderId, at: o.at, status: statusOf(o),
        receivedAt: o.receivedAt || null, total: o.total,
        name: o.name, phone: o.phone
      })),
    daily
  };
}

async function reports(adapter, options) {
  const orders = await adapter.allOrders(10000);
  return computeReports(orders, options);
}

module.exports = {
  readCatalog, saveCatalog, recoverCatalog, materializeCatalog,
  catalogStockAdjustmentMark,
  readTaxonomy, saveTaxonomy, deleteClothingType,
  putMedia, upsertCustomerFromOrder,
  placeOrder, transitionOrder,
  recoverInventory, maybeRecoverInventory,
  computeReports, reports
};

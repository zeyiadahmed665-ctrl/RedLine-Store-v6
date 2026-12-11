'use strict';
/* =========================================================
   backend/data/memory.js — محوّل ذاكرة لطبقة البيانات الجديدة
   (MONGODB_URI=memory://local). نفس بدائيات mongo.js بالظبط
   (انظر interface.js) عشان كل التدفقات تتختبر من غير Atlas.
   العمليات الشرطية (خصم مخزون، مطالبة تكرار، حجز معدل، CAS
   إصدار) بتتنفذ من غير await بين الفحص والتعديل فهي ذرية
   داخل عملية Node واحدة. انتهاء TTL بيُقارَب بفحص الطابع
   الزمني عند الاستخدام. البيانات بتضيع مع قفل السيرفر —
   ممنوع استخدامها في الإنتاج.
   ========================================================= */
const crypto = require('crypto');
const { DEDUPE_WINDOW_MS, DEDUPE_LEASE_MS } = require('./interface');
const { variantKey } = require('./mapping');

function newId() {
  return crypto.randomBytes(12).toString('hex'); // 24 hex — شكل ObjectId
}

function clone(v) {
  if (v === null || v === undefined) return v;
  if (Buffer.isBuffer(v)) return Buffer.from(v);
  if (v instanceof Date) return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(clone);
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v)) out[k] = clone(v[k]);
    return out;
  }
  return v;
}

function dupError(what) {
  const e = new Error('E11000 duplicate key error: ' + what);
  e.code = 11000;
  return e;
}

/* هل مطالبة التكرار قابلة للاستبدال دلوقتي؟ claimed بس بعد
   انتهاء lease (أو عمر النافذة للمستندات القديمة بلا lease)،
   وcompleted بس بعد نافذة 20د من الإكمال. وجود المستند أو
   غيابه (TTL) مش هو القرار — الطوابع هي القرار. */
function dedupeReplaceable(existing, at) {
  if (!existing) return true;
  const t = at.getTime();
  if (existing.state === 'completed') {
    const base = existing.completedAt || existing.createdAt;
    return t - new Date(base).getTime() >= DEDUPE_WINDOW_MS;
  }
  if (existing.leaseExpiresAt) return new Date(existing.leaseExpiresAt).getTime() <= t;
  return t - new Date(existing.createdAt).getTime() >= DEDUPE_WINDOW_MS;
}

function dedupeDoc(key, at, opts, token) {
  const leaseMs = (opts && opts.leaseMs) || DEDUPE_LEASE_MS;
  return {
    _id: key, orderId: null, state: 'claimed',
    createdAt: at, claimedAt: at, completedAt: null,
    operationId: (opts && opts.operationId) || null,
    idempotencyKey: (opts && opts.idempotencyKey) || null,
    claimToken: token,
    heartbeatAt: at,
    leaseExpiresAt: new Date(at.getTime() + leaseMs),
    expiresAt: new Date(at.getTime() + DEDUPE_WINDOW_MS)
  };
}

function freshState() {
  return {
    products: [], variants: [], categories: [], clothingTypes: [],
    orders: [], dedupe: {}, counters: {}, customers: {}, movements: [],
    settings: null, settingsVersion: 0,
    catalogVersion: 0, catalogPending: null,
    catalogFenceEpoch: 0, catalogCommitted: null, catalogCommittedEpoch: 0,
    media: [], audit: [], pushSubscriptions: [], notificationClaims: {}
  };
}

function create() {
  if (!global.__rlMemoryDb || !Array.isArray(global.__rlMemoryDb.products)) {
    global.__rlMemoryDb = freshState();
  }
  const S = global.__rlMemoryDb;
  if (!Array.isArray(S.movements)) S.movements = [];
  if (!Array.isArray(S.pushSubscriptions)) S.pushSubscriptions = [];
  if (!S.notificationClaims) S.notificationClaims = {};
  if (!Number.isInteger(S.catalogFenceEpoch)) S.catalogFenceEpoch = 0;
  if (!('catalogCommitted' in S)) S.catalogCommitted = null;
  if (!Number.isInteger(S.catalogCommittedEpoch)) S.catalogCommittedEpoch = 0;

  /* ── سياج الكتالوج (fencing) ──
     كل كتابة بروتوكول كتالوج بتحمل fence {saveId, epoch}:
     لازم تطابق pending الحالي في catalog_meta (فحص+كتابة في
     جسم متزامن واحد = ذري هنا) ولازم catalogEpoch المستند
     الهدف <= epoch الحائز. الـ epoch رتيب الزيادة (claim وكل
     takeover بيزيده) وكل مستندات الإسقاط الحي بتتختم بيه عند
     اكتمال الـ materialization أو استرجاع ما قبل الـ flip،
     فحائز قديم (zombie) بعد فقدان الملكية كل كتاباته مسيّجة.
     الكتابات المباشرة من غير fence للبذرة/الإعداد/الاختبارات
     بس — مسار المجال دايمًا بيمرر fence. */
  function fencedError() {
    const e = new Error('catalog write fenced: stale save ownership/epoch');
    e.code = 'catalog-fenced';
    return e;
  }
  function checkFence(fence) {
    if (!fence) return;
    const p = S.catalogPending;
    if (!p || p.saveId !== fence.saveId || p.epoch !== fence.epoch) throw fencedError();
  }
  function epochOf(doc) {
    return doc && Number.isInteger(doc.catalogEpoch) ? doc.catalogEpoch : 0;
  }
  function checkDocEpoch(doc, fence) {
    if (fence && doc && epochOf(doc) > fence.epoch) throw fencedError();
  }

  function checkVersion(expected) {
    if (!Number.isInteger(expected) || expected < 0) {
      throw new TypeError('expected version must be a non-negative integer');
    }
  }

  return {
    kind: 'memory',
    _state: S, // للاختبارات فقط

    /* ── الكتالوج ── */
    async listProductDocs() {
      return clone(S.products.slice().sort((a, b) =>
        ((a.sortOrder || 0) - (b.sortOrder || 0)) || String(a.slug).localeCompare(String(b.slug))));
    },
    async listVariantDocs(productIds) {
      const ids = productIds ? new Set(productIds.map(String)) : null;
      return clone(S.variants.filter((v) => !ids || ids.has(String(v.productId))));
    },
    async upsertProductDoc(doc, fence) {
      checkFence(fence);
      const i = S.products.findIndex((p) => p.slug === doc.slug);
      const existing = i === -1 ? null : S.products[i];
      checkDocEpoch(existing, fence);
      const stored = clone(doc);
      if (existing) stored._id = existing._id;
      else if (!stored._id) stored._id = newId();
      if (fence) {
        stored.catalogEpoch = fence.epoch;
        stored.catalogDeleted = false;
      } else {
        if (stored.catalogEpoch === undefined) {
          stored.catalogEpoch = existing ? epochOf(existing) : 0;
        }
        if (stored.catalogDeleted === undefined) {
          stored.catalogDeleted = existing ? existing.catalogDeleted === true : false;
        }
      }
      if (i === -1) S.products.push(stored);
      else S.products[i] = stored;
      return clone(stored);
    },
    /* حذف فيزيائي: بذرة/إعداد/اختبارات بس. بروتوكول الكتالوج
       بيستخدم tombstoneProductDoc عشان علامات المخزون/الحركات
       وحلّ طلبات قديمة بالـ variantId يفضلوا عايشين. */
    async deleteProductDoc(slug) {
      const i = S.products.findIndex((p) => p.slug === slug);
      if (i === -1) return { deleted: 0 };
      const id = String(S.products[i]._id);
      S.products.splice(i, 1);
      S.variants = S.variants.filter((v) => String(v.productId) !== id);
      return { deleted: 1 };
    },
    /* tombstone مسيّج بالـ epoch: catalogDeleted/active/catalogEpoch
       بس؛ باقي الحقول والمخزون والعلامات زي ما هي. */
    async tombstoneProductDoc(slug, fence) {
      checkFence(fence);
      const doc = S.products.find((p) => p.slug === slug);
      if (!doc) return { ok: true, changed: false, missing: true };
      checkDocEpoch(doc, fence);
      const changed = doc.catalogDeleted !== true;
      doc.catalogDeleted = true;
      doc.active = false;
      if (fence) doc.catalogEpoch = fence.epoch;
      doc.updatedAt = new Date();
      return { ok: true, changed, doc: clone(doc) };
    },
    /* upsert variant. مع fence: صفات الكتالوج بس بتتكتب وثلاثية
       المخزون الحية محفوظة، إلا لو stockAdjustment {mark, stock,
       needsStockCount, stockCountedAt} موجود: الثلاثية بتتطبق
       بالضبط مرة واحدة بشرط غياب العلامة، والعلامة+الثلاثية+
       catalogEpoch في نفس الجسم المتزامن. إعادة التطبيق (استرجاع
       materialization) no-op للثلاثية فخصومات الطلبات تنجو. */
    async upsertVariantDoc(doc, fence, stockAdjustment) {
      checkFence(fence);
      const i = S.variants.findIndex((v) =>
        String(v.productId) === String(doc.productId) &&
        v.colorId === doc.colorId && String(v.size) === String(doc.size));
      const existing = i === -1 ? null : S.variants[i];
      checkDocEpoch(existing, fence);
      if (doc.sku) {
        const clash = S.variants.find((v, j) =>
          j !== i && v.sku && v.sku === doc.sku && v.catalogDeleted !== true);
        if (clash) throw dupError('variants.sku');
      }
      const stored = clone(doc);
      if (existing) stored._id = existing._id;
      else if (!stored._id) stored._id = newId();
      /* علامات دفتر الحركات وتسويات مخزون الكتالوج مش جزء من
         حمولة الحفظ: الاستبدال لازم يحافظ عليها وإلا حركة أو
         تسوية قديمة تتحرك تاني. */
      const marks = new Set(existing && Array.isArray(existing.movementMarks)
        ? existing.movementMarks : []);
      for (const m of (Array.isArray(doc.movementMarks) ? doc.movementMarks : [])) marks.add(m);
      if (marks.size) stored.movementMarks = [...marks];
      else delete stored.movementMarks;
      const adjMarks = new Set(existing && Array.isArray(existing.stockAdjustmentMarks)
        ? existing.stockAdjustmentMarks : []);
      for (const m of (Array.isArray(doc.stockAdjustmentMarks) ? doc.stockAdjustmentMarks : [])) adjMarks.add(m);

      if (fence) {
        stored.catalogEpoch = fence.epoch;
        stored.catalogDeleted = false;
        if (stockAdjustment) {
          if (!adjMarks.has(stockAdjustment.mark)) {
            stored.stock = stockAdjustment.stock === undefined ? null : stockAdjustment.stock;
            stored.needsStockCount = typeof stockAdjustment.needsStockCount === 'boolean'
              ? stockAdjustment.needsStockCount : stored.stock === null;
            stored.stockCountedAt = stockAdjustment.stockCountedAt
              ? new Date(stockAdjustment.stockCountedAt) : null;
            adjMarks.add(stockAdjustment.mark);
          } else if (existing) {
            stored.stock = existing.stock === undefined ? null : existing.stock;
            stored.needsStockCount = typeof existing.needsStockCount === 'boolean'
              ? existing.needsStockCount : existing.stock === null;
            stored.stockCountedAt = existing.stockCountedAt
              ? new Date(existing.stockCountedAt) : null;
          }
        } else if (existing) {
          /* صفات كتالوج بس: ثلاثية المخزون الحية لا تُلمس */
          stored.stock = existing.stock === undefined ? null : existing.stock;
          stored.needsStockCount = typeof existing.needsStockCount === 'boolean'
            ? existing.needsStockCount : existing.stock === null;
          stored.stockCountedAt = existing.stockCountedAt
            ? new Date(existing.stockCountedAt) : null;
        }
      } else {
        if (stored.catalogEpoch === undefined) {
          stored.catalogEpoch = existing ? epochOf(existing) : 0;
        }
        if (stored.catalogDeleted === undefined) {
          stored.catalogDeleted = existing ? existing.catalogDeleted === true : false;
        }
      }
      if (adjMarks.size) stored.stockAdjustmentMarks = [...adjMarks];
      else delete stored.stockAdjustmentMarks;
      if (i === -1) S.variants.push(stored);
      else S.variants[i] = stored;
      return clone(stored);
    },
    /* حذف فيزيائي: بذرة/إعداد/اختبارات بس (انظر deleteProductDoc) */
    async deleteVariantDocs(productId, keepKeys) {
      const keep = new Set(keepKeys || []);
      const before = S.variants.length;
      S.variants = S.variants.filter((v) =>
        String(v.productId) !== String(productId) || keep.has(variantKey(v.colorId, v.size)));
      return { deleted: before - S.variants.length };
    },
    async tombstoneVariantDoc(variantId, fence) {
      checkFence(fence);
      const doc = S.variants.find((v) => String(v._id) === String(variantId));
      if (!doc) return { ok: true, changed: false, missing: true };
      checkDocEpoch(doc, fence);
      const changed = doc.catalogDeleted !== true;
      doc.catalogDeleted = true;
      doc.active = false;
      if (fence) doc.catalogEpoch = fence.epoch;
      doc.updatedAt = new Date();
      return { ok: true, changed, doc: clone(doc) };
    },
    /* ختم سياج جماعي عند استرجاع ما قبل الـ flip: رفع
       catalogEpoch كل مستندات الإسقاط الحي لـ epoch المسترجِع
       من غير لمس أي حقل كتالوج/مخزون، فالحائز القديم يبقى
       مسيّج على كل مستند قبل ما pending يتمسح. */
    async fenceCatalogDocs(fence) {
      checkFence(fence);
      let stamped = 0;
      for (const doc of S.products.concat(S.variants)) {
        if (epochOf(doc) < fence.epoch) {
          doc.catalogEpoch = fence.epoch;
          stamped++;
        }
      }
      return { stamped };
    },
    async findVariant(productSlug, colorId, size) {
      const v = S.variants.find((x) =>
        x.productSlug === productSlug && x.colorId === colorId &&
        String(x.size) === String(size) && x.catalogDeleted !== true);
      return v ? clone(v) : null;
    },
    async findVariantWithTombstone(productSlug, colorId, size) {
      const v = S.variants.find((x) =>
        x.productSlug === productSlug && x.colorId === colorId &&
        String(x.size) === String(size));
      return v ? clone(v) : null;
    },
    async findVariantById(variantId) {
      const v = S.variants.find((x) => String(x._id) === String(variantId));
      return v ? clone(v) : null;
    },
    async getCatalogVersion() { return S.catalogVersion; },
    /* توافق فقط ومهجور: الإصدار ما بيتحركش إلا عند flip
       بروتوكول الكتالوج مع لقطة committed في نفس المستند؛
       أي تقدم إصدار من غير لقطة يكسر ذرّية القراءة. */
    async casCatalogVersion(expected) {
      checkVersion(expected);
      return { ok: false, conflict: true, version: S.catalogVersion };
    },

    /* ── بروتوكول حفظ الكتالوج الذري (manifest في catalog_meta) ──
       اللقطة committed هي السلطة للقرّاء؛ pending.after مرحّلة
       (staged) ومفيش كتابة منتج/variant قبل الـ flip. الـ flip
       CAS واحد على مستند meta بيبدّل version+committed+
       committedEpoch وينقل pending لـ materializing. بعده
       الـ materialization بتكتب الإسقاط الحي كله كتابات
       مسيّجة بالـ epoch. كل بدائية جسمها متزامن = CAS ذرية.
       مواقع كتابة البروتوكول كلها: claim / patch / flip /
       clear / takeover (meta، مشروطة saveId+epoch وfenceEpoch
       رتيب) + upsert/tombstone منتج وvariant + تسوية مخزون
       (مدمجة في upsertVariantDoc) + fenceCatalogDocs عند
       استرجاع ما قبل الـ flip. */
    async getCatalogMeta() {
      return {
        version: S.catalogVersion,
        fenceEpoch: S.catalogFenceEpoch,
        committed: S.catalogCommitted ? clone(S.catalogCommitted) : null,
        committedEpoch: S.catalogCommittedEpoch,
        pending: S.catalogPending ? clone(S.catalogPending) : null
      };
    },
    /* CAS: version=المتوقع ولا pending وfenceEpoch=المرصود؛
       بيزيد fenceEpoch ذريًا وpending.epoch = القيمة الجديدة. */
    async claimCatalogSave(expectedVersion, observedFenceEpoch, pending) {
      checkVersion(expectedVersion);
      if (S.catalogPending || S.catalogVersion !== expectedVersion ||
          S.catalogFenceEpoch !== observedFenceEpoch) {
        return { ok: false, conflict: true, version: S.catalogVersion };
      }
      S.catalogFenceEpoch = observedFenceEpoch + 1;
      S.catalogPending = { ...clone(pending), epoch: S.catalogFenceEpoch };
      return { ok: true, version: S.catalogVersion, epoch: S.catalogFenceEpoch };
    },
    async patchCatalogPending(saveId, epoch, patch) {
      if (!S.catalogPending || S.catalogPending.saveId !== saveId ||
          S.catalogPending.epoch !== epoch) {
        return { ok: false, conflict: true };
      }
      for (const k of ['state', 'before', 'leaseExpiresAt']) {
        if (Object.prototype.hasOwnProperty.call(patch || {}, k)) {
          S.catalogPending[k] = clone(patch[k]);
        }
      }
      return { ok: true };
    },
    /* نقطة الالتزام الوحيدة: version+1 وcommitted=after و
       committedEpoch=epoch وpending→materializing في خطوة واحدة */
    async flipCatalogSave(saveId, epoch, baseVersion, committed, before, leaseExpiresAt) {
      checkVersion(baseVersion);
      if (!S.catalogPending || S.catalogPending.saveId !== saveId ||
          S.catalogPending.epoch !== epoch || S.catalogVersion !== baseVersion) {
        return { ok: false, conflict: true, version: S.catalogVersion };
      }
      S.catalogVersion = baseVersion + 1;
      S.catalogCommitted = clone(committed);
      S.catalogCommittedEpoch = epoch;
      S.catalogPending = {
        ...S.catalogPending,
        state: 'materializing',
        before: clone(before),
        leaseExpiresAt: clone(leaseExpiresAt)
      };
      return { ok: true, version: S.catalogVersion };
    },
    async clearCatalogPending(saveId, epoch) {
      if (!S.catalogPending || S.catalogPending.saveId !== saveId ||
          S.catalogPending.epoch !== epoch) {
        return { ok: false, conflict: true };
      }
      S.catalogPending = null;
      return { ok: true, version: S.catalogVersion };
    },
    /* takeover استرجاع: saveId القديم + مهلة منتهية + fenceEpoch
       المرصود؛ بيزيد fenceEpoch وpending الجديد epoch=الجديد،
       فالمالك القديم مسيّج من اللحظة دي في الـ meta. */
    async takeoverCatalogPending(expectedSaveId, observedFenceEpoch, newPending, now) {
      const at = now instanceof Date ? now : new Date(now);
      if (!S.catalogPending || S.catalogPending.saveId !== expectedSaveId ||
          S.catalogFenceEpoch !== observedFenceEpoch ||
          !(new Date(S.catalogPending.leaseExpiresAt).getTime() <= at.getTime())) {
        return { ok: false, conflict: true };
      }
      S.catalogFenceEpoch = observedFenceEpoch + 1;
      S.catalogPending = { ...clone(newPending), epoch: S.catalogFenceEpoch };
      return { ok: true, epoch: S.catalogFenceEpoch };
    },

    /* ── الإعدادات ── */
    async readSettingsState() {
      return { value: S.settings ? clone(S.settings) : null, version: S.settingsVersion };
    },
    async casSettings(value, expected) {
      checkVersion(expected);
      if (S.settingsVersion !== expected) return { ok: false, conflict: true, version: S.settingsVersion };
      S.settings = clone(value);
      S.settingsVersion = expected + 1;
      return { ok: true, version: S.settingsVersion };
    },
    async writeSettings(value) {
      S.settings = clone(value);
      S.settingsVersion += 1;
      return { ok: true, version: S.settingsVersion };
    },

    /* ── التصنيف ── */
    async listCategories() {
      return clone(S.categories.slice().sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)));
    },
    async upsertCategory(doc) {
      const i = S.categories.findIndex((c) => c.slug === doc.slug);
      const stored = clone(doc);
      if (i === -1) { if (!stored._id) stored._id = newId(); S.categories.push(stored); }
      else { stored._id = S.categories[i]._id; S.categories[i] = stored; }
      return clone(stored);
    },
    async deleteCategory(id) {
      const before = S.categories.length;
      S.categories = S.categories.filter((c) => String(c._id) !== String(id));
      return { deleted: before - S.categories.length };
    },
    async listClothingTypes() {
      return clone(S.clothingTypes.slice().sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)));
    },
    async upsertClothingType(doc) {
      const i = S.clothingTypes.findIndex((t) => t.slug === doc.slug);
      const stored = clone(doc);
      if (i === -1) { if (!stored._id) stored._id = newId(); S.clothingTypes.push(stored); }
      else { stored._id = S.clothingTypes[i]._id; S.clothingTypes[i] = stored; }
      return clone(stored);
    },
    async deleteClothingType(id) {
      const before = S.clothingTypes.length;
      S.clothingTypes = S.clothingTypes.filter((t) => String(t._id) !== String(id));
      return { deleted: before - S.clothingTypes.length };
    },
    async countProductsByType(typeId) {
      return S.products.filter((p) =>
        p.catalogDeleted !== true && String(p.typeId || '') === String(typeId)).length;
    },
    async countProductsByCategory(categoryId) {
      return S.products.filter((p) =>
        p.catalogDeleted !== true && String(p.categoryId || '') === String(categoryId)).length;
    },

    /* ── المخزون الشرطي ── */
    async deductStock(variantId, qty) {
      const v = S.variants.find((x) => String(x._id) === String(variantId));
      if (!v || v.stock === null || v.stock === undefined || !v.stockCountedAt) return { ok: false };
      if (!(v.stock >= qty)) return { ok: false };
      v.stock -= qty;
      v.version = (v.version || 0) + 1;
      v.updatedAt = new Date();
      return { ok: true, stock: v.stock };
    },
    async restockStock(variantId, qty) {
      const v = S.variants.find((x) => String(x._id) === String(variantId));
      if (!v || v.stock === null || v.stock === undefined) return { ok: false };
      v.stock += qty;
      v.version = (v.version || 0) + 1;
      v.updatedAt = new Date();
      return { ok: true, stock: v.stock };
    },

    /* ── دفتر حركات المخزون ──
       العلامة وتغيير المخزون بيحصلوا في نفس الجسم المتزامن
       (نظير تحديث المستند الواحد الذري في Mongo): إعادة تطبيق
       نفس الحركة no-op، والمسيّجة مستحيل تتحرك. */
    async insertMovement(doc) {
      const existing = S.movements.find((m) => m._id === doc._id);
      if (existing) return { created: false, doc: clone(existing) };
      S.movements.push(clone(doc));
      return { created: true, doc: clone(doc) };
    },
    async getMovement(id) {
      const m = S.movements.find((x) => x._id === id);
      return m ? clone(m) : null;
    },
    async listMovementsByOperation(operationId) {
      return clone(S.movements.filter((m) => m.operationId === operationId));
    },
    async listMovementsByOrder(orderId) {
      return clone(S.movements.filter((m) => m.orderId === orderId));
    },
    async listIncompleteMovements(now, limit) {
      const t = (now || new Date()).getTime();
      return clone(S.movements
        .filter((m) => (m.state === 'intended' || m.state === 'applied') &&
          m.leaseExpiresAt && new Date(m.leaseExpiresAt).getTime() <= t)
        .sort((a, b) => new Date(a.leaseExpiresAt) - new Date(b.leaseExpiresAt))
        .slice(0, limit || 100));
    },
    async listTerminalMovementsBefore(cutoff, limit) {
      const t = cutoff.getTime();
      return clone(S.movements
        .filter((m) => ['committed', 'aborted', 'reversed'].indexOf(m.state) !== -1 &&
          !m.prunedAt && new Date(m.updatedAt).getTime() <= t)
        .slice(0, limit || 100));
    },
    async transitionMovement(id, expectedStates, setFields, opts) {
      const m = S.movements.find((x) => x._id === id);
      if (!m) return { matched: 0, doc: null };
      if (expectedStates && expectedStates.indexOf(m.state) === -1) {
        return { matched: 0, doc: clone(m) };
      }
      if (opts && opts.onlyIfLeaseExpiredBefore) {
        if (!m.leaseExpiresAt ||
            new Date(m.leaseExpiresAt).getTime() > opts.onlyIfLeaseExpiredBefore.getTime()) {
          return { matched: 0, doc: clone(m) };
        }
      }
      if (opts && opts.ownerToken && m.ownerToken !== opts.ownerToken) {
        return { matched: 0, doc: clone(m) };
      }
      Object.assign(m, clone(setFields));
      return { matched: 1, doc: clone(m) };
    },
    async applyStockMovement(variantId, movementId, delta, opts) {
      const v = S.variants.find((x) => String(x._id) === String(variantId));
      if (!v) return { applied: false, reason: 'missing' };
      const marks = Array.isArray(v.movementMarks) ? v.movementMarks : [];
      if (marks.indexOf(movementId + ':a') !== -1) return { applied: false, reason: 'already' };
      if (marks.indexOf(movementId + ':f') !== -1) return { applied: false, reason: 'fenced' };
      if (v.stock === null || v.stock === undefined ||
          (opts && opts.requireCounted && !v.stockCountedAt)) {
        return { applied: false, reason: 'uncounted' };
      }
      if (delta < 0 && !(v.stock >= -delta)) return { applied: false, reason: 'insufficient' };
      v.stock += delta;
      v.movementMarks = marks.concat([movementId + ':a']);
      v.version = (v.version || 0) + 1;
      v.updatedAt = new Date();
      return { applied: true, stock: v.stock };
    },
    async fenceStockMovement(variantId, movementId) {
      const v = S.variants.find((x) => String(x._id) === String(variantId));
      if (!v) return { fenced: false, reason: 'missing' };
      const marks = Array.isArray(v.movementMarks) ? v.movementMarks : [];
      if (marks.indexOf(movementId + ':a') !== -1) return { fenced: false, reason: 'already' };
      if (marks.indexOf(movementId + ':f') !== -1) return { fenced: false, reason: 'fenced' };
      v.movementMarks = marks.concat([movementId + ':f']);
      v.version = (v.version || 0) + 1;
      v.updatedAt = new Date();
      return { fenced: true };
    },
    async pruneMovementMarks(variantId, movementIds) {
      const v = S.variants.find((x) => String(x._id) === String(variantId));
      if (!v || !Array.isArray(v.movementMarks)) return { modified: 0 };
      const drop = new Set();
      for (const id of movementIds || []) { drop.add(id + ':a'); drop.add(id + ':f'); }
      const before = v.movementMarks.length;
      v.movementMarks = v.movementMarks.filter((mk) => !drop.has(mk));
      return { modified: before - v.movementMarks.length > 0 ? 1 : 0 };
    },

    /* ── الطلبات ── */
    async nextOrderSeq(dayKey) {
      const k = 'orders-' + dayKey;
      S.counters[k] = (S.counters[k] || 0) + 1;
      return S.counters[k];
    },
    async findOrderById(orderId) {
      const o = S.orders.find((x) => x.orderId === orderId);
      return o ? clone(o) : null;
    },
    async findOrderByIdempotencyKey(key) {
      if (!key) return null;
      const o = S.orders.find((x) => x.idempotencyKey && x.idempotencyKey === key);
      return o ? clone(o) : null;
    },
    async insertOrderDoc(doc) {
      if (S.orders.some((o) => o.orderId === doc.orderId)) throw dupError('orders.orderId');
      if (doc.idempotencyKey && S.orders.some((o) => o.idempotencyKey === doc.idempotencyKey)) {
        throw dupError('orders.idempotencyKey');
      }
      S.orders.push(clone(doc));
      return clone(doc);
    },
    async updateOrderConditional(orderId, expectedVersion, setFields) {
      const o = S.orders.find((x) => x.orderId === orderId);
      if (!o) return { matched: 0, modified: 0 };
      const current = Number.isInteger(o.version) ? o.version : 0;
      if (current !== expectedVersion) return { matched: 0, modified: 0, conflict: true };
      Object.assign(o, clone(setFields));
      return { matched: 1, modified: 1 };
    },
    async recentOrders(limit) {
      return clone(S.orders.slice()
        .sort((a, b) => new Date(b.at) - new Date(a.at))
        .slice(0, limit || 100));
    },
    async allOrders(limit) {
      return clone(S.orders.slice()
        .sort((a, b) => new Date(b.at) - new Date(a.at))
        .slice(0, limit || 10000));
    },

    /* ── حماية الطلبات ──
       مطالبة بـ lease/token: الاستبدال بس بعد انتهاء lease
       (claimed) أو نافذة 20د من الإكمال (completed)، مهما كان
       حذف TTL وصل ولا لسه. إعادة مطالبة نفس operationId
       بتجدّد وتلفّ الـ token فالمالك القديم (zombie) يفقد
       حق الإكمال/الحذف/التجديد. */
    async claimDedupe(key, now, opts) {
      const at = now || new Date();
      const existing = S.dedupe[key];
      const token = (opts && opts.claimToken) || crypto.randomBytes(12).toString('hex');
      if (existing && existing.state === 'claimed' && opts && opts.operationId &&
          existing.operationId === opts.operationId &&
          (existing.claimToken === token || dedupeReplaceable(existing, at))) {
        S.dedupe[key] = {
          ...existing, ...dedupeDoc(key, at, opts, token),
          claimedAt: existing.claimedAt || at
        };
        return { claimed: true, token, resumed: true };
      }
      if (existing && !dedupeReplaceable(existing, at)) {
        return { claimed: false, existing: clone(existing) };
      }
      S.dedupe[key] = dedupeDoc(key, at, opts, token);
      return { claimed: true, token };
    },
    async renewDedupe(key, token, now, leaseMs) {
      const at = now || new Date();
      const cur = S.dedupe[key];
      if (!cur || cur.state !== 'claimed' || cur.claimToken !== token) return { ok: false };
      cur.heartbeatAt = at;
      cur.createdAt = at; // مرساة TTL
      cur.leaseExpiresAt = new Date(at.getTime() + (leaseMs || DEDUPE_LEASE_MS));
      cur.expiresAt = new Date(at.getTime() + DEDUPE_WINDOW_MS);
      return { ok: true };
    },
    async completeDedupe(key, token, orderId, now) {
      /* توافق: completeDedupe(key, orderId) القديمة */
      if (typeof token === 'string' && orderId === undefined) {
        orderId = token; token = null;
      }
      const at = now || new Date();
      const cur = S.dedupe[key];
      if (!cur) return { ok: false };
      if (token && cur.claimToken !== token) return { ok: false };
      cur.state = 'completed';
      cur.orderId = orderId;
      cur.completedAt = at;
      cur.createdAt = at; // نافذة 20د من الإكمال، ومرساة TTL
      cur.leaseExpiresAt = null;
      cur.expiresAt = new Date(at.getTime() + DEDUPE_WINDOW_MS);
      return { ok: true };
    },
    async deleteDedupe(key, token) {
      const cur = S.dedupe[key];
      if (!cur) return { deleted: 0 };
      if (token && cur.claimToken !== token) return { deleted: 0 };
      delete S.dedupe[key];
      return { deleted: 1 };
    },
    async getDedupe(key) {
      return S.dedupe[key] ? clone(S.dedupe[key]) : null;
    },
    async listExpiredDedupeClaims(now, limit) {
      const at = now || new Date();
      return clone(Object.values(S.dedupe)
        .filter((d) => d.state === 'claimed' && dedupeReplaceable(d, at))
        .slice(0, limit || 100));
    },
    /* للاختبارات فقط: محاكاة حذف TTL في Mongo (createdAt+20د).
       القرارات لازم تفضل صح سواء اتنفذت المحاكاة دي أو لأ. */
    async _expireDedupe(now) {
      const t = (now || new Date()).getTime();
      let deleted = 0;
      for (const key of Object.keys(S.dedupe)) {
        if (new Date(S.dedupe[key].createdAt).getTime() + DEDUPE_WINDOW_MS <= t) {
          delete S.dedupe[key];
          deleted++;
        }
      }
      return { deleted };
    },
    /* نافذة متدحرجة: مستند واحد لكل رقم فيه طوابع الحجوزات.
       جسم الدالة متزامن (مفيش await بين الفحص والإضافة) فالحجز
       ذري داخل العملية. الحد شامل: at >= now-windowMs بيتحسب،
       زي $gte في العدّ القديم من الطلبات. */
    async tryReserveRateSlot(phone, cap, windowMs, now, token) {
      const at = now instanceof Date ? now : new Date(now);
      const cutoff = at.getTime() - windowMs;
      const id = 'rate:' + phone;
      const cur = S.counters[id];
      const attempts = (cur && Array.isArray(cur.attempts) ? cur.attempts : [])
        .filter((a) => a && new Date(a.at).getTime() >= cutoff);
      if (attempts.length >= cap) {
        S.counters[id] = { seq: attempts.length, attempts, phone,
          expiresAt: attempts.length
            ? new Date(Math.max(...attempts.map((a) => new Date(a.at).getTime())) + windowMs + 120000)
            : null };
        return { ok: false, count: attempts.length };
      }
      attempts.push({ id: token, at });
      S.counters[id] = { seq: attempts.length, attempts, phone,
        expiresAt: new Date(Math.max(...attempts.map((a) => new Date(a.at).getTime())) + windowMs + 120000) };
      return { ok: true, count: attempts.length };
    },
    async releaseRateSlot(phone, token) {
      const id = 'rate:' + phone;
      const cur = S.counters[id];
      if (!cur || !Array.isArray(cur.attempts)) return { released: 0 };
      const before = cur.attempts.length;
      cur.attempts = cur.attempts.filter((a) => a && a.id !== token);
      cur.seq = cur.attempts.length;
      if (!cur.attempts.length) delete S.counters[id];
      return { released: before - cur.attempts.length };
    },

    /* ── العملاء / الوسائط / التدقيق ── */
    async getCustomer(phone) {
      return S.customers[phone] ? clone(S.customers[phone]) : null;
    },
    /* upsert عميل ذري: جسم متزامن بلا await بين القراءة
       والتعديل، بنفس دلالات خط أنابيب MongoDB في mongo.js —
       ordersCount بيزيد بواحد، firstOrderAt/createdAt من أول
       مرة بس، name/phones/lastOrderAt/updatedAt آخر مرة،
       والعنوان المكرر (محافظة+عنوان) بيتبدل في مكانه. */
    async applyCustomerOrder(input) {
      const at = input.at instanceof Date ? input.at : new Date(input.at);
      const existing = S.customers[input.phone] || null;
      /* عدّ exactly-once لكل طلب: توأم/zombie بنفس orderId لا يعدّ تاني */
      if (input.orderId && existing && Array.isArray(existing.countedOrderIds) &&
          existing.countedOrderIds.indexOf(input.orderId) !== -1) {
        return clone(existing);
      }
      const addresses = existing && Array.isArray(existing.addresses)
        ? existing.addresses.slice() : [];
      const addr = { governorate: input.governorate, address: input.address, lastUsedAt: at };
      const idx = addresses.findIndex((a) =>
        a && a.governorate === addr.governorate && a.address === addr.address);
      if (idx >= 0) addresses[idx] = addr; else addresses.push(addr);
      const doc = {
        _id: input.phone,
        name: input.name,
        phones: [input.phone],
        addresses,
        firstOrderAt: existing && existing.firstOrderAt ? existing.firstOrderAt : at,
        lastOrderAt: at,
        ordersCount: (existing && typeof existing.ordersCount === 'number' &&
          Number.isFinite(existing.ordersCount) ? existing.ordersCount : 0) + 1,
        countedOrderIds: input.orderId
          ? ((existing && Array.isArray(existing.countedOrderIds)
            ? existing.countedOrderIds : []).concat([input.orderId]).slice(-1000))
          : (existing && Array.isArray(existing.countedOrderIds)
            ? existing.countedOrderIds.slice() : []),
        createdAt: existing && existing.createdAt ? existing.createdAt : at,
        updatedAt: at
      };
      S.customers[input.phone] = clone(doc);
      return clone(doc);
    },
    async insertMedia(doc) {
      const existing = S.media.find((m) => m.sha256 === doc.sha256);
      if (existing) return { doc: clone(existing), created: false };
      const stored = clone(doc);
      if (!stored._id) stored._id = newId();
      S.media.push(stored);
      return { doc: clone(stored), created: true };
    },
    async findMediaById(id) {
      const m = S.media.find((x) => String(x._id) === String(id));
      return m ? clone(m) : null;
    },
    async findMediaBySha(sha256) {
      const m = S.media.find((x) => x.sha256 === sha256);
      return m ? clone(m) : null;
    },
    async insertAudit(entry) {
      const stored = clone(entry);
      if (!stored._id) stored._id = newId();
      S.audit.push(stored);
      return clone(stored);
    },
    async upsertPushSubscription(doc) {
      const i = S.pushSubscriptions.findIndex((x) => x.endpoint === doc.endpoint);
      if (i >= 0) { S.pushSubscriptions[i] = { ...S.pushSubscriptions[i], ...clone(doc), createdAt: S.pushSubscriptions[i].createdAt }; }
      else S.pushSubscriptions.push(clone(doc));
      return { ok: true };
    },
    async listPushSubscriptions() { return clone(S.pushSubscriptions); },
    async deletePushSubscription(endpoint) {
      const b = S.pushSubscriptions.length;
      S.pushSubscriptions = S.pushSubscriptions.filter((x) => x.endpoint !== endpoint);
      return { deleted: b - S.pushSubscriptions.length };
    },
    async claimNotification(key) {
      if (S.notificationClaims[key]) return false;
      S.notificationClaims[key] = new Date();
      return true;
    },
    async listAudit(limit) {
      return clone(S.audit.slice()
        .sort((a, b) => new Date(b.at) - new Date(a.at))
        .slice(0, limit || 100));
    }
  };
}

module.exports = { create, newId };

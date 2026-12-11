'use strict';
/* =========================================================
   backend/data/mongo.js — محوّل MongoDB لطبقة البيانات الجديدة
   نفس بدائيات memory.js بالظبط (انظر interface.js).

   تحذير صريح: هذا المسار لم يُختبر ضد MongoDB/Atlas حقيقي في
   هذه المهمة (NOT TESTED) — لا الـ validators، ولا الفهرس
   الفريد الجزئي على SKU، ولا TTL، ولا التحديثات الشرطية، ولا
   تخزين Binary. الاختبارات على محوّل الذاكرة فقط.

   مفيش إنشاء فهارس/مجموعات وقت التشغيل: الإعداد مسؤولية
   scripts/setup-db.js وحده. القراءات لا تكتب أبدًا.
   ========================================================= */
const crypto = require('crypto');
const { assertAllowedDbName } = require('./schema');
const { variantKey } = require('./mapping');
const { DEDUPE_WINDOW_MS, DEDUPE_LEASE_MS } = require('./interface');

/* نفس قاعدة الاستبدال في memory.js: claimed بعد انتهاء lease،
   completed بعد 20د من الإكمال؛ حذف TTL مش هو القرار. */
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

/* زيادة عدّاد الطلبات اليومي مع إعادة محاولة عند تعارض إنشاء
   مستند العدّاد لأول مرة (11000): المحاولة الفاشلة لم تُطبّق
   الزيادة، فإعادة المحاولة لا تُضاعف العدّ أبدًا. */
async function incCounterWithRetry(counters, dayKey) {
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await counters.findOneAndUpdate(
        { _id: 'orders-' + dayKey },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after' }
      );
      return (r && r.seq) || 1;
    } catch (e) {
      if (!(e && e.code === 11000)) throw e;
      lastErr = e;
    }
  }
  throw lastErr;
}

async function create(uri, dbName) {
  assertAllowedDbName(dbName);
  const { MongoClient, ObjectId, Binary } = require('mongodb');

  if (!global.__rlMongoClient) {
    const client = new MongoClient(uri, {
      maxPoolSize: 3,
      serverSelectionTimeoutMS: 6000
    });
    await client.connect();
    global.__rlMongoClient = client;
  }
  const db = global.__rlMongoClient.db(dbName);
  const col = (name) => db.collection(name);

  const oid = (v) => {
    if (!v) return null;
    if (v instanceof ObjectId) return v;
    try { return new ObjectId(String(v)); } catch (e) { return null; }
  };

  function checkVersion(expected) {
    if (!Number.isInteger(expected) || expected < 0) {
      throw new TypeError('expected version must be a non-negative integer');
    }
  }

  /* كتابة مستند وحيد مشروطة بالإصدار (catalog_meta / settings):
     تحديث ذري واحد شرطه الإصدار المتوقع؛ الإصدار 0 يغطي غياب
     المستند (إدخال بإصدار 1، وسباق إدخال متزامن = تعارض). */
  async function casSingleton(collection, id, expectedVersion, setFields) {
    checkVersion(expectedVersion);
    if (expectedVersion > 0) {
      const r = await collection.updateOne(
        { _id: id, version: expectedVersion },
        { $set: setFields, $inc: { version: 1 } }
      );
      return r.matchedCount
        ? { ok: true, version: expectedVersion + 1 }
        : { ok: false, conflict: true };
    }
    const r = await collection.updateOne(
      { _id: id, $or: [{ version: { $exists: false } }, { version: 0 }, { version: null }] },
      { $set: setFields, $inc: { version: 1 } }
    );
    if (r.matchedCount) return { ok: true, version: 1 };
    try {
      await collection.insertOne({ _id: id, ...setFields, version: 1 });
      return { ok: true, version: 1 };
    } catch (e) {
      if (e && e.code === 11000) return { ok: false, conflict: true };
      throw e;
    }
  }

  function productDocForStore(doc) {
    const out = { ...doc };
    delete out._id;
    delete out.createdAt; // $setOnInsert بس — وجوده في الاتنين تعارض عند MongoDB
    out.categoryId = oid(doc.categoryId);
    out.typeId = oid(doc.typeId);
    out.images = (doc.images || []).map((img) => ({
      mediaId: oid(img.mediaId),
      externalUrl: img.externalUrl || null,
      alt: img.alt || '',
      sort: img.sort || 0
    }));
    return out;
  }

  function variantDocForStore(doc) {
    const out = { ...doc };
    delete out._id;
    delete out.createdAt;
    /* علامات دفتر الحركات لا تُكتب من حفظ الكتالوج أبدًا:
       $set من غيرها بيحافظ عليها، ووجودها في الحمولة كان
       ممكن يمسح علامة فيعيد حركة قديمة. */
    delete out.movementMarks;
    delete out.stockAdjustmentMarks;
    out.productId = oid(doc.productId);
    out.stockCountedAt = doc.stockCountedAt ? new Date(doc.stockCountedAt) : null;
    return out;
  }

  /* ── سياج الكتالوج (fencing) — NOT TESTED على Mongo حقيقي ──
     كل كتابة بروتوكول بتحمل fence {saveId, epoch}: بنتحقق من
     pending الحالي في catalog_meta وبعدين الكتابة نفسها مشروطة
     في فلترها بـ catalogEpoch المستند الهدف <= epoch (أو غايب).
     الفحص والكتابة عمليتين منفصلتين هنا (مفيش معاملات متعددة
     المستندات) ففيه نافذة سباق ضيقة موثقة: takeover بين الفحص
     والكتابة — لكن ختم الـ epoch على كل المستندات عند اكتمال
     materialization/استرجاع بيخلي كتابة الحائز القديم بعد
     اكتمال الاسترجاع مسيّجة بشرط الفلتر نفسه، وتسوية المخزون
     بالعلامة الحتمية exactly-once حتى لو وصلت متأخرة. */
  function fencedError() {
    const e = new Error('catalog write fenced: stale save ownership/epoch');
    e.code = 'catalog-fenced';
    return e;
  }
  async function checkFence(fence) {
    if (!fence) return;
    const doc = await col('catalog_meta').findOne(
      { _id: 'catalog' }, { projection: { pending: 1 } });
    const p = doc && doc.pending;
    if (!p || p.saveId !== fence.saveId || p.epoch !== fence.epoch) throw fencedError();
  }
  function epochGuard(epoch) {
    return {
      $or: [
        { catalogEpoch: { $exists: false } },
        { catalogEpoch: null },
        { catalogEpoch: { $lte: epoch } }
      ]
    };
  }
  function fenceEpochCondition(observed) {
    return observed > 0
      ? { fenceEpoch: observed }
      : { $or: [{ fenceEpoch: { $exists: false } }, { fenceEpoch: null }, { fenceEpoch: 0 }] };
  }
  const NO_PENDING = { $or: [{ pending: null }, { pending: { $exists: false } }] };

  return {
    kind: 'mongodb',
    _db: db,

    /* ── الكتالوج ── */
    async listProductDocs() {
      return col('products').find({}).sort({ sortOrder: 1, slug: 1 }).toArray();
    },
    async listVariantDocs(productIds) {
      const filter = productIds && productIds.length
        ? { productId: { $in: productIds.map(oid).filter(Boolean) } }
        : {};
      return col('variants').find(filter).toArray();
    },
    async upsertProductDoc(doc, fence) {
      await checkFence(fence);
      const fields = productDocForStore(doc);
      if (!fence) {
        const setOnInsert = { createdAt: doc.createdAt || new Date() };
        if (fields.catalogEpoch === undefined) setOnInsert.catalogEpoch = 0;
        if (fields.catalogDeleted === undefined) setOnInsert.catalogDeleted = false;
        return col('products').findOneAndUpdate(
          { slug: doc.slug },
          { $set: fields, $setOnInsert: setOnInsert },
          { upsert: true, returnDocument: 'after' }
        );
      }
      fields.catalogEpoch = fence.epoch;
      fields.catalogDeleted = false;
      const updated = await col('products').findOneAndUpdate(
        { slug: doc.slug, ...epochGuard(fence.epoch) },
        { $set: fields },
        { returnDocument: 'after' }
      );
      if (updated) return updated;
      try {
        const insert = { ...fields, createdAt: doc.createdAt || new Date() };
        const r = await col('products').insertOne(insert);
        return { ...insert, _id: r.insertedId };
      } catch (e) {
        if (!(e && e.code === 11000)) throw e;
        /* سباق إدخال أو مستند مسيّج: إعادة محاولة مشروطة واحدة */
        const retry = await col('products').findOneAndUpdate(
          { slug: doc.slug, ...epochGuard(fence.epoch) },
          { $set: fields },
          { returnDocument: 'after' }
        );
        if (retry) return retry;
        throw fencedError();
      }
    },
    /* حذف فيزيائي: بذرة/إعداد/اختبارات بس؛ البروتوكول tombstone */
    async deleteProductDoc(slug) {
      const doc = await col('products').findOne({ slug }, { projection: { _id: 1 } });
      if (!doc) return { deleted: 0 };
      await col('variants').deleteMany({ productId: doc._id });
      const r = await col('products').deleteOne({ _id: doc._id });
      return { deleted: r.deletedCount || 0 };
    },
    async tombstoneProductDoc(slug, fence) {
      await checkFence(fence);
      const set = { catalogDeleted: true, active: false, updatedAt: new Date() };
      if (fence) set.catalogEpoch = fence.epoch;
      const filter = fence ? { slug, ...epochGuard(fence.epoch) } : { slug };
      const doc = await col('products').findOneAndUpdate(
        filter, { $set: set }, { returnDocument: 'after' });
      if (doc) return { ok: true, changed: true, doc };
      const existing = await col('products').findOne({ slug });
      if (!existing) return { ok: true, changed: false, missing: true };
      throw fencedError();
    },
    /* مع fence: صفات كتالوج بس وثلاثية المخزون محفوظة، إلا
       stockAdjustment بعلامة حتمية: محاولة أولى بشرط غياب
       العلامة بتطبق الثلاثية+العلامة+catalogEpoch ذريًا،
       ولو العلامة موجودة محاولة الصفات بس بتنجح والثلاثية
       الحية (خصومات طلبات) تنجو. كل فلتر فيه حارس الـ epoch. */
    async upsertVariantDoc(doc, fence, stockAdjustment) {
      await checkFence(fence);
      const fields = variantDocForStore(doc);
      const identity = { productId: fields.productId, colorId: doc.colorId, size: doc.size };
      if (!fence) {
        const setOnInsert = { createdAt: doc.createdAt || new Date() };
        if (fields.catalogEpoch === undefined) setOnInsert.catalogEpoch = 0;
        if (fields.catalogDeleted === undefined) setOnInsert.catalogDeleted = false;
        return col('variants').findOneAndUpdate(
          identity,
          { $set: fields, $setOnInsert: setOnInsert },
          { upsert: true, returnDocument: 'after' }
        );
      }
      fields.catalogEpoch = fence.epoch;
      fields.catalogDeleted = false;
      const trio = {
        stock: doc.stock === undefined ? null : doc.stock,
        needsStockCount: typeof doc.needsStockCount === 'boolean'
          ? doc.needsStockCount : doc.stock === null,
        stockCountedAt: doc.stockCountedAt ? new Date(doc.stockCountedAt) : null
      };
      const attrFields = { ...fields };
      delete attrFields.stock;
      delete attrFields.needsStockCount;
      delete attrFields.stockCountedAt;

      if (stockAdjustment) {
        const adjTrio = {
          stock: stockAdjustment.stock === undefined ? null : stockAdjustment.stock,
          needsStockCount: typeof stockAdjustment.needsStockCount === 'boolean'
            ? stockAdjustment.needsStockCount : stockAdjustment.stock === null,
          stockCountedAt: stockAdjustment.stockCountedAt
            ? new Date(stockAdjustment.stockCountedAt) : null
        };
        const applied = await col('variants').findOneAndUpdate(
          {
            ...identity,
            $and: [epochGuard(fence.epoch),
              { stockAdjustmentMarks: { $nin: [stockAdjustment.mark] } }]
          },
          {
            $set: { ...attrFields, ...adjTrio },
            $addToSet: { stockAdjustmentMarks: stockAdjustment.mark }
          },
          { returnDocument: 'after' }
        );
        if (applied) return applied;
        /* علامة موجودة (تسوية اتطبقت قبل كده): صفات بس */
        const attrsOnly = await col('variants').findOneAndUpdate(
          { ...identity, ...epochGuard(fence.epoch) },
          { $set: attrFields },
          { returnDocument: 'after' }
        );
        if (attrsOnly) return attrsOnly;
        try {
          const insert = {
            ...attrFields, ...adjTrio,
            stockAdjustmentMarks: [stockAdjustment.mark],
            createdAt: doc.createdAt || new Date()
          };
          const r = await col('variants').insertOne(insert);
          return { ...insert, _id: r.insertedId };
        } catch (e) {
          if (!(e && e.code === 11000)) throw e;
          const retry = await col('variants').findOneAndUpdate(
            { ...identity, ...epochGuard(fence.epoch) },
            { $set: attrFields },
            { returnDocument: 'after' }
          );
          if (retry) return retry;
          throw fencedError();
        }
      }

      const updated = await col('variants').findOneAndUpdate(
        { ...identity, ...epochGuard(fence.epoch) },
        { $set: attrFields },
        { returnDocument: 'after' }
      );
      if (updated) return updated;
      try {
        const insert = { ...attrFields, ...trio, createdAt: doc.createdAt || new Date() };
        const r = await col('variants').insertOne(insert);
        return { ...insert, _id: r.insertedId };
      } catch (e) {
        if (!(e && e.code === 11000)) throw e;
        const retry = await col('variants').findOneAndUpdate(
          { ...identity, ...epochGuard(fence.epoch) },
          { $set: attrFields },
          { returnDocument: 'after' }
        );
        if (retry) return retry;
        throw fencedError();
      }
    },
    /* حذف فيزيائي: بذرة/إعداد/اختبارات بس */
    async deleteVariantDocs(productId, keepKeys) {
      const keep = new Set(keepKeys || []);
      const existing = await col('variants')
        .find({ productId: oid(productId) }, { projection: { colorId: 1, size: 1 } })
        .toArray();
      const doomed = existing
        .filter((v) => !keep.has(variantKey(v.colorId, v.size)))
        .map((v) => v._id);
      if (!doomed.length) return { deleted: 0 };
      const r = await col('variants').deleteMany({ _id: { $in: doomed } });
      return { deleted: r.deletedCount || 0 };
    },
    async tombstoneVariantDoc(variantId, fence) {
      await checkFence(fence);
      const set = { catalogDeleted: true, active: false, updatedAt: new Date() };
      if (fence) set.catalogEpoch = fence.epoch;
      const filter = fence
        ? { _id: oid(variantId), ...epochGuard(fence.epoch) }
        : { _id: oid(variantId) };
      const doc = await col('variants').findOneAndUpdate(
        filter, { $set: set }, { returnDocument: 'after' });
      if (doc) return { ok: true, changed: true, doc };
      const existing = await col('variants').findOne({ _id: oid(variantId) });
      if (!existing) return { ok: true, changed: false, missing: true };
      throw fencedError();
    },
    /* ختم سياج جماعي عند استرجاع ما قبل الـ flip (updateMany
       مشروط بالـ epoch لكل مستند؛ NOT TESTED على Mongo حقيقي) */
    async fenceCatalogDocs(fence) {
      await checkFence(fence);
      const filter = {
        $or: [
          { catalogEpoch: { $exists: false } },
          { catalogEpoch: null },
          { catalogEpoch: { $lt: fence.epoch } }
        ]
      };
      const set = { $set: { catalogEpoch: fence.epoch } };
      const a = await col('products').updateMany(filter, set);
      const b = await col('variants').updateMany(filter, set);
      return { stamped: (a.modifiedCount || 0) + (b.modifiedCount || 0) };
    },
    async findVariant(productSlug, colorId, size) {
      return col('variants').findOne(
        { productSlug, colorId, size, catalogDeleted: { $ne: true } });
    },
    async findVariantWithTombstone(productSlug, colorId, size) {
      return col('variants').findOne({ productSlug, colorId, size });
    },
    async findVariantById(variantId) {
      return col('variants').findOne({ _id: oid(variantId) });
    },
    async getCatalogVersion() {
      const doc = await col('catalog_meta').findOne({ _id: 'catalog' });
      return doc && Number.isInteger(doc.version) ? doc.version : 0;
    },
    /* توافق فقط ومهجور: الإصدار ما بيتحركش إلا عند flip
       بروتوكول الكتالوج مع لقطة committed في نفس المستند. */
    async casCatalogVersion(expected) {
      checkVersion(expected);
      const doc = await col('catalog_meta').findOne({ _id: 'catalog' });
      return {
        ok: false, conflict: true,
        version: doc && Number.isInteger(doc.version) ? doc.version : 0
      };
    },

    /* ── بروتوكول حفظ الكتالوج الذري (manifest في catalog_meta) ──
       اللقطة committed سلطة القرّاء؛ pending.after مرحّلة ومفيش
       كتابة منتج/variant قبل الـ flip. كل بدائية updateOne واحدة
       مشروطة (saveId+epoch، وfenceEpoch رتيب بزيادة مشروطة
       بالقيمة المرصودة) = CAS ذرية على مستند وحيد. مواقع كتابة
       البروتوكول: claim/patch/flip/clear/takeover هنا +
       upsert/tombstone/تسوية مخزون/fenceCatalogDocs فوق.
       NOT TESTED على Mongo حقيقي. */
    async getCatalogMeta() {
      const doc = await col('catalog_meta').findOne({ _id: 'catalog' });
      return {
        version: doc && Number.isInteger(doc.version) ? doc.version : 0,
        fenceEpoch: doc && Number.isInteger(doc.fenceEpoch) ? doc.fenceEpoch : 0,
        committed: doc && Array.isArray(doc.committed) ? doc.committed : null,
        committedEpoch: doc && Number.isInteger(doc.committedEpoch) ? doc.committedEpoch : 0,
        pending: doc && doc.pending && typeof doc.pending === 'object' ? doc.pending : null
      };
    },
    async claimCatalogSave(expectedVersion, observedFenceEpoch, pending) {
      checkVersion(expectedVersion);
      const epoch = observedFenceEpoch + 1;
      const staged = { ...pending, epoch };
      const meta = col('catalog_meta');
      const versionCond = expectedVersion > 0
        ? { version: expectedVersion }
        : { $or: [{ version: { $exists: false } }, { version: 0 }, { version: null }] };
      const r = await meta.updateOne(
        {
          _id: 'catalog',
          $and: [versionCond, NO_PENDING, fenceEpochCondition(observedFenceEpoch)]
        },
        { $set: { pending: staged, fenceEpoch: epoch, updatedAt: new Date() } }
      );
      if (r.matchedCount) return { ok: true, version: expectedVersion, epoch };
      if (expectedVersion === 0) {
        try {
          await meta.insertOne({
            _id: 'catalog', version: 0, fenceEpoch: epoch,
            committed: null, committedEpoch: 0,
            pending: staged, updatedAt: new Date()
          });
          return { ok: true, version: 0, epoch };
        } catch (e) {
          if (e && e.code === 11000) return { ok: false, conflict: true };
          throw e;
        }
      }
      return { ok: false, conflict: true };
    },
    async patchCatalogPending(saveId, epoch, patch) {
      const set = { updatedAt: new Date() };
      for (const k of ['state', 'before', 'leaseExpiresAt']) {
        if (Object.prototype.hasOwnProperty.call(patch || {}, k)) {
          set['pending.' + k] = patch[k];
        }
      }
      const r = await col('catalog_meta').updateOne(
        { _id: 'catalog', 'pending.saveId': saveId, 'pending.epoch': epoch },
        { $set: set }
      );
      return r.matchedCount ? { ok: true } : { ok: false, conflict: true };
    },
    /* نقطة الالتزام الوحيدة على مستند meta واحد */
    async flipCatalogSave(saveId, epoch, baseVersion, committed, before, leaseExpiresAt) {
      checkVersion(baseVersion);
      const r = await col('catalog_meta').updateOne(
        {
          _id: 'catalog', version: baseVersion,
          'pending.saveId': saveId, 'pending.epoch': epoch
        },
        {
          $set: {
            version: baseVersion + 1,
            committed,
            committedEpoch: epoch,
            'pending.state': 'materializing',
            'pending.before': before,
            'pending.leaseExpiresAt': leaseExpiresAt,
            updatedAt: new Date()
          }
        }
      );
      return r.matchedCount
        ? { ok: true, version: baseVersion + 1 }
        : { ok: false, conflict: true };
    },
    async clearCatalogPending(saveId, epoch) {
      const r = await col('catalog_meta').updateOne(
        { _id: 'catalog', 'pending.saveId': saveId, 'pending.epoch': epoch },
        { $set: { pending: null, updatedAt: new Date() } }
      );
      return r.matchedCount ? { ok: true } : { ok: false, conflict: true };
    },
    async takeoverCatalogPending(expectedSaveId, observedFenceEpoch, newPending, now) {
      const at = now instanceof Date ? now : new Date(now);
      const epoch = observedFenceEpoch + 1;
      const r = await col('catalog_meta').updateOne(
        {
          _id: 'catalog',
          $and: [
            { 'pending.saveId': expectedSaveId },
            { 'pending.leaseExpiresAt': { $lte: at } },
            fenceEpochCondition(observedFenceEpoch)
          ]
        },
        {
          $set: {
            pending: { ...newPending, epoch },
            fenceEpoch: epoch,
            updatedAt: new Date()
          }
        }
      );
      return r.matchedCount ? { ok: true, epoch } : { ok: false, conflict: true };
    },

    /* ── الإعدادات ── */
    async readSettingsState() {
      const doc = await col('settings').findOne({ _id: 'store' });
      return {
        value: doc && doc.value && typeof doc.value === 'object' ? doc.value : null,
        version: doc && Number.isInteger(doc.version) ? doc.version : 0
      };
    },
    async casSettings(value, expected) {
      return casSingleton(col('settings'), 'store', expected, { value, updatedAt: new Date() });
    },
    async writeSettings(value) {
      const r = await col('settings').findOneAndUpdate(
        { _id: 'store' },
        { $set: { value, updatedAt: new Date() }, $inc: { version: 1 } },
        { upsert: true, returnDocument: 'after' }
      );
      return { ok: true, version: (r && r.version) || 1 };
    },

    /* ── التصنيف ── */
    async listCategories() {
      return col('categories').find({}).sort({ sortOrder: 1, slug: 1 }).toArray();
    },
    async upsertCategory(doc) {
      const fields = { ...doc };
      delete fields._id;
      delete fields.createdAt;
      return col('categories').findOneAndUpdate(
        { slug: doc.slug },
        { $set: fields, $setOnInsert: { createdAt: doc.createdAt || new Date() } },
        { upsert: true, returnDocument: 'after' }
      );
    },
    async deleteCategory(id) {
      const r = await col('categories').deleteOne({ _id: oid(id) });
      return { deleted: r.deletedCount || 0 };
    },
    async listClothingTypes() {
      return col('clothingTypes').find({}).sort({ sortOrder: 1, slug: 1 }).toArray();
    },
    async upsertClothingType(doc) {
      const fields = { ...doc };
      delete fields._id;
      delete fields.createdAt;
      fields.categoryId = oid(doc.categoryId);
      return col('clothingTypes').findOneAndUpdate(
        { slug: doc.slug },
        { $set: fields, $setOnInsert: { createdAt: doc.createdAt || new Date() } },
        { upsert: true, returnDocument: 'after' }
      );
    },
    async deleteClothingType(id) {
      const r = await col('clothingTypes').deleteOne({ _id: oid(id) });
      return { deleted: r.deletedCount || 0 };
    },
    async countProductsByType(typeId) {
      return col('products').countDocuments(
        { typeId: oid(typeId), catalogDeleted: { $ne: true } });
    },
    async countProductsByCategory(categoryId) {
      return col('products').countDocuments(
        { categoryId: oid(categoryId), catalogDeleted: { $ne: true } });
    },

    /* ── المخزون الشرطي ── */
    async deductStock(variantId, qty) {
      const r = await col('variants').updateOne(
        { _id: oid(variantId), stock: { $gte: qty }, stockCountedAt: { $ne: null } },
        { $inc: { stock: -qty, version: 1 }, $set: { updatedAt: new Date() } }
      );
      return { ok: (r.matchedCount || 0) > 0 };
    },
    async restockStock(variantId, qty) {
      const r = await col('variants').updateOne(
        { _id: oid(variantId), stock: { $type: 'number' } },
        { $inc: { stock: qty, version: 1 }, $set: { updatedAt: new Date() } }
      );
      return { ok: (r.matchedCount || 0) > 0 };
    },

    /* ── دفتر حركات المخزون (NOT TESTED ضد Mongo حقيقي) ──
       العلامة وتغيير المخزون في updateOne واحد على مستند
       الـ variant: الشرط movementMarks $nin [applied, fenced]
       بيخلي إعادة التطبيق no-op والتسييج نهائي، من غير أي
       معاملة متعددة المستندات. $nin بيطابق غياب الحقل. */
    async insertMovement(doc) {
      try {
        await col('inventory_movements').insertOne({ ...doc });
        return { created: true, doc };
      } catch (e) {
        if (!(e && e.code === 11000)) throw e;
        return {
          created: false,
          doc: await col('inventory_movements').findOne({ _id: doc._id })
        };
      }
    },
    async getMovement(id) {
      return col('inventory_movements').findOne({ _id: id });
    },
    async listMovementsByOperation(operationId) {
      return col('inventory_movements').find({ operationId }).toArray();
    },
    async listMovementsByOrder(orderId) {
      return col('inventory_movements').find({ orderId }).toArray();
    },
    async listIncompleteMovements(now, limit) {
      return col('inventory_movements')
        .find({ state: { $in: ['intended', 'applied'] }, leaseExpiresAt: { $lte: now || new Date() } })
        .sort({ leaseExpiresAt: 1 })
        .limit(limit || 100)
        .toArray();
    },
    async listTerminalMovementsBefore(cutoff, limit) {
      return col('inventory_movements')
        .find({
          state: { $in: ['committed', 'aborted', 'reversed'] },
          updatedAt: { $lte: cutoff },
          $or: [{ prunedAt: null }, { prunedAt: { $exists: false } }]
        })
        .limit(limit || 100)
        .toArray();
    },
    async transitionMovement(id, expectedStates, setFields, opts) {
      const filter = { _id: id };
      if (expectedStates) filter.state = { $in: expectedStates };
      if (opts && opts.onlyIfLeaseExpiredBefore) {
        filter.leaseExpiresAt = { $lte: opts.onlyIfLeaseExpiredBefore };
      }
      if (opts && opts.ownerToken) filter.ownerToken = opts.ownerToken;
      const doc = await col('inventory_movements').findOneAndUpdate(
        filter, { $set: setFields }, { returnDocument: 'after' }
      );
      if (doc) return { matched: 1, doc };
      return {
        matched: 0,
        doc: await col('inventory_movements').findOne({ _id: id })
      };
    },
    async applyStockMovement(variantId, movementId, delta, opts) {
      const filter = {
        _id: oid(variantId),
        movementMarks: { $nin: [movementId + ':a', movementId + ':f'] },
        stock: delta < 0 ? { $gte: -delta } : { $type: 'number' }
      };
      if (opts && opts.requireCounted) filter.stockCountedAt = { $ne: null };
      const r = await col('variants').updateOne(filter, {
        $inc: { stock: delta, version: 1 },
        $addToSet: { movementMarks: movementId + ':a' },
        $set: { updatedAt: new Date() }
      });
      if (r.matchedCount > 0) return { applied: true };
      const v = await col('variants').findOne(
        { _id: oid(variantId) },
        { projection: { stock: 1, stockCountedAt: 1, movementMarks: 1 } }
      );
      if (!v) return { applied: false, reason: 'missing' };
      const marks = Array.isArray(v.movementMarks) ? v.movementMarks : [];
      if (marks.indexOf(movementId + ':a') !== -1) return { applied: false, reason: 'already' };
      if (marks.indexOf(movementId + ':f') !== -1) return { applied: false, reason: 'fenced' };
      if (v.stock === null || v.stock === undefined ||
          (opts && opts.requireCounted && !v.stockCountedAt)) {
        return { applied: false, reason: 'uncounted' };
      }
      return { applied: false, reason: 'insufficient' };
    },
    async fenceStockMovement(variantId, movementId) {
      const r = await col('variants').updateOne(
        {
          _id: oid(variantId),
          movementMarks: { $nin: [movementId + ':a', movementId + ':f'] }
        },
        {
          $addToSet: { movementMarks: movementId + ':f' },
          $inc: { version: 1 },
          $set: { updatedAt: new Date() }
        }
      );
      if (r.matchedCount > 0) return { fenced: true };
      const v = await col('variants').findOne(
        { _id: oid(variantId) }, { projection: { movementMarks: 1 } }
      );
      if (!v) return { fenced: false, reason: 'missing' };
      const marks = Array.isArray(v.movementMarks) ? v.movementMarks : [];
      if (marks.indexOf(movementId + ':a') !== -1) return { fenced: false, reason: 'already' };
      return { fenced: false, reason: 'fenced' };
    },
    async pruneMovementMarks(variantId, movementIds) {
      const marks = [];
      for (const id of movementIds || []) marks.push(id + ':a', id + ':f');
      if (!marks.length) return { modified: 0 };
      const r = await col('variants').updateOne(
        { _id: oid(variantId) },
        { $pullAll: { movementMarks: marks } }
      );
      return { modified: r.modifiedCount || 0 };
    },

    /* ── الطلبات ── */
    async nextOrderSeq(dayKey) {
      return incCounterWithRetry(col('counters'), dayKey);
    },
    async findOrderById(orderId) {
      return col('orders').findOne({ orderId });
    },
    async findOrderByIdempotencyKey(key) {
      if (!key) return null;
      return col('orders').findOne({ idempotencyKey: key });
    },
    async insertOrderDoc(doc) {
      const stored = { ...doc };
      delete stored._id;
      await col('orders').insertOne(stored);
      return stored;
    },
    async updateOrderConditional(orderId, expectedVersion, setFields) {
      const filter = expectedVersion > 0
        ? { orderId, version: expectedVersion }
        : { orderId, $or: [{ version: 0 }, { version: { $exists: false } }, { version: null }] };
      const r = await col('orders').updateOne(filter, { $set: setFields });
      return {
        matched: r.matchedCount || 0,
        modified: r.modifiedCount || 0,
        conflict: !(r.matchedCount > 0)
      };
    },
    async recentOrders(limit) {
      return col('orders').find({}).sort({ at: -1 }).limit(limit || 100).toArray();
    },
    async allOrders(limit) {
      return col('orders').find({}).sort({ at: -1 }).limit(limit || 10000).toArray();
    },

    /* ── حماية الطلبات (NOT TESTED ضد Mongo حقيقي) ──
       مطالبة بـ lease/token: الاستبدال بس بعد انتهاء lease
       (claimed) أو نافذة 20د من الإكمال (completed)، سواء حذف
       TTL الكسول وصل أو المستند لسه موجود. الحذف للاستبدال
       مشروط بالـ token/الطابع اللي قريناه فسباق مستبدلين
       واحد بس يكسب الإدخال. */
    async claimDedupe(key, now, opts) {
      const at = now || new Date();
      const token = (opts && opts.claimToken) || crypto.randomBytes(12).toString('hex');
      const doc = dedupeDoc(key, at, opts, token);
      try {
        await col('order_dedupe').insertOne(doc);
        return { claimed: true, token };
      } catch (e) {
        if (!(e && e.code === 11000)) throw e;
      }
      const existing = await col('order_dedupe').findOne({ _id: key });
      if (!existing) {
        /* TTL مسحها بين الإدخال والقراءة: محاولة إدخال واحدة */
        try {
          await col('order_dedupe').insertOne(doc);
          return { claimed: true, token };
        } catch (e) {
          if (!(e && e.code === 11000)) throw e;
          return { claimed: false, existing: await col('order_dedupe').findOne({ _id: key }) };
        }
      }
      if (existing.state === 'claimed' && opts && opts.operationId &&
          existing.operationId === opts.operationId &&
          (existing.claimToken === token || dedupeReplaceable(existing, at))) {
        /* نفس العملية بتستأنف: تجديد lease ولفّ token مشروط
           بالـ token القديم فمالك واحد بس يستأنف */
        const r = await col('order_dedupe').updateOne(
          { _id: key, state: 'claimed', claimToken: existing.claimToken },
          {
            $set: {
              claimToken: token, createdAt: at, heartbeatAt: at,
              leaseExpiresAt: doc.leaseExpiresAt, expiresAt: doc.expiresAt,
              idempotencyKey: doc.idempotencyKey
            }
          }
        );
        if (r.matchedCount) return { claimed: true, token, resumed: true };
        return { claimed: false, existing: await col('order_dedupe').findOne({ _id: key }) };
      }
      if (!dedupeReplaceable(existing, at)) {
        return { claimed: false, existing };
      }
      const guard = existing.claimToken
        ? { _id: key, claimToken: existing.claimToken }
        : { _id: key, createdAt: existing.createdAt };
      const del = await col('order_dedupe').deleteOne(guard);
      if (!del.deletedCount) {
        return { claimed: false, existing: await col('order_dedupe').findOne({ _id: key }) };
      }
      try {
        await col('order_dedupe').insertOne(doc);
        return { claimed: true, token };
      } catch (e) {
        if (!(e && e.code === 11000)) throw e;
        return { claimed: false, existing: await col('order_dedupe').findOne({ _id: key }) };
      }
    },
    async renewDedupe(key, token, now, leaseMs) {
      const at = now || new Date();
      const r = await col('order_dedupe').updateOne(
        { _id: key, state: 'claimed', claimToken: token },
        {
          $set: {
            heartbeatAt: at, createdAt: at,
            leaseExpiresAt: new Date(at.getTime() + (leaseMs || DEDUPE_LEASE_MS)),
            expiresAt: new Date(at.getTime() + DEDUPE_WINDOW_MS)
          }
        }
      );
      return { ok: (r.matchedCount || 0) > 0 };
    },
    async completeDedupe(key, token, orderId, now) {
      if (typeof token === 'string' && orderId === undefined) {
        orderId = token; token = null;
      }
      const at = now || new Date();
      const filter = token ? { _id: key, claimToken: token } : { _id: key };
      const r = await col('order_dedupe').updateOne(filter, {
        $set: {
          state: 'completed', orderId, completedAt: at, createdAt: at,
          leaseExpiresAt: null,
          expiresAt: new Date(at.getTime() + DEDUPE_WINDOW_MS)
        }
      });
      return { ok: (r.matchedCount || 0) > 0 };
    },
    async deleteDedupe(key, token) {
      const filter = token ? { _id: key, claimToken: token } : { _id: key };
      const r = await col('order_dedupe').deleteOne(filter);
      return { deleted: r.deletedCount || 0 };
    },
    async getDedupe(key) {
      return col('order_dedupe').findOne({ _id: key });
    },
    async listExpiredDedupeClaims(now, limit) {
      const at = now || new Date();
      return col('order_dedupe')
        .find({
          state: 'claimed',
          $or: [
            { leaseExpiresAt: { $lte: at } },
            {
              leaseExpiresAt: { $exists: false },
              createdAt: { $lte: new Date(at.getTime() - DEDUPE_WINDOW_MS) }
            }
          ]
        })
        .limit(limit || 100)
        .toArray();
    },
    /* حد المعدل — النافذة المتدحرجة القديمة (60 دقيقة، سقف 4،
       حد شامل at >= now-windowMs زي $gte القديمة) بشكل ذري:
       مستند واحد لكل رقم في counters {_id:'rate:<phone>', seq,
       attempts:[{id,at}], expiresAt} وتحديث خط أنابيب واحد
       بيقصّ المنتهي وبيضيف الحجز بس لو العدد تحت السقف —
       مفيش نافذة قراءة-ثم-كتابة. expiresAt بعد آخر حجز
       بالنافذة + دقيقتين سماح عشان حذف TTL التقريبي ما يمسحش
       حجز لسه بيتحسب عند الحد الشامل؛ القصّ بالطابع الزمني هو
       الحاكم، مش TTL. سباق إنشاء المستند (11000) بيُعاد.
       الحجز بيتحرر بـ releaseRateSlot لو الطلب ما اتسجلش،
       فالمستهلَك هو الطلبات المسجلة بس زي العدّ القديم.
       NOT TESTED ضد MongoDB حقيقي. */
    async tryReserveRateSlot(phone, cap, windowMs, now, token) {
      const at = now instanceof Date ? now : new Date(now);
      const cutoff = new Date(at.getTime() - windowMs);
      const id = 'rate:' + phone;
      const pipeline = [
        { $set: { attempts: { $filter: {
          input: { $cond: [{ $isArray: '$attempts' }, '$attempts', []] },
          as: 'a',
          cond: { $gte: ['$$a.at', cutoff] }
        } } } },
        { $set: { attempts: { $cond: [
          { $lt: [{ $size: '$attempts' }, cap] },
          { $concatArrays: ['$attempts', [{ id: token, at }]] },
          '$attempts'
        ] } } },
        { $set: {
          seq: { $size: '$attempts' },
          phone,
          createdAt: { $ifNull: ['$createdAt', at] },
          expiresAt: { $cond: [
            { $gt: [{ $size: '$attempts' }, 0] },
            { $add: [{ $max: '$attempts.at' }, windowMs + 120000] },
            { $add: [at, windowMs + 120000] }
          ] }
        } }
      ];
      let lastErr = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const doc = await col('counters').findOneAndUpdate(
            { _id: id }, pipeline, { upsert: true, returnDocument: 'after' });
          const attempts = doc && Array.isArray(doc.attempts) ? doc.attempts : [];
          return { ok: attempts.some((a) => a && a.id === token), count: attempts.length };
        } catch (e) {
          if (!(e && e.code === 11000)) throw e;
          lastErr = e; /* سباق إنشاء: الحجز لم يُطبق، إعادة آمنة */
        }
      }
      throw lastErr;
    },
    async releaseRateSlot(phone, token) {
      const r = await col('counters').updateOne(
        { _id: 'rate:' + phone },
        [
          { $set: { attempts: { $filter: {
            input: { $cond: [{ $isArray: '$attempts' }, '$attempts', []] },
            as: 'a',
            cond: { $ne: ['$$a.id', token] }
          } } } },
          { $set: { seq: { $size: '$attempts' } } }
        ]
      );
      return { released: r.matchedCount || 0 };
    },

    /* ── العملاء / الوسائط / التدقيق ── */
    async getCustomer(phone) {
      return col('customers').findOne({ _id: phone });
    },
    /* upsert عميل ذري بتحديث خط أنابيب واحد على مستند الرقم:
       ordersCount بيزيد بواحد ($add على القيمة الحالية — نفس
       دلالة $inc)، firstOrderAt/createdAt أول مرة بس (نفس
       $setOnInsert)، name/phones/lastOrderAt/updatedAt آخر مرة
       ($set)، والعنوان المكرر (محافظة+عنوان) بيتبدل في مكانه
       والجديد بيتلحق — كله في عملية واحدة فمفيش سباق
       قراءة-تعديل-كتابة. خط الأنابيب لازم لأن عوامل التحديث
       ($inc/$setOnInsert) ما بتتدمجش مع دمج العناوين الشرطي.
       المجاميع المالية مش مخزنة أصلًا (مشتقة من الطلبات،
       received بس — انظر computeReports) فمفيش عدّاد مال هنا.
       سباق إنشاء أول مستند (11000) بيُعاد. NOT TESTED حقيقي. */
    async applyCustomerOrder(input) {
      const at = input.at instanceof Date ? input.at : new Date(input.at);
      const addr = { governorate: input.governorate, address: input.address, lastUsedAt: at };
      const existingAddresses = { $cond: [{ $isArray: '$addresses' }, '$addresses', []] };
      const isSameAddress = { $and: [
        { $eq: ['$$a.governorate', input.governorate] },
        { $eq: ['$$a.address', input.address] }
      ] };
      /* عدّ exactly-once لكل orderId داخل نفس pipeline الذري:
         توأم/zombie بنفس الطلب لا يزوّد ordersCount تاني. */
      const existingCounted = { $cond: [{ $isArray: '$countedOrderIds' }, '$countedOrderIds', []] };
      const alreadyCounted = input.orderId
        ? { $anyElementTrue: { $map: {
          input: existingCounted, as: 'oid', in: { $eq: ['$$oid', input.orderId] } } } }
        : false;
      const pipeline = [{ $set: {
        name: input.name,
        phones: [input.phone],
        addresses: { $cond: [
          { $anyElementTrue: { $map: {
            input: existingAddresses, as: 'a', in: isSameAddress } } },
          { $map: { input: existingAddresses, as: 'a',
            in: { $cond: [isSameAddress, addr, '$$a'] } } },
          { $concatArrays: [existingAddresses, [addr]] }
        ] },
        firstOrderAt: { $ifNull: ['$firstOrderAt', at] },
        lastOrderAt: at,
        ordersCount: { $add: [
          { $cond: [{ $isNumber: '$ordersCount' }, '$ordersCount', 0] },
          { $cond: [alreadyCounted, 0, 1] }] },
        countedOrderIds: input.orderId
          ? { $cond: [alreadyCounted, existingCounted,
            { $slice: [{ $concatArrays: [existingCounted, [input.orderId]] }, -1000] }] }
          : existingCounted,
        createdAt: { $ifNull: ['$createdAt', at] },
        updatedAt: at
      } }];
      let lastErr = null;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          return await col('customers').findOneAndUpdate(
            { _id: input.phone }, pipeline,
            { upsert: true, returnDocument: 'after' });
        } catch (e) {
          if (!(e && e.code === 11000)) throw e;
          lastErr = e; /* سباق أول إنشاء: الزيادة لم تُطبق */
        }
      }
      throw lastErr;
    },
    async insertMedia(doc) {
      const stored = { ...doc };
      delete stored._id;
      stored.data = new Binary(Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data || []));
      try {
        const r = await col('media').insertOne(stored);
        return { doc: { ...stored, _id: r.insertedId }, created: true };
      } catch (e) {
        if (e && e.code === 11000) {
          const existing = await col('media').findOne({ sha256: doc.sha256 });
          if (existing) return { doc: existing, created: false };
        }
        throw e;
      }
    },
    async findMediaById(id) {
      const _id = oid(id);
      if (!_id) return null;
      return col('media').findOne({ _id });
    },
    async findMediaBySha(sha256) {
      return col('media').findOne({ sha256 });
    },
    async insertAudit(entry) {
      const stored = { ...entry };
      delete stored._id;
      const r = await col('audit_log').insertOne(stored);
      return { ...stored, _id: r.insertedId };
    },
    async upsertPushSubscription(doc) {
      await col('push_subscriptions').updateOne(
        { endpoint: doc.endpoint },
        { $set: { keys: doc.keys, userAgent: doc.userAgent, updatedAt: doc.updatedAt },
          $setOnInsert: { endpoint: doc.endpoint, createdAt: doc.createdAt } },
        { upsert: true });
      return { ok: true };
    },
    async listPushSubscriptions() {
      return col('push_subscriptions').find({}).limit(50).toArray();
    },
    async deletePushSubscription(endpoint) {
      const r = await col('push_subscriptions').deleteOne({ endpoint });
      return { deleted: r.deletedCount || 0 };
    },
    async claimNotification(key) {
      try {
        await col('notification_claims').insertOne({ _id: key, createdAt: new Date() });
        return true;
      } catch (e) {
        if (e && e.code === 11000) return false;
        throw e;
      }
    },
    async listAudit(limit) {
      return col('audit_log').find({}).sort({ at: -1 }).limit(limit || 100).toArray();
    }
  };
}

module.exports = { create, incCounterWithRetry };

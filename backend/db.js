'use strict';
/* =========================================================
   db.js — نقطة دخول طبقة البيانات الجديدة

   المتغيرات:
     MONGODB_URI  رابط الاتصال (فيه كلمة السر — مش في الكود)
     MONGODB_DB   اسم القاعدة: redline_store (الافتراضي) أو
                  redline_store_preview بس. أي اسم قديم
                  (RedLineStore / redline_preview / redline)
                  مرفوض صراحة.
     MONGODB_URI=memory://local  محوّل ذاكرة للتجربة/الاختبارات

   لو MONGODB_URI مش متظبط: getDb() بيرجع null والمتجر بيشتغل
   بالبيانات المدمجة للقراءة بس (مفيش Blob، مفيش كتابة).
   القراءات لا تكتب أبدًا: مفيش ترحيل/بذر عند القراءة.

   الكائن المرجع = بدائيات المحوّل (interface.js) + دوال مجال
   مربوطة (domain.js) + واجهة توافق قديمة (readProducts /
   writeProducts / updateOrderStatus ...) فوق الطبقة الجديدة.
   ========================================================= */
const domain = require('./data/domain');
const { assertAllowedDbName, CANONICAL_DB } = require('./data/schema');

const URI = String(process.env.MONGODB_URI || '').trim();
const DB_NAME = String(process.env.MONGODB_DB || CANONICAL_DB).trim() || CANONICAL_DB;

let implPromise = null;

function attachFacade(adapter) {
  const bound = {
    readCatalog: () => domain.readCatalog(adapter),
    saveCatalog: (list, opts) => domain.saveCatalog(adapter, list, opts),
    readTaxonomy: () => domain.readTaxonomy(adapter),
    saveTaxonomy: (payload) => domain.saveTaxonomy(adapter, payload),
    deleteClothingType: (id) => domain.deleteClothingType(adapter, id),
    putMedia: (buffer, meta) => domain.putMedia(adapter, buffer, meta),
    placeOrder: (input) => domain.placeOrder(adapter, input),
    transitionOrder: (orderId, status, actor) =>
      domain.transitionOrder(adapter, orderId, status, actor),
    reports: (opts) => domain.reports(adapter, opts),
    /* استعادة صريحة (idempotent): دفتر حركات المخزون + manifest الكتالوج.
       التشغيل التلقائي موجود أصلًا (placeOrder/readCatalog/saveCatalog)؛
       دي نقطة دخول يدوية/إدارية للفحص والتشغيل عند الطلب. */
    recoverInventory: (opts) => domain.recoverInventory(adapter, opts),
    recoverCatalog: (opts) => domain.recoverCatalog(adapter, opts),

    /* ── واجهة توافق مع الطبقة القديمة (نفس الأشكال) ── */
    async readProducts() {
      const { list } = await domain.readCatalog(adapter);
      return list.length ? list : null;
    },
    async readCatalogState() {
      const { list, version } = await domain.readCatalog(adapter);
      return { list: list.length ? list : null, version };
    },
    async writeProducts(list) {
      const r = await domain.saveCatalog(adapter, list, {});
      if (!r.ok) throw new Error('catalog save conflict');
      return r;
    },
    async writeProductsIfVersion(list, expectedVersion) {
      return domain.saveCatalog(adapter, list, { expectedVersion });
    },
    async readSettings() {
      const state = await adapter.readSettingsState();
      return state.value;
    },
    /* readSettingsState/writeSettings بدائيات المحوّل نفسها */
    async writeSettingsIfVersion(value, expectedVersion) {
      return adapter.casSettings(value, expectedVersion);
    },
    async insertOrder(doc) {
      return adapter.insertOrderDoc(doc);
    },
    async updateOrderStatus(orderId, status) {
      const r = await domain.transitionOrder(adapter, orderId, status, 'admin');
      return { matched: r.matched || 0, modified: r.modified || 0, ...r };
    },
    /* توافق فقط — handler الطلبات الجديد بيستخدم حجز نافذة المعدل
       المتدحرجة ومطالبة التكرار الذريين بدل العدّ/البحث دول. */
    async countOrdersByPhone(phone, since) {
      const orders = await adapter.allOrders(10000);
      return orders.filter((o) => o.phone === phone && new Date(o.at) >= since).length;
    },
    async findDuplicateOrder(phone, itemsKey, since) {
      const orders = await adapter.allOrders(10000);
      const hit = orders.find((o) =>
        o.phone === phone && o.itemsKey === itemsKey && new Date(o.at) >= since);
      return hit ? { orderId: hit.orderId } : null;
    }
  };
  return Object.assign(adapter, bound);
}

function getDb() {
  if (!URI) return Promise.resolve(null);
  if (!implPromise) {
    implPromise = (/^memory:\/\//i.test(URI)
      ? Promise.resolve(require('./data/memory').create())
      : Promise.resolve().then(() => {
          assertAllowedDbName(DB_NAME);
          return require('./data/mongo').create(URI, DB_NAME);
        })
    ).then(attachFacade).catch((e) => {
      implPromise = null; // نحاول تاني في الطلب الجاي
      throw e;
    });
  }
  return implPromise;
}

function dbConfigured() {
  return !!URI;
}

function dbMode() {
  if (!URI) return null;
  return /^memory:\/\//i.test(URI) ? 'memory' : 'mongodb';
}

module.exports = { getDb, dbConfigured, dbMode, DB_NAME };

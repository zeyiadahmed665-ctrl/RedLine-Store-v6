'use strict';
/* =========================================================
   memory-db.js — قاعدة بيانات في الذاكرة للتجربة المحلية بس
   (MONGODB_URI=memory://local). نفس واجهة mongo-db.js بالظبط
   عشان كل تدفق الطلبات واللوحة يتختبر من غير حساب Atlas.
   البيانات بتضيع مع قفل السيرفر — ممنوع استخدامها في الإنتاج.
   ========================================================= */

function create() {
  if (!global.__rlMemoryDb) {
    global.__rlMemoryDb = { catalog: null, orders: [], counters: {}, settings: null };
  }
  const S = global.__rlMemoryDb;

  return {
    async readSettings() {
      return S.settings ? structuredClone(S.settings) : null;
    },

    async writeSettings(value) {
      S.settings = structuredClone(value);
    },

    async readProducts() {
      return S.catalog ? structuredClone(S.catalog) : null;
    },

    async writeProducts(list) {
      S.catalog = structuredClone(list);
    },

    async nextOrderSeq(dayKey) {
      const k = 'orders-' + dayKey;
      S.counters[k] = (S.counters[k] || 0) + 1;
      return S.counters[k];
    },

    async countOrdersByPhone(phone, since) {
      return S.orders.filter((o) => o.phone === phone && o.at >= since).length;
    },

    async findDuplicateOrder(phone, itemsKey, since) {
      const hit = S.orders.find((o) => o.phone === phone && o.itemsKey === itemsKey && o.at >= since);
      return hit ? { orderId: hit.orderId } : null;
    },

    async insertOrder(doc) {
      if (S.orders.some((o) => o.orderId === doc.orderId)) {
        const e = new Error('duplicate orderId');
        e.code = 11000;
        throw e;
      }
      S.orders.push(structuredClone(doc));
    },

    /* نفس عقد mongo-db.js بالظبط: تحديث مستهدف لحقل status
       بس على الطلب المطلوب، وعدّادات matched/modified. */
    async updateOrderStatus(orderId, status) {
      const o = S.orders.find((x) => x.orderId === orderId);
      if (!o) return { matched: 0, modified: 0 };
      const changed = o.status !== status;
      o.status = status;
      return { matched: 1, modified: changed ? 1 : 0 };
    },

    async recentOrders(limit) {
      return S.orders.slice().sort((a, b) => b.at - a.at).slice(0, limit || 100)
        .map((o) => structuredClone(o));
    }
  };
}

module.exports = { create };

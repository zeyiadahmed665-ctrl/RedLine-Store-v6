'use strict';
/* =========================================================
   mongo-db.js — تنفيذ قاعدة البيانات على MongoDB Atlas
   الاتصال بيتعمل مرة واحدة ويتخزن في global عشان يفضل شغال
   بين طلبات Vercel Serverless (ميعملش اتصال جديد كل طلب).

   المجموعات (collections):
     products  — مستند واحد { _id:'catalog', list:[...] }
     orders    — مستند لكل طلب، orderId فريد
     counters  — عداد يومي لأرقام الطلبات
   ========================================================= */

async function create(uri, dbName) {
  const { MongoClient } = require('mongodb');

  if (!global.__rlMongoClient) {
    const client = new MongoClient(uri, {
      maxPoolSize: 3,
      serverSelectionTimeoutMS: 6000
    });
    await client.connect();
    global.__rlMongoClient = client;
  }
  const db = global.__rlMongoClient.db(dbName);
  const products = db.collection('products');
  const orders = db.collection('orders');
  const counters = db.collection('counters');
  const settings = db.collection('settings');

  // إعدادات المتجر في مستند واحد ثابت
  async function readSettings() {
    const doc = await settings.findOne({ _id: 'store' });
    return doc && doc.value && typeof doc.value === 'object' ? doc.value : null;
  }

  async function writeSettings(value) {
    await settings.replaceOne(
      { _id: 'store' },
      { _id: 'store', value, updatedAt: new Date() },
      { upsert: true }
    );
  }

  // فهارس بتتعمل مرة واحدة لكل عملية (idempotent)
  if (!global.__rlMongoIndexes) {
    global.__rlMongoIndexes = true;
    try {
      await orders.createIndex({ orderId: 1 }, { unique: true });
      await orders.createIndex({ phone: 1, at: -1 });
    } catch (e) {
      console.warn('[mongo-db] indexes:', e && e.message);
    }
  }

  return {
    readSettings,
    writeSettings,

    async readProducts() {
      const doc = await products.findOne({ _id: 'catalog' });
      return doc && Array.isArray(doc.list) ? doc.list : null;
    },

    async writeProducts(list) {
      await products.replaceOne(
        { _id: 'catalog' },
        { _id: 'catalog', list, updatedAt: new Date() },
        { upsert: true }
      );
    },

    async nextOrderSeq(dayKey) {
      const r = await counters.findOneAndUpdate(
        { _id: 'orders-' + dayKey },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after' }
      );
      return (r && r.seq) || 1;
    },

    async countOrdersByPhone(phone, since) {
      return orders.countDocuments({ phone, at: { $gte: since } });
    },

    async findDuplicateOrder(phone, itemsKey, since) {
      return orders.findOne(
        { phone, itemsKey, at: { $gte: since } },
        { projection: { orderId: 1 } }
      );
    },

    async insertOrder(doc) {
      await orders.insertOne(doc);
    },

    /* تحديث حالة طلب واحد بس: updateOne مستهدف على orderId
       و$set على حقل status لوحده — مفيش أي حقل تاني بيتلمس،
       ومفيش أي مستند تاني بيتعدّل. بنرجع عدّادات المطابقة
       والتعديل عشان المستدعي يفرّق «الطلب مش موجود» (matched 0)
       عن «اتكتبت فعلًا» (modified 1). */
    async updateOrderStatus(orderId, status) {
      const r = await orders.updateOne({ orderId }, { $set: { status } });
      return { matched: r.matchedCount || 0, modified: r.modifiedCount || 0 };
    },

    async recentOrders(limit) {
      return orders.find({}).sort({ at: -1 }).limit(limit || 100).toArray();
    }
  };
}

module.exports = { create };

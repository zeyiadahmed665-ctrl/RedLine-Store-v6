'use strict';
/* =========================================================
   db.js — طبقة قاعدة البيانات (MongoDB Atlas)

   المتغيّرات اللي صاحب المتجر بيظبطها في Vercel:
     MONGODB_URI  رابط الاتصال من MongoDB Atlas (فيه كلمة السر —
                  ميتحطش في الكود ولا يتبعت في شات)
     MONGODB_DB   اسم قاعدة البيانات (اختياري، الافتراضي redline)

   لو MONGODB_URI مش متظبط: getDb() بيرجع null والموقع يشتغل
   بالتخزين الاحتياطي (Blob / المنتجات المدمجة) من غير ما يقع.

   للتجربة المحلية من غير حساب: MONGODB_URI=memory://local
   بيشغّل قاعدة في الذاكرة بنفس الواجهة بالظبط.
   ========================================================= */

const URI = String(process.env.MONGODB_URI || '').trim();
const DB_NAME = String(process.env.MONGODB_DB || 'redline').trim() || 'redline';

let implPromise = null;

/* بيرجع كائن قاعدة البيانات (أو null لو مش متظبطة).
   الواجهة موحدة سواء MongoDB حقيقي أو النسخة المحلية:
     readProducts()            → array | null
     writeProducts(list)
     nextOrderSeq(dayKey)      → number (عداد ذري/آمن)
     countOrdersByPhone(phone, sinceDate)
     findDuplicateOrder(phone, itemsKey, sinceDate) → {orderId} | null
     insertOrder(doc)
     recentOrders(limit)       → array */
function getDb() {
  if (!URI) return Promise.resolve(null);
  if (!implPromise) {
    implPromise = (/^memory:\/\//i.test(URI)
      ? Promise.resolve(require('./memory-db').create())
      : require('./mongo-db').create(URI, DB_NAME)
    ).catch((e) => {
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

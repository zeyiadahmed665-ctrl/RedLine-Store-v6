'use strict';
/* =========================================================
   products-store.js — واجهة توافق رفيعة فوق طبقة البيانات
   الجديدة (backend/data/*). مسارات Vercel Blob والملف المحلي
   اتحذفت نهائيًا: التخزين الوحيد هو قاعدة البيانات، والصور
   في مجموعة media وتُقدَّم من /api/media/:id. من غير قاعدة
   بيانات مفيش كتابة أصلًا (المتجر بيقرا البيانات المدمجة).
   ========================================================= */
const db = require('./db');

function storageMode() {
  return db.dbConfigured() ? 'mongodb' : 'none';
}
function storageReady() {
  return db.dbConfigured();
}

async function readProductsRaw() {
  if (!db.dbConfigured()) return null;
  const d = await db.getDb();
  if (!d) return null;
  const { list } = await d.readCatalog();
  return list.length ? list : null;
}

async function readCatalogState() {
  if (!db.dbConfigured()) return { list: null, version: null, supported: false };
  const d = await db.getDb();
  if (!d) return { list: null, version: null, supported: false };
  const { list, version } = await d.readCatalog();
  return { list: list.length ? list : null, version, supported: true };
}

async function writeProductsIfVersion(list, expectedVersion) {
  if (!db.dbConfigured()) return { ok: false, unsupported: true };
  const d = await db.getDb();
  if (!d) return { ok: false, unsupported: true };
  return d.writeProductsIfVersion(list, expectedVersion);
}

async function writeProductsRaw(list) {
  if (!db.dbConfigured()) throw new Error('قاعدة البيانات مش متاحة');
  const d = await db.getDb();
  if (!d) throw new Error('قاعدة البيانات مش متاحة');
  await d.writeProducts(list);
}

/* رفع صورة لمجموعة media — بيرجع رابط /api/media/<id> */
async function uploadImage(buffer, contentType, name) {
  if (!db.dbConfigured()) throw new Error('قاعدة البيانات مش متاحة');
  const d = await db.getDb();
  if (!d) throw new Error('قاعدة البيانات مش متاحة');
  const r = await d.putMedia(buffer, { kind: 'product', contentType, filename: name });
  return r.url;
}

module.exports = {
  storageMode,
  storageReady,
  readProductsRaw,
  readCatalogState,
  writeProductsIfVersion,
  writeProductsRaw,
  uploadImage
};

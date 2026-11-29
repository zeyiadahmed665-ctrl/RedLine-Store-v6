'use strict';
/* =========================================================
   products-store.js — منتجات لوحة التحكم
   أولوية التخزين:
     1) MongoDB (لو MONGODB_URI متظبط) — لو فيه بيانات قديمة في Blob
        بتتنقل للقاعدة أول مرة تلقائياً
     2) Vercel Blob (لو BLOB_READ_WRITE_TOKEN متظبط)
     3) ملف محلي data/dev-products.json (للتجربة على الجهاز بس)
   الصور بتفضل على Vercel Blob في كل الأحوال (أو ملفات محلية في التجربة).
   ========================================================= */
const fs = require('fs');
const path = require('path');
const db = require('./db');

const PREFIX = 'redline/';
const DATA_PATH = PREFIX + 'products.json';
const TOKEN = String(process.env.BLOB_READ_WRITE_TOKEN || '').trim();
const LOCAL_FILE = String(process.env.LOCAL_PRODUCTS_FILE || 'data/dev-products.json');
const UPLOAD_DIR = 'data/uploads';

function blobLib() {
  if (!TOKEN) return null;
  try { return require('@vercel/blob'); } catch (e) {
    console.warn('[products-store] @vercel/blob مش متثبت:', e.message);
    return null;
  }
}

function storageMode() {
  if (db.dbConfigured()) return 'mongodb';
  return TOKEN && blobLib() ? 'blob' : 'local';
}
function storageReady() {
  const m = storageMode();
  return m === 'mongodb' || m === 'blob';
}

/* ───────────── قراءة/كتابة قائمة المنتجات ───────────── */

async function readProductsRaw() {
  if (storageMode() === 'mongodb') {
    const d = await db.getDb();
    if (d) {
      const list = await d.readProducts();
      if (list && list.length) return list;
      // القاعدة فاضية: لو فيه منتجات في Blob انقلها للقاعدة مرة واحدة
      if (TOKEN && blobLib()) {
        const fromBlob = await readProductsFromBlob().catch(() => null);
        if (fromBlob && fromBlob.length) {
          await d.writeProducts(fromBlob).catch((e) => console.warn('[products-store] ترحيل Blob → MongoDB:', e && e.message));
          return fromBlob;
        }
      }
      return null;
    }
  }
  if (storageMode() === 'blob') {
    return readProductsFromBlob();
  }
  try {
    return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), LOCAL_FILE), 'utf8'));
  } catch (e) {
    return null;
  }
}

async function readProductsFromBlob() {
  const { list } = blobLib();
  const { blobs } = await list({ prefix: DATA_PATH, limit: 10 });
  const hit = (blobs || []).find((b) => b.pathname === DATA_PATH);
  if (!hit) return null;
  const url = hit.url + (hit.url.indexOf('?') === -1 ? '?' : '&') + 'v=' + Date.now();
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('blob read ' + res.status);
  const data = await res.json();
  return Array.isArray(data) ? data : null;
}

async function writeProductsRaw(list) {
  const body = JSON.stringify(list, null, 2);
  if (storageMode() === 'mongodb') {
    const d = await db.getDb();
    if (!d) throw new Error('قاعدة البيانات مش متاحة');
    await d.writeProducts(list);
    return;
  }
  if (storageMode() === 'blob') {
    const { put } = blobLib();
    await put(DATA_PATH, body, {
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
      cacheControlMaxAge: 0
    });
    return;
  }
  const file = path.resolve(process.cwd(), LOCAL_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
}

/* ───────────── رفع الصور ───────────── */

async function uploadImage(buffer, contentType, name) {
  const blob = blobLib();
  if (TOKEN && blob) {
    const { put } = blob;
    const r = await put(PREFIX + 'img/' + name, buffer, {
      access: 'public',
      addRandomSuffix: true,
      contentType: contentType || 'image/jpeg'
    });
    return r.url;
  }
  const dir = path.resolve(process.cwd(), UPLOAD_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), buffer);
  return '/uploads/' + name;
}

module.exports = {
  storageMode,
  storageReady,
  readProductsRaw,
  writeProductsRaw,
  uploadImage,
  DATA_PATH,
  LOCAL_FILE
};

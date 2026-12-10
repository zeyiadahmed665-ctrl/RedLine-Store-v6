'use strict';
/* =========================================================
   scripts/setup-db.js — إعداد قاعدة البيانات الجديدة

   الاستخدام:
     MONGODB_URI=... MONGODB_DB=redline_store node scripts/setup-db.js
     node scripts/setup-db.js --dry-run   (خطة بس، من غير اتصال)

   - بيرفض أي اسم قاعدة غير redline_store / redline_store_preview
     (RedLineStore وredline_preview وredline مرفوضة صراحة).
   - idempotent: مجموعات + validators + فهارس.
   - بيبذر الإعدادات الافتراضية وcatalog_meta صراحة لو مش
     موجودين (مفيش بذر عند القراءة في وقت التشغيل).
   - رابط الاتصال بيُقرأ من البيئة ومش بيُطبع أبدًا.
   لم يُختبر ضد MongoDB حقيقي في هذه المهمة (NOT TESTED).
   ========================================================= */
const { assertAllowedDbName, setupDatabase, CANONICAL_DB } = require('../backend/data/schema');
const STORE = require('../data/store.json');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const dbName = assertAllowedDbName(process.env.MONGODB_DB || CANONICAL_DB);

  if (dryRun) {
    const { plan } = await setupDatabase(null, dbName, { dryRun: true });
    console.log('DRY RUN — database:', dbName);
    for (const step of plan) {
      console.log('- collection', step.collection,
        '| validator:', step.validator ? 'yes' : 'no',
        '| indexes:', step.indexes.map((i) => JSON.stringify(i.key)).join(' ') || 'none');
    }
    console.log('- seed settings {_id:"store"} if absent');
    console.log('- seed catalog_meta {_id:"catalog", version:0} if absent');
    return;
  }

  const uri = String(process.env.MONGODB_URI || '').trim();
  if (!uri) {
    console.error('MONGODB_URI is required (it is read from the environment and never printed).');
    process.exitCode = 1;
    return;
  }
  if (/^memory:\/\//i.test(uri)) {
    console.error('setup-db needs a real MongoDB URI; memory:// has nothing to set up.');
    process.exitCode = 1;
    return;
  }

  const { MongoClient } = require('mongodb');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const db = client.db(dbName);
    const result = await setupDatabase(db, dbName, {});
    console.log('Set up collections in', dbName + ':', result.collections.join(', '));

    const settings = await db.collection('settings').findOne({ _id: 'store' });
    if (!settings) {
      await db.collection('settings').insertOne({
        _id: 'store', value: STORE, version: 1, updatedAt: new Date()
      });
      console.log('Seeded default settings.');
    } else {
      console.log('Settings already present — left untouched.');
    }
    const meta = await db.collection('catalog_meta').findOne({ _id: 'catalog' });
    if (!meta) {
      await db.collection('catalog_meta').insertOne({
        _id: 'catalog', version: 0, updatedAt: new Date()
      });
      console.log('Seeded catalog_meta version 0.');
    }
  } finally {
    await client.close().catch(() => {});
  }
}

main().catch((e) => {
  console.error('setup-db failed:', e && e.message);
  process.exitCode = 1;
});

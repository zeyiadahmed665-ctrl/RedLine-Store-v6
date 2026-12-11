'use strict';
/* =========================================================
   scripts/seed-preview.js — بيانات تجريبية واضحة للمعاينة

   بيشتغل بس على redline_store_preview أو memory:// — بيرفض
   redline_store (الإنتاج) وأي اسم قديم. البيانات عيّنة اختبار
   صريحة (منتج بمقاسات رقمية وآخر حرفية، قسم ونوع، صورة
   placeholder، إعدادات افتراضية) مش بيانات متجر حقيقية.
   رابط الاتصال من البيئة ومش بيُطبع أبدًا.
   لم يُختبر ضد MongoDB حقيقي في هذه المهمة (NOT TESTED).
   ========================================================= */
const { PREVIEW_DB } = require('../backend/data/schema');
const STORE = require('../data/store.json');

/* PNG 1×1 شفاف — placeholder للاختبار بس */
const PLACEHOLDER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

async function main() {
  const uri = String(process.env.MONGODB_URI || 'memory://seed-preview').trim();
  const isMemory = /^memory:\/\//i.test(uri);
  const dbName = String(process.env.MONGODB_DB || PREVIEW_DB).trim();
  if (!isMemory && dbName !== PREVIEW_DB) {
    console.error(
      'Refusing to seed "' + dbName + '": seed-preview only runs on ' +
      PREVIEW_DB + ' or memory://. Production and legacy names are refused.'
    );
    process.exitCode = 1;
    return;
  }
  process.env.MONGODB_URI = uri;
  process.env.MONGODB_DB = PREVIEW_DB;

  /* الإعداد أولًا لو قاعدة حقيقية (مجموعات/فهارس/validators) */
  if (!isMemory) {
    const { setupDatabase } = require('../backend/data/schema');
    const { MongoClient } = require('mongodb');
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 });
    try {
      await client.connect();
      await setupDatabase(client.db(PREVIEW_DB), PREVIEW_DB, {});
    } finally {
      await client.close().catch(() => {});
    }
  }

  delete require.cache[require.resolve('../backend/db')];
  const { getDb } = require('../backend/db');
  const d = await getDb();
  if (!d) throw new Error('database unavailable');

  /* General taxonomy editing is frozen. This preview-only seed uses
     fixed adapter upserts directly; it never omission-deletes existing
     taxonomy records. */
  const seedNow = new Date();
  const categoryDoc = await d.upsertCategory({
    slug: 'trousers', name: 'بناطيل', nameEn: 'Trousers', active: true,
    sortOrder: 0, createdAt: seedNow, updatedAt: seedNow
  });
  const typeDoc = await d.upsertClothingType({
    categoryId: String(categoryDoc._id),
    slug: 'cargo', name: 'كارجو', nameEn: 'Cargo', active: true,
    sortOrder: 0, createdAt: seedNow, updatedAt: seedNow
  });
  const category = { id: String(categoryDoc._id) };
  const type = { id: String(typeDoc._id) };

  const media = await d.putMedia(PLACEHOLDER_PNG, {
    kind: 'product', contentType: 'image/png', filename: 'seed-placeholder.png',
    alt: 'seed placeholder'
  });

  const colors = [
    { id: 'black', name: 'أسود', hex: '#151515' },
    { id: 'beige', name: 'بيج', hex: '#d6bd9b' }
  ];
  const variantsFor = (sizes, counted) => colors.flatMap((c) => sizes.map((size) => ({
    colorId: c.id, size, sku: '', stock: counted ? 10 : null,
    lowStockThreshold: counted ? 2 : null, active: true,
    needsStockCount: !counted,
    stockCountedAt: counted ? new Date().toISOString() : null
  })));

  const save = await d.saveCatalog([
    {
      slug: 'seed-cargo-pants', title: 'بنطلون كارجو (بيانات تجريبية)',
      titleEn: 'Seed Cargo Pants', subtitle: 'عيّنة اختبار', subtitleEn: '',
      description: 'منتج تجريبي لبذرة المعاينة فقط.', descriptionEn: '',
      price: 650,
      offers: [{ qty: 1, price: 650 }, { qty: 2, price: 1200 }, { qty: 3, price: 1750 }],
      sizes: [32, 34, 36], colors, variants: variantsFor([32, 34, 36], true),
      images: [media.url], active: true,
      categoryId: category.id, typeId: type.id
    },
    {
      slug: 'seed-letter-tee', title: 'تيشيرت مقاسات حرفية (بيانات تجريبية)',
      titleEn: 'Seed Letter Tee', subtitle: 'عيّنة اختبار', subtitleEn: '',
      description: 'منتج تجريبي بمقاسات حرفية ومخزون غير محسوب.', descriptionEn: '',
      price: 450,
      offers: [{ qty: 1, price: 450 }, { qty: 2, price: 800 }],
      sizes: ['M', 'L', 'XL'], colors, variants: variantsFor(['M', 'L', 'XL'], false),
      images: [media.url], active: true,
      categoryId: category.id, typeId: type.id
    }
  ], {});
  if (!save.ok) throw new Error('catalog seed failed (conflict)');

  const settingsState = await d.readSettingsState();
  if (!settingsState.value) {
    await d.writeSettings({ ...STORE, heroProductSlugs: ['seed-cargo-pants'] });
  }

  console.log('Seeded preview data into', isMemory ? 'memory adapter' : PREVIEW_DB,
    '— 2 sample products, 1 category, 1 clothing type, 1 placeholder media', media.url);
}

main().catch((e) => {
  console.error('seed-preview failed:', e && e.message);
  process.exitCode = 1;
});

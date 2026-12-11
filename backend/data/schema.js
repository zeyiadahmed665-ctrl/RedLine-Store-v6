'use strict';
/* =========================================================
   backend/data/schema.js — مخطط قاعدة البيانات الجديدة

   قاعدة البيانات القانونية: redline_store
   نسخة الاختبار/المعاينة:   redline_store_preview
   أي اسم تاني (RedLineStore / redline_preview / redline / ...)
   مرفوض صراحة في سكربتات الإعداد والبذرة وفي وقت التشغيل.

   المجموعات:
     products       مستند لكل منتج (من غير variants مضمّنة)
     variants       مستند لكل لون×مقاس، بمخزون وSKU مستقلين
     categories     أقسام (جديد)
     clothingTypes  أنواع ملابس تحت الأقسام (جديد)
     orders         مستند لكل طلب + لقطة بنود + حالة مخزون
     order_dedupe   مطالبة ذرية ضد تكرار نفس الطلب (lease + TTL 20د)
     inventory_movements دفتر حركات مخزون لكل عملية×variant (slice A):
                    intended→applied→committed / aborted / reversed،
                    بعلامات ذرية على مستند الـ variant نفسه
     counters       عداد أرقام الطلبات + دلاء حد المعدل (TTL)
     customers      عميل لكل رقم تليفون (تجميعات مشتقة لا مخزنة)
     settings       مستند وحيد {_id:'store'}
     catalog_meta   مستند وحيد {_id:'catalog'} لإصدار الكتالوج
     media          صور ثنائية ≤4MiB، تُقدَّم من /api/media/:id
     audit_log      سجل تدقيق بسيط (تغيير حالة / حفظ كتالوج)

   ملحوظة: الـ validators والفهارس دي لم تُختبر ضد MongoDB
   حقيقي في هذه المهمة (NOT TESTED) — الاختبارات على محوّل
   الذاكرة فقط.
   ========================================================= */

const CANONICAL_DB = 'redline_store';
const PREVIEW_DB = 'redline_store_preview';
const ALLOWED_DBS = [CANONICAL_DB, PREVIEW_DB];

function assertAllowedDbName(name) {
  const n = String(name || '').trim();
  if (ALLOWED_DBS.indexOf(n) === -1) {
    const e = new Error(
      'Refusing database name "' + n + '". The new data layer only accepts "' +
      CANONICAL_DB + '" (production) or "' + PREVIEW_DB + '" (preview/test). ' +
      'Legacy names such as RedLineStore, redline_preview and redline are explicitly refused.'
    );
    e.code = 'db-name-refused';
    throw e;
  }
  return n;
}

const num = { bsonType: ['int', 'long', 'double'] };
const nonNeg = { bsonType: ['int', 'long', 'double'], minimum: 0 };
const nonNegOrNull = { bsonType: ['int', 'long', 'double', 'null'], minimum: 0 };
const str = { bsonType: 'string' };
const strOrNull = { bsonType: ['string', 'null'] };
const bool = { bsonType: 'bool' };
const dateOrNull = { bsonType: ['date', 'null'] };
const oidOrNull = { bsonType: ['objectId', 'null'] };
const sizeType = { bsonType: ['int', 'long', 'string'] };

function schema(required, properties) {
  /* MongoDB يرفض required فارغة في $jsonSchema — تُحذف الخاصية عند الفراغ */
  const body = { bsonType: 'object', properties };
  if (required && required.length) body.required = required;
  return { $jsonSchema: body };
}

const COLLECTIONS = {
  products: {
    validator: schema(['slug', 'title', 'price', 'version'], {
      slug: str, title: str, titleEn: str, subtitle: str, subtitleEn: str,
      description: str, descriptionEn: str, badge: str,
      price: { bsonType: ['int', 'long', 'double'], minimum: 1 },
      offers: {
        bsonType: 'array',
        items: schema(['qty', 'price'], { qty: nonNeg, price: nonNeg }).$jsonSchema
      },
      sizes: { bsonType: 'array', items: sizeType },
      colors: {
        bsonType: 'array',
        items: schema(['id', 'name'], { id: str, name: str, hex: str }).$jsonSchema
      },
      images: {
        bsonType: 'array',
        items: schema([], {
          mediaId: oidOrNull, externalUrl: strOrNull, alt: str, sort: nonNeg
        }).$jsonSchema
      },
      active: bool, sortOrder: num,
      categoryId: oidOrNull, typeId: oidOrNull,
      /* سياج الكتالوج: epoch آخر materialization لمس المستند،
         وtombstone بدل الحذف الفيزيائي في بروتوكول الحفظ */
      catalogEpoch: nonNeg, catalogDeleted: bool,
      version: nonNeg, createdAt: { bsonType: 'date' }, updatedAt: { bsonType: 'date' }
    }),
    indexes: [
      { key: { slug: 1 }, options: { unique: true } },
      { key: { active: 1, sortOrder: 1 } },
      { key: { categoryId: 1 } },
      { key: { typeId: 1 } }
    ]
  },

  variants: {
    validator: schema(['productId', 'productSlug', 'colorId', 'size', 'version'], {
      productId: { bsonType: 'objectId' }, productSlug: str, colorId: str,
      size: sizeType, sku: str,
      stock: nonNegOrNull, lowStockThreshold: nonNegOrNull,
      active: bool, needsStockCount: bool, stockCountedAt: dateOrNull,
      /* علامات حركات المخزون المطبقة/المسيّجة ('<movementId>:a|f'):
         بتتكتب في نفس تحديث المخزون الذري فإعادة تطبيق الحركة
         no-op. بتتقلّم بعد فترة احتفاظ للحركات النهائية. */
      movementMarks: { bsonType: 'array', items: str },
      /* علامات تسويات مخزون الكتالوج الحتمية
         ('catalog-stock:<committedEpoch>:<slug>|<color>|<size>'):
         ثلاثية الأدمن بتتطبق بالضبط مرة واحدة عند الـ
         materialization وإعادة التطبيق no-op */
      stockAdjustmentMarks: { bsonType: 'array', items: str },
      catalogEpoch: nonNeg, catalogDeleted: bool,
      version: nonNeg, createdAt: { bsonType: 'date' }, updatedAt: { bsonType: 'date' }
    }),
    indexes: [
      { key: { productId: 1, colorId: 1, size: 1 }, options: { unique: true } },
      /* SKU فريد جزئيًا: المتغيرات دلوقتي مستندات مستقلة في قاعدة
         نظيفة، فالفهرس الفريد الجزئي آمن (تحذير الفهرس على SKU
         المضمّن القديم لم يعد ينطبق). SKU فاضي مسموح بتكراره. */
      {
        /* tombstone بيحتفظ بـ sku لكنه خارج الفهرس (catalogDeleted
           false صراحة على كل variant حي من الـ materialization
           أو إدخال المحوّل) فالـ SKU يتحرر لإعادة الاستخدام */
        key: { sku: 1 },
        options: {
          unique: true,
          partialFilterExpression: {
            sku: { $type: 'string', $gt: '' },
            catalogDeleted: false
          }
        }
      },
      { key: { productId: 1 } },
      { key: { productSlug: 1, colorId: 1, size: 1 } },
      {
        key: { stock: 1 },
        options: { partialFilterExpression: { stock: { $type: 'number' } } }
      }
    ]
  },

  categories: {
    validator: schema(['slug', 'name'], {
      slug: str, name: str, nameEn: str, active: bool, sortOrder: num,
      createdAt: { bsonType: 'date' }, updatedAt: { bsonType: 'date' }
    }),
    indexes: [{ key: { slug: 1 }, options: { unique: true } }]
  },

  clothingTypes: {
    validator: schema(['categoryId', 'slug', 'name'], {
      categoryId: { bsonType: 'objectId' }, slug: str, name: str, nameEn: str,
      active: bool, sortOrder: num,
      createdAt: { bsonType: 'date' }, updatedAt: { bsonType: 'date' }
    }),
    indexes: [
      { key: { slug: 1 }, options: { unique: true } },
      { key: { categoryId: 1, active: 1, sortOrder: 1 } }
    ]
  },

  orders: {
    /* required بحد أدنى عمدًا: الطلبات القديمة (legacy) من غير
       status/receivedAt لازم تفضل قابلة للوجود من غير اختلاق. */
    validator: schema(['orderId', 'at', 'phone', 'items', 'total'], {
      orderId: str, idempotencyKey: strOrNull, stockOperationId: strOrNull,
      at: { bsonType: 'date' },
      status: { enum: ['pending', 'received', 'returned'] },
      receivedAt: dateOrNull,
      statusHistory: { bsonType: 'array' },
      stockState: { enum: ['deducted', 'restocked', 'untracked'] },
      name: str, phone: str, governorate: str, governorateLabel: str,
      address: str, notes: str,
      items: { bsonType: 'array' }, itemsKey: str,
      itemsTotal: nonNeg, shippingFee: nonNeg, discountTotal: nonNeg, total: nonNeg,
      lang: str, pageUrl: str, version: nonNeg
    }),
    indexes: [
      { key: { orderId: 1 }, options: { unique: true } },
      {
        key: { idempotencyKey: 1 },
        options: {
          unique: true,
          partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } }
        }
      },
      { key: { phone: 1, at: -1 } },
      { key: { at: -1 } },
      { key: { status: 1, receivedAt: -1 } }
    ]
  },

  order_dedupe: {
    /* createdAt هو مرساة TTL بس (بيتجدّد مع heartbeat والإكمال)؛
       السلطة الحقيقية على الاستبدال هي leaseExpiresAt للمطالبة
       الجارية وcompletedAt+20د للمكتملة — فحذف TTL الكسول أو
       بقاء المستند بعد انتهائه ما يغيّرش القرار أبدًا. */
    validator: schema(['state', 'createdAt'], {
      orderId: strOrNull,
      state: { enum: ['claimed', 'completed'] },
      createdAt: { bsonType: 'date' },
      operationId: strOrNull, idempotencyKey: strOrNull,
      claimToken: strOrNull,
      claimedAt: dateOrNull, completedAt: dateOrNull,
      heartbeatAt: dateOrNull, leaseExpiresAt: dateOrNull,
      expiresAt: dateOrNull
    }),
    indexes: [
      { key: { createdAt: 1 }, options: { expireAfterSeconds: 1200 } },
      { key: { state: 1, leaseExpiresAt: 1 } }
    ]
  },

  inventory_movements: {
    /* سجل لكل عملية×variant: _id حتمي من operationId+variantId+kind.
       الحالات: intended (نية قبل الحركة) → applied (المخزون اتحرك
       والعلامة على الـ variant) → committed (الطلب/الانتقال ثبت)؛
       intended → aborted (اتسيّجت، المخزون ما اتحركش ومستحيل يتحرك)؛
       applied → reversed (حركة عكسية طبّقت الاسترداد). */
    validator: schema(['operationId', 'variantId', 'kind', 'delta', 'state', 'createdAt'], {
      operationId: str, context: str,
      orderId: strOrNull, dedupeKey: strOrNull, idempotencyKey: strOrNull,
      variantId: str, productSlug: strOrNull, colorId: strOrNull,
      size: { bsonType: ['int', 'long', 'string', 'null'] },
      kind: { enum: ['deduct', 'restock'] },
      delta: num, qty: nonNeg,
      state: { enum: ['intended', 'applied', 'committed', 'aborted', 'reversed'] },
      reverses: strOrNull, reversedBy: strOrNull, reason: strOrNull,
      fromVersion: nonNegOrNull, targetStatus: strOrNull, epoch: nonNeg,
      ownerToken: strOrNull, leaseExpiresAt: dateOrNull,
      heartbeatAt: dateOrNull, prunedAt: dateOrNull,
      createdAt: { bsonType: 'date' }, updatedAt: { bsonType: 'date' }
    }),
    indexes: [
      { key: { state: 1, leaseExpiresAt: 1 } },
      { key: { operationId: 1 } },
      { key: { orderId: 1 } },
      {
        key: { idempotencyKey: 1 },
        options: { partialFilterExpression: { idempotencyKey: { $type: 'string', $gt: '' } } }
      },
      { key: { state: 1, updatedAt: 1 } }
    ]
  },

  counters: {
    validator: schema(['seq'], {
      seq: nonNeg, expiresAt: { bsonType: 'date' }
    }),
    indexes: [
      /* TTL على expiresAt بس: مستندات عداد الطلبات معندهاش
         expiresAt فمش بتتلمس؛ دلاء المعدل بس هي اللي بتنتهي. */
      { key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } }
    ]
  },

  customers: {
    validator: schema(['name', 'phones'], {
      name: str,
      phones: { bsonType: 'array', items: str },
      addresses: { bsonType: 'array' },
      firstOrderAt: { bsonType: 'date' }, lastOrderAt: { bsonType: 'date' },
      ordersCount: nonNeg,
      countedOrderIds: { bsonType: 'array', items: str },
      createdAt: { bsonType: 'date' }, updatedAt: { bsonType: 'date' }
    }),
    indexes: [{ key: { lastOrderAt: -1 } }]
  },

  settings: {
    validator: schema(['value', 'version'], {
      value: { bsonType: 'object' }, version: nonNeg,
      updatedAt: { bsonType: 'date' }
    }),
    indexes: []
  },

  catalog_meta: {
    /* سلطة الكتالوج في مستند وحيد:
       committed = لقطة آخر كتالوج ملتزم (القرّاء والأهلية
       للطلب منها حصرًا؛ null بس قبل أول حفظ، وساعتها إعادة
       بناء legacy من المستندات الحية)، committedEpoch = epoch
       الحفظ اللي التزمها، fenceEpoch رتيب الزيادة عند كل
       claim/takeover، وpending = manifest حفظ جارٍ: after
       مرحّلة قبل الـ flip (مفيش كتابة إسقاط قبل الالتزام)،
       وبعد الـ flip state=materializing لحد ما الإسقاط الحي
       يكتمل كتابات مسيّجة بالـ epoch ويتمسح pending. */
    validator: schema(['version'], {
      version: nonNeg, updatedAt: { bsonType: 'date' },
      fenceEpoch: nonNeg,
      committed: {
        bsonType: ['array', 'null'], items: { bsonType: 'object' }
      },
      committedEpoch: nonNeg,
      pending: {
        bsonType: ['object', 'null'],
        required: ['saveId', 'epoch', 'baseVersion', 'targetVersion', 'state', 'leaseExpiresAt', 'after'],
        properties: {
          saveId: str,
          epoch: nonNeg,
          baseVersion: nonNeg,
          targetVersion: nonNeg,
          state: { enum: ['claimed', 'applying', 'materializing', 'recovering'] },
          claimedAt: { bsonType: 'date' },
          leaseExpiresAt: { bsonType: 'date' },
          before: { bsonType: ['array', 'null'], items: { bsonType: 'object' } },
          after: { bsonType: 'array', items: { bsonType: 'object' } }
        }
      }
    }),
    indexes: []
  },

  media: {
    validator: schema(['kind', 'contentType', 'size', 'sha256', 'data'], {
      kind: { enum: ['product', 'banner', 'other'] },
      filename: str, contentType: str, size: nonNeg, sha256: str,
      data: { bsonType: 'binData' },
      width: nonNegOrNull, height: nonNegOrNull, alt: str,
      createdAt: { bsonType: 'date' }
    }),
    indexes: [{ key: { sha256: 1 }, options: { unique: true } }]
  },

  audit_log: {
    validator: schema(['at', 'actor', 'action', 'entity'], {
      at: { bsonType: 'date' }, actor: str, action: str, entity: str,
      entityId: strOrNull, details: { bsonType: 'object' }
    }),
    indexes: [{ key: { at: -1 } }]
  },

  push_subscriptions: {
    /* اشتراكات Web Push لأجهزة المالك (تليفون/متصفح). endpoint فريد. */
    validator: schema(['endpoint', 'keys', 'createdAt'], {
      endpoint: str,
      keys: schema(['p256dh', 'auth'], { p256dh: str, auth: str }).$jsonSchema,
      userAgent: str,
      createdAt: { bsonType: 'date' }, updatedAt: { bsonType: 'date' }
    }),
    indexes: [{ key: { endpoint: 1 }, options: { unique: true } }]
  },

  notification_claims: {
    /* مطالبة exactly-once لكل إشعار (طلب/عبور حد مخزون) — TTL 30 يوم */
    validator: schema(['createdAt'], { createdAt: { bsonType: 'date' } }),
    indexes: [{ key: { createdAt: 1 }, options: { expireAfterSeconds: 2592000 } }]
  }
};

function setupPlan(dbName) {
  assertAllowedDbName(dbName);
  return Object.keys(COLLECTIONS).map((name) => ({
    collection: name,
    validator: COLLECTIONS[name].validator,
    indexes: COLLECTIONS[name].indexes
  }));
}

/* إعداد idempotent: إنشاء المجموعة لو مش موجودة، تطبيق/تحديث
   الـ validator بـ collMod، وإنشاء الفهارس. dryRun بيرجع الخطة
   بس من غير أي اتصال أو كتابة. */
async function setupDatabase(db, dbName, options) {
  const plan = setupPlan(dbName);
  if (options && options.dryRun) return { dryRun: true, dbName, plan };
  if (!db) throw new Error('setupDatabase requires a connected MongoDB Db handle');
  const existing = new Set(
    (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name)
  );
  const done = [];
  for (const step of plan) {
    if (!existing.has(step.collection)) {
      await db.createCollection(step.collection, { validator: step.validator });
    } else {
      await db.command({ collMod: step.collection, validator: step.validator });
    }
    for (const ix of step.indexes) {
      await db.collection(step.collection).createIndex(ix.key, ix.options || {});
    }
    done.push(step.collection);
  }
  return { dryRun: false, dbName, collections: done };
}

module.exports = {
  CANONICAL_DB, PREVIEW_DB, ALLOWED_DBS,
  assertAllowedDbName, COLLECTIONS, setupPlan, setupDatabase
};

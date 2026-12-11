'use strict';
/* =========================================================
   backend/data/interface.js — عقد طبقة البيانات الجديدة

   محوّلان بيطبّقوا نفس البدائيات (primitives) دي بالظبط:
     backend/data/memory.js  (للاختبارات والتجربة المحلية)
     backend/data/mongo.js   (MongoDB حقيقي — NOT TESTED هنا)
   ومنطق المجال (حفظ الكتالوج، وضع الطلب، تغيير الحالة،
   التقارير) مكتوب مرة واحدة في backend/data/domain.js فوق
   البدائيات دي، فالمحوّلان مينحرفوش عن بعض.

   @typedef {Object} DataAdapter
   بدائيات الكتالوج:
     listProductDocs()                       → productDoc[] شامل
                                               tombstones (مرتبة sortOrder)
     listVariantDocs(productIds?)            → variantDoc[] شامل tombstones
     upsertProductDoc(doc, fence?)           → doc؛ مع fence مسيّج
                                               (يرمي code catalog-fenced)
     tombstoneProductDoc(slug, fence)        → {ok, changed, doc?}
     upsertVariantDoc(doc, fence?, stockAdjustment?)
                                             → doc؛ مع fence صفات كتالوج
                                               بس وثلاثية المخزون محفوظة،
                                               وstockAdjustment {mark,stock,
                                               needsStockCount,stockCountedAt}
                                               بيطبق الثلاثية بالضبط مرة
                                               واحدة بشرط غياب العلامة
     tombstoneVariantDoc(variantId, fence)   → {ok, changed, doc?}
     fenceCatalogDocs(fence)                 → {stamped} ختم catalogEpoch
                                               على كل الإسقاط الحي
     deleteProductDoc(slug) / deleteVariantDocs(productId, keepKeys)
                                             → حذف فيزيائي: بذرة/إعداد/
                                               اختبارات بس، مش بروتوكول
     findVariant(slug, colorId, size)        → variantDoc | null (من غير tombstone)
     findVariantWithTombstone(...)           → variantDoc | null (شامل tombstone)
     findVariantById(variantId)              → variantDoc | null (شامل tombstone؛
                                               هوية مخزون الطلبات القديمة)
     getCatalogVersion()                     → int (0 لو مفيش مستند)
     casCatalogVersion(expected)             → مهجور: دايمًا conflict؛
                                               الإصدار بيتحرك عند flip بس
   بروتوكول حفظ الكتالوج (لقطة committed سلطة القرّاء + pending
   مرحّلة + materialization مسيّجة بعد الالتزام):
     getCatalogMeta()                        → {version, fenceEpoch,
                                               committed|null, committedEpoch,
                                               pending|null}
     claimCatalogSave(expected, observedFenceEpoch, pending)
                                             → CAS version+لا pending+fenceEpoch
                                               مرصود؛ يزيد fenceEpoch ذريًا
                                               وpending.epoch=الجديد {ok,epoch}
     patchCatalogPending(saveId, epoch, patch)
                                             → CAS saveId+epoch (state/before/lease)
     flipCatalogSave(saveId, epoch, baseVersion, committed, before, lease)
                                             → CAS نقطة الالتزام: version+1
                                               وcommitted وcommittedEpoch
                                               وpending→materializing
     clearCatalogPending(saveId, epoch)      → CAS saveId+epoch، الإصدار ثابت
     takeoverCatalogPending(oldId, observedFenceEpoch, pending, now)
                                             → CAS saveId+مهلة منتهية+fenceEpoch؛
                                               يزيد fenceEpoch {ok, epoch}
   مواقع كتابة البروتوكول كلها مسيّجة بـ fence {saveId, epoch}
   (مطابقة pending الحالي + catalogEpoch المستند <= epoch):
   claim/patch/flip/clear/takeover في meta، وupsert/tombstone
   منتج وvariant، وتسوية مخزون variant (علامة حتمية
   catalog-stock:<committedEpoch>:<slug>|<color>|<size>)، و
   fenceCatalogDocs عند استرجاع ما قبل الـ flip. الكتابات
   المباشرة من غير fence للبذرة/الإعداد/الاختبارات بس؛ مسار
   المجال دايمًا بيمرر fence. حذف الكتالوج tombstone
   (catalogDeleted/active=false/catalogEpoch) مش فيزيائي عشان
   علامات الحركات/التسويات وهوية مخزون الطلبات تعيش.
   الإعدادات:
     readSettingsState()                     → {value|null, version}
     casSettings(value, expected)            → نفس عقد الإصدار
     writeSettings(value)                    → كتابة غير مشروطة (بذرة/توافق)
   التصنيف:
     listCategories() / upsertCategory(doc) / deleteCategory(id)
     listClothingTypes() / upsertClothingType(doc) / deleteClothingType(id)
     countProductsByType(typeId)             → int (حارس حذف؛ tombstones بره؛
                                               المجال بيعدّ من committed لو موجودة)
     countProductsByCategory(categoryId)     → int
   المخزون (شرطي/ذري):
     deductStock(variantId, qty)  → {ok} — ينجح بس لو stock محسوب وكافي
     restockStock(variantId, qty) → {ok} — يزوّد بس لو stock محسوب
   الطلبات:
     nextOrderSeq(dayKey)                    → int (إعادة محاولة 11000)
     findOrderById(orderId)                  → order | null
     findOrderByIdempotencyKey(key)          → order | null
     insertOrderDoc(doc)                     → يرمي code 11000 عند التكرار
     updateOrderConditional(orderId, expectedVersion, setFields)
                                             → {matched, modified}
     recentOrders(limit)                     → order[] (الأحدث أولًا)
     allOrders(limit)                        → order[] (للتقارير)
   حماية الطلبات:
     claimDedupe(key, now, opts?) → {claimed:true, token} |
                               {claimed:false, existing}
                               مطالبة ذرية بالإدخال مع lease/token:
                               claimed تُستبدل بس بعد انتهاء lease،
                               وcompleted بس بعد 20د من الإكمال.
                               opts: {operationId, idempotencyKey,
                               leaseMs}. إعادة مطالبة نفس operationId
                               تجدّد lease وتلفّ token (fencing).
     renewDedupe(key, token, now, leaseMs) → {ok} مشروط بالـ token
     completeDedupe(key, token, orderId, now) → {ok} مشروط بالـ token
                               (token=null توافق قديم غير مشروط)
     deleteDedupe(key, token?) → {deleted} مشروط لو token موجود
     getDedupe(key)          → doc | null
     listExpiredDedupeClaims(now, limit) → claimed منتهية lease
   دفتر حركات المخزون (inventory_movements):
     insertMovement(doc)     → {created, doc} (_id حتمي؛ التكرار
                               يرجع الموجود بدل ما يرمي)
     getMovement(id) / listMovementsByOperation(operationId)
     listMovementsByOrder(orderId)
     listIncompleteMovements(now, limit) → intended/applied منتهية lease
     listTerminalMovementsBefore(cutoff, limit) → نهائية غير مقلّمة
     transitionMovement(id, expectedStates, setFields, opts?)
                             → {matched, doc} انتقال مشروط ذري؛ opts:
                               {onlyIfLeaseExpiredBefore, ownerToken}
     applyStockMovement(variantId, movementId, delta, opts?)
                             → {applied, reason?} علامة+مخزون في تحديث
                               مستند واحد: إعادة التطبيق no-op
                               ('already')، المسيّجة 'fenced'، النقص
                               'insufficient'، غير المحسوب 'uncounted'،
                               المفقود 'missing'. opts:{requireCounted}
     fenceStockMovement(variantId, movementId)
                             → {fenced, reason?} تسييج ذري بلا مخزون:
                               بعدها الحركة مستحيل تتحرك أبدًا
     pruneMovementMarks(variantId, movementIds) → {modified}
     tryReserveRateSlot(phone, cap, windowMs, now, token)
                             → {ok, count} حجز ذري في نافذة متدحرجة:
                               بيعدّ الحجوزات اللي at >= now-windowMs
                               (شاملة الحد) وبيضيف حجزه بس لو تحت السقف
     releaseRateSlot(phone, token)
                             → يحرّر حجزًا لم يتحول لطلب مسجل
   العملاء/الوسائط/التدقيق:
     getCustomer(phone)
     applyCustomerOrder({phone,name,governorate,address,at,orderId})
                             → upsert ذري واحد؛ orderId يجعل العدّ exactly-once لكل طلب
     insertMedia(doc)        → {doc, created} (إلغاء تكرار بـ sha256)
     findMediaById(id) / findMediaBySha(sha256)
     insertAudit(entry) / listAudit(limit)

   ملحوظات تصميم:
   - مفيش معاملات متعددة المستندات (أمان الباقة المجانية في
     Atlas): وضع الطلب وتغيير الحالة بيستخدموا دفتر حركات
     (inventory_movements) بنية مكتوبة قبل الحركة وعلامة ذرية
     على الـ variant مع تغيير المخزون نفسه، فأي انهيار بين
     الخصم وإدخال الطلب قابل للاسترداد بالضبط مرة واحدة
     (recoverInventory في domain.js) بدل التعويض داخل العملية
     بس. التعويض الفوري لسه موجود كمسار سريع فوق نفس الدفتر.
   - مفيش ترحيل/بذر عند القراءة: القراءات لا تكتب أبدًا.
   - حد المعدل: النافذة المتدحرجة القديمة نفسها — أقصى 4 طلبات
     مسجلة لنفس الرقم خلال آخر 60 دقيقة (at >= now-60m، شاملة
     الحد بالضبط زي $gte القديمة). الحجز الذري بيتحرر لو الطلب
     ما اتسجلش (تكرار/مخزون/busy) فالمستهلَك فعليًا هو الطلبات
     المسجلة بس، زي العدّ القديم من مجموعة الطلبات.
   ========================================================= */

const ORDER_STATUSES = ['pending', 'received', 'returned'];
const DEDUPE_WINDOW_MS = 20 * 60 * 1000;
const RATE_CAP_PER_ROLLING_HOUR = 4; // MAX_PER_HOUR القديم
const RATE_WINDOW_MS = 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
/* دفتر الحركات/المطالبات: lease أطول بكتير من زمن العملية
   الطبيعي (ثوانٍ) وأقصر بكتير من نافذة التكرار، فالانهيار
   بيتحرر بسرعة والعملية الحية ما تتسرقش. */
const MOVEMENT_LEASE_MS = 2 * 60 * 1000;
const DEDUPE_LEASE_MS = 2 * 60 * 1000;
const RECOVERY_THROTTLE_MS = 60 * 1000;
const MOVEMENT_MARK_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function cairoParts(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(date || new Date());
  const g = (t) => (parts.find((p) => p.type === t) || {}).value || '00';
  return { year: g('year'), month: g('month'), day: g('day'), hour: g('hour') };
}

/* yyMMdd بتوقيت القاهرة (لأرقام الطلبات RL-yyMMdd-NNN) */
function cairoDayKey(date) {
  const p = cairoParts(date);
  return p.year.slice(2) + p.month + p.day;
}

/* yyyy-MM-dd بتوقيت القاهرة (دلاء التقارير اليومية) */
function cairoDateKey(date) {
  const p = cairoParts(date);
  return p.year + '-' + p.month + '-' + p.day;
}

module.exports = {
  ORDER_STATUSES, DEDUPE_WINDOW_MS, RATE_CAP_PER_ROLLING_HOUR, RATE_WINDOW_MS,
  MAX_IMAGE_BYTES, cairoDayKey, cairoDateKey,
  MOVEMENT_LEASE_MS, DEDUPE_LEASE_MS, RECOVERY_THROTTLE_MS,
  MOVEMENT_MARK_RETENTION_MS
};

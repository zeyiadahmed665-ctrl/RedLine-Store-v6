'use strict';
/* =========================================================
   tests/idempotency-semantics.test.js — slice B
   دلالات idempotency بدقة + تدقيق lease-fencing (zombie)
   (محوّل الذاكرة فقط؛ مسارات MongoDB الحقيقية NOT TESTED)

   الدلالات المثبتة هنا:
   (a) نفس المفتاح + نفس الحمولة = الطلب الأصلي للأبد،
       حتى بعد نافذة الـ20د وحذف TTL وبعد شهور.
   (b) بعد النافذة بمفتاح مختلف أو من غير مفتاح = طلب
       جديد مشروع وخصم جديد.
   (c) نفس المفتاح + حمولة مختلفة: المفتاح مربوط برقم+
       بنود؛ اختلاف أيهما = invalid (لا طلب غريب ولا تجاهل
       صامت)، واختلاف الاسم/العنوان بس = retry يرجع الأصلي.
   (d) مفتاح قديم معاد استخدامه بعد شهور = (a) بالحرف؛
       منعها مسؤولية العميل (OrderForm) مش السيرفر.

   اختبارات zombie بتثبّت الإصلاحات: إدخال بعد عكس
   الاسترداد يُصلَح تعويضيًا قبل النجاح، عدّ العميل
   exactly-once لكل طلب، وانتقال بعد عكس أثره يُصلَح.
   ========================================================= */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const memory = require('../backend/data/memory');
const domain = require('../backend/data/domain');

const ROOT = path.join(__dirname, '..');
const T0 = new Date('2026-12-10T10:00:00.000Z');
const at = (ms) => new Date(T0.getTime() + ms);
const LEASE = 1000;
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const OPTS = (ms, extra) => ({
  now: at(ms), leaseMs: LEASE, dedupeLeaseMs: LEASE,
  skipRecovery: true, ...(extra || {})
});

let phoneSeq = 0;
const nextPhone = () => '010' + String(40000000 + (++phoneSeq));

async function makeAdapter(stock) {
  const adapter = memory.create();
  const S = adapter._state;
  S.products = []; S.variants = []; S.categories = []; S.clothingTypes = [];
  S.orders = []; S.dedupe = {}; S.counters = {}; S.customers = {};
  S.movements = []; S.media = []; S.audit = [];
  S.settings = null; S.settingsVersion = 0; S.catalogVersion = 0;
  if (S.catalogPending !== undefined) S.catalogPending = null;
  for (const [size, sku, st] of [[32, 'CARGO-32', stock === undefined ? 10 : stock],
                                 [34, 'CARGO-34', 10]]) {
    await adapter.upsertVariantDoc({
      productId: 'aaaaaaaaaaaaaaaaaaaaaaaa', productSlug: 'cargo-pants',
      colorId: 'black', size, sku, stock: st, lowStockThreshold: null,
      active: true, needsStockCount: false,
      stockCountedAt: new Date('2026-12-01T10:00:00.000Z'),
      version: 1, createdAt: T0, updatedAt: T0
    });
  }
  return adapter;
}

function orderInput(overrides) {
  const o = overrides || {};
  const size = o.size || 32;
  const qty = o.qty || 1;
  return {
    name: 'عميل', phone: nextPhone(), governorate: 'القاهرة',
    governorateLabel: 'القاهرة', address: '12 شارع التحرير',
    notes: '', itemsKey: `cargo-pants|black|${size}|${qty}`,
    items: [{
      productId: null, slug: 'cargo-pants', title: 'كارجو',
      colorId: 'black', color: 'أسود', size, qty, linePrice: 650 * qty
    }],
    idempotencyKey: null, lang: 'ar', pageUrl: '',
    ...o, size: undefined, qty: undefined
  };
}

async function stockOf(adapter, size) {
  const v = await adapter.findVariant('cargo-pants', 'black', size || 32);
  return v.stock;
}

/* محوّل يموت عند نداء (نفس أسلوب order-recovery-idempotency) */
function crashAdapter(adapter, method, mode) {
  let dead = false;
  const wrapped = { ...adapter };
  for (const key of Object.keys(adapter)) {
    if (typeof adapter[key] !== 'function') continue;
    wrapped[key] = async (...args) => {
      if (dead) throw new Error('process dead');
      if (key === method) {
        if (mode === 'after') await adapter[key](...args);
        dead = true;
        throw new Error('crash at ' + method);
      }
      return adapter[key](...args);
    };
  }
  return wrapped;
}

/* بوابة: أول نداء للطريقة بيقف لحد ما نحرره — محاكاة عملية
   zombie متجمدة في نص الطريق بينما الاسترداد/توأم بيكمل. */
function gateAdapter(adapter, method) {
  let release;
  let enteredResolve;
  const entered = new Promise((r) => { enteredResolve = r; });
  const gate = new Promise((r) => { release = r; });
  let used = false;
  const wrapped = { ...adapter };
  wrapped[method] = async (...args) => {
    if (!used) {
      used = true;
      enteredResolve();
      await gate;
    }
    return adapter[method](...args);
  };
  return { wrapped, entered, release: () => release() };
}

const recover = (adapter, ms) =>
  domain.recoverInventory(adapter, { now: at(ms), leaseMs: LEASE });

/* ───────── (a) نفس المفتاح للأبد ───────── */

test('(a) same key + identical payload after window, TTL deletion and 180 days returns original forever', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'forever-a' });
  const first = await domain.placeOrder(adapter, input, OPTS(0));
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, undefined);
  assert.equal(await stockOf(adapter), 9);

  /* بعد نافذة الـ20د والمستند لسه موجود */
  const afterWindow = await domain.placeOrder(adapter, input, OPTS(21 * MIN));
  assert.deepEqual(afterWindow,
    { ok: true, id: first.id, duplicate: true, idempotent: true });

  /* بعد حذف TTL فعليًا */
  await adapter._expireDedupe(at(60 * MIN));
  assert.equal(await adapter.getDedupe(input.phone + '|' + input.itemsKey), null);
  const afterTtl = await domain.placeOrder(adapter, input, OPTS(60 * MIN));
  assert.deepEqual(afterTtl,
    { ok: true, id: first.id, duplicate: true, idempotent: true });

  /* بعد 180 يوم: المفتاح ما بينتهيش أبدًا (d) */
  const monthsLater = await domain.placeOrder(adapter, input, OPTS(180 * DAY));
  assert.deepEqual(monthsLater,
    { ok: true, id: first.id, duplicate: true, idempotent: true });

  assert.equal(await stockOf(adapter), 9, 'exactly one deduction ever');
  assert.equal((await adapter.allOrders(10)).length, 1);
  const customer = await adapter.getCustomer(input.phone);
  assert.equal(customer.ordersCount, 1, 'replays do not recount the customer');
});

test('(a) idempotency check runs before the rolling rate cap: replay succeeds at cap, new key gets rate', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'before-rate' });
  const first = await domain.placeOrder(adapter, input, OPTS(0));
  assert.equal(first.ok, true);

  /* املأ سقف المعدل (4) بحجوزات مباشرة عند لحظة الإعادة —
     حجز الطلب الأول نفسه لسه جوه النافذة فبيكفي 3 */
  for (let i = 0; i < 3; i++) {
    const r = await adapter.tryReserveRateSlot(
      input.phone, 4, 60 * MIN, at(30 * MIN), 'fill-' + i);
    assert.equal(r.ok, true);
  }
  const replay = await domain.placeOrder(adapter, input, OPTS(30 * MIN));
  assert.deepEqual(replay,
    { ok: true, id: first.id, duplicate: true, idempotent: true },
    'prior-order return precedes rate reservation');

  const fresh = await domain.placeOrder(adapter,
    orderInput({ phone: input.phone, idempotencyKey: 'before-rate-new', size: 34 }),
    OPTS(30 * MIN));
  assert.deepEqual(fresh, { ok: false, error: 'rate' },
    'a genuinely new order at cap is rate-limited');
});

/* ───────── (b) إعادة شراء مشروعة بعد النافذة ───────── */

test('(b) after the 20min window a different key and no key both create new orders with new deductions', async () => {
  const adapter = await makeAdapter();
  const phone = nextPhone();
  const first = await domain.placeOrder(adapter,
    orderInput({ phone, idempotencyKey: 'reorder-1' }), OPTS(0));
  assert.equal(first.ok, true);
  assert.equal(await stockOf(adapter), 9);

  /* جوه النافذة بمفتاح مختلف: تكرار dedupe — شكله duplicate
     من غير idempotent (التمييز ده على مستوى domain بس؛
     الـ handler بيطلّع duplicate:true في الحالتين) */
  const inside = await domain.placeOrder(adapter,
    orderInput({ phone, idempotencyKey: 'reorder-2' }), OPTS(19 * MIN));
  assert.deepEqual(inside, { ok: true, id: first.id, duplicate: true });
  assert.equal(inside.idempotent, undefined);
  assert.equal(await stockOf(adapter), 9);

  /* بعد النافذة بمفتاح مختلف: طلب جديد مشروع */
  const diffKey = await domain.placeOrder(adapter,
    orderInput({ phone, idempotencyKey: 'reorder-3' }), OPTS(21 * MIN));
  assert.equal(diffKey.ok, true, JSON.stringify(diffKey));
  assert.notEqual(diffKey.id, first.id);
  assert.equal(diffKey.duplicate, undefined);
  assert.equal(await stockOf(adapter), 8, 'second deduction for the reorder');

  /* وبعد نافذة الطلب التاني من غير مفتاح خالص: جديد برضه */
  const noKey = await domain.placeOrder(adapter,
    orderInput({ phone, idempotencyKey: null }), OPTS(42 * MIN));
  assert.equal(noKey.ok, true, JSON.stringify(noKey));
  assert.notEqual(noKey.id, diffKey.id);
  assert.equal(await stockOf(adapter), 7);
  assert.equal((await adapter.allOrders(10)).length, 3);
});

/* ───────── (c) نفس المفتاح + حمولة مختلفة ───────── */

test('(c) same key + different phone/items after completion is invalid; name/address-only retry returns original', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'mismatch-done' });
  const first = await domain.placeOrder(adapter, input, OPTS(0));
  assert.equal(first.ok, true);
  assert.equal(await stockOf(adapter, 32), 9);

  const variants = [
    ['different items', orderInput({
      phone: input.phone, idempotencyKey: 'mismatch-done', size: 34 })],
    ['different qty', orderInput({
      phone: input.phone, idempotencyKey: 'mismatch-done', qty: 3 })],
    ['different address/name', orderInput({
      phone: input.phone, idempotencyKey: 'mismatch-done',
      name: 'شخص آخر', address: '99 شارع مختلف تمامًا' })],
    /* أخطر حالة كانت: رقم غريب ياخد رقم طلب الأصلي.
       حارس الرقم+البنود بيرفضها invalid دلوقتي. */
    ['different phone (stranger)', orderInput({
      idempotencyKey: 'mismatch-done' })]
  ];
  for (const [label, attempt] of variants) {
    const r = await domain.placeOrder(adapter, attempt, OPTS(30 * MIN));
    if (label === 'different address/name') {
      assert.deepEqual(r,
        { ok: true, id: first.id, duplicate: true, idempotent: true }, label);
    } else {
      assert.deepEqual(r, { ok: false, error: 'invalid' }, label);
    }
  }
  assert.equal((await adapter.allOrders(10)).length, 1, 'no new order created');
  assert.equal(await stockOf(adapter, 32), 9);
  assert.equal(await stockOf(adapter, 34), 10, 'mismatched items never deducted');
});

test('(c) same key + different items/qty while the operation is live is refused invalid (intentional)', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'mismatch-live' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  assert.equal(await stockOf(adapter, 32), 9, 'deduction landed, order not yet');

  const diffItems = await domain.placeOrder(adapter, orderInput({
    phone: input.phone, idempotencyKey: 'mismatch-live', size: 34
  }), OPTS(LEASE + 1));
  assert.deepEqual(diffItems, { ok: false, error: 'invalid' },
    'different itemsKey under a live key: identity guard');
  assert.equal(await stockOf(adapter, 34), 10);

  const diffQty = await domain.placeOrder(adapter, orderInput({
    phone: input.phone, idempotencyKey: 'mismatch-live', qty: 2
  }), OPTS(LEASE + 2));
  assert.deepEqual(diffQty, { ok: false, error: 'invalid' },
    'different qty changes itemsKey: identity guard');
  assert.equal(await stockOf(adapter, 32), 9, 'original deduction untouched');
  assert.equal((await adapter.allOrders(10)).length, 0);

  /* الأصلية لسه قابلة للحسم: الاسترداد بيرجع المخزون */
  const summary = await recover(adapter, 2 * LEASE + 3);
  assert.equal(summary.reversed, 1);
  assert.equal(await stockOf(adapter, 32), 10);
});

test('(c) same key + different phone while live is invalid and does not hijack the deduction', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'mismatch-resume-id' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));

  /* نفس البنود والكمية لكن عميل تاني: حارس هوية الاستئناف
     (dedupeKey على الحركات) بيرفض قبل أي إدخال. */
  const stranger = orderInput({
    idempotencyKey: 'mismatch-resume-id',
    name: 'عميل مختلف', address: '1 شارع آخر بعيد'
  });
  const r = await domain.placeOrder(adapter, stranger, OPTS(LEASE + 1));
  assert.deepEqual(r, { ok: false, error: 'invalid' });
  assert.equal((await adapter.allOrders(10)).length, 0, 'no hijacked order');
  assert.equal(await stockOf(adapter), 9, 'original deduction still stands for resume');
  const resumed = await domain.placeOrder(adapter, input, OPTS(LEASE + 2));
  assert.equal(resumed.ok, true, JSON.stringify(resumed));
  assert.equal((await adapter.findOrderById(resumed.id)).phone, input.phone);
  assert.equal(await stockOf(adapter), 9, 'single deduction, original identity');
});

test('(c) same key + different qty after the attempt was terminally reversed is a fresh epoch (intentional)', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'mismatch-epoch' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  await recover(adapter, LEASE + 1);
  assert.equal(await stockOf(adapter), 10, 'reversed: nothing stands');

  /* مفيش طلب ولا حركة حية: المفتاح يقدر يحمل محاولة جديدة
     بكمية مختلفة — ده مسار إعادة المحاولة المشروع بعد فشل */
  const retry = await domain.placeOrder(adapter, orderInput({
    phone: input.phone, idempotencyKey: 'mismatch-epoch', qty: 2
  }), OPTS(LEASE + 2));
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(await stockOf(adapter), 8, 'new epoch deducts the new qty once');
  const movements = await adapter.listMovementsByOperation('idem:mismatch-epoch');
  assert.deepEqual(movements.map((m) => [m.epoch, m.state]).sort(),
    [[0, 'reversed'], [1, 'committed']]);
});

/* ───────── zombie fencing: المثبت الآمن ───────── */

test('zombie dedupe renew/complete/delete after takeover all fail; new claim untouched', async () => {
  const adapter = await makeAdapter();
  const key = '01000000000|items';
  await adapter.claimDedupe(key, at(0), {
    operationId: 'op-1', leaseMs: LEASE, claimToken: 'token-1' });
  const takeover = await adapter.claimDedupe(key, at(LEASE + 1), {
    operationId: 'op-2', leaseMs: LEASE, claimToken: 'token-2' });
  assert.equal(takeover.claimed, true);

  assert.equal((await adapter.renewDedupe(key, 'token-1', at(LEASE + 2), LEASE)).ok, false);
  assert.equal((await adapter.completeDedupe(key, 'token-1', 'RL-X', at(LEASE + 2))).ok, false);
  assert.equal((await adapter.deleteDedupe(key, 'token-1')).deleted, 0);
  const current = await adapter.getDedupe(key);
  assert.equal(current.operationId, 'op-2');
  assert.equal(current.state, 'claimed');
  assert.equal(current.orderId, null);
});

test('zombie apply after fence is blocked by the mark; double apply is exactly-once', async () => {
  const adapter = await makeAdapter();
  const variant = await adapter.findVariant('cargo-pants', 'black', 32);
  const vid = String(variant._id);

  /* حركة اتسيّجت (الاسترداد أجهضها): تطبيق zombie بعدها مستحيل */
  const fence = await adapter.fenceStockMovement(vid, 'mv-zombie-fenced');
  assert.equal(fence.fenced, true);
  const zombieApply = await adapter.applyStockMovement(
    vid, 'mv-zombie-fenced', -1, { requireCounted: true });
  assert.deepEqual(zombieApply, { applied: false, reason: 'fenced' });
  assert.equal(await stockOf(adapter), 10);

  /* وتطبيق نفس الحركة مرتين: التانية already من غير خصم */
  const once = await adapter.applyStockMovement(vid, 'mv-once', -2, { requireCounted: true });
  assert.equal(once.applied, true);
  const twice = await adapter.applyStockMovement(vid, 'mv-once', -2, { requireCounted: true });
  assert.deepEqual(twice, { applied: false, reason: 'already' });
  assert.equal(await stockOf(adapter), 8, 'exactly one delta per movement id');
});

test('movement claim after recovery takeover: lease and owner-snapshot guards fail for zombie', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'zombie-claim' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'before');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  const [movement] = await adapter.listMovementsByOperation('idem:zombie-claim');
  assert.equal(movement.state, 'intended');

  /* الاسترداد بيطالب بعد انتهاء lease */
  const claim = await adapter.transitionMovement(movement._id,
    ['intended', 'applied'],
    { ownerToken: 'recovery', leaseExpiresAt: at(LEASE + 10000),
      heartbeatAt: at(LEASE + 1), updatedAt: at(LEASE + 1) },
    { onlyIfLeaseExpiredBefore: at(LEASE + 1) });
  assert.equal(claim.matched, 1);

  /* مطالبة zombie بنفس الحارس بتفشل طول lease الاسترداد حية */
  const zombieClaim = await adapter.transitionMovement(movement._id,
    ['intended', 'applied'],
    { ownerToken: 'zombie', leaseExpiresAt: at(LEASE + 20000),
      heartbeatAt: at(LEASE + 2), updatedAt: at(LEASE + 2) },
    { onlyIfLeaseExpiredBefore: at(LEASE + 2) });
  assert.equal(zombieClaim.matched, 0);

  /* ختم domain (setMovementState) بيمرر ownerToken المرصود
     كحارس CAS: zombie مالكه القديم ما يقدرش يختم فوق
     مطالبة الاسترداد. */
  const zombieStamp = await adapter.transitionMovement(movement._id,
    ['intended'],
    { state: 'applied', ownerToken: 'zombie', updatedAt: at(LEASE + 3) },
    { ownerToken: movement.ownerToken });
  assert.equal(zombieStamp.matched, 0,
    'owner-snapshot guard: stale stamp fails after takeover');
  assert.equal(await stockOf(adapter), 10, 'no stock moved by the stamp itself');
});

test('zombie placeOrder retry after recovery reversed movements: new epoch, exactly one net deduction', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'zombie-resume-reversed' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  assert.equal(await stockOf(adapter), 9);
  await recover(adapter, LEASE + 1);
  assert.equal(await stockOf(adapter), 10, 'recovery reversed the crashed deduction');

  const retry = await domain.placeOrder(adapter, input, OPTS(LEASE + 2));
  assert.equal(retry.ok, true);
  assert.equal(await stockOf(adapter), 9, 'one net deduction across crash+recovery+retry');
  assert.equal((await adapter.allOrders(10)).length, 1);
});

/* ───────── zombie fencing: إصلاحات ما بعد الحسم ───────── */

test('zombie inserts order after recovery reversed its deduction — post-insert repair re-deducts before success', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'zombie-insert' });
  const gate = gateAdapter(adapter, 'insertOrderDoc');
  const zombiePromise = domain.placeOrder(gate.wrapped, input, OPTS(0));
  await gate.entered; /* zombie عدّى فحص الملكية ووقف قبل الإدخال */
  assert.equal(await stockOf(adapter), 9, 'deduction applied');

  /* lease انتهت والاسترداد حسم: عكس الخصم وحرر dedupe */
  const summary = await recover(adapter, LEASE + 1);
  assert.equal(summary.reversed, 1);
  assert.equal(await stockOf(adapter), 10, 'deduction reversed by recovery');

  gate.release();
  const zombie = await zombiePromise;
  assert.equal(zombie.ok, true, 'zombie still reports success');
  const order = await adapter.findOrderById(zombie.id);
  assert.ok(order, 'order landed after its deduction was reversed');
  assert.equal(order.stockState, 'deducted');
  assert.equal(await stockOf(adapter), 9,
    'post-insert repair re-deducted exactly once before success');
  const [movement] = await adapter.listMovementsByOperation('idem:zombie-insert');
  assert.equal(movement.state, 'reversed');

  /* وإعادة نفس المفتاح بعدها no-op: الإصلاح حصل خلاص */
  const replay = await domain.placeOrder(adapter, input, OPTS(LEASE + 2));
  assert.deepEqual(replay,
    { ok: true, id: zombie.id, duplicate: true, idempotent: true });
  assert.equal(await stockOf(adapter), 9, 'replay repairs the missing deduction');
});

test('twin resume + zombie insert counts the customer exactly once for one order', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'zombie-twin' });
  const gate = gateAdapter(adapter, 'insertOrderDoc');
  const zombiePromise = domain.placeOrder(gate.wrapped, input, OPTS(0));
  await gate.entered;

  /* توأم بنفس المفتاح بعد انتهاء lease: بيستأنف ويدخل الطلب */
  const twin = await domain.placeOrder(adapter, input, OPTS(LEASE + 1));
  assert.equal(twin.ok, true, JSON.stringify(twin));
  assert.equal((await adapter.getCustomer(input.phone)).ordersCount, 1);

  /* zombie بيصحى: إدخاله بيصطدم بالفهرس الفريد ويلاقي
     الطلب بنفس operationId؛ عدّ العميل exactly-once بـ
     countedOrderIds فما بيتحسبش تاني. */
  gate.release();
  const zombie = await zombiePromise;
  assert.equal(zombie.ok, true);
  assert.equal(zombie.id, twin.id);
  assert.equal((await adapter.allOrders(10)).length, 1);
  assert.equal(await stockOf(adapter), 9, 'stock exactly once');
  assert.equal((await adapter.getCustomer(input.phone)).ordersCount, 1,
    'customer counted exactly once per orderId');
});

test('zombie transition lands after recovery reversed its restock — post-land repair restores stock', async () => {
  const adapter = await makeAdapter();
  const placed = await domain.placeOrder(
    adapter, orderInput({ idempotencyKey: 'zombie-transition' }), OPTS(0));
  assert.equal(placed.ok, true);
  assert.equal(await stockOf(adapter), 9);

  const gate = gateAdapter(adapter, 'updateOrderConditional');
  const zombiePromise = domain.transitionOrder(
    gate.wrapped, placed.id, 'returned', 'admin', OPTS(10));
  await gate.entered; /* restock اتطبق، الانتقال لسه ما ثبتش */
  assert.equal(await stockOf(adapter), 10, 'restock applied');

  /* الاسترداد: الانتقال ما ثبتش (version زي ما هو) فبيعكس
     الـ restock ويرجع المخزون مخصومًا */
  const summary = await recover(adapter, 10 + LEASE + 1);
  assert.equal(summary.reversed, 1);
  assert.equal(await stockOf(adapter), 9, 'restock reversed by recovery');

  /* zombie بيكمل: حارس version لسه بيطابق (الاسترداد ما
     لمسش الطلب) فالانتقال بيقع فوق restock معكوس */
  gate.release();
  const zombie = await zombiePromise;
  assert.equal(zombie.ok, true);
  const order = await adapter.findOrderById(placed.id);
  assert.equal(order.status, 'returned');
  assert.equal(order.stockState, 'restocked');
  assert.equal(await stockOf(adapter), 10,
    'post-land repair re-restocked exactly once before success');

  /* وإعادة نفس الانتقال no-op والمخزون ثابت */
  const again = await domain.transitionOrder(
    adapter, placed.id, 'returned', 'admin', OPTS(10 + LEASE + 2));
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
  assert.equal(await stockOf(adapter), 10);
});

test('FLAGGED (theoretical): pruned movement marks let a >retention zombie re-apply an aborted movement', async () => {
  const adapter = await makeAdapter();
  const variant = await adapter.findVariant('cargo-pants', 'black', 32);
  const vid = String(variant._id);
  await adapter.fenceStockMovement(vid, 'mv-old-aborted');
  const blocked = await adapter.applyStockMovement(
    vid, 'mv-old-aborted', -1, { requireCounted: true });
  assert.equal(blocked.reason, 'fenced');

  /* بعد تقليم العلامات (احتفاظ 7 أيام) الحارس بيختفي:
     zombie متجمد أطول من الاحتفاظ يقدر يطبق حركة مجهضة.
     نفس حدّ الـ fencing الموثق للكتالوج، بمهلة أطول. */
  await adapter.pruneMovementMarks(vid, ['mv-old-aborted']);
  const zombieApply = await adapter.applyStockMovement(
    vid, 'mv-old-aborted', -1, { requireCounted: true });
  assert.equal(zombieApply.applied, true,
    'pinned: mark pruning removes the fence (see report)');
  assert.equal(await stockOf(adapter), 9);
});

/* ───────── عميل OrderForm (source-level، بصراحة) ─────────
   مفيش نمط اختبار مكوّنات React في الريبو؛ النمط الموجود
   (data-layer checkout client) source-level، فده زيه:
   بيثبّت وجود آلية دورة حياة المفتاح مش سلوك متصفح حي. */

test('OrderForm generates a per-attempt idempotency key and sends it (source-level pin)', () => {
  const src = fs.readFileSync(
    path.join(ROOT, 'app/components/OrderForm.js'), 'utf8');
  assert.match(src, /crypto\.randomUUID\(\)/, 'key generation via randomUUID');
  assert.match(src, /idempotencyKey: attemptKeyFor\(payloadFingerprint\(core\)\)/,
    'key bound to the material-payload fingerprint and sent in the body');
  assert.match(src, /sessionStorage\.getItem\(ATTEMPT_KEY\)/,
    'attempt persisted across reload in sessionStorage (tab-scoped)');
  assert.match(src, /stored\.fingerprint === fingerprint/,
    'reuse only for the identical payload');
  assert.match(src, /stored\.expiresAt > now/,
    'reuse only inside the attempt TTL (no stale-key reuse)');
  assert.match(src, /clearAttemptKey\(\); \/\/ النجاح/,
    'key cleared on success so the next purchase is a new attempt');
});

test('order handler maps both duplicate kinds to duplicate:true without exposing idempotent (source-level pin)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'backend/order.js'), 'utf8');
  assert.match(src, /if \(result\.duplicate\) out\.duplicate = true;/);
  assert.ok(!/out\.idempotent/.test(src),
    'handler does not distinguish idempotent replay from dedupe duplicate');
  assert.match(src, /body\.idempotencyKey \|\| \(req\.headers && req\.headers\['x-idempotency-key'\]\)/,
    'key accepted from body or header');
});

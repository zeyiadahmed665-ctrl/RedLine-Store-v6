'use strict';
/* =========================================================
   tests/order-recovery-idempotency.test.js — slice A
   دفتر حركات المخزون + الاسترداد + idempotency/TTL
   (محوّل الذاكرة فقط؛ مسارات MongoDB الحقيقية NOT TESTED)

   الانهيار بيتحاكى بمحوّل "يموت" عند حد معين: بعد نقطة
   الانهيار كل نداء بيرمي، فالتعويض داخل العملية ما يقدرش
   يكتب حاجة — زي موت العملية بالضبط. الاسترداد بعدها لازم
   يحسم الحالة بالضبط مرة واحدة.
   ========================================================= */

const test = require('node:test');
const assert = require('node:assert/strict');

const memory = require('../backend/data/memory');
const domain = require('../backend/data/domain');
const { COLLECTIONS } = require('../backend/data/schema');

const T0 = new Date('2026-12-10T10:00:00.000Z');
const at = (ms) => new Date(T0.getTime() + ms);
const LEASE = 1000;
const OPTS = (ms, extra) => ({
  now: at(ms), leaseMs: LEASE, dedupeLeaseMs: LEASE,
  skipRecovery: true, ...(extra || {})
});

let phoneSeq = 0;
const nextPhone = () => '010' + String(30000000 + (++phoneSeq));

async function makeAdapter(stock) {
  const adapter = memory.create();
  const S = adapter._state;
  S.products = []; S.variants = []; S.categories = []; S.clothingTypes = [];
  S.orders = []; S.dedupe = {}; S.counters = {}; S.customers = {};
  S.movements = []; S.media = []; S.audit = [];
  S.settings = null; S.settingsVersion = 0; S.catalogVersion = 0;
  if (S.catalogPending !== undefined) S.catalogPending = null;
  await adapter.upsertVariantDoc({
    productId: 'aaaaaaaaaaaaaaaaaaaaaaaa', productSlug: 'cargo-pants',
    colorId: 'black', size: 32, sku: 'CARGO-32',
    stock: stock === undefined ? 5 : stock, lowStockThreshold: null,
    active: true, needsStockCount: false,
    stockCountedAt: new Date('2026-12-01T10:00:00.000Z'),
    version: 1, createdAt: T0, updatedAt: T0
  });
  await adapter.upsertVariantDoc({
    productId: 'aaaaaaaaaaaaaaaaaaaaaaaa', productSlug: 'cargo-pants',
    colorId: 'black', size: 34, sku: 'CARGO-34',
    stock: 1, lowStockThreshold: null,
    active: true, needsStockCount: false,
    stockCountedAt: new Date('2026-12-01T10:00:00.000Z'),
    version: 1, createdAt: T0, updatedAt: T0
  });
  return adapter;
}

function orderInput(overrides) {
  return {
    name: 'عميل', phone: nextPhone(), governorate: 'القاهرة',
    governorateLabel: 'القاهرة', address: '12 شارع التحرير',
    notes: '', itemsKey: 'cargo-pants|black|32|1',
    items: [{
      productId: null, slug: 'cargo-pants', title: 'كارجو',
      colorId: 'black', color: 'أسود', size: 32, qty: 1, linePrice: 650
    }],
    idempotencyKey: null, lang: 'ar', pageUrl: '',
    ...(overrides || {})
  };
}

async function stockOf(adapter, size) {
  const v = await adapter.findVariant('cargo-pants', 'black', size || 32);
  return v.stock;
}

/* محوّل يموت عند نداء معين: mode 'before' يرمي قبل التنفيذ،
   'after' ينفذ (الكتابة ثبتت) وبعدين يرمي — وبعدها كل نداء
   يرمي فمفيش تعويض يقدر يكتب. */
function crashAdapter(adapter, method, mode, predicate) {
  let dead = false;
  const wrapped = { ...adapter };
  for (const key of Object.keys(adapter)) {
    if (typeof adapter[key] !== 'function') continue;
    wrapped[key] = async (...args) => {
      if (dead) throw new Error('process dead');
      if (key === method && (!predicate || predicate(...args))) {
        if (mode === 'after') await adapter[key](...args);
        dead = true;
        throw new Error('crash at ' + method);
      }
      return adapter[key](...args);
    };
  }
  return wrapped;
}

/* نداء واحد يرمي بعد التنفيذ وبعدين الاتصال يرجع (drop) */
function dropOnceAdapter(adapter, method) {
  let dropped = false;
  const wrapped = { ...adapter };
  wrapped[method] = async (...args) => {
    const r = await adapter[method](...args);
    if (!dropped) { dropped = true; throw new Error('connection drop after write'); }
    return r;
  };
  return wrapped;
}

const recover = (adapter, ms) =>
  domain.recoverInventory(adapter, { now: at(ms), leaseMs: LEASE });

/* ───────────────── مخطط ───────────────── */

test('schema: inventory_movements exists, idempotency unique index, dedupe TTL kept', () => {
  assert.ok(COLLECTIONS.inventory_movements, 'ledger collection defined');
  const idem = COLLECTIONS.orders.indexes.find((i) => i.key.idempotencyKey === 1);
  assert.equal(idem.options.unique, true);
  assert.ok(idem.options.partialFilterExpression);
  const ttl = COLLECTIONS.order_dedupe.indexes.find(
    (i) => i.options && i.options.expireAfterSeconds === 1200);
  assert.ok(ttl, 'dedupe TTL index retained as garbage collection only');
  assert.ok(COLLECTIONS.variants.validator.$jsonSchema.properties.movementMarks);
});

/* ───────────────── انهيارات إنشاء الطلب ───────────────── */

test('crash before deduction: recovery aborts intent, stock untouched, retry succeeds', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'crash-before' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'before');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  assert.equal(await stockOf(adapter), 5);
  assert.equal((await adapter.allOrders(10)).length, 0);
  let movements = await adapter.listMovementsByOperation('idem:crash-before');
  assert.equal(movements.length, 1);
  assert.equal(movements[0].state, 'intended');

  const summary = await recover(adapter, LEASE + 1);
  assert.equal(summary.aborted, 1);
  assert.equal(await stockOf(adapter), 5);
  movements = await adapter.listMovementsByOperation('idem:crash-before');
  assert.equal(movements[0].state, 'aborted');
  assert.equal(await adapter.getDedupe(input.phone + '|' + input.itemsKey), null,
    'expired dedupe claim released by recovery');

  const retry = await domain.placeOrder(adapter, input, OPTS(LEASE + 2));
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(await stockOf(adapter), 4, 'exactly one deduction after retry');
  assert.equal((await adapter.allOrders(10)).length, 1);
});

test('crash after deduction before order insert: recovery restores exactly once, twice is no-op', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'crash-after-deduct' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  assert.equal(await stockOf(adapter), 4, 'deduction landed before crash');
  assert.equal((await adapter.allOrders(10)).length, 0);

  const first = await recover(adapter, LEASE + 1);
  assert.equal(first.reversed, 1);
  assert.equal(await stockOf(adapter), 5, 'stock restored');

  const second = await recover(adapter, LEASE + 2);
  assert.equal(second.examined, 0, 'second sweep is a no-op');
  assert.equal(second.reversed + second.aborted + second.committed, 0);
  assert.equal(await stockOf(adapter), 5, 'no double restore');

  const retry = await domain.placeOrder(adapter, input, OPTS(LEASE + 3));
  assert.equal(retry.ok, true);
  assert.equal(await stockOf(adapter), 4);
  assert.equal((await adapter.allOrders(10)).length, 1);
});

test('crash after order insert before commit marking: recovery commits, replay is duplicate', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'crash-after-insert' });
  const crashing = crashAdapter(adapter, 'insertOrderDoc', 'after');
  const r = await domain.placeOrder(crashing, input, OPTS(0));
  assert.equal(r.ok, false, 'dead process cannot confirm');
  assert.equal((await adapter.allOrders(10)).length, 1, 'order actually landed');
  assert.equal(await stockOf(adapter), 4);
  let movements = await adapter.listMovementsByOperation('idem:crash-after-insert');
  assert.equal(movements[0].state, 'applied', 'not yet commit-marked');

  const summary = await recover(adapter, LEASE + 1);
  assert.equal(summary.committed, 1);
  movements = await adapter.listMovementsByOperation('idem:crash-after-insert');
  assert.equal(movements[0].state, 'committed');
  const dedupe = await adapter.getDedupe(input.phone + '|' + input.itemsKey);
  assert.equal(dedupe.state, 'completed', 'recovery completes dedupe for landed order');
  assert.ok(dedupe.orderId);

  const replay = await domain.placeOrder(adapter, input, OPTS(LEASE + 2));
  assert.equal(replay.ok, true);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.id, dedupe.orderId);
  assert.equal(await stockOf(adapter), 4, 'single deduction');
  assert.equal((await adapter.allOrders(10)).length, 1);
});

test('retry with same key after lease expiry resumes deduction without double-deduct', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'resume-me' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  assert.equal(await stockOf(adapter), 4);

  /* إعادة المحاولة قبل انتهاء lease: busy من غير خصم تاني */
  const early = await domain.placeOrder(adapter, input, OPTS(LEASE - 1));
  assert.deepEqual(early, { ok: false, error: 'busy' });
  assert.equal(await stockOf(adapter), 4);

  /* بعد انتهاء lease: استئناف نفس الحركة وإكمال الطلب */
  const retry = await domain.placeOrder(adapter, input, OPTS(LEASE + 1));
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(await stockOf(adapter), 4, 'resumed, not re-deducted');
  assert.equal((await adapter.allOrders(10)).length, 1);
  const movements = await adapter.listMovementsByOperation('idem:resume-me');
  assert.equal(movements.length, 1);
  assert.equal(movements[0].state, 'committed');
});

test('resume with different items under same key is refused invalid, original still recoverable', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'resume-mismatch' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  assert.equal(await stockOf(adapter, 32), 4);

  const different = orderInput({
    phone: input.phone, idempotencyKey: 'resume-mismatch',
    itemsKey: 'cargo-pants|black|34|1',
    items: [{ productId: null, slug: 'cargo-pants', title: 'كارجو', colorId: 'black', color: 'أسود', size: 34, qty: 1, linePrice: 650 }]
  });
  const r = await domain.placeOrder(adapter, different, OPTS(LEASE + 1));
  assert.deepEqual(r, { ok: false, error: 'invalid' });
  assert.equal((await adapter.allOrders(10)).length, 0);
  assert.equal(await stockOf(adapter, 34), 1, 'no deduction for the mismatched retry');

  const summary = await recover(adapter, LEASE + 2);
  assert.equal(summary.reversed, 1);
  assert.equal(await stockOf(adapter, 32), 5);
});

test('concurrent duplicate submissions with same key: one order, one deduction', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'concurrent-1' });
  const [a, b] = await Promise.all([
    domain.placeOrder(adapter, input, OPTS(0)),
    domain.placeOrder(adapter, input, OPTS(0))
  ]);
  const oks = [a, b].filter((r) => r.ok);
  assert.equal(oks.length, 1, JSON.stringify([a, b]));
  const other = [a, b].find((r) => !r.ok);
  assert.equal(other.error, 'busy');
  assert.equal((await adapter.allOrders(10)).length, 1);
  assert.equal(await stockOf(adapter), 4);
});

test('two concurrent recovery sweeps restore exactly once', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'concurrent-recovery' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  assert.equal(await stockOf(adapter), 4);

  const [s1, s2] = await Promise.all([
    recover(adapter, LEASE + 1),
    recover(adapter, LEASE + 1)
  ]);
  assert.equal(await stockOf(adapter), 5, 'exactly one restore');
  assert.equal(s1.reversed + s2.reversed, 1);
  const movements = await adapter.listMovementsByOperation('idem:concurrent-recovery');
  assert.equal(movements[0].state, 'reversed');
});

test('connection drop after order insert (adapter alive): landed order wins, no compensation', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'drop-insert' });
  const dropping = dropOnceAdapter(adapter, 'insertOrderDoc');
  const r = await domain.placeOrder(dropping, input, OPTS(0));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(await stockOf(adapter), 4);
  assert.equal((await adapter.allOrders(10)).length, 1);
  const movements = await adapter.listMovementsByOperation('idem:drop-insert');
  assert.equal(movements[0].state, 'committed');
});

test('connection drop after stock deduction (adapter alive): compensation reverses via ledger, retry ok', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'drop-deduct' });
  const dropping = dropOnceAdapter(adapter, 'applyStockMovement');
  await assert.rejects(() => domain.placeOrder(dropping, input, OPTS(0)));
  assert.equal(await stockOf(adapter), 5, 'compensation restored stock');
  assert.equal((await adapter.allOrders(10)).length, 0);
  const movements = await adapter.listMovementsByOperation('idem:drop-deduct');
  assert.equal(movements[0].state, 'reversed');

  const retry = await domain.placeOrder(adapter, input, OPTS(1));
  assert.equal(retry.ok, true);
  assert.equal(await stockOf(adapter), 4);
  assert.equal((await adapter.allOrders(10)).length, 1);
});

test('multi-line insufficient stock reverses earlier line through the ledger', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({
    idempotencyKey: 'multi-line',
    itemsKey: 'cargo-pants|black|32|1 ~ cargo-pants|black|34|2',
    items: [
      { productId: null, slug: 'cargo-pants', title: 'كارجو', colorId: 'black', color: 'أسود', size: 32, qty: 1, linePrice: 650 },
      { productId: null, slug: 'cargo-pants', title: 'كارجو', colorId: 'black', color: 'أسود', size: 34, qty: 2, linePrice: 1200 }
    ]
  });
  const r = await domain.placeOrder(adapter, input, OPTS(0));
  assert.equal(r.ok, false); assert.equal(r.error, 'stock'); assert.ok(r.failedLine, 'failed combination detail');
  assert.equal(await stockOf(adapter, 32), 5, 'first line restored');
  assert.equal(await stockOf(adapter, 34), 1);
  const movements = await adapter.listMovementsByOperation('idem:multi-line');
  assert.deepEqual(movements.map((m) => m.state).sort(), ['aborted', 'reversed']);
  assert.equal((await adapter.allOrders(10)).length, 0);
});

/* ───────────────── انتقالات الحالة ───────────────── */

test('crash during returned-restore: recovery undoes partial restore, retry restocks exactly once', async () => {
  const adapter = await makeAdapter();
  const placed = await domain.placeOrder(
    adapter, orderInput({ idempotencyKey: 'return-crash' }), OPTS(0));
  assert.equal(placed.ok, true);
  assert.equal(await stockOf(adapter), 4);

  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.transitionOrder(
    crashing, placed.id, 'returned', 'admin', OPTS(10)));
  assert.equal(await stockOf(adapter), 5, 'restock landed before crash');
  let order = await adapter.findOrderById(placed.id);
  assert.equal(order.status, 'pending', 'transition did not land');
  assert.equal(order.stockState, 'deducted');

  const summary = await recover(adapter, 10 + LEASE + 1);
  assert.equal(summary.reversed, 1, 'partial restore reversed');
  assert.equal(await stockOf(adapter), 4, 'back to deducted-consistent stock');

  const retry = await domain.transitionOrder(
    adapter, placed.id, 'returned', 'admin', OPTS(10 + LEASE + 2));
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(await stockOf(adapter), 5, 'restocked exactly once net');
  order = await adapter.findOrderById(placed.id);
  assert.equal(order.status, 'returned');
  assert.equal(order.stockState, 'restocked');

  const again = await domain.transitionOrder(
    adapter, placed.id, 'returned', 'admin', OPTS(10 + LEASE + 3));
  assert.equal(again.ok, true);
  assert.equal(await stockOf(adapter), 5, 'double return does not double-restock');
});

test('crash after transition landed before commit marking: recovery commits, no double restock', async () => {
  const adapter = await makeAdapter();
  const placed = await domain.placeOrder(
    adapter, orderInput({ idempotencyKey: 'return-landed' }), OPTS(0));
  const crashing = crashAdapter(adapter, 'updateOrderConditional', 'after');
  await assert.rejects(() => domain.transitionOrder(
    crashing, placed.id, 'returned', 'admin', OPTS(10)));
  let order = await adapter.findOrderById(placed.id);
  assert.equal(order.status, 'returned', 'transition landed');
  assert.equal(await stockOf(adapter), 5);

  const summary = await recover(adapter, 10 + LEASE + 1);
  assert.equal(summary.committed, 1);
  assert.equal(await stockOf(adapter), 5, 'restock stands exactly once');
  const movements = await adapter.listMovementsByOrder(placed.id);
  const restock = movements.find((m) => m.context === 'order-return');
  assert.equal(restock.state, 'committed');
});

test('returned then re-received re-deducts through ledger exactly once', async () => {
  const adapter = await makeAdapter();
  const placed = await domain.placeOrder(
    adapter, orderInput({ idempotencyKey: 'rededuct-1' }), OPTS(0));
  await domain.transitionOrder(adapter, placed.id, 'returned', 'admin', OPTS(10));
  assert.equal(await stockOf(adapter), 5);
  const r = await domain.transitionOrder(
    adapter, placed.id, 'received', 'admin', OPTS(20));
  assert.equal(r.ok, true);
  assert.equal(await stockOf(adapter), 4);
  const movements = await adapter.listMovementsByOrder(placed.id);
  assert.ok(movements.every((m) => m.state === 'committed'),
    JSON.stringify(movements.map((m) => [m.context, m.state])));
});

/* ───────────────── dedupe / TTL ───────────────── */

test('dedupe lease: replacement only after lease expiry; zombie token loses all rights', async () => {
  const adapter = await makeAdapter();
  const key = '01000000000|items';
  const first = await adapter.claimDedupe(key, at(0), {
    operationId: 'op-1', leaseMs: LEASE, claimToken: 'token-1'
  });
  assert.equal(first.claimed, true);

  const during = await adapter.claimDedupe(key, at(LEASE - 1), {
    operationId: 'op-2', leaseMs: LEASE, claimToken: 'token-2'
  });
  assert.equal(during.claimed, false, 'live lease cannot be stolen');

  const after = await adapter.claimDedupe(key, at(LEASE + 1), {
    operationId: 'op-2', leaseMs: LEASE, claimToken: 'token-2'
  });
  assert.equal(after.claimed, true, 'expired lease is replaceable');

  assert.equal((await adapter.renewDedupe(key, 'token-1', at(LEASE + 2), LEASE)).ok, false);
  assert.equal((await adapter.completeDedupe(key, 'token-1', 'RL-X', at(LEASE + 2))).ok, false);
  assert.equal((await adapter.deleteDedupe(key, 'token-1')).deleted, 0);
  const current = await adapter.getDedupe(key);
  assert.equal(current.operationId, 'op-2', 'zombie did not touch the new claim');
});

test('completed dedupe window: duplicate inside 20min, reorder after — lingering or TTL-deleted', async () => {
  const adapter = await makeAdapter();
  const phone = nextPhone();
  const first = await domain.placeOrder(
    adapter, orderInput({ phone, idempotencyKey: 'window-1' }), OPTS(0));
  assert.equal(first.ok, true);
  assert.equal(await stockOf(adapter), 4);

  const dup = await domain.placeOrder(
    adapter, orderInput({ phone, idempotencyKey: 'window-2' }), OPTS(19 * 60 * 1000));
  assert.equal(dup.ok, true);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.id, first.id);
  assert.equal(await stockOf(adapter), 4);

  /* المستند لسه موجود بعد النافذة (TTL كسول): القرار بالطابع */
  const reorder = await domain.placeOrder(
    adapter, orderInput({ phone, idempotencyKey: 'window-3' }), OPTS(21 * 60 * 1000));
  assert.equal(reorder.ok, true, JSON.stringify(reorder));
  assert.notEqual(reorder.id, first.id);
  assert.equal(await stockOf(adapter), 3);

  /* وبعد حذف TTL فعليًا نفس النتيجة */
  const phone2 = nextPhone();
  const a = await domain.placeOrder(
    adapter, orderInput({ phone: phone2, idempotencyKey: 'window-4' }),
    OPTS(22 * 60 * 1000));
  assert.equal(a.ok, true);
  await adapter._expireDedupe(at(43 * 60 * 1000));
  assert.equal(await adapter.getDedupe(phone2 + '|cargo-pants|black|32|1'), null);
  const b = await domain.placeOrder(
    adapter, orderInput({ phone: phone2, idempotencyKey: 'window-5' }),
    OPTS(43 * 60 * 1000));
  assert.equal(b.ok, true);
  assert.notEqual(b.id, a.id);
});

test('idempotency replay after dedupe TTL expiry still returns original (unique key guard)', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'forever-key' });
  const first = await domain.placeOrder(adapter, input, OPTS(0));
  assert.equal(first.ok, true);
  await adapter._expireDedupe(at(60 * 60 * 1000));
  assert.equal(await adapter.getDedupe(input.phone + '|' + input.itemsKey), null);
  const replay = await domain.placeOrder(adapter, input, OPTS(60 * 60 * 1000));
  assert.equal(replay.ok, true);
  assert.equal(replay.duplicate, true);
  assert.equal(replay.id, first.id, 'TTL expiry never permits a duplicate order');
  assert.equal(await stockOf(adapter), 4);
  assert.equal((await adapter.allOrders(10)).length, 1);
});

test('TTL deletion of a claimed dedupe mid-flight does not permit double deduction', async () => {
  const adapter = await makeAdapter();
  const input = orderInput({ idempotencyKey: 'ttl-mid-flight' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, input, OPTS(0)));
  assert.equal(await stockOf(adapter), 4);

  /* TTL مسح مطالبة التكرار خالص والعملية الأصلية ميتة */
  await adapter._expireDedupe(at(21 * 60 * 1000));
  assert.equal(await adapter.getDedupe(input.phone + '|' + input.itemsKey), null);

  const retry = await domain.placeOrder(adapter, input, OPTS(21 * 60 * 1000));
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.equal(await stockOf(adapter), 4, 'resumed movement, no second deduction');
  assert.equal((await adapter.allOrders(10)).length, 1);
});

test('memory adapter enforces unique idempotencyKey on orders', async () => {
  const adapter = await makeAdapter();
  const doc = {
    orderId: 'RL-TEST-001', idempotencyKey: 'unique-1', at: T0,
    status: 'pending', phone: '0100', items: [], total: 0, version: 1
  };
  await adapter.insertOrderDoc(doc);
  await assert.rejects(
    () => adapter.insertOrderDoc({ ...doc, orderId: 'RL-TEST-002' }),
    (e) => e.code === 11000
  );
});

/* ───────────────── تشغيل الاسترداد ───────────────── */

test('opportunistic recovery on order-path entry resolves a crashed attempt', async () => {
  const adapter = await makeAdapter();
  const crashed = orderInput({ idempotencyKey: 'opportunistic' });
  const crashing = crashAdapter(adapter, 'applyStockMovement', 'after');
  await assert.rejects(() => domain.placeOrder(crashing, crashed, OPTS(0)));
  assert.equal(await stockOf(adapter), 4, 'leaked deduction before recovery');

  const other = orderInput({ idempotencyKey: 'opportunistic-other' });
  const r = await domain.placeOrder(adapter, other, {
    now: at(LEASE + 60 * 1000 + 1), leaseMs: LEASE, dedupeLeaseMs: LEASE
    /* skipRecovery مش مضبوطة: المسح الانتهازي لازم يشتغل */
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(await stockOf(adapter), 4,
    'leaked deduction restored (-1 crash +1 restore -1 new order)');
  const movements = await adapter.listMovementsByOperation('idem:opportunistic');
  assert.equal(movements[0].state, 'reversed');
});

test('movement marks pruned after retention; ledger doc remains as audit', async () => {
  const adapter = await makeAdapter();
  const placed = await domain.placeOrder(
    adapter, orderInput({ idempotencyKey: 'prune-me' }), OPTS(0));
  assert.equal(placed.ok, true);
  let variant = await adapter.findVariant('cargo-pants', 'black', 32);
  assert.equal(variant.movementMarks.length, 1);

  const summary = await domain.recoverInventory(adapter, {
    now: at(8 * 24 * 60 * 60 * 1000), leaseMs: LEASE
  });
  assert.equal(summary.pruned, 1);
  variant = await adapter.findVariant('cargo-pants', 'black', 32);
  assert.equal(variant.movementMarks.length, 0);
  assert.equal(variant.stock, 4, 'pruning never moves stock');
  const movements = await adapter.listMovementsByOperation('idem:prune-me');
  assert.equal(movements[0].state, 'committed');
  assert.ok(movements[0].prunedAt);
});

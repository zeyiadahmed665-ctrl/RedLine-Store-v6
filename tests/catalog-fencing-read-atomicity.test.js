'use strict';
/* =========================================================
   tests/catalog-fencing-read-atomicity.test.js — إثبات slice A

   لقطة committed سلطة القرّاء + pending مرحّلة + flip نقطة
   التزام وحيدة + materialization مسيّجة بـ epoch رتيب.
   بوابات حتمية (gates) على حدود البروتوكول من غير sleeps:
   إيقاف/انهيار بعد claim وapplying وflip ووسط materialization،
   أهلية طلبات من اللقطة، وحائز zombie بيحاول كل أنواع
   الكتابة بعد فقدان الملكية.

   محوّل الذاكرة بس؛ مسار MongoDB NOT TESTED على قاعدة حقيقية.
   ========================================================= */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const memory = require('../backend/data/memory');
const domain = require('../backend/data/domain');

function freshAdapter() {
  delete global.__rlMemoryDb;
  return memory.create();
}

function variant(size, sku, stock, extra) {
  return {
    colorId: 'black', size, sku, stock,
    lowStockThreshold: stock === null ? null : 1,
    active: true,
    needsStockCount: stock === null,
    stockCountedAt: stock === null ? null : '2026-12-01T10:00:00.000Z',
    ...(extra || {})
  };
}

function product(slug, title, price, variants, extra) {
  return {
    slug, title, titleEn: '', subtitle: '', subtitleEn: '',
    description: '', descriptionEn: '', badge: '',
    price, offers: [{ qty: 1, price }],
    sizes: [32, 34, 36],
    colors: [{ id: 'black', name: 'أسود', hex: '#151515' }],
    variants,
    images: ['https://example.test/' + slug + '.jpg'],
    active: true,
    ...(extra || {})
  };
}

function baseCatalog() {
  return [
    product('cargo-pants', 'كارجو', 650, [
      variant(32, 'CARGO-32', 5),
      variant(34, 'CARGO-34', null)
    ]),
    product('slim-jeans', 'جينز', 700, [variant(32, 'SLIM-32', 7)])
  ];
}

/* هدف يغيّر كل حاجة قابلة للكشف الجزئي: عنوان/سعر/sku/مخزون،
   حذف variant ومنتج، وإضافة variant ومنتج */
function targetCatalog() {
  return [
    product('cargo-pants', 'كارجو معدل', 800, [
      variant(32, 'CARGO-NEW-32', 9, { stockCountedAt: '2026-12-02T10:00:00.000Z' }),
      variant(36, 'CARGO-36', 3)
    ]),
    product('wide-leg', 'وايد ليج', 900, [variant(32, 'WIDE-32', 4)])
  ];
}

async function seed(adapter) {
  const r = await domain.saveCatalog(adapter, baseCatalog(), {});
  assert.equal(r.ok, true);
  return r.version;
}

/* حقول كتالوج بس (من غير ثلاثية مخزون حية مدمجة) */
function fieldsSummary(list) {
  return list.map((p) => ({
    slug: p.slug, title: p.title, price: p.price,
    variants: (p.variants || [])
      .map((v) => ({ size: v.size, sku: v.sku, active: v.active !== false }))
      .sort((a, b) => String(a.size).localeCompare(String(b.size)))
  })).sort((a, b) => a.slug.localeCompare(b.slug));
}

const MATERIALIZE_METHODS = [
  'upsertProductDoc', 'upsertVariantDoc', 'tombstoneProductDoc', 'tombstoneVariantDoc'
];
const WRAPPED_METHODS = MATERIALIZE_METHODS.concat([
  'fenceCatalogDocs', 'claimCatalogSave', 'patchCatalogPending',
  'flipCatalogSave', 'clearCatalogPending', 'takeoverCatalogPending', 'insertAudit'
]);

function wrap(adapter, hooks) {
  const wrapped = { ...adapter };
  const state = { materializeWrites: 0, dead: false };
  for (const m of WRAPPED_METHODS) {
    wrapped[m] = async (...args) => {
      if (MATERIALIZE_METHODS.indexOf(m) !== -1) state.materializeWrites++;
      if (hooks && hooks[m]) return hooks[m](() => adapter[m](...args), state, ...args);
      if (state.dead) throw new Error('simulated process death');
      return adapter[m](...args);
    };
  }
  return { wrapped, state };
}

function makeGate() {
  let release;
  let enteredResolve;
  const entered = new Promise((resolve) => { enteredResolve = resolve; });
  const wait = new Promise((resolve) => { release = resolve; });
  return {
    entered,
    release,
    async pause() { enteredResolve(); await wait; }
  };
}

function expireLease(adapter) {
  assert.ok(adapter._state.catalogPending, 'expected a pending manifest');
  adapter._state.catalogPending.leaseExpiresAt = new Date(Date.now() - 1000);
}

let orderCounter = 0;
function orderInput(slug, size, qty) {
  orderCounter++;
  const phone = '010' + String(10000000 + orderCounter);
  return {
    name: 'عميل اختبار',
    phone,
    governorate: 'cairo',
    governorateLabel: 'القاهرة',
    address: 'شارع الاختبار رقم 1',
    items: [{
      slug, title: slug, colorId: 'black', color: 'أسود', size,
      sku: '', qty: qty || 1, linePrice: 650 * (qty || 1)
    }],
    itemsKey: slug + '|black|' + size + '|' + (qty || 1) + '|' + orderCounter,
    idempotencyKey: 'fencing-test-' + orderCounter,
    at: new Date()
  };
}

async function place(adapter, slug, size, qty) {
  return domain.placeOrder(adapter, orderInput(slug, size, qty), { skipRecovery: true });
}

function stateSnapshot(adapter) {
  const S = adapter._state;
  return JSON.stringify({
    products: S.products, variants: S.variants,
    version: S.catalogVersion, fenceEpoch: S.catalogFenceEpoch,
    committed: S.catalogCommitted, committedEpoch: S.catalogCommittedEpoch,
    pending: S.catalogPending, audit: S.audit
  });
}

async function probeMaterializeWrites() {
  const probe = freshAdapter();
  const base = await seed(probe);
  const { wrapped, state } = wrap(probe, {});
  await domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  return state.materializeWrites;
}

/* ── حدود الإيقاف: القرّاء قديم بالكامل قبل flip وجديد بالكامل بعده ── */

test('pause at every protocol boundary: readers see exactly old committed pre-flip, exactly new post-flip', async () => {
  const totalWrites = await probeMaterializeWrites();
  assert.ok(totalWrites >= 6, 'materialization writes: ' + totalWrites);
  const boundaries = [
    { name: 'after-claim', preFlip: true, pendingState: 'claimed' },
    { name: 'after-applying-patch', preFlip: true, pendingState: 'applying' },
    { name: 'after-flip', preFlip: false, pendingState: 'materializing' },
    { name: 'materialize-write-1', preFlip: false, pendingState: 'materializing', write: 1 },
    {
      name: 'materialize-write-middle', preFlip: false,
      pendingState: 'materializing', write: Math.ceil(totalWrites / 2)
    },
    {
      name: 'materialize-write-last', preFlip: false,
      pendingState: 'materializing', write: totalWrites
    }
  ];

  for (const b of boundaries) {
    const adapter = freshAdapter();
    const base = await seed(adapter);
    const gate = makeGate();
    const hooks = {};
    if (b.name === 'after-claim') {
      hooks.claimCatalogSave = async (real) => { const r = await real(); await gate.pause(); return r; };
    } else if (b.name === 'after-applying-patch') {
      hooks.patchCatalogPending = async (real, state, saveId, epoch, patch) => {
        const r = await real();
        if (patch && patch.state === 'applying') await gate.pause();
        return r;
      };
    } else if (b.name === 'after-flip') {
      hooks.flipCatalogSave = async (real) => { const r = await real(); await gate.pause(); return r; };
    } else {
      for (const m of MATERIALIZE_METHODS) {
        hooks[m] = async (real, state) => {
          if (state.materializeWrites === b.write) await gate.pause();
          return real();
        };
      }
    }
    const { wrapped } = wrap(adapter, hooks);
    const save = domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
    await gate.entered;

    const meta = await adapter.getCatalogMeta();
    assert.equal(meta.pending && meta.pending.state, b.pendingState, b.name);
    assert.equal(meta.version, b.preFlip ? base : base + 1, b.name);
    const during = await domain.readCatalog(adapter);
    assert.equal(during.version, b.preFlip ? base : base + 1, b.name);
    assert.deepEqual(
      fieldsSummary(during.list),
      fieldsSummary(b.preFlip ? baseCatalog() : targetCatalog()),
      b.name + ': exactly ' + (b.preFlip ? 'old' : 'new') + ' committed, never a mix');

    gate.release();
    const r = await save;
    assert.equal(r.ok, true, b.name);
    assert.equal(r.version, base + 1, b.name);
    assert.equal((await adapter.getCatalogMeta()).pending, null, b.name);
    assert.deepEqual(
      fieldsSummary((await domain.readCatalog(adapter)).list),
      fieldsSummary(targetCatalog()), b.name);
  }
});

test('concurrent reader around flip CAS sees fully old then fully new, never a mix', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const seen = [];
  const { wrapped } = wrap(adapter, {
    flipCatalogSave: async (real) => {
      seen.push(fieldsSummary((await domain.readCatalog(adapter)).list));
      const r = await real();
      seen.push(fieldsSummary((await domain.readCatalog(adapter)).list));
      return r;
    }
  });
  const r = await domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  assert.equal(r.ok, true);
  assert.deepEqual(seen[0], fieldsSummary(baseCatalog()), 'reader before flip: old');
  assert.deepEqual(seen[1], fieldsSummary(targetCatalog()), 'reader after flip: new');
});

/* ── أهلية الطلبات من اللقطة ── */

test('order eligibility follows committed snapshot pre-flip and post-flip (deleted/new/counted-missing)', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);

  /* قبل الـ flip (applying): المحذوف في الهدف لسه قابل للطلب
     بـ sku/مخزون قديم، والجديد في الهدف مش قابل */
  const gate = makeGate();
  const { wrapped } = wrap(adapter, {
    patchCatalogPending: async (real, state, saveId, epoch, patch) => {
      const r = await real();
      if (patch && patch.state === 'applying') await gate.pause();
      return r;
    }
  });
  const save = domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  await gate.entered;

  const deletedPreFlip = await place(adapter, 'slim-jeans', 32);
  assert.equal(deletedPreFlip.ok, true, 'deleted-in-target still orderable pre-flip');
  const storedOrder = await adapter.findOrderById(deletedPreFlip.id);
  assert.equal(storedOrder.items[0].sku, 'SLIM-32', 'old sku from committed snapshot');
  assert.equal(storedOrder.items[0].stockTracked, true);
  assert.equal((await adapter.findVariant('slim-jeans', 'black', 32)).stock, 6,
    'deduction from live identity during applying');

  const newPreFlip = await place(adapter, 'cargo-pants', 36);
  assert.deepEqual(
    { ok: newPreFlip.ok, error: newPreFlip.error },
    { ok: false, error: 'invalid' },
    'new-in-target variant not orderable pre-flip');

  gate.release();
  const r = await save;
  assert.equal(r.ok, true);
  const slimTombstone = await adapter.findVariantWithTombstone('slim-jeans', 'black', 32);
  assert.equal(slimTombstone.catalogDeleted, true);
  assert.equal(slimTombstone.stock, 6, 'deduction during applying survives tombstone');
});

test('post-flip before materialization: deleted invalid, counted new/adjustment-pending busy with no order or deduction', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const gate = makeGate();
  const { wrapped } = wrap(adapter, {
    flipCatalogSave: async (real) => { const r = await real(); await gate.pause(); return r; }
  });
  const save = domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  await gate.entered;

  const ordersBefore = (await adapter.allOrders(100)).length;
  const deletedPostFlip = await place(adapter, 'slim-jeans', 32);
  assert.deepEqual(
    { ok: deletedPostFlip.ok, error: deletedPostFlip.error },
    { ok: false, error: 'invalid' },
    'deleted in committed snapshot invalid even though live doc still present');

  const newCountedMissing = await place(adapter, 'cargo-pants', 36);
  assert.deepEqual(
    { ok: newCountedMissing.ok, error: newCountedMissing.error },
    { ok: false, error: 'busy' },
    'counted snapshot variant with no live doc: fail closed busy');

  const newProductMissing = await place(adapter, 'wide-leg', 32);
  assert.equal(newProductMissing.error, 'busy');

  const adjustmentPending = await place(adapter, 'cargo-pants', 32);
  assert.deepEqual(
    { ok: adjustmentPending.ok, error: adjustmentPending.error },
    { ok: false, error: 'busy' },
    'committed stock trio adjustment not yet materialized: busy, no oversell from old trio');

  assert.equal((await adapter.allOrders(100)).length, ordersBefore,
    'no order inserted for invalid/busy');
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 5,
    'no deduction happened');

  gate.release();
  const r = await save;
  assert.equal(r.ok, true);

  const newAfter = await place(adapter, 'cargo-pants', 36);
  assert.equal(newAfter.ok, true, 'new variant orderable after materialization');
  assert.equal((await adapter.findOrderById(newAfter.id)).items[0].sku, 'CARGO-36');
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 36)).stock, 2);

  const adjustedAfter = await place(adapter, 'cargo-pants', 32);
  assert.equal(adjustedAfter.ok, true);
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 8,
    'adjusted trio 9 then deduction');
});

test('inactive variant in committed snapshot is invalid for orders', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const target = baseCatalog();
  target[0].variants[0] = { ...target[0].variants[0], active: false };
  const r = await domain.saveCatalog(adapter, target, { expectedVersion: base });
  assert.equal(r.ok, true);
  const res = await place(adapter, 'cargo-pants', 32);
  assert.deepEqual({ ok: res.ok, error: res.error }, { ok: false, error: 'invalid' });
});

/* ── انهيار عند الحدود + استرجاع ── */

test('crash at claim/applying/flip/materialization boundaries: readers committed, recovery converges, second recovery no-op', async () => {
  const scenarios = [
    { name: 'crash-after-claim', preFlip: true },
    { name: 'crash-after-applying', preFlip: true },
    { name: 'crash-after-flip', preFlip: false },
    { name: 'crash-mid-materialization', preFlip: false }
  ];
  for (const sc of scenarios) {
    const adapter = freshAdapter();
    const base = await seed(adapter);
    const hooks = {};
    if (sc.name === 'crash-after-claim') {
      hooks.patchCatalogPending = async (real, state) => {
        state.dead = true; throw new Error('simulated process death');
      };
    } else if (sc.name === 'crash-after-applying') {
      hooks.flipCatalogSave = async (real, state) => {
        state.dead = true; throw new Error('simulated process death');
      };
    } else if (sc.name === 'crash-after-flip') {
      for (const m of MATERIALIZE_METHODS) {
        hooks[m] = async (real, state) => {
          state.dead = true; throw new Error('simulated process death');
        };
      }
    } else {
      for (const m of MATERIALIZE_METHODS) {
        hooks[m] = async (real, state) => {
          if (state.materializeWrites === 3) {
            state.dead = true; throw new Error('simulated process death');
          }
          return real();
        };
      }
    }
    const { wrapped } = wrap(adapter, hooks);
    if (sc.preFlip) {
      await assert.rejects(
        () => domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base }),
        /simulated process death/, sc.name);
    } else {
      const r = await domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
      assert.equal(r.ok, true, sc.name + ': commit stood');
      assert.equal(r.materializationPending, true, sc.name);
    }

    const meta = await adapter.getCatalogMeta();
    assert.equal(meta.version, sc.preFlip ? base : base + 1, sc.name);
    assert.ok(meta.pending, sc.name + ': pending left for recovery');
    const during = await domain.readCatalog(adapter);
    assert.deepEqual(
      fieldsSummary(during.list),
      fieldsSummary(sc.preFlip ? baseCatalog() : targetCatalog()),
      sc.name + ': readers on committed snapshot during crash');

    expireLease(adapter);
    const recovered = await domain.recoverCatalog(adapter);
    assert.equal(recovered.ok, true, sc.name);
    assert.equal(recovered.recovered, true, sc.name);
    assert.equal((await adapter.getCatalogMeta()).pending, null, sc.name);
    assert.deepEqual(
      fieldsSummary((await domain.readCatalog(adapter)).list),
      fieldsSummary(sc.preFlip ? baseCatalog() : targetCatalog()),
      sc.name + ': converged');

    if (!sc.preFlip) {
      assert.ok(await adapter.findVariant('wide-leg', 'black', 32), sc.name);
      assert.equal(await adapter.findVariant('slim-jeans', 'black', 32), null, sc.name);
      assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 9, sc.name);
    } else {
      assert.ok(await adapter.findVariant('slim-jeans', 'black', 32),
        sc.name + ': pre-flip crash never touched projection');
      const retry = await domain.saveCatalog(
        adapter, targetCatalog(), { expectedVersion: base });
      assert.equal(retry.ok, true, sc.name + ': same token retries after recovery');
    }

    const again = await domain.recoverCatalog(adapter);
    assert.deepEqual(
      { ok: again.ok, recovered: again.recovered },
      { ok: true, recovered: false }, sc.name + ': second recovery no-op');
  }
});

/* ── السياج: zombie بيحاول كل أنواع الكتابة ── */

async function attemptEveryWrite(adapter, fence, baseVersion) {
  const cargo = (await adapter.listProductDocs()).find((p) => p.slug === 'cargo-pants');
  const cargoVariant = await adapter.findVariantWithTombstone('cargo-pants', 'black', 32);
  const results = {};
  results.patch = await adapter.patchCatalogPending(fence.saveId, fence.epoch, {
    state: 'applying', leaseExpiresAt: new Date(Date.now() + 60000)
  });
  results.flip = await adapter.flipCatalogSave(
    fence.saveId, fence.epoch, baseVersion,
    [product('evil', 'شرير', 1, [])], [], new Date(Date.now() + 60000));
  results.clear = await adapter.clearCatalogPending(fence.saveId, fence.epoch);
  results.claim = await adapter.claimCatalogSave(baseVersion, fence.epoch - 1, {
    saveId: 'zombie-claim', baseVersion, targetVersion: baseVersion + 1,
    state: 'claimed', claimedAt: new Date(),
    leaseExpiresAt: new Date(Date.now() + 60000), before: null, after: []
  });
  results.takeover = await adapter.takeoverCatalogPending(
    fence.saveId, fence.epoch, {
      saveId: 'zombie-takeover', baseVersion, targetVersion: baseVersion + 1,
      state: 'recovering', claimedAt: new Date(),
      leaseExpiresAt: new Date(Date.now() + 60000), before: null, after: []
    }, new Date(Date.now() + 3600000));

  const docWrites = {
    productUpsert: () => adapter.upsertProductDoc({
      slug: 'cargo-pants', title: 'شرير', titleEn: '', subtitle: '', subtitleEn: '',
      description: '', descriptionEn: '', badge: '', price: 1, offers: [],
      sizes: [32], colors: [], images: [], active: true, sortOrder: 0,
      categoryId: null, typeId: null, version: 99,
      createdAt: new Date(), updatedAt: new Date()
    }, fence),
    variantUpsert: () => adapter.upsertVariantDoc({
      productId: String(cargo._id), productSlug: 'cargo-pants', colorId: 'black',
      size: 32, sku: 'EVIL-32', stock: 999, lowStockThreshold: 0, active: true,
      needsStockCount: false, stockCountedAt: new Date(), version: 99,
      createdAt: new Date(), updatedAt: new Date()
    }, fence, null),
    variantInsert: () => adapter.upsertVariantDoc({
      productId: String(cargo._id), productSlug: 'cargo-pants', colorId: 'black',
      size: 99, sku: 'EVIL-99', stock: 999, lowStockThreshold: 0, active: true,
      needsStockCount: false, stockCountedAt: new Date(), version: 1,
      createdAt: new Date(), updatedAt: new Date()
    }, fence, {
      mark: domain.catalogStockAdjustmentMark(fence.epoch, 'cargo-pants', 'black', 99),
      stock: 999, needsStockCount: false, stockCountedAt: new Date().toISOString()
    }),
    stockAdjustment: () => adapter.upsertVariantDoc({
      productId: String(cargo._id), productSlug: 'cargo-pants', colorId: 'black',
      size: 32, sku: 'EVIL-32', stock: 999, lowStockThreshold: 0, active: true,
      needsStockCount: false, stockCountedAt: new Date(), version: 99,
      createdAt: new Date(), updatedAt: new Date()
    }, fence, {
      mark: domain.catalogStockAdjustmentMark(fence.epoch, 'cargo-pants', 'black', 32),
      stock: 999, needsStockCount: false, stockCountedAt: new Date().toISOString()
    }),
    variantTombstone: () => adapter.tombstoneVariantDoc(String(cargoVariant._id), fence),
    productTombstone: () => adapter.tombstoneProductDoc('cargo-pants', fence),
    fenceStamp: () => adapter.fenceCatalogDocs(fence)
  };
  for (const [name, fn] of Object.entries(docWrites)) {
    try {
      await fn();
      results[name] = { ok: true };
    } catch (e) {
      results[name] = { ok: false, code: e && e.code };
    }
  }
  return results;
}

function assertEveryWriteFenced(results, label) {
  for (const name of ['patch', 'flip', 'clear', 'claim', 'takeover']) {
    assert.equal(results[name].ok, false, label + ': ' + name + ' must fail');
  }
  for (const name of ['productUpsert', 'variantUpsert', 'variantInsert',
    'stockAdjustment', 'variantTombstone', 'productTombstone', 'fenceStamp']) {
    assert.deepEqual(
      results[name], { ok: false, code: 'catalog-fenced' },
      label + ': ' + name + ' must be fenced');
  }
}

test('fencing: A stalls pre-flip, B recovers+saves+materializes, A resumes and every write type fails byte-identical', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const gate = makeGate();
  const { wrapped } = wrap(adapter, {
    patchCatalogPending: async (real, state, saveId, epoch, patch) => {
      const r = await real();
      if (patch && patch.state === 'applying') await gate.pause();
      return r;
    }
  });
  const saveA = domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  await gate.entered;
  const metaA = await adapter.getCatalogMeta();
  const fenceA = { saveId: metaA.pending.saveId, epoch: metaA.pending.epoch };

  expireLease(adapter);
  const saveB = await domain.saveCatalog(adapter, targetCatalog(), { expectedVersion: base });
  assert.equal(saveB.ok, true, 'B recovers A then saves');
  assert.ok(saveB.epoch > fenceA.epoch + 1,
    'recovery takeover and B claim each advanced epoch: A=' + fenceA.epoch +
    ' B=' + saveB.epoch);
  assert.equal((await adapter.getCatalogMeta()).fenceEpoch, saveB.epoch);

  const snapshotBefore = stateSnapshot(adapter);
  gate.release();
  const resultA = await saveA;
  assert.deepEqual(
    { ok: resultA.ok, conflict: resultA.conflict },
    { ok: false, conflict: true },
    'A flip after takeover conflicts, nothing committed by A');

  const attempts = await attemptEveryWrite(adapter, fenceA, base);
  assertEveryWriteFenced(attempts, 'zombie A after B complete');
  assert.equal(stateSnapshot(adapter), snapshotBefore,
    'B catalog + live projection + stock + audit byte-identical after A attempts');
});

test('fencing variant: A resumes mid-B-save and is fenced while B in flight', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const gateA = makeGate();
  const { wrapped: wrappedA } = wrap(adapter, {
    patchCatalogPending: async (real, state, saveId, epoch, patch) => {
      const r = await real();
      if (patch && patch.state === 'applying') await gateA.pause();
      return r;
    }
  });
  const saveA = domain.saveCatalog(wrappedA, targetCatalog(), { expectedVersion: base });
  await gateA.entered;
  const metaA = await adapter.getCatalogMeta();
  const fenceA = { saveId: metaA.pending.saveId, epoch: metaA.pending.epoch };
  expireLease(adapter);

  const gateB = makeGate();
  const { wrapped: wrappedB } = wrap(adapter, {
    patchCatalogPending: async (real, state, saveId, epoch, patch) => {
      const r = await real();
      if (patch && patch.state === 'applying') await gateB.pause();
      return r;
    }
  });
  const saveB = domain.saveCatalog(wrappedB, targetCatalog(), { expectedVersion: base });
  await gateB.entered;
  const metaB = await adapter.getCatalogMeta();
  assert.ok(metaB.pending.epoch > fenceA.epoch + 1, 'epochs strictly monotonic');

  const snapshotBefore = stateSnapshot(adapter);
  gateA.release();
  const resultA = await saveA;
  assert.equal(resultA.conflict, true);
  const attempts = await attemptEveryWrite(adapter, fenceA, base);
  assertEveryWriteFenced(attempts, 'zombie A mid-B-save');
  assert.equal(stateSnapshot(adapter), snapshotBefore,
    'live projection + pending B untouched by A mid-save attempts');

  gateB.release();
  const resultB = await saveB;
  assert.equal(resultB.ok, true);
  assert.deepEqual(
    fieldsSummary((await domain.readCatalog(adapter)).list),
    fieldsSummary(targetCatalog()));
});

test('fencing variant: A stalls, B takeover crashes, C takeover completes; A and B both fenced, epochs monotonic', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const gateA = makeGate();
  const { wrapped: wrappedA } = wrap(adapter, {
    patchCatalogPending: async (real, state, saveId, epoch, patch) => {
      const r = await real();
      if (patch && patch.state === 'applying') await gateA.pause();
      return r;
    }
  });
  const saveA = domain.saveCatalog(wrappedA, targetCatalog(), { expectedVersion: base });
  await gateA.entered;
  const metaA = await adapter.getCatalogMeta();
  const fenceA = { saveId: metaA.pending.saveId, epoch: metaA.pending.epoch };
  expireLease(adapter);

  /* B takeover بيقع أثناء ختم السياج */
  const { wrapped: wrappedB } = wrap(adapter, {
    fenceCatalogDocs: async () => { throw new Error('recovery B crashed'); }
  });
  const recoveryB = await domain.recoverCatalog(wrappedB);
  assert.equal(recoveryB.ok, false);
  const metaB = await adapter.getCatalogMeta();
  const fenceB = { saveId: metaB.pending.saveId, epoch: metaB.pending.epoch };
  assert.ok(fenceB.epoch > fenceA.epoch, 'B takeover advanced epoch');
  assert.equal(metaB.pending.state, 'recovering');

  expireLease(adapter);
  const recoveryC = await domain.recoverCatalog(adapter);
  assert.equal(recoveryC.ok, true);
  assert.ok(recoveryC.epoch > fenceB.epoch, 'C takeover advanced epoch again');
  assert.equal((await adapter.getCatalogMeta()).pending, null);
  assert.deepEqual(
    fieldsSummary((await domain.readCatalog(adapter)).list),
    fieldsSummary(baseCatalog()), 'pre-flip recovery: old committed stands');

  const saveNext = await domain.saveCatalog(adapter, targetCatalog(), { expectedVersion: base });
  assert.equal(saveNext.ok, true);
  assert.ok(saveNext.epoch > recoveryC.epoch);

  const snapshotBefore = stateSnapshot(adapter);
  gateA.release();
  const resultA = await saveA;
  assert.equal(resultA.conflict, true);
  assertEveryWriteFenced(await attemptEveryWrite(adapter, fenceA, base), 'zombie A');
  assertEveryWriteFenced(await attemptEveryWrite(adapter, fenceB, base), 'zombie B recovery');
  assert.equal(stateSnapshot(adapter), snapshotBefore,
    'catalog/projection/stock byte-identical after A+B attempts');
});

test('fencing variant: A flips and stalls mid-materialization, recovery completes, B saves, A materializer writes have no effect', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const gateA = makeGate();
  const hooks = {};
  for (const m of MATERIALIZE_METHODS) {
    hooks[m] = async (real, state) => {
      if (state.materializeWrites === 2) await gateA.pause();
      return real();
    };
  }
  const { wrapped: wrappedA } = wrap(adapter, hooks);
  const saveA = domain.saveCatalog(wrappedA, targetCatalog(), { expectedVersion: base });
  await gateA.entered;
  const metaA = await adapter.getCatalogMeta();
  assert.equal(metaA.pending.state, 'materializing');
  const fenceA = { saveId: metaA.pending.saveId, epoch: metaA.pending.epoch };
  expireLease(adapter);

  const recovery = await domain.recoverCatalog(adapter);
  assert.equal(recovery.ok, true);
  assert.ok(recovery.epoch > fenceA.epoch, 'materialization takeover advanced epoch');
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 9,
    'recovery applied committed stock adjustment exactly once');

  const nextCatalog = targetCatalog();
  nextCatalog[0] = {
    ...nextCatalog[0], title: 'كارجو B',
    variants: nextCatalog[0].variants.map((v) =>
      v.size === 32 ? { ...v, stock: 20, stockCountedAt: '2026-12-03T10:00:00.000Z' } : v)
  };
  const saveB = await domain.saveCatalog(adapter, nextCatalog, { expectedVersion: base + 1 });
  assert.equal(saveB.ok, true);
  assert.ok(saveB.epoch > recovery.epoch);
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 20);

  const snapshotBefore = stateSnapshot(adapter);
  gateA.release();
  const resultA = await saveA;
  assert.equal(resultA.ok, true, 'A commit stood at its flip');
  assert.equal(resultA.materializationPending, true,
    'A materializer fenced after takeover; recovery/B already completed projection');
  assertEveryWriteFenced(await attemptEveryWrite(adapter, fenceA, base), 'zombie A materializer');
  assert.equal(stateSnapshot(adapter), snapshotBefore,
    'B catalog/projection/stock byte-identical after A resume');
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 20,
    'stock exact: A adjustment never re-applied');
});

/* ── مخزون exactly-once وخصومات أثناء الحفظ ── */

test('stock adjustment exactly once across crash, order deduction, recovery and stale resume', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  let fenceA = null;
  const { wrapped } = wrap(adapter, {
    upsertVariantDoc: async (real, state, doc, fence, adjustment) => {
      const r = await real();
      if (adjustment && doc.productSlug === 'cargo-pants' && doc.size === 32) {
        fenceA = fence;
        state.dead = true; /* انهيار بعد تطبيق التسوية مباشرة */
      }
      return r;
    }
  });
  const r = await domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  assert.equal(r.ok, true);
  assert.equal(r.materializationPending, true);
  assert.ok(fenceA);
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 9,
    'adjustment applied before crash');

  const order = await place(adapter, 'cargo-pants', 32);
  assert.equal(order.ok, true, 'adjustment mark present: orders proceed during pending materialization');
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 8);

  expireLease(adapter);
  const recovery = await domain.recoverCatalog(adapter);
  assert.equal(recovery.ok, true);
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 8,
    'recovery re-materialization does not re-apply adjustment over deduction');

  const snapshotBefore = stateSnapshot(adapter);
  assertEveryWriteFenced(await attemptEveryWrite(adapter, fenceA, base), 'stale saver');
  assert.equal(stateSnapshot(adapter), snapshotBefore);
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 8);
});

test('order deduction during applying and during materializing survives unchanged-trio save', async () => {
  for (const boundary of ['applying', 'materializing']) {
    const adapter = freshAdapter();
    const base = await seed(adapter);
    const target = baseCatalog();
    target[0] = { ...target[0], title: 'عنوان جديد' };
    const gate = makeGate();
    const hooks = boundary === 'applying'
      ? {
          patchCatalogPending: async (real, state, saveId, epoch, patch) => {
            const r = await real();
            if (patch && patch.state === 'applying') await gate.pause();
            return r;
          }
        }
      : {
          flipCatalogSave: async (real) => {
            const r = await real(); await gate.pause(); return r;
          }
        };
    const { wrapped } = wrap(adapter, hooks);
    const save = domain.saveCatalog(wrapped, target, { expectedVersion: base });
    await gate.entered;
    const order = await place(adapter, 'cargo-pants', 32);
    assert.equal(order.ok, true, boundary);
    gate.release();
    const r = await save;
    assert.equal(r.ok, true, boundary);
    assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 4,
      boundary + ': deduction survives (5-1)');
  }
});

/* ── تصنيف، legacy، انتقالات طلب على tombstone ── */

test('taxonomy editing remains frozen during catalog materialization', async () => {
  const adapter = freshAdapter();
  const now = new Date();
  const categoryDoc = await adapter.upsertCategory({
    slug: 'pants', name: 'بنطلونات', nameEn: '', active: true,
    sortOrder: 0, createdAt: now, updatedAt: now
  });
  const typeDoc = await adapter.upsertClothingType({
    categoryId: String(categoryDoc._id), slug: 'slim', name: 'سليم',
    nameEn: '', active: true, sortOrder: 0, createdAt: now, updatedAt: now
  });
  const typeId = String(typeDoc._id);
  const categoryId = String(categoryDoc._id);

  const baseList = baseCatalog();
  baseList[1] = { ...baseList[1], categoryId, typeId };
  const seeded = await domain.saveCatalog(adapter, baseList, {});
  assert.equal(seeded.ok, true);

  const gate = makeGate();
  const { wrapped } = wrap(adapter, {
    flipCatalogSave: async (real) => { const r = await real(); await gate.pause(); return r; }
  });
  const save = domain.saveCatalog(
    wrapped, [baseList[0]], { expectedVersion: seeded.version });
  await gate.entered;
  const before = JSON.stringify({
    categories: adapter._state.categories,
    clothingTypes: adapter._state.clothingTypes
  });
  const deletion = await domain.deleteClothingType(adapter, typeId);
  assert.equal(deletion.ok, false);
  assert.equal(deletion.error, 'taxonomy-unavailable');
  assert.equal(JSON.stringify({
    categories: adapter._state.categories,
    clothingTypes: adapter._state.clothingTypes
  }), before);
  gate.release();
  const r = await save;
  assert.equal(r.ok, true);
});

test('legacy direct-seeded catalog: live reconstruction and legacy order behavior until first save commits a snapshot', async () => {
  const adapter = freshAdapter();
  const productDoc = await adapter.upsertProductDoc({
    slug: 'cargo-pants', title: 'كارجو', titleEn: '', subtitle: '', subtitleEn: '',
    description: '', descriptionEn: '', badge: '', price: 650,
    offers: [{ qty: 1, price: 650 }], sizes: [32],
    colors: [{ id: 'black', name: 'أسود', hex: '#151515' }],
    images: [], active: true, sortOrder: 0, categoryId: null, typeId: null,
    version: 1, createdAt: new Date(), updatedAt: new Date()
  });
  await adapter.upsertVariantDoc({
    productId: String(productDoc._id), productSlug: 'cargo-pants',
    colorId: 'black', size: 32, sku: 'CARGO-32', stock: 5,
    lowStockThreshold: 1, active: true, needsStockCount: false,
    stockCountedAt: new Date(), version: 1,
    createdAt: new Date(), updatedAt: new Date()
  });
  assert.equal((await adapter.getCatalogMeta()).committed, null);
  const read = await domain.readCatalog(adapter);
  assert.equal(read.list.length, 1);
  assert.equal(read.list[0].variants[0].stock, 5);

  const order = await place(adapter, 'cargo-pants', 32);
  assert.equal(order.ok, true, 'legacy live-variant order behavior preserved');
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 4);

  const reread = await domain.readCatalog(adapter);
  const saved = await domain.saveCatalog(adapter, reread.list, { expectedVersion: reread.version });
  assert.equal(saved.ok, true);
  assert.ok(Array.isArray((await adapter.getCatalogMeta()).committed));
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 4,
    'first snapshot save with unchanged trio preserves live stock');
});

test('order transitions resolve inventory by variantId including tombstone', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const order = await place(adapter, 'cargo-pants', 32);
  assert.equal(order.ok, true);
  assert.equal((await adapter.findVariant('cargo-pants', 'black', 32)).stock, 4);

  const withoutCargo = baseCatalog().filter((p) => p.slug !== 'cargo-pants');
  const saved = await domain.saveCatalog(adapter, withoutCargo, { expectedVersion: base });
  assert.equal(saved.ok, true);
  assert.equal(await adapter.findVariant('cargo-pants', 'black', 32), null);
  const tombstone = await adapter.findVariantWithTombstone('cargo-pants', 'black', 32);
  assert.equal(tombstone.catalogDeleted, true);
  assert.equal(tombstone.stock, 4);

  const returned = await domain.transitionOrder(adapter, order.id, 'returned', 'admin');
  assert.equal(returned.ok, true);
  assert.equal(
    (await adapter.findVariantWithTombstone('cargo-pants', 'black', 32)).stock, 5,
    'restock lands on tombstone identity exactly once');

  const back = await domain.transitionOrder(adapter, order.id, 'pending', 'admin');
  assert.equal(back.ok, true);
  assert.equal(
    (await adapter.findVariantWithTombstone('cargo-pants', 'black', 32)).stock, 4,
    're-deduct from tombstone identity');
});

test('write-site enumeration: domain catalog path never uses physical deletes; adapters expose fenced primitives', () => {
  const domainSource = fs.readFileSync(
    path.join(__dirname, '..', 'backend', 'data', 'domain.js'), 'utf8');
  assert.equal(domainSource.indexOf('deleteProductDoc('), -1,
    'domain must not physically delete products in catalog protocol');
  assert.equal(domainSource.indexOf('deleteVariantDocs('), -1,
    'domain must not physically delete variants in catalog protocol');
  for (const site of ['claimCatalogSave', 'patchCatalogPending', 'flipCatalogSave',
    'clearCatalogPending', 'takeoverCatalogPending', 'upsertProductDoc',
    'upsertVariantDoc', 'tombstoneProductDoc', 'tombstoneVariantDoc',
    'fenceCatalogDocs']) {
    assert.ok(domainSource.indexOf(site) !== -1, 'domain uses ' + site);
  }
  const adapter = freshAdapter();
  for (const method of WRAPPED_METHODS.concat([
    'getCatalogMeta', 'findVariant', 'findVariantWithTombstone', 'findVariantById'
  ])) {
    assert.equal(typeof adapter[method], 'function', 'memory adapter: ' + method);
  }
});

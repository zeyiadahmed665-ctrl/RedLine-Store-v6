'use strict';
/* =========================================================
   tests/catalog-atomicity.test.js — ذرّية حفظ الكتالوج

   البروتوكول: لقطة committed سلطة القرّاء + pending مرحّلة
   + flip واحد كنقطة التزام + materialization مسيّجة بالـ
   epoch بعدها واسترجاع بعد المهلة. الاختبارات دي
   بحقن أعطال على مستوى المحوّل (تغليف محوّل الذاكرة) مش
   مسارات إنتاج: فشل الكتابة رقم k، انهيار قبل/بعد الـ flip،
   حفظ متزامن أثناء حفظ جارٍ، قارئ أثناء انهيار، استرجاع
   idempotent، وعقد U1 (409 بصفر كتابات) زي ما هو.

   محوّل الذاكرة بس؛ مسار MongoDB NOT TESTED على قاعدة حقيقية.
   ========================================================= */

const test = require('node:test');
const assert = require('node:assert/strict');

const memory = require('../backend/data/memory');
const domain = require('../backend/data/domain');

function freshAdapter() {
  delete global.__rlMemoryDb;
  return memory.create();
}

function product(slug, title, variants) {
  return {
    slug,
    title,
    titleEn: '',
    subtitle: '',
    subtitleEn: '',
    description: '',
    descriptionEn: '',
    badge: '',
    price: 650,
    offers: [{ qty: 1, price: 650 }],
    sizes: [32, 34],
    colors: [{ id: 'black', name: 'أسود', hex: '#151515' }],
    variants: variants || [
      { colorId: 'black', size: 32, sku: slug.toUpperCase() + '-32', stock: 5, lowStockThreshold: 1, active: true, needsStockCount: false, stockCountedAt: '2026-12-01T10:00:00.000Z' },
      { colorId: 'black', size: 34, sku: slug.toUpperCase() + '-34', stock: null, lowStockThreshold: null, active: true, needsStockCount: true, stockCountedAt: null }
    ],
    images: ['https://example.test/' + slug + '.jpg'],
    active: true
  };
}

/* كتالوج أساسي: منتجان. الهدف: تعديل عنوان الأول + تغيير
   variant (stock/sku وحذف مقاس 34) + حذف الثاني + إضافة ثالث. */
function baseCatalog() {
  return [product('cargo-pants', 'كارجو'), product('slim-jeans', 'جينز')];
}
function targetCatalog() {
  const cargo = product('cargo-pants', 'كارجو معدل', [
    { colorId: 'black', size: 32, sku: 'CARGO-NEW-32', stock: 9, lowStockThreshold: 1, active: true, needsStockCount: false, stockCountedAt: '2026-12-02T10:00:00.000Z' }
  ]);
  return [cargo, product('wide-leg', 'وايد ليج')];
}

async function seed(adapter) {
  const r = await domain.saveCatalog(adapter, baseCatalog(), {});
  assert.equal(r.ok, true);
  return r.version;
}

/* ملخص قابل للمقارنة: slug/عنوان/variants من غير id/version */
function summarize(list) {
  return list.map((p) => ({
    slug: p.slug,
    title: p.title,
    variants: p.variants
      .map((v) => ({ size: v.size, sku: v.sku, stock: v.stock }))
      .sort((a, b) => String(a.size).localeCompare(String(b.size)))
  })).sort((a, b) => a.slug.localeCompare(b.slug));
}

const WRITE_METHODS = ['upsertProductDoc', 'upsertVariantDoc', 'deleteProductDoc',
  'deleteVariantDocs', 'tombstoneProductDoc', 'tombstoneVariantDoc', 'fenceCatalogDocs'];

/* تغليف حقن أعطال: عدّ الكتابات، إفشال كتابة برقم معين،
   إفشال كل ما بعد نقطة (محاكاة موت العملية)، بوابة إيقاف. */
function wrap(adapter, hooks) {
  const wrapped = { ...adapter };
  const state = { writes: 0, dead: false };
  for (const m of WRITE_METHODS) {
    wrapped[m] = async (...args) => {
      state.writes += 1;
      if (hooks.onWrite) await hooks.onWrite(state.writes, m, state);
      if (state.dead) throw new Error('simulated process death');
      return adapter[m](...args);
    };
  }
  for (const m of ['claimCatalogSave', 'patchCatalogPending', 'flipCatalogSave',
    'clearCatalogPending', 'takeoverCatalogPending', 'insertAudit']) {
    if (hooks[m]) {
      wrapped[m] = async (...args) => hooks[m](() => adapter[m](...args), state, ...args);
    }
  }
  return { wrapped, state };
}

function expireLease(adapter) {
  assert.ok(adapter._state.catalogPending, 'expected a pending manifest');
  adapter._state.catalogPending.leaseExpiresAt = new Date(Date.now() - 1000);
}

test('happy path: flip commits version+1, pending cleared, deletions and variant changes applied', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const r = await domain.saveCatalog(adapter, targetCatalog(), { expectedVersion: base });
  assert.equal(r.ok, true);
  assert.equal(r.version, base + 1);
  const meta = await adapter.getCatalogMeta();
  assert.equal(meta.version, base + 1);
  assert.equal(meta.pending, null);
  const { list, version } = await domain.readCatalog(adapter);
  assert.equal(version, base + 1);
  assert.deepEqual(summarize(list), summarize(targetCatalog()));
  assert.equal(await adapter.findVariant('slim-jeans', 'black', 32), null, 'deleted product variants gone');
});

test('fail k-th materialization write (first/middle/last): commit stands at flip, in-save retry completes projection', async () => {
  /* عدد كتابات materialization الهدف بالتجربة الجافة */
  const probe = freshAdapter();
  const probeBase = await seed(probe);
  const { wrapped: probeWrapped, state: probeState } = wrap(probe, {});
  await domain.saveCatalog(probeWrapped, targetCatalog(), { expectedVersion: probeBase });
  const totalWrites = probeState.writes;
  assert.ok(totalWrites >= 5, 'materialization should take several writes, got ' + totalWrites);

  for (const k of [1, Math.ceil(totalWrites / 2), totalWrites]) {
    const adapter = freshAdapter();
    const base = await seed(adapter);
    const { wrapped } = wrap(adapter, {
      onWrite: async (n) => { if (n === k) throw new Error('injected failure at write ' + k); }
    });
    /* الفشل بعد الـ flip: الالتزام قائم وإعادة materialization
       داخل الحفظ بتكمل الإسقاط (idempotent) */
    const r = await domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
    assert.equal(r.ok, true, 'k=' + k);
    assert.equal(r.version, base + 1, 'k=' + k + ': flip already committed');
    assert.equal(r.materializationPending, undefined, 'k=' + k + ': retry completed');
    const meta = await adapter.getCatalogMeta();
    assert.equal(meta.version, base + 1);
    assert.equal(meta.pending, null, 'k=' + k + ': pending cleared after retry');
    assert.deepEqual(summarize((await domain.readCatalog(adapter)).list),
      summarize(targetCatalog()), 'k=' + k + ': readers see exactly the new committed catalog');
    assert.equal(await adapter.findVariant('slim-jeans', 'black', 32), null,
      'k=' + k + ': deleted variant tombstoned');
    /* نفس رمز U1 بعد الالتزام = conflict (الإصدار اتحرك) */
    const retry = await domain.saveCatalog(adapter, targetCatalog(), { expectedVersion: base });
    assert.equal(retry.ok, false);
    assert.equal(retry.conflict, true);
  }
});

test('persistent materialization failure: save reports committed+pending, readers see new catalog, recovery completes projection', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const { wrapped } = wrap(adapter, {
    onWrite: async () => { throw new Error('projection store down'); }
  });
  const r = await domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  assert.equal(r.ok, true, 'flip committed before materialization');
  assert.equal(r.version, base + 1);
  assert.equal(r.materializationPending, true);
  const meta = await adapter.getCatalogMeta();
  assert.equal(meta.version, base + 1);
  assert.ok(meta.pending && meta.pending.state === 'materializing');
  const during = await domain.readCatalog(adapter);
  assert.equal(during.version, base + 1);
  assert.deepEqual(summarize(during.list), summarize(targetCatalog()),
    'readers see new committed snapshot even with projection untouched');
  /* lease اتقصّرت عند الفشل فالقراءة الجاية بتسترجع وتكمل */
  const after = await domain.readCatalog(adapter);
  assert.deepEqual(summarize(after.list), summarize(targetCatalog()));
  assert.equal((await adapter.getCatalogMeta()).pending, null,
    'recovery completed materialization and cleared pending');
  assert.ok(await adapter.findVariant('wide-leg', 'black', 32));
  assert.equal(await adapter.findVariant('slim-jeans', 'black', 32), null);
});

test('crash mid-materialization: readers see new committed snapshot, recovery after lease expiry completes projection, second recovery is a no-op', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);

  const { wrapped, state } = wrap(adapter, {
    onWrite: async (n, m, s) => { if (n === 3) s.dead = true; },
    patchCatalogPending: async (real, s) => {
      if (s.dead) throw new Error('simulated process death');
      return real();
    },
    clearCatalogPending: async (real, s) => {
      if (s.dead) throw new Error('simulated process death');
      return real();
    }
  });
  const r = await domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  assert.equal(r.ok, true, 'commit stood before the crash');
  assert.equal(r.materializationPending, true);
  assert.ok(state.dead);

  const meta = await adapter.getCatalogMeta();
  assert.equal(meta.version, base + 1, 'flip committed before crash');
  assert.ok(meta.pending && meta.pending.state === 'materializing',
    'manifest left for recovery');

  /* قارئ أثناء الانهيار (المهلة سارية): حقول الكتالوج الجديدة
     الملتزمة بالكامل؛ ثلاثية المخزون الحية الحالية مدمجة
     (تسوية 5→9 لسه ما وصلتش للإسقاط) */
  const during = await domain.readCatalog(adapter);
  assert.equal(during.version, base + 1);
  const duringSummary = summarize(during.list);
  const targetSummary = summarize(targetCatalog());
  assert.deepEqual(
    duringSummary.map((x) => ({ slug: x.slug, title: x.title, skus: x.variants.map((v) => v.sku) })),
    targetSummary.map((x) => ({ slug: x.slug, title: x.title, skus: x.variants.map((v) => v.sku) })),
    'catalog fields exactly new committed, never partial projection');
  assert.equal(
    during.list.find((x) => x.slug === 'cargo-pants').variants[0].stock, 5,
    'live stock trio merged until adjustment lands');

  /* استرجاع قبل انتهاء المهلة مرفوض (الحائز ممكن يكون حي) */
  const early = await domain.recoverCatalog(adapter);
  assert.equal(early.ok, false);
  assert.equal(early.reason, 'in-flight');

  expireLease(adapter);
  const after = await domain.readCatalog(adapter); // القراءة بتسترجع
  assert.equal(after.version, base + 1);
  assert.deepEqual(summarize(after.list), summarize(targetCatalog()));
  assert.equal((await adapter.getCatalogMeta()).pending, null);
  assert.ok(await adapter.findVariant('wide-leg', 'black', 32),
    'product created by crashed save materialized by recovery');
  assert.equal(await adapter.findVariant('slim-jeans', 'black', 32), null,
    'deleted product variant tombstoned by recovery');
  assert.ok(await adapter.findVariantWithTombstone('slim-jeans', 'black', 32),
    'tombstone survives for order-stock identity');

  /* استرجاع تاني = no-op بصفر كتابات */
  const { wrapped: counting, state: countState } = wrap(adapter, {});
  const again = await domain.recoverCatalog(counting);
  assert.equal(again.ok, true);
  assert.equal(again.recovered, false);
  assert.equal(countState.writes, 0);

  /* نفس الرمز القديم بعد الالتزام = conflict، والجديد بيشتغل */
  const stale = await domain.saveCatalog(adapter, targetCatalog(), { expectedVersion: base });
  assert.equal(stale.conflict, true);
  const next = await domain.saveCatalog(adapter, baseCatalog(), { expectedVersion: base + 1 });
  assert.equal(next.ok, true);
  assert.equal(next.version, base + 2);
});

test('crash before flip (flip throws, not applied): abort clears pending, no projection writes, version unchanged', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const before = summarize((await domain.readCatalog(adapter)).list);
  const { wrapped } = wrap(adapter, {
    flipCatalogSave: async () => { throw new Error('connection lost before flip'); }
  });
  await assert.rejects(
    () => domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base }),
    /connection lost/);
  const meta = await adapter.getCatalogMeta();
  assert.equal(meta.version, base);
  assert.equal(meta.pending, null);
  assert.deepEqual(summarize((await domain.readCatalog(adapter)).list), before);
});

test('crash after flip before cleanup/audit: commit stands, recovery is a no-op', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const { wrapped } = wrap(adapter, {
    /* الـ flip اتطبق فعلًا بس الرد ضاع */
    flipCatalogSave: async (real) => { await real(); throw new Error('response lost after flip'); },
    insertAudit: async () => { throw new Error('audit down'); }
  });
  const r = await domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  assert.equal(r.ok, true, 'applied flip reconciles to committed');
  assert.equal(r.version, base + 1);
  const meta = await adapter.getCatalogMeta();
  assert.equal(meta.version, base + 1);
  assert.equal(meta.pending, null,
    'reconciled flip then materialization+clear completed; no cleanup left');
  assert.deepEqual(summarize((await domain.readCatalog(adapter)).list), summarize(targetCatalog()));
  const recovery = await domain.recoverCatalog(adapter);
  assert.deepEqual(
    { ok: recovery.ok, recovered: recovery.recovered },
    { ok: true, recovered: false });
});

test('concurrent save during in-flight save: 409 conflict with zero writes; reader sees committed snapshot; first save commits', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const before = summarize((await domain.readCatalog(adapter)).list);

  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let entered;
  const enteredGate = new Promise((resolve) => { entered = resolve; });
  const { wrapped } = wrap(adapter, {
    onWrite: async (n) => { if (n === 2) { entered(); await gate; } }
  });
  const firstSave = domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  await enteredGate;

  const { wrapped: counting, state: countState } = wrap(adapter, {});
  const second = await domain.saveCatalog(
    counting, [product('cargo-pants', 'حفظ متزامن')], { expectedVersion: base });
  assert.equal(second.ok, false);
  assert.equal(second.conflict, true, 'in-flight save -> conflict, not interleaving');
  assert.equal(countState.writes, 0, 'conflicting save writes nothing');

  const during = await domain.readCatalog(adapter);
  assert.equal(during.version, base + 1,
    'gate is in materialization, so flip already committed');
  assert.deepEqual(
    summarize(during.list).map((x) => ({ slug: x.slug, title: x.title, skus: x.variants.map((v) => v.sku) })),
    summarize(targetCatalog()).map((x) => ({ slug: x.slug, title: x.title, skus: x.variants.map((v) => v.sku) })),
    'reader during materialization sees exactly the new committed catalog fields, never partial projection');
  assert.ok(before.length !== summarize(targetCatalog()).length ||
    JSON.stringify(before) !== JSON.stringify(summarize(targetCatalog())));

  release();
  const first = await firstSave;
  assert.equal(first.ok, true);
  assert.equal(first.version, base + 1);
  assert.deepEqual(summarize((await domain.readCatalog(adapter)).list), summarize(targetCatalog()));
});

test('U1: stale token conflicts with zero writes and no pending; fresh token then succeeds', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const ok = await domain.saveCatalog(adapter, targetCatalog(), { expectedVersion: base });
  assert.equal(ok.ok, true);

  const { wrapped: counting, state: countState } = wrap(adapter, {});
  const stale = await domain.saveCatalog(
    counting, baseCatalog(), { expectedVersion: base });
  assert.equal(stale.ok, false);
  assert.equal(stale.conflict, true);
  assert.equal(stale.version, base + 1);
  assert.equal(countState.writes, 0, 'stale save = zero writes');
  assert.equal((await adapter.getCatalogMeta()).pending, null);
  assert.deepEqual(summarize((await domain.readCatalog(adapter)).list), summarize(targetCatalog()));

  const fresh = await domain.saveCatalog(adapter, baseCatalog(), { expectedVersion: base + 1 });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.version, base + 2);
});

test('concurrent recoveries after lease expiry: one wins, both converge, catalog is committed state', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const { wrapped } = wrap(adapter, {
    onWrite: async (n, m, s) => { if (n === 2) s.dead = true; },
    patchCatalogPending: async (real, s) => {
      if (s.dead) throw new Error('simulated process death');
      return real();
    },
    clearCatalogPending: async (real, s) => {
      if (s.dead) throw new Error('simulated process death');
      return real();
    }
  });
  const crashed = await domain.saveCatalog(wrapped, targetCatalog(), { expectedVersion: base });
  assert.equal(crashed.materializationPending, true);
  expireLease(adapter);

  const results = await Promise.all([
    domain.recoverCatalog(adapter),
    domain.recoverCatalog(adapter),
    domain.recoverCatalog(adapter)
  ]);
  assert.ok(results.some((r) => r.ok && r.recovered), 'exactly one recovery does the work');
  assert.equal((await adapter.getCatalogMeta()).pending, null);
  assert.equal((await adapter.getCatalogMeta()).version, base + 1);
  assert.deepEqual(summarize((await domain.readCatalog(adapter)).list),
    summarize(targetCatalog()));
});

test('claimed-state crash (never flipped): reader sees old committed catalog, recovery fence-stamps and clears', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  const before = summarize((await domain.readCatalog(adapter)).list);
  const metaBefore = await adapter.getCatalogMeta();
  const claim = await adapter.claimCatalogSave(base, metaBefore.fenceEpoch, {
    saveId: 'crashed-claim',
    baseVersion: base,
    targetVersion: base + 1,
    state: 'claimed',
    claimedAt: new Date(),
    leaseExpiresAt: new Date(Date.now() + 60000),
    before: null,
    after: targetCatalog()
  });
  assert.equal(claim.ok, true);
  const during = await domain.readCatalog(adapter);
  assert.equal(during.version, base);
  assert.deepEqual(summarize(during.list), before,
    'claimed: staged target invisible, old committed snapshot served');

  expireLease(adapter);
  const r = await domain.recoverCatalog(adapter);
  assert.equal(r.ok, true);
  assert.equal(r.recovered, true);
  assert.equal(r.changed, 0, 'nothing was applied, no semantic change to undo');
  assert.ok(r.stamped >= 0, 'recovery fence-stamped the live projection');
  assert.equal((await adapter.getCatalogMeta()).pending, null);
  assert.deepEqual(summarize((await domain.readCatalog(adapter)).list), before);
});

test('stock deducted during materialization survives when admin did not intend a stock change', async () => {
  const adapter = freshAdapter();
  const base = await seed(adapter);
  /* هدف بيغيّر العنوان بس؛ ثلاثية المخزون زي قبل بالحرف */
  const target = baseCatalog();
  target[0] = { ...target[0], title: 'كارجو عنوان جديد' };

  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let entered;
  const enteredGate = new Promise((resolve) => { entered = resolve; });
  const { wrapped } = wrap(adapter, {
    onWrite: async (n) => { if (n === 1) { entered(); await gate; } }
  });
  const save = domain.saveCatalog(wrapped, target, { expectedVersion: base });
  await enteredGate;
  /* طلب بيخصم قطعة أثناء materialization الجارية (بعد الالتزام) */
  const variant = await adapter.findVariant('cargo-pants', 'black', 32);
  const deducted = await adapter.deductStock(String(variant._id), 1);
  assert.equal(deducted.ok, true);
  release();
  const r = await save;
  assert.equal(r.ok, true);

  const after = await adapter.findVariant('cargo-pants', 'black', 32);
  assert.equal(after.stock, 4, 'materialization must not undo the order deduction (5-1)');
  const { list } = await domain.readCatalog(adapter);
  assert.equal(list.find((p) => p.slug === 'cargo-pants').title, 'كارجو عنوان جديد',
    'committed title stands');
  assert.equal(
    list.find((p) => p.slug === 'cargo-pants').variants.find((v) => v.size === 32).stock,
    4, 'reader merges live stock trio into committed snapshot');
});

test('settings CAS is single-document atomic: stale token writes nothing, success moves value+version together', async () => {
  const adapter = freshAdapter();
  const first = await adapter.casSettings({ heroProductSlugs: ['cargo-pants'] }, 0);
  assert.equal(first.ok, true);
  assert.equal(first.version, 1);

  const stale = await adapter.casSettings({ heroProductSlugs: ['stale'] }, 0);
  assert.equal(stale.ok, false);
  assert.equal(stale.conflict, true);
  const state = await adapter.readSettingsState();
  assert.equal(state.version, 1);
  assert.deepEqual(state.value, { heroProductSlugs: ['cargo-pants'] },
    'no partial settings write exists to roll back: value and version are one document');
});

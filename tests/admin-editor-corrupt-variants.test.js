'use strict';
/* =========================================================
   tests/admin-editor-corrupt-variants.test.js — تحمّل محرر
   المنتج لعناصر variants تالفة في البيانات المخزّنة

   خلفية المشكلة (من المراجعة النهائية قبل الدمج): لو البيانات
   المخزّنة فيها عنصر variant مش كائن (null مثلاً — من كتابة
   يدوية أو كود قديم)، كود المحرر في backend/admin-render.js
   كان بيقع بـ TypeError أول ما يلمس العنصر:
   colorById[v.colorId] و v.needsStockCount في editorHtml،
   و v.colorId في generateMissingVariants. المتجر بيتحمّل نفس
   البيانات (normalizeVariants غير الصارم بيتخطى غير الكائنات)
   فاللوحة كانت أضعف من المتجر قدام نفس البيانات.

   الإصلاح: دالة isVariantObject() في سكربت اللوحة — العناصر
   غير الكائنات بتترسم صفوف تحذير مقفولة (من غير مدخلات
   تحرير)، و generateMissingVariants بيتخطاها، و collect()
   بيحملها زي ما هي في مواضعها الأصلية بدل ما يسقّطها بصمت
   من البيانات المخزّنة. الحذف الوحيد الممكن هو حذف يدوي
   مقصود من الأدمن بزر ✕ بتاع الصف نفسه (زي المتغيرات
   اليتيمة بالظبط). سلوك البيانات السليمة لم يتغيّر.

   الاختبارات دي بتنفّذ الكود الحقيقي: بتستخرج الدوال من
   سكربت اللوحة المُصيَّر نفسه (renderPanel) — render و
   openEditor و editorHtml و collect و generateMissingVariants
   كما هي — وبتشغّلها على DOM وهمي بسيط بنفس أسلوب
   tests/collect-full.test.js. bindEditor مستبدلة ببديل فاضي
   لأنها ربط أحداث فقط ومش جزء من منطق الرسم أو التجميع
   تحت الاختبار.
   ========================================================= */

const test = require('node:test');
const assert = require('node:assert/strict');

const { renderPanel } = require('../backend/admin-render');

/* ---------- كود العميل الحقيقي من الصفحة المُصيَّرة ---------- */

const PANEL_HTML = renderPanel({
  products: [], heroProductSlugs: [], storeName: 'Test Store',
  storageMode: 'blob', ordersDb: false
});
const scriptStart = PANEL_HTML.indexOf('<script>');
const scriptEnd = PANEL_HTML.indexOf('</script>', scriptStart);
assert.notEqual(scriptStart, -1, 'client <script> not found in rendered panel');
assert.notEqual(scriptEnd, -1, 'client </script> not found in rendered panel');
const SCRIPT_SRC = PANEL_HTML.slice(scriptStart + '<script>'.length, scriptEnd);

/* Extract one top-level `function name(...) { ... }` block by brace
   matching, so tests execute the real shipped code, not a copy. */
function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, 'function ' + name + ' not found in rendered client script');
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('unbalanced braces while extracting ' + name);
}

const FACTORY_SRC = [
  '$', 'esc', 'money', 'parseSizes', 'imgSrc', 'variantKey', 'serverSlugify',
  'resolveColorIds', 'colorMapById', 'rawCountValue', 'applyStockEdit',
  'isVariantObject', 'generateMissingVariants', 'offersText',
  'renderHeroSelector', 'render', 'editorHtml', 'openEditor', 'collect'
].map((n) => extractFunction(SCRIPT_SRC, n)).join('\n');

/* ---------- DOM وهمي بسيط: سطح الـ DOM اللي الدوال بتلمسه ---------- */

class FakeElement {
  constructor(attrs, value, checked) {
    this.attrs = attrs || {};
    this.value = value == null ? '' : String(value);
    this.checked = !!checked;
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this.disabled = false;
    this.style = {};
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    };
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }
  addEventListener() {}
}

class FakeDocument {
  constructor() {
    this.byId = new Map();
    this.all = [];
  }
  addWithId(id, el) { this.byId.set(id, el || new FakeElement()); this.all.push(this.byId.get(id)); return this.byId.get(id); }
  add(el) { this.all.push(el); return el; }
  getElementById(id) { return this.byId.get(id) || null; }
  _match(selector) {
    const m = selector.match(/^\[data-([a-z]+)(?:="([^"]*)")?\]$/);
    assert.ok(m, 'unsupported selector in fake DOM: ' + selector);
    const attr = 'data-' + m[1];
    return this.all.filter((el) => {
      const v = el.getAttribute(attr);
      if (v === null) return false;
      return m[2] === undefined || v === m[2];
    });
  }
  querySelectorAll(selector) { return this._match(selector); }
  querySelector(selector) { return this._match(selector)[0] || null; }
}

/* ---------- بيانات الاختبار ---------- */

const COLOR = { id: 'aswd', name: 'اسود', hex: '#111111' };
const VALID = {
  colorId: 'aswd', size: 32, sku: 'ASWD-32', stock: 5,
  lowStockThreshold: 2, active: true,
  needsStockCount: false, stockCountedAt: '2026-12-01T10:00:00.000Z'
};

function makeProduct(variants) {
  return {
    slug: 'cargo-pants', title: 'بنطلون كارجو رجالي', titleEn: '',
    subtitle: '', subtitleEn: '', description: '', descriptionEn: '',
    price: 650,
    offers: [{ qty: 1, price: 650 }, { qty: 2, price: 1200 }],
    sizes: [32, 34],
    colors: [{ ...COLOR }],
    images: ['https://blob.test/redline/img/cargo-1.jpg'],
    active: true,
    variants
  };
}

/* بيبني بيئة لوحة كاملة لمنتج واحد: عناصر اللوحة الثابتة،
   وحقول المحرر (f*) ومدخلات الألوان وصفوف المتغيرات اللي
   الاختبار يحددها — بنفس بنية editorHtml الحقيقية. */
function buildPanel(product, rows) {
  const doc = new FakeDocument();
  const list = doc.addWithId('list');
  const count = doc.addWithId('count');
  doc.addWithId('heroChoices');
  doc.addWithId('heroCount');
  doc.addWithId('dlgTitle');
  const dlgBody = doc.addWithId('dlgBody');
  doc.addWithId('ov');
  doc.addWithId('closePrompt');

  const field = (id, v, checked) => doc.addWithId(id, new FakeElement({}, v, checked));
  field('fTitle', product.title);
  field('fTitleEn', '');
  field('fSubtitle', '');
  field('fSubtitleEn', '');
  field('fDesc', '');
  field('fDescEn', '');
  field('fPrice', String(product.price));
  field('fPrice2', '1200');
  field('fPrice3', '');
  field('fSizes', product.sizes.join(','));
  field('fActive', '', true);

  product.colors.forEach((c, k) => {
    doc.add(new FakeElement({ 'data-cname': String(k), 'data-cid': c.id }, c.name));
    doc.add(new FakeElement({ 'data-chex': String(k) }, c.hex));
  });
  (rows || []).forEach((r) => {
    doc.add(new FakeElement({ 'data-vsku': r.k }, r.sku));
    doc.add(new FakeElement({ 'data-vstock': r.k }, r.stock));
    doc.add(new FakeElement({ 'data-vlow': r.k }, r.low));
    doc.add(new FakeElement({ 'data-vactive': r.k }, '', r.active !== false));
  });

  const state = {
    products: [JSON.parse(JSON.stringify(product))],
    heroProductSlugs: [], dirty: false, idx: -1, work: null
  };
  const factory = new Function(
    'document', 'state',
    FACTORY_SRC + '\n' +
    'function bindEditor() {}\n' +
    'return { render, openEditor, collect, generateMissingVariants };'
  );
  const api = factory(doc, state);
  return { ...api, state, doc, list, count, dlgBody };
}

/* ================= الاختبارات ================= */

test('panel render and editor open survive a null variant entry; the valid variant renders with its exact values', () => {
  const product = makeProduct([null, { ...VALID }]);
  const { render, openEditor, list, count, dlgBody } = buildPanel(product, []);

  assert.doesNotThrow(() => render(), 'render() must not throw on a null variant entry');
  assert.ok(list.innerHTML.includes(product.title), '#list must contain the product card');
  assert.equal(count.textContent, '1 منتج');

  assert.doesNotThrow(() => openEditor(0), 'openEditor() must not throw on a null variant entry');
  const html = dlgBody.innerHTML;
  /* العنصر التالف بيظهر صف تحذير مقفول، من غير مدخلات تحرير */
  assert.ok(html.includes('متغير تالف'), 'corrupt entry must render as a warning row');
  assert.ok(!html.includes('data-vsku="0"'), 'corrupt entry must not get editable inputs');
  /* والمتغير السليم بيظهر بصفّه وقيمه الدقيقة تحت مفتاحه الأصلي */
  assert.ok(html.includes('data-vsku="1"'), 'valid variant row must keep its original index');
  assert.ok(html.includes('value="ASWD-32"'), 'valid variant SKU must render');
  assert.ok(html.includes('data-vstock="1" min="0" step="1" value="5"'), 'valid variant stock must render');
  assert.ok(html.includes('data-vlow="1" min="0" step="1" value="2"'), 'valid variant threshold must render');
});

test('collect() carries the null entry through at its original position and returns the valid variant intact', () => {
  const product = makeProduct([null, { ...VALID }]);
  const { openEditor, collect } = buildPanel(product, [
    { k: '1', sku: 'ASWD-32', stock: '5', low: '2', active: true }
  ]);
  openEditor(0);
  const p = collect();

  assert.equal(p.variants.length, 2, 'no entry may be dropped by collect()');
  assert.strictEqual(p.variants[0], null, 'the corrupt entry must be carried through verbatim');

  const v = p.variants[1];
  assert.equal(v.colorId, VALID.colorId);
  assert.equal(v.size, VALID.size);
  assert.equal(v.sku, VALID.sku);
  assert.equal(v.stock, 5, 'unchanged counted stock stays the number 5');
  assert.equal(v.active, true);
  assert.equal(v.needsStockCount, false);
  assert.equal(v.stockCountedAt, VALID.stockCountedAt, 'unchanged counted variant keeps its original timestamp');
  /* حد التنبيه بيعدّي من collect() كنص خام "2" بتصميمه الحالي
     (rawCountValue) والخادم بيطبّعه لرقم عند الحفظ — ده سلوك
     البيانات السليمة القائم، لم يتغيّر بالإصلاح */
  assert.equal(v.lowStockThreshold, '2');
});

test('a product whose only variant entry is null: editor renders and collect() keeps [null] instead of emptying it', () => {
  const product = makeProduct([null]);
  const { openEditor, collect, dlgBody } = buildPanel(product, []);

  assert.doesNotThrow(() => openEditor(0));
  assert.ok(dlgBody.innerHTML.includes('متغير تالف'));

  const p = collect();
  assert.deepEqual(p.variants, [null], 'collect() must not silently empty a corrupt-only variants list');
});

test('non-object variant entries (number, string) are treated as corrupt: no throw, warning rows, collect() preserves them', () => {
  const product = makeProduct([42, 'junk']);
  const { openEditor, collect, dlgBody } = buildPanel(product, []);

  assert.doesNotThrow(() => openEditor(0));
  /* بنعدّ صفوف التحذير نفسها (العنوان الغامق) — سطر ملخص
     «فيه N متغير تالف» بيحمل نفس الكلمة مرة إضافية لوحده */
  const warnings = dlgBody.innerHTML.match(/متغير تالف<\/b>/g) || [];
  assert.equal(warnings.length, 2, 'each corrupt entry renders its own warning row');

  const p = collect();
  assert.deepEqual(p.variants, [42, 'junk'], 'corrupt entries must round-trip through collect() unchanged');
});

test('generateMissingVariants skips corrupt entries and does not duplicate the existing valid combination', () => {
  const product = makeProduct([null, { ...VALID }]);
  const { generateMissingVariants, state } = buildPanel(product, []);
  state.work = JSON.parse(JSON.stringify(product));

  let added;
  assert.doesNotThrow(() => { added = generateMissingVariants(state.work); });
  /* التركيبات الممكنة: اسود×32 (موجودة وسليمة) واسود×34 (ناقصة) */
  assert.equal(added, 1, 'only the genuinely missing combination is added');
  assert.strictEqual(state.work.variants[0], null, 'the corrupt entry stays untouched at its position');
  const combos = state.work.variants
    .filter((v) => v && typeof v === 'object')
    .map((v) => v.colorId + ':' + v.size);
  assert.deepEqual(combos.sort(), ['aswd:32', 'aswd:34'], 'the valid combination must not be duplicated');
});

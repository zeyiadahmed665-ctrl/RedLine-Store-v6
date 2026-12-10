'use strict';
/* =========================================================
   tests/admin-render-null-product.test.js — عنصر منتج null
   في قائمة المنتجات لا يجب أن يقتل رسم لوحة التحكم القديمة

   خلفية الباج: عنصر null داخل مصفوفة المنتجات المخزّنة كان
   يعدّي كل طبقات السيرفر سليمًا (withEffectiveDefaults بيرجّع
   غير-الكائنات زي ما هي) ويوصل لسكربت العميل في
   backend/admin-render.js، فدالة render() كانت ترمي
   TypeError عند قراءة p.images على العنصر الـ null، فيموت
   رسم شبكة المنتجات كلها وتظهر اللوحة فاضية رغم سلامة
   باقي المنتجات. المتجر نفسه كان بيتحمّل العنصر وبيتخطاه.

   الإصلاح: حارس داخل callback رسم البطاقات (وفي حلقتي
   العروض والألوان في editorHtml) بيرجّع '' للعنصر غير
   الكائن — مع الحفاظ على فهارس باقي المنتجات زي ما هي
   (data-edit بيحمل فهرس العنصر الأصلي).

   الاختبار بينفّذ سكربت العميل الحقيقي المستخرج من HTML
   اللوحة الفعلي (نفس أسلوب admin-script-render.test.js)
   على قائمة فيها null قبل المنتج السليم وبعده. (في طبقة
   البيانات الجديدة مستند منتج null مستحيل التخزين، فالقائمة
   بتتبني مباشرة لـ renderPanel — حارس العميل نفسه هو المختبر.)
   ========================================================= */

delete process.env.MONGODB_URI;
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.ADMIN_PASSWORD = 'null-product-test-password';
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const { renderPanel } = require('../backend/admin-render');

const PRODUCT = {
  slug: 'cargo-pants', title: 'بنطلون كارجو رجالي', price: 650,
  offers: [{ qty: 1, price: 650 }, { qty: 2, price: 1200 }],
  sizes: [32, 34],
  colors: [{ id: 'aswd', name: 'اسود', hex: '#111111' }],
  variants: [],
  images: ['https://example.test/img/cargo-1.jpg'],
  active: true
};

async function fetchPanelHtml() {
  return renderPanel({
    products: [null, PRODUCT, null],
    heroProductSlugs: [], catalogVersion: 1, settingsVersion: 1,
    storeName: 'Test', storageMode: 'mongodb', ordersDb: true
  });
}

function extractScript(html) {
  const start = html.indexOf('<script>');
  const end = html.indexOf('</script>', start);
  assert.notEqual(start, -1, 'client <script> not found');
  assert.notEqual(end, -1, 'client </script> not found');
  return html.slice(start + '<script>'.length, end);
}

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.style = {};
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c)
    };
  }
  addEventListener() {}
  getAttribute() { return null; }
  scrollIntoView() {}
  closest() { return null; }
}

function buildDom(html) {
  const outsideScript = html.replace(/<script>[\s\S]*?<\/script>/, '');
  const elements = new Map();
  for (const m of outsideScript.matchAll(/\bid="([^"]+)"/g)) {
    if (!elements.has(m[1])) elements.set(m[1], new FakeElement(m[1]));
  }
  const documentStub = {
    getElementById: (id) => elements.get(id) || null,
    querySelectorAll: () => [],
    querySelector: () => null,
    addEventListener: () => {},
    createElement: () => new FakeElement('')
  };
  return { elements, documentStub };
}

test('client script survives null product elements and still renders the valid product at its original index', async () => {
  const html = await fetchPanelHtml();
  const src = extractScript(html);
  assert.doesNotThrow(() => new vm.Script(src), 'client script must parse');
  const { elements, documentStub } = buildDom(html);
  const sandbox = {
    document: documentStub,
    window: { addEventListener: () => {}, location: { reload: () => {} } },
    console,
    setTimeout,
    clearTimeout,
    fetch: () => new Promise(() => {}),
    confirm: () => false
  };
  /* قبل الإصلاح كان تنفيذ السكربت يرمي TypeError من render()
     عند العنصر الـ null فتموت شبكة المنتجات كلها */
  vm.runInNewContext(src, sandbox, { filename: 'panel-client-script.js' });

  const list = elements.get('list');
  assert.ok(list, '#list element must exist');
  assert.ok(list.innerHTML.includes(PRODUCT.title), 'valid product card must render despite null neighbours');
  assert.ok(list.innerHTML.includes('data-edit="1"'), 'valid product must keep its original index (1) so edit/delete target the right entry');

  const hero = elements.get('heroChoices');
  assert.ok(hero, '#heroChoices element must exist');
  assert.ok(hero.innerHTML.includes('data-hero="' + PRODUCT.slug + '"'), 'hero selector must still offer the valid product');
});

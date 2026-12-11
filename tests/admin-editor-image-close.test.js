'use strict';
/* محرر المنتج: الصورة مطلوبة للجديد بس، وإغلاق بـEscape وحوار ثلاثي.
   الواجهة اختبار توصيل مصدري (مفيش نمط مكوّنات React في الريبو)،
   والحفظ الفعلي على محوّل الذاكرة عبر معالج الأدمن. */
process.env.MONGODB_URI = 'memory://admin-editor-image-close-test';
delete process.env.BLOB_READ_WRITE_TOKEN;
process.env.ADMIN_PASSWORD = 'test-admin-password';
delete process.env.VERCEL;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const handler = require('../backend/admin');
const auth = require('../backend/admin-auth');
const db = require('../backend/db');

const editorSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'rl-ops-7k2x9', 'react', 'components', 'ProductEditor.js'), 'utf8');
const legacySrc = fs.readFileSync(path.join(__dirname, '..', 'backend', 'admin-render.js'), 'utf8');

test('image required only for new product (React + legacy), warning for existing imageless', () => {
  assert.match(editorSrc, /if \(isNew && !p\.images\.length\)/);
  assert.doesNotMatch(editorSrc, /if \(!p\.images\.length\) \{ toast\('ضيف صورة/);
  assert.match(editorSrc, /المنتج ده بلا صورة ومش هيظهر في الصفحة الرئيسية/);
  assert.match(legacySrc, /if \(!wasEdit && !p\.images\.length\)/);
});

test('close: Escape = requestClose, 3-option in-editor dialog, no window.confirm in editor', () => {
  assert.match(editorSrc, /e\.key === 'Escape'\) requestClose\(\)/);
  assert.match(editorSrc, /طبّق واقفل/);
  assert.match(editorSrc, /اقفل دون تطبيق/);
  assert.match(editorSrc, /ارجع للتعديل/);
  assert.doesNotMatch(editorSrc, /window\.confirm/);
  // × وإلغاء والخلفية كلها requestClose
  assert.ok((editorSrc.match(/requestClose/g) || []).length >= 4);
  // اقفل دون تطبيق لا يستدعي apply/onApply؛ ارجع للتعديل يخفي الحوار بس
  assert.match(editorSrc, /اقفل دون تطبيق[\s\S]{0,0}/);
  assert.match(editorSrc, /onClick=\{\(\) => \{ setClosePrompt\(false\); onClose\(\); \}\}>اقفل دون تطبيق/);
  assert.match(editorSrc, /onClick=\{\(\) => setClosePrompt\(false\)\}>ارجع للتعديل/);
  // فشل التحقق: apply ترجع false والمحرر يفضل مفتوح بالتعديلات
  assert.match(editorSrc, /return false;/);
  assert.match(editorSrc, /onClick=\{\(\) => \{ apply\(\); \}\}>طبّق واقفل/);
  // اللوحة القديمة: Escape و× وإلغاء والخلفية كلها نفس requestCloseEditor،
  // وحوار داخل النافذة بدل confirm (المحجوب في الأتمتة)، وبلا تمرير حدث النقر كـforce
  assert.match(legacySrc, /e\.key === 'Escape'.*requestCloseEditor\(\)/);
  assert.match(legacySrc, /\$\('dlgClose'\)\.addEventListener\('click', requestCloseEditor\)/);
  assert.match(legacySrc, /\$\('dlgCancel'\)\.addEventListener\('click', requestCloseEditor\)/);
  assert.doesNotMatch(legacySrc, /addEventListener\('click', closeEditor\)/);
  assert.match(legacySrc, /id="closePrompt"/);
  assert.match(legacySrc, /طبّق واقفل/);
  assert.match(legacySrc, /اقفل دون تطبيق/);
  assert.match(legacySrc, /ارجع للتعديل/);
  assert.doesNotMatch(legacySrc, /!confirm\('في تعديلات في المحرر/);
});

function mockReq(action, body, cookie) {
  const req = body ? Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]) : Readable.from([]);
  req.method = body ? 'POST' : 'GET';
  req.url = '/api/admin?gate=rl-ops-7k2x9&action=' + action;
  req.query = { gate: 'rl-ops-7k2x9', action };
  req.headers = { 'content-type': 'application/json', cookie };
  return req;
}
function mockRes() {
  return { statusCode: 0, headers: {}, body: '',
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    end(chunk) { if (chunk) this.body += chunk; } };
}
const cookie = () => auth.makeCookie().split(';')[0];

test('server: editing existing imageless product description saves and persists after reload', async () => {
  const d = await db.getDb();
  const product = {
    slug: 'test-no-image', title: 'TEST No Image', description: 'old description',
    price: 500, offers: [{ qty: 1, price: 500 }], sizes: [40],
    colors: [{ id: 'black', name: 'أسود', hex: '#111111' }],
    variants: [], images: [], active: true
  };
  await d.writeProducts([product]);
  let res = mockRes();
  await handler(mockReq('state', null, cookie()), res);
  const state = JSON.parse(res.body);
  res = mockRes();
  await handler(mockReq('save', {
    products: [{ ...product, description: 'new description [checked]' }],
    heroProductSlugs: state.heroProductSlugs,
    catalogVersion: state.catalogVersion,
    settingsVersion: state.settingsVersion
  }, cookie()), res);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(JSON.parse(res.body).ok, true);
  // إعادة تحميل الحالة من الخادم
  res = mockRes();
  await handler(mockReq('state', null, cookie()), res);
  const reloaded = JSON.parse(res.body);
  const saved = reloaded.products.find((p) => p.slug === 'test-no-image');
  assert.ok(saved, 'product present after reload');
  assert.equal(saved.description, 'new description [checked]');
  assert.deepEqual(saved.images, []);
});

/* =========================================================
   adminApi.js — عميل الـ API بتاع لوحة التحكم
   بيكلم نفس الـ endpoints الحالية بالظبط:
   /rl-ops-7k2x9 (rewrite لـ /api/admin?gate=rl-ops-7k2x9)
   مع نفس كوكي الجلسة rl_admin — مفيش أي تغيير في الخادم.
   ========================================================= */

const BASE = '/rl-ops-7k2x9';

function url(action) {
  return BASE + '?action=' + action;
}

async function jsonFetch(action, options) {
  const res = await fetch(url(action), {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    ...options
  });
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  return { status: res.status, data };
}

/* حالة اللوحة: المنتجات + اختيارات البانر + وضع التخزين + هل الطلبات
   مربوطة بقاعدة بيانات. 401 معناها الجلسة مش موجودة (لازم دخول). */
export function fetchState() {
  return jsonFetch('state', { method: 'GET' });
}

/* دخول بكلمة السر — نفس endpoint ونفس الكوكي بتوع اللوحة الحالية */
export function login(password) {
  return jsonFetch('login', { method: 'POST', body: JSON.stringify({ password }) });
}

export function logout() {
  return jsonFetch('logout', { method: 'POST', body: '{}' });
}

/* حفظ الكتالوج كله + اختيارات البانر — نفس payload اللوحة الحالية
   + إصدارا التزامن التفاؤلي اللي الحالة اتحمّلت بيهم. الخادم
   بيرفض الحفظ بـ 409 conflict لو الإصدار قدم (اتحفظ من جلسة
   تانية في النص) بدل ما يكتب فوق الحفظ الأحدث بصمت. */
export function saveCatalog(products, heroProductSlugs, catalogVersion, settingsVersion) {
  return jsonFetch('save', {
    method: 'POST',
    body: JSON.stringify({ products, heroProductSlugs, catalogVersion, settingsVersion })
  });
}

/* الطلبات الأخيرة (من قاعدة البيانات لو مربوطة) */
export function fetchOrders() {
  return jsonFetch('orders', { method: 'GET' });
}

/* تغيير حالة طلب واحد — POST ?action=order-status
   { orderId, status } والحالات المسموحة هي التلاتة بس:
   pending / received / returned. الرد الناجح
   { ok:true, orderId, status } وأي رفض بيرجع ok:false
   مع error (auth / no-db / invalid / not-found / db). */
export function updateOrderStatus(orderId, status) {
  return jsonFetch('order-status', {
    method: 'POST',
    body: JSON.stringify({ orderId, status })
  });
}

/* رفع صورة (data URL بعد تصغيرها في المتصفح) */
export function uploadImage(name, data) {
  return jsonFetch('upload', { method: 'POST', body: JSON.stringify({ name, data }) });
}

/* رابط تحميل الطلبات CSV — نفس action الخادم الحالي */
export function ordersCsvUrl() {
  return url('orders.csv');
}

export function pushPublicKey() { return jsonFetch('push-public-key', { method: 'GET' }); }
export function pushSubscribe(subscription) {
  return jsonFetch('push-subscribe', { method: 'POST', body: JSON.stringify({ subscription }) });
}
export function pushUnsubscribe(endpoint) {
  return jsonFetch('push-unsubscribe', { method: 'POST', body: JSON.stringify({ endpoint }) });
}
export function pushTest() { return jsonFetch('push-test', { method: 'POST', body: '{}' }); }

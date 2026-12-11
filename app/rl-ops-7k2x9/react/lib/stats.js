/* =========================================================
   stats.js — دوال تجميع نقية للوحة التحكم
   كل الأرقام اللي بتتعرض في الداشبورد/التقارير بتتحسب هنا
   من الحمولات الحقيقية اللي الـ APIs الحالية بترجعها
   (قائمة المنتجات + الطلبات من ?action=orders).
   مفيش أي رقم بيتخترع: اللي مش موجود في البيانات مش بيتحسب.

   شكل الطلب زي ما action=orders بيرجعه (orderJson):
   { orderId, at, name, phone, governorate, address, notes,
     items: [{ slug, title, color, size, qty, price }], total,
     status }
   ملحوظة: price في بند الطلب هو سعر السطر كله للكمية
   المطلوبة (سعر عرض الكمية) — فهو إيراد السطر مش سعر القطعة.
   ========================================================= */

/* حالات الطلب الوحيدة في النظام كله — نفس قائمة الخادم
   (ORDER_STATUSES في backend/admin.js): pending = لم يتم
   الاستلام، received = تم الاستلام، returned = مرتجع. */
export const ORDER_STATUSES = [
  { key: 'pending', label: 'لم يتم الاستلام' },
  { key: 'received', label: 'تم الاستلام' },
  { key: 'returned', label: 'مرتجع' }
];

const STATUS_KEYS = new Set(ORDER_STATUSES.map((s) => s.key));

export function num(v) {
  const n = Number(v);
  return isFinite(n) ? n : 0;
}

export function fmtMoney(v) {
  return num(v).toLocaleString('en-US');
}

/* حالة الطلب المخزّنة فعليًا. الـ API بيرجع status دايمًا:
   القيمة المخزّنة للطلبات الحديثة، و'pending' كقيمة عرض
   افتراضية للطلبات القديمة اللي معندهاش حقل status (من غير
   ما المستند المخزّن يتعدّل). أي قيمة مش من التلات حالات
   المعروفة بتتعامل كـ pending — نفس قاعدة الخادم بالظبط. */
export function statusOf(order) {
  const s = order && typeof order.status === 'string' ? order.status.trim().toLowerCase() : '';
  return STATUS_KEYS.has(s) ? s : 'pending';
}

export function statusLabel(key) {
  const found = ORDER_STATUSES.find((s) => s.key === key);
  return found ? found.label : '';
}

/* عدّ الطلبات حسب الحالة المخزّنة (التلات حالات بس) */
export function statusCounts(orders) {
  const counts = {};
  ORDER_STATUSES.forEach((s) => { counts[s.key] = 0; });
  (orders || []).forEach((o) => {
    counts[statusOf(o)] += 1;
  });
  return counts;
}

/* الدلالة الرسمية للمبيعات (نفس تقارير الخادم في
   backend/data/domain.js): المبيعات والقطع المباعة وأكثر
   المنتجات وإجمالي مشتريات العميل بتتحسب من الطلبات
   المستلمة (received) بس — pending لسه ما اتباعش فعليًا
   وreturned مرتجع، فدخولهم في المبيعات بيضخّم الرقم. */
export function receivedOrders(orders) {
  return (orders || []).filter((o) => statusOf(o) === 'received');
}

export function totalSales(orders) {
  return receivedOrders(orders).reduce((sum, o) => sum + num(o && o.total), 0);
}

export function totalItemsQty(orders) {
  return receivedOrders(orders).reduce(
    (sum, o) => sum + (Array.isArray(o && o.items) ? o.items : []).reduce((a, it) => a + num(it && it.qty), 0),
    0
  );
}

/* متوسط قيمة الطلب المستلم: المقام عدد المستلم بس */
export function avgOrderValue(orders) {
  const list = receivedOrders(orders);
  if (!list.length) return 0;
  return Math.round(totalSales(list) / list.length);
}

/* عملاء فريدون برقم التليفون (الطلبات معندهاش جدول عملاء) */
export function uniqueCustomerKeys(orders) {
  const seen = new Set();
  (orders || []).forEach((o) => {
    const key = String((o && o.phone) || '').trim();
    if (key) seen.add(key);
  });
  return seen;
}

/* مفتاح اليوم بتوقيت القاهرة YYYY-MM-DD — نفس قاعدة السيرفر */
export function cairoDayKey(d) {
  const dt = d instanceof Date ? d : new Date(d);
  if (!isFinite(dt.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(dt);
    const g = (t) => (parts.find((p) => p.type === t) || {}).value || '';
    return g('year') + '-' + g('month') + '-' + g('day');
  } catch (e) {
    return '';
  }
}

/* مبيعات آخر N يوم (بتوقيت القاهرة) — أيام فاضية بصفر،
   من الأقدم للأحدث، عشان الرسم البياني والتقارير */
export function salesLastNDays(orders, n, now) {
  const count = Math.max(1, Math.round(num(n)) || 1);
  const base = now ? new Date(now) : new Date();
  const days = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(base.getTime() - i * 24 * 60 * 60 * 1000);
    days.push({ key: cairoDayKey(d), total: 0, count: 0 });
  }
  const byKey = new Map(days.map((d) => [d.key, d]));
  (orders || []).forEach((o) => {
    const entry = byKey.get(cairoDayKey(o && o.at));
    if (!entry) return;
    /* allCount = كل الطلبات في اليوم (لشريط كارت الأوردرات)،
       وtotal/count = المستلم بس (المبيعات الفعلية) */
    entry.allCount = (entry.allCount || 0) + 1;
    if (statusOf(o) === 'received') {
      entry.total += num(o.total);
      entry.count += 1;
    }
  });
  return days;
}

/* أحدث الطلبات — نسخة مرتبة بالتاريخ تنازليًا من غير تعديل الأصل */
export function latestOrders(orders, n) {
  const limit = Math.max(0, Math.round(num(n)) || 0);
  return (orders || []).slice().sort((a, b) => {
    const ta = new Date((a && a.at) || 0).getTime() || 0;
    const tb = new Date((b && b.at) || 0).getTime() || 0;
    return tb - ta;
  }).slice(0, limit);
}

/* أكثر المنتجات مبيعًا من بنود الطلبات: التجميع بالـ slug،
   ولو البند معندوش slug بنجمّع بعنوانه زي ما هو مخزّن.
   الإيراد = مجموع price (سعر السطر) والكمية = مجموع qty. */
export function topProducts(orders, limit) {
  const max = Math.max(0, Math.round(num(limit)) || 0);
  const map = new Map();
  receivedOrders(orders).forEach((o) => {
    (Array.isArray(o && o.items) ? o.items : []).forEach((it) => {
      if (!it) return;
      const key = String(it.slug || it.title || '').trim();
      if (!key) return;
      let entry = map.get(key);
      if (!entry) {
        entry = { key, slug: it.slug || '', title: it.title || it.slug || '', qty: 0, revenue: 0 };
        map.set(key, entry);
      }
      entry.qty += num(it.qty);
      entry.revenue += num(it.price);
      if (it.title) entry.title = it.title;
    });
  });
  return Array.from(map.values())
    .sort((a, b) => (b.qty - a.qty) || (b.revenue - a.revenue))
    .slice(0, max);
}

/* اشتقاق العملاء من الطلبات: تجميع برقم التليفون مع سجل
   طلبات كل عميل (للعرض فقط — مفيش أي كتابة) */
export function deriveCustomers(orders) {
  const byKey = new Map();
  (orders || []).forEach((o) => {
    if (!o) return;
    const key = String(o.phone || o.name || '').trim();
    if (!key) return;
    let c = byKey.get(key);
    if (!c) {
      c = { name: o.name || '', phone: o.phone || '', total: 0, lastAt: null, history: [] };
      byKey.set(key, c);
    }
    if (o.name) c.name = o.name;
    /* إجمالي المشتريات = المستلم بس؛ عدد الطلبات والسجل تحت
       بيضمّوا كل الحالات عشان الصورة الكاملة تفضل باينة */
    if (statusOf(o) === 'received') c.total += num(o.total);
    const at = o.at ? new Date(o.at).getTime() : NaN;
    if (isFinite(at) && (c.lastAt === null || at > c.lastAt)) c.lastAt = at;
    c.history.push({
      orderId: o.orderId || '',
      at: o.at || null,
      status: statusOf(o),
      total: num(o.total),
      itemsCount: (Array.isArray(o.items) ? o.items : []).reduce((a, it) => a + num(it && it.qty), 0)
    });
  });
  const out = Array.from(byKey.values());
  out.forEach((c) => {
    c.ordersCount = c.history.length;
    c.history.sort((a, b) => (new Date(b.at || 0).getTime() || 0) - (new Date(a.at || 0).getTime() || 0));
  });
  return out.sort((a, b) => b.total - a.total);
}

/* فلترة الطلبات بحقول حقيقية من الحمولة:
   q: بحث في الاسم/التليفون/رقم الطلب — governorate: مطابقة
   للمحافظة زي ما هي راجعة — from/to: مدى تاريخي (YYYY-MM-DD
   بتوقيت القاهرة) — status: واحدة من التلات حالات المخزّنة
   أو 'all' للكل */
export function filterOrders(orders, filters) {
  const f = filters || {};
  const q = String(f.q || '').trim().toLowerCase();
  const gov = String(f.governorate || '').trim();
  const from = String(f.from || '').trim();
  const to = String(f.to || '').trim();
  const status = String(f.status || 'all').trim();
  return (orders || []).filter((o) => {
    if (!o) return false;
    if (q) {
      const hay = [o.name, o.phone, o.orderId].map((v) => String(v || '').toLowerCase()).join(' ');
      if (hay.indexOf(q) === -1) return false;
    }
    if (gov && String(o.governorate || '') !== gov) return false;
    if (from || to) {
      const key = cairoDayKey(o.at);
      if (!key) return false;
      if (from && key < from) return false;
      if (to && key > to) return false;
    }
    if (status !== 'all') {
      if (statusOf(o) !== status) return false;
    }
    return true;
  });
}

export function governoratesOf(orders) {
  const seen = new Set();
  (orders || []).forEach((o) => {
    const g = String((o && o.governorate) || '').trim();
    if (g) seen.add(g);
  });
  return Array.from(seen).sort();
}

function csvCell(v) {
  let s = String(v == null ? '' : v);
  /* نفس حماية الخادم من حقن صيغ جداول البيانات: القيم النصية
     اللي بتبدأ بـ = أو + أو - أو @ (بعد مسافات محتملة) بتتسبق
     بـ ' عشان تتقرا كنص حرفي — حقول العميل جاية من نموذج عام.
     القيم الرقمية الحقيقية مش بتتلمس. */
  if (typeof v === 'string' && /^\s*[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function fmtDateTime(d) {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit'
    }).format(new Date(d));
  } catch (e) { return String(d || ''); }
}

/* CSV من حمولة الطلبات نفسها — نفس أعمدة تصدير السيرفر،
   بيتولّد في المتصفح للطلبات اللي وصلت اللوحة أصلًا */
export function ordersToCsv(orders) {
  const head = ['رقم الطلب', 'التاريخ', 'الاسم', 'التليفون', 'المحافظة', 'العنوان', 'المنتجات', 'العدد', 'الإجمالي (ج.م)', 'ملاحظات'];
  const lines = [head.map(csvCell).join(',')];
  (orders || []).forEach((o) => {
    if (!o) return;
    const items = Array.isArray(o.items) ? o.items : [];
    const itemsText = items
      .map((i) => `${i.title} - مقاس ${i.size} - ${i.color} - عدد ${i.qty} - ${i.price} ج.م`)
      .join(' + ');
    const qty = items.reduce((a, i) => a + num(i && i.qty), 0);
    lines.push([
      o.orderId, fmtDateTime(o.at), o.name, o.phone,
      o.governorate, o.address, itemsText, qty, o.total, o.notes || ''
    ].map(csvCell).join(','));
  });
  return lines.join('\r\n');
}

'use client';
/* فورم "أكد الطلب" — بيبعت لـ /api/order (الأسعار بتتحسب على السيرفر) */
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useStore } from './StoreProvider';
import { Check } from './Icons';

const LAST_ORDER_KEY = 'redline_last_order';
const COOLDOWN_MS = 45000;

/* ── مفتاح idempotency لكل محاولة شراء ──
   المفتاح بيتبع "نية الشراء" مش كل ضغطة إرسال:
   - نفس الحمولة الجوهرية (عميل + بنود) في إعادة المحاولة —
     فشل شبكة، timeout بعد 25ث، busy، ضغطة مزدوجة — بتبعت
     نفس المفتاح، فالسيرفر يرجّع الطلب الأصلي بدل ما يعمل
     طلب تاني ويخصم مخزون مرتين.
   - أي تغيير جوهري في الحمولة أو نجاح الطلب = مفتاح جديد،
     فإعادة شراء مشروعة بعدين ما ترجعش الطلب القديم.
   التخزين sessionStorage: بيعدّي إعادة تحميل الصفحة في نص
   المحاولة (نفس الحمولة = نفس المفتاح)، وبيموت مع قفل
   التبويب فمفيش مفتاح قديم يعيش شهور. وفوق كده مربوط
   ببصمة الحمولة وصلاحية 60 دقيقة من أول إرسال: مفتاح
   منتهي أو بصمة مختلفة ما بيُعادش استخدامه أبدًا. */
const ATTEMPT_KEY = 'redline_order_attempt';
const ATTEMPT_TTL_MS = 60 * 60 * 1000;

function newIdempotencyKey() {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch (e) { /* نكمل للبديل */ }
  return 'ord-' + Date.now().toString(36) + '-' +
    Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
}

/* البصمة على الحقول الجوهرية بس — sentAt/url/total مش جزء
   منها فإعادة الإرسال بعد timeout ما تولّدش مفتاح جديد. */
function payloadFingerprint(core) {
  return JSON.stringify([
    core.name, core.phone, core.governorate, core.address, core.notes,
    /* ترتيب قانوني قبل البصمة: نفس التركيبات بأي ترتيب إدخال
       = نفس البصمة والمفتاح */
    core.items.map((i) => [i.slug, i.colorId, String(i.size), i.qty])
      .sort((a, b) => a.join('|') < b.join('|') ? -1 : 1)
  ]);
}

function normalizePhone(v) {
  let d = String(v || '').replace(/[^\d]/g, '');
  if (d.indexOf('0020') === 0) d = d.slice(2);
  if (d.indexOf('20') === 0 && d.length === 12) d = '0' + d.slice(2);
  return d;
}
const validPhone = (v) => /^01[0125]\d{8}$/.test(normalizePhone(v));

export default function OrderForm({ govs }) {
  const s = useStore();
  const { store, lang, T, money, link, ordersUrl, pageType, currentLines, priceFor, lineTitle, colorLabel } = s;

  const [f, setF] = useState({ name: '', phone: '', gov: '', address: '', notes: '', company: '' });
  const [bad, setBad] = useState({});
  const [error, setError] = useState(null); // { msg, wa }
  const [sending, setSending] = useState(false);
  const [doneId, setDoneId] = useState(null);
  const errRef = useRef(null);
  const attemptRef = useRef(null); // بديل ذاكرة لو sessionStorage مش متاح

  /* مفتاح المحاولة الحالية: إعادة استخدام بس لو البصمة نفسها
     والصلاحية لسه شغالة، غير كده مفتاح جديد بيحل محل القديم.
     بيتنادى عند الإرسال الفعلي بس (مش عند فشل التحقق). */
  const attemptKeyFor = (fingerprint) => {
    const now = Date.now();
    let stored = attemptRef.current;
    try {
      const raw = sessionStorage.getItem(ATTEMPT_KEY);
      if (raw) stored = JSON.parse(raw);
    } catch (e) { /* sessionStorage محجوب: نعتمد على الذاكرة */ }
    if (stored && stored.key && stored.fingerprint === fingerprint &&
        stored.expiresAt > now) {
      attemptRef.current = stored;
      return stored.key;
    }
    const fresh = {
      key: newIdempotencyKey(), fingerprint, expiresAt: now + ATTEMPT_TTL_MS
    };
    attemptRef.current = fresh;
    try { sessionStorage.setItem(ATTEMPT_KEY, JSON.stringify(fresh)); } catch (e) { /* تجاهل */ }
    return fresh.key;
  };
  const clearAttemptKey = () => {
    attemptRef.current = null;
    try { sessionStorage.removeItem(ATTEMPT_KEY); } catch (e) { /* تجاهل */ }
  };

  const set = (k) => (e) => {
    setF((p) => ({ ...p, [k]: e.target.value }));
    setBad((p) => ({ ...p, [k]: false }));
  };
  const fail = (msg, wa) => {
    setError({ msg, wa: !!wa });
    setTimeout(() => { if (errRef.current) errRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 30);
  };

  const checkout = s.checkoutLines ? s.checkoutLines()
    : { lines: currentLines(), acceptedPending: [], conflicts: [] };
  const lines = checkout.lines;
  const reasonText = (reason) => T(
    reason === 'insufficient' ? 'order.reasonStock'
      : reason === 'missing-combination' ? 'order.reasonMissing'
        : 'order.reasonUnpriced');
  const conflictNotices = (checkout.conflicts || []).map((c) => T('order.pendingExcluded', {
    color: colorLabel(c) || c.colorName || c.color || '-',
    size: c.size, reason: reasonText(c.reason)
  }));
  /* سطور غير مسعّرة (سلة قديمة): لا سعر صفر في الملخص،
     والإجمالي موسوم غير مكتمل، والإرسال ممنوع قبل أي fetch
     حتى يصلّح العميل الكمية أو يحذف السطر بنفسه */
  const unpricedLines = lines.filter((l) => !(s.isPricedLine && s.isPricedLine(l)));
  const summary = lines.length
    ? lines.map((l) => T('summary.line', {
      title: lineTitle(l), color: colorLabel(l), size: l.size, qty: l.qty,
      price: s.isPricedLine && s.isPricedLine(l)
        ? money(priceFor(l.slug, l.qty))
        : T('cart.unpricedLine', { qty: l.qty })
    })).join('\n') + '\n' + T('summary.total', { total: money(lines.reduce((a, l) => a + priceFor(l.slug, l.qty), 0)) }) +
      (unpricedLines.length ? ' — ' + T('cart.totalIncomplete') : '')
    : '';

  const submit = (e) => {
    e.preventDefault();
    if (sending) return;
    setError(null);

    // مصيدة السبام: الحقل ده مخفي ومش بيتعبي من حد حقيقي
    if (f.company) { fail(T('order.failed'), true); return; }

    const name = f.name.trim(), address = f.address.trim();
    const nameOk = name.length >= 3 && /[^\d\s]/.test(name);
    const phoneOk = validPhone(f.phone);
    const govOk = !!f.gov;
    const addressOk = address.length >= 6;
    setBad({ name: !nameOk, phone: !phoneOk, gov: !govOk, address: !addressOk });

    const problems = [];
    if (!nameOk) problems.push(T('valid.name'));
    if (!phoneOk) problems.push(T('valid.phone'));
    if (!govOk) problems.push(T('valid.gov'));
    if (!addressOk) problems.push(T('valid.address'));
    const curCheckout = s.checkoutLines ? s.checkoutLines()
      : { lines: currentLines(), acceptedPending: [], conflicts: [] };
    const cur = curCheckout.lines;
    if (!cur.length) {
      /* معلقة متعارضة بس: الرسالة تسمي التركيبة وسببها بدل
         رسالة عامة، والسلة/المعلقة ما بيتمسوش */
      if (curCheckout.conflicts && curCheckout.conflicts.length) {
        const c = curCheckout.conflicts[0];
        if (s.setFailedCombo) {
          s.setFailedCombo({ slug: c.slug, colorId: c.color, size: c.size, reason: c.reason });
        }
        fail(T('order.pendingExcluded', {
          color: colorLabel(c) || c.colorName || c.color || '-',
          size: c.size, reason: reasonText(c.reason)
        }));
        return;
      }
      problems.push(pageType === 'product' ? T('valid.pickProduct') : T('valid.emptyCart'));
    }
    if (problems.length) { fail(problems.join(' · ')); return; }

    /* منع إرسال قبل أي fetch: سطر غير مسعّر يسمي اللون
       والمقاس والكمية، والسلة والمعلقة لا تُمسّان. رفض
       الخادم يفضل الحماية النهائية لو وصل طلب بأي طريق. */
    const curUnpriced = cur.filter((l) => !(s.isPricedLine && s.isPricedLine(l)));
    if (curUnpriced.length) {
      const l = curUnpriced[0];
      if (s.setFailedCombo) {
        s.setFailedCombo({ slug: l.slug, colorId: l.color, size: l.size, reason: 'unpriced-quantity' });
      }
      fail(T('order.errUnpricedCartLine', {
        color: colorLabel(l) || l.colorName || l.color || '-',
        size: l.size, qty: l.qty
      }));
      return;
    }

    if (!ordersUrl) { fail(T('order.notConfigured'), true); return; }

    try {
      const last = Number(localStorage.getItem(LAST_ORDER_KEY) || 0);
      if (last && Date.now() - last < COOLDOWN_MS) { fail(T('order.cooldown')); return; }
    } catch (e1) { /* تجاهل */ }

    if (!s.cart.length) {
      s.setCart(cur.slice());
      /* المقبولة انتقلت للسلة: مسحها من المعلقة حتى لا تُدمج
         مرتين عند إعادة المحاولة بعد فشل */
      if (s.clearPendingFor) s.clearPendingFor(curCheckout.acceptedPending || []);
    }

    let total = 0;
    const items = cur.map((l) => {
      const price = priceFor(l.slug, l.qty);
      total += price;
      return { slug: l.slug, title: lineTitle(l), colorId: l.color, color: colorLabel(l), size: l.size, qty: Number(l.qty), price };
    });
    const govLabel = (govs.find((g) => g.value === f.gov) || {}).label || f.gov;
    const core = {
      name, phone: normalizePhone(f.phone), governorate: f.gov,
      address, notes: f.notes.trim(), items
    };
    const payload = {
      v: 1, ...core, governorateLabel: govLabel, total, lang,
      /* أخطاء invalid/rate/stock/busy والشبكة ما بتمسحش المفتاح:
         إعادة نفس الحمولة بنفس المفتاح آمنة دايمًا (السيرفر
         يا يرجّع الأصلي يا يكمل نفس العملية)، والمسح عند
         النجاح بس تحت. */
      idempotencyKey: attemptKeyFor(payloadFingerprint(core)),
      url: location.origin + location.pathname, sentAt: new Date().toISOString()
    };

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 25000) : null;
    setSending(true);

    fetch(ordersUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined
    }).then((res) => res.text()).then((txt) => {
      if (timer) clearTimeout(timer);
      let out = null;
      try { out = JSON.parse(txt); } catch (e2) { out = null; }
      setSending(false);
      if (out && out.ok) {
        clearAttemptKey(); // النجاح بيقفل المحاولة: الشراء الجاي مفتاح جديد
        try { localStorage.setItem(LAST_ORDER_KEY, String(Date.now())); } catch (e3) { /* تجاهل */ }
        s.setCart([]);
        /* المعلقة اللي دخلت الطلب تتمسح، والمتعارضة المستبعدة
           تفضل في الشبكة للتعديل — لا فقد صامت */
        if (s.clearPendingFor) s.clearPendingFor(curCheckout.acceptedPending || []);
        else if (s.clearPending) s.clearPending();
        s.refreshStock(); // المتاح الجديد من الخادم، مش خصم محلي متخمن
        setDoneId(out.id || out.orderId || '-');
        s.showToast(T('order.successTitle'));
        setTimeout(() => {
          const el = document.getElementById('orderSuccess');
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 30);
        return;
      }
      const code = out && out.error ? String(out.error) : '';
      const fl = out && out.failedLine ? out.failedLine : null;
      if (out && out.detail && out.detail.reason === 'too-many-combinations') {
        fail(T('order.errTooMany'));
      } else if (fl && (code === 'stock' || code === 'invalid')) {
        /* كل أسباب فشل تركيبة تسمي اللون والمقاس والسبب بنفس
           أسلوب رسالة نقص المخزون، مع تظليل الخلية */
        s.refreshStock();
        if (s.setFailedCombo) s.setFailedCombo(fl);
        const vars = {
          color: (s.colorLabel ? s.colorLabel({ color: fl.colorId }) : '') || fl.colorId || '-',
          size: fl.size
        };
        if (fl.reason === 'missing-combination') fail(T('order.errMissingCombo', vars));
        else if (fl.reason === 'unpriced-quantity') fail(T('order.errUnpricedCombo', vars));
        else fail(T('order.errStockCombo', vars));
      }
      else if (code === 'stock') { s.refreshStock(); fail(T('order.errStock')); }
      else if (code === 'rate') fail(T('order.errRate'), true);
      else if (code === 'invalid') fail(T('order.errInvalid'));
      else if (code === 'busy') fail(T('order.errBusy'), true);
      else fail(T('order.failed'), true);
    }).catch(() => {
      if (timer) clearTimeout(timer);
      setSending(false);
      fail(T('order.failed'), true);
    });
  };

  const inquiry = s.inquiryLink();
  const field = (k, extra) => 'field' + (extra ? ' ' + extra : '') + (bad[k] ? ' has-error' : '');

  return (
    <section className="block order" id="order">
      <div className="block-head"><h2>{T('order.title')}</h2><span className="hint">{T('order.noAccount')}</span></div>
      <p className="mini-note">{T('order.intro')}</p>
      {conflictNotices.map((msg, i) => (
        <p className="mini-note" key={i} role="note">{msg}</p>
      ))}
      <div className="order-summary" id="orderSummary" hidden={!summary || doneId !== null}>{summary}</div>
      <div className="order-success" id="orderSuccess" hidden={doneId === null}>
        <span className="ok-ic" aria-hidden="true"><Check /></span>
        <h3>{T('order.successTitle')}</h3>
        <p className="order-success-body" id="orderSuccessBody">{T('order.successBody', { id: doneId || '-' })}</p>
        <Link className="btn btn-outline" href={link('/')}>{T('order.successAgain')}</Link>
      </div>
      <form id="orderForm" noValidate hidden={doneId !== null} onSubmit={submit}>
        <label className={field('name')}><span>{T('order.name')}</span>
          <input type="text" id="fName" autoComplete="name" placeholder={T('order.namePh')} required value={f.name} onChange={set('name')} /></label>
        <label className={field('phone')}><span>{T('order.phone')}</span>
          <input type="tel" id="fPhone" inputMode="numeric" autoComplete="tel" placeholder={T('order.phonePh')} required value={f.phone} onChange={set('phone')} /></label>
        <label className={field('gov', 'field-wide')}><span>{T('order.gov')}</span>
          <select id="fGov" required value={f.gov} onChange={set('gov')}>
            <option value="">{T('order.govPh')}</option>
            {govs.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
          </select></label>
        <label className={field('address', 'field-wide')}><span>{T('order.address')}</span>
          <textarea id="fAddress" rows={2} placeholder={T('order.addressPh')} required value={f.address} onChange={set('address')} /></label>
        <label className="field field-wide"><span>{T('order.notes')}</span>
          <input type="text" id="fNotes" placeholder={T('order.notesPh')} value={f.notes} onChange={set('notes')} /></label>
        <div className="hp-wrap" aria-hidden="true"><label>Company
          <input type="text" id="fCompany" name="company" tabIndex={-1} autoComplete="off" autoCapitalize="off" value={f.company} onChange={set('company')} /></label></div>
        <div className="form-error" id="formError" ref={errRef} hidden={!error}>
          {error ? error.msg : ''}
          {error && error.wa ? <> <a href={inquiry} target="_blank" rel="noopener">{T('order.inquiryLink')}</a></> : null}
        </div>
        <button className={'btn btn-primary' + (sending ? ' is-busy' : '')} id="orderSubmit" type="submit" disabled={sending} aria-busy={sending ? 'true' : 'false'}>
          <span id="orderSubmitLabel">{sending ? T('order.sending') : T('order.submit')}</span>
        </button>
        <p className="mini-note center">{T('order.cod')}</p>
      </form>
      <p className="mini-note center order-inquiry">{T('order.inquiry')} <a id="orderWaAsk" href={inquiry} target="_blank" rel="noopener">{T('order.inquiryLink')}</a></p>
    </section>
  );
}

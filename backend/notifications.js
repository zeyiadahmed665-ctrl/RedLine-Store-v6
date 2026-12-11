'use strict';
/* Owner phone notifications via Web Push (PWA).
   Env (names only, set in Vercel — never commit values):
     VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...)
     LOW_STOCK_LIMIT (optional, default 5; per-variant lowStockThreshold wins)
   Payloads carry no customer name/phone/address — order id/total/count only.
   Every send is best-effort: failure never blocks an order. */
const DEFAULT_LIMIT = 5;

function vapidConfig(env) {
  const e = env || process.env;
  const publicKey = String(e.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = String(e.VAPID_PRIVATE_KEY || '').trim();
  const subject = String(e.VAPID_SUBJECT || 'mailto:admin@redline.store').trim();
  return { publicKey, privateKey, subject, configured: !!(publicKey && privateKey) };
}
function defaultLimit(env) {
  const n = Number((env || process.env).LOW_STOCK_LIMIT);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_LIMIT;
}
function validSubscription(sub) {
  return !!(sub && typeof sub.endpoint === 'string' &&
    /^https:\/\//.test(sub.endpoint) && sub.endpoint.length <= 2048 &&
    sub.keys && typeof sub.keys.p256dh === 'string' && sub.keys.p256dh.length <= 512 &&
    typeof sub.keys.auth === 'string' && sub.keys.auth.length <= 512);
}
function subscriptionDoc(sub, userAgent, now) {
  return {
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    userAgent: String(userAgent || '').slice(0, 300),
    createdAt: now || new Date(),
    updatedAt: now || new Date()
  };
}
/* Crossing detection: alert once when stock falls to/below limit
   (was above), and a distinct out-of-stock alert at 0. Restocking
   above the limit re-arms naturally because "before" is above again. */
function stockAlerts(lines, env) {
  const fallback = defaultLimit(env);
  const alerts = [];
  for (const l of lines || []) {
    if (l.before === null || l.before === undefined) continue; // uncounted
    const limit = Number.isInteger(l.lowStockThreshold) ? l.lowStockThreshold : fallback;
    const after = l.before - l.qty;
    if (after < 0) continue;
    if (after === 0 && l.before > 0) {
      alerts.push({ kind: 'out', ...l, after, limit });
    } else if (l.before > limit && after <= limit) {
      alerts.push({ kind: 'low', ...l, after, limit });
    }
  }
  return alerts;
}
function orderPayload(order) {
  const count = (order.items || []).reduce((a, i) => a + (Number(i.qty) || 0), 0);
  return {
    title: 'طلب جديد 🛒',
    body: 'طلب ' + order.id + ' — ' + count + ' قطعة — الإجمالي ' + order.total + ' ج.م',
    tag: 'order-' + order.id,
    url: '/rl-ops-7k2x9/react'
  };
}
function stockPayload(a) {
  const what = a.title + (a.color ? ' — ' + a.color : '') + ' مقاس ' + a.size;
  return a.kind === 'out'
    ? { title: 'خلص من المخزون ⚠️', body: what + ' بقى 0', tag: 'stock-out-' + a.slug + '-' + a.colorId + '-' + a.size, url: '/rl-ops-7k2x9/react' }
    : { title: 'مخزون منخفض 📦', body: what + ' فاضل ' + a.after + ' (الحد ' + a.limit + ')', tag: 'stock-low-' + a.slug + '-' + a.colorId + '-' + a.size, url: '/rl-ops-7k2x9/react' };
}

async function sendToAll(db, payload, deps) {
  const d = deps || {};
  const cfg = vapidConfig(d.env);
  if (!cfg.configured || !db || typeof db.listPushSubscriptions !== 'function') {
    return { sent: 0, skipped: true };
  }
  const subs = await db.listPushSubscriptions();
  if (!subs.length) return { sent: 0, skipped: true };
  const webpush = d.webpush || require('web-push');
  webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
  let sent = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: sub.keys },
        JSON.stringify(payload),
        { TTL: 86400, urgency: 'high' });
      sent++;
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) {
        await db.deletePushSubscription(sub.endpoint).catch(() => {});
      }
    }
  }
  return { sent, skipped: false };
}

/* Called after a NEW order succeeds (never for duplicates).
   lines: [{slug,title,colorId,color,size,qty,before,lowStockThreshold}]
   Claim keys make each alert exactly-once even if retried. */
async function notifyOrder(db, order, lines, deps) {
  try {
    if (db && typeof db.claimNotification === 'function') {
      const fresh = await db.claimNotification('order:' + order.id);
      if (!fresh) return { sent: 0, duplicate: true };
    }
    let total = (await sendToAll(db, orderPayload(order), deps)).sent;
    for (const a of stockAlerts(lines, deps && deps.env)) {
      if (db && typeof db.claimNotification === 'function') {
        const key = 'stock:' + a.kind + ':' + a.slug + '|' + a.colorId + '|' + a.size +
          ':' + a.after + ':' + order.id;
        if (!(await db.claimNotification(key))) continue;
      }
      total += (await sendToAll(db, stockPayload(a), deps)).sent;
    }
    return { sent: total };
  } catch (e) {
    console.error('[notify]', e && e.message);
    return { sent: 0, error: true };
  }
}

module.exports = {
  DEFAULT_LIMIT, vapidConfig, defaultLimit, validSubscription,
  subscriptionDoc, stockAlerts, orderPayload, stockPayload,
  sendToAll, notifyOrder
};

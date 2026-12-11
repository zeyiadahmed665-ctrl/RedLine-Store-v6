'use client';
/* زر إشعارات التليفون: تفعيل/إيقاف Web Push لهذا الجهاز.
   يطلب إذن الإشعارات، يشترك بالمفتاح العام من الخادم،
   ويحفظ الاشتراك عبر API الأدمن. */
import { useEffect, useState } from 'react';
import { pushPublicKey, pushSubscribe, pushUnsubscribe, pushTest } from '../lib/adminApi';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export default function NotificationsButton({ toast }) {
  const [state, setState] = useState('loading'); // loading|unsupported|off|on|denied|unconfigured|busy

  useEffect(() => {
    (async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) ||
          !('Notification' in window)) { setState('unsupported'); return; }
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (Notification.permission === 'denied') { setState('denied'); return; }
        setState(sub ? 'on' : 'off');
      } catch (e) { setState('off'); }
    })();
  }, []);

  async function enable() {
    setState('busy');
    try {
      const { data } = await pushPublicKey();
      if (!data || !data.configured || !data.publicKey) {
        setState('unconfigured');
        if (toast) toast('الإشعارات لسه مش مفعّلة على الخادم');
        return;
      }
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState(perm === 'denied' ? 'denied' : 'off'); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(data.publicKey)
      });
      const r = await pushSubscribe(sub.toJSON());
      if (!r.data || !r.data.ok) throw new Error('save failed');
      setState('on');
      if (toast) toast('الإشعارات اتفعّلت على الجهاز ده 🔔');
      pushTest().catch(() => {});
    } catch (e) {
      setState('off');
      if (toast) toast('مش اتفعّلت، جرب تاني');
    }
  }

  async function disable() {
    setState('busy');
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await pushUnsubscribe(sub.endpoint).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
      setState('off');
      if (toast) toast('الإشعارات اتوقفت على الجهاز ده');
    } catch (e) { setState('on'); }
  }

  if (state === 'loading' || state === 'unsupported') return null;
  const label = state === 'on' ? '🔔 الإشعارات مفعّلة — إيقاف'
    : state === 'denied' ? '🔕 الإشعارات محظورة من المتصفح'
    : state === 'unconfigured' ? '🔕 الإشعارات غير مفعّلة على الخادم'
    : state === 'busy' ? '…'
    : '🔔 فعّل إشعارات التليفون';
  return (
    <button type="button" className="btn ghost" disabled={state === 'busy' || state === 'denied'}
      onClick={state === 'on' ? disable : enable} style={{ margin: '8px 0' }}>
      {label}
    </button>
  );
}

'use client';
/* تسجيل الـ service worker + زر تثبيت التطبيق (PWA).
   الزر بيظهر بس لما المتصفح يسمح بالتثبيت (beforeinstallprompt)
   أو تلميح يدوي على iOS Safari. لا يغيّر أي منطق في المتجر/الأدمن. */
import { useEffect, useState } from 'react';

export default function PwaRegister({ installButton = false }) {
  const [promptEvent, setPromptEvent] = useState(null);
  const [iosHint, setIosHint] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    }
    if (!installButton) return undefined;
    const standalone = window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    if (standalone) return undefined;
    try {
      if (window.localStorage.getItem('rl-pwa-install-dismissed') === '1') {
        setDismissed(true);
        return undefined;
      }
    } catch (e) { /* ignore */ }
    const onPrompt = (e) => { e.preventDefault(); setPromptEvent(e); };
    const onInstalled = () => { setPromptEvent(null); setIosHint(false); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    const ua = window.navigator.userAgent || '';
    if (/iphone|ipad|ipod/i.test(ua) && /safari/i.test(ua) && !/crios|fxios/i.test(ua)) {
      setIosHint(true);
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [installButton]);

  if (!installButton || dismissed || (!promptEvent && !iosHint)) return null;

  const dismiss = () => {
    setDismissed(true);
    try { window.localStorage.setItem('rl-pwa-install-dismissed', '1'); } catch (e) { /* ignore */ }
  };
  const install = async () => {
    if (!promptEvent) return;
    promptEvent.prompt();
    try { await promptEvent.userChoice; } catch (e) { /* ignore */ }
    setPromptEvent(null);
  };

  return (
    <div dir="rtl" style={{
      position: 'fixed', insetInline: 12, bottom: 'calc(84px + env(safe-area-inset-bottom))',
      zIndex: 9999, display: 'flex', alignItems: 'center', gap: 10,
      background: 'rgba(12,12,12,.96)', color: '#fff', border: '1px solid rgba(255,40,40,.55)',
      borderRadius: 16, padding: '10px 12px', boxShadow: '0 0 28px rgba(255,0,0,.35)',
      fontFamily: 'inherit', maxWidth: 460, marginInline: 'auto'
    }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/assets/img/pwa/icon-192.png" alt="" width="40" height="40"
        style={{ borderRadius: 10, flex: '0 0 auto' }} />
      <div style={{ flex: 1, fontSize: 13.5, lineHeight: 1.55 }}>
        {promptEvent
          ? 'ثبّت لوحة تحكم Redline كتطبيق على تليفونك'
          : 'للتثبيت: دوس زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»'}
      </div>
      {promptEvent ? (
        <button type="button" onClick={install} style={{
          background: 'linear-gradient(135deg,#e11,#900)', color: '#fff', border: 0,
          borderRadius: 11, padding: '9px 16px', fontWeight: 700, cursor: 'pointer', flex: '0 0 auto'
        }}>ثبّت التطبيق</button>
      ) : null}
      <button type="button" onClick={dismiss} aria-label="إغلاق" style={{
        background: 'transparent', color: '#aaa', border: 0, fontSize: 18,
        cursor: 'pointer', flex: '0 0 auto', padding: 4
      }}>×</button>
    </div>
  );
}

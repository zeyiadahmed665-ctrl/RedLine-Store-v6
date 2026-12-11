'use client';
/* =========================================================
   LoginForm — شاشة دخول لوحة التحكم
   بتبعت كلمة السر لنفس endpoint الدخول الحالي
   (?action=login) والخادم بيرد بنفس كوكي الجلسة rl_admin.
   ========================================================= */
import { useState } from 'react';
import { login } from '../lib/adminApi';

export default function LoginForm({ onSuccess }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [setupMissing, setSetupMissing] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { status, data } = await login(password);
      if (data && data.ok) {
        /* الدخول نجح؛ لو تحميل اللوحة فشل نقول كده صراحة بدل
           ما نرجع لشاشة دخول معطّلة من غير تفسير */
        const loaded = await onSuccess();
        if (loaded !== 'ok') {
          setError('كلمة السر صح، بس معرفناش نحمّل بيانات اللوحة — جرب تدخل تاني.');
        }
        return;
      }
      if (status === 500 || (data && data.error === 'setup')) {
        setSetupMissing(true);
      } else if (status === 429 || (data && data.error === 'rate')) {
        setError('محاولات كتير. استنى ربع ساعة وجرب تاني.');
      } else {
        setError('كلمة السر غلط');
      }
    } catch (err) {
      setError('مش قادر أوصل للخادم، جرب تاني.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <div className="box">
        <img className="login-logo" src="/assets/img/logo-white.png" alt="RedLine" />
        <h1>لوحة تحكم RedLine</h1>
        <p>ادخل بكلمة السر عشان تعدل المنتجات</p>
        {setupMissing ? (
          <div className="err">كلمة السر مش متظبطة على السيرفر. لازم تضيف <b>ADMIN_PASSWORD</b> في إعدادات Vercel الأول.</div>
        ) : null}
        {error ? <div className="err">{error}</div> : null}
        <form onSubmit={submit}>
          <input
            type="password"
            name="password"
            placeholder="كلمة السر"
            autoComplete="current-password"
            autoFocus
            disabled={setupMissing || busy}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button className="btn btn-primary" style={{ width: '100%' }} type="submit" disabled={setupMissing || busy}>
            دخول
          </button>
        </form>
        <p style={{ marginTop: 14 }}>
          <a href="/" className="back" style={{ fontSize: 12 }}>رجوع للموقع</a>
        </p>
      </div>
    </div>
  );
}

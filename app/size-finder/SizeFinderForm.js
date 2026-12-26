'use client';
import { useState } from 'react';
import sizeFinder from '../../backend/size-finder.js';

export default function SizeFinderForm({ slug, title, chart }) {
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  function submit(e) {
    e.preventDefault();
    const r = sizeFinder.recommendSize(chart, Number(height), Number(weight));
    if (!r) { setResult(null); setError('دخّل طولك (120-220 سم) ووزنك (35-200 كجم) صح.'); return; }
    setError(''); setResult(r);
  }
  const input = { display: 'block', width: '100%', marginTop: 6, padding: '12px 14px', borderRadius: 12, border: '1px solid #3f3f46', background: '#18181b', color: '#fff', fontSize: 17 };
  return (
    <div>
      <form onSubmit={submit} style={{ display: 'grid', gap: 14, marginTop: 24 }}>
        <label>طولك بالسم
          <input value={height} onChange={(e) => setHeight(e.target.value)} placeholder="175" dir="ltr" inputMode="numeric" required style={input} />
        </label>
        <label>وزنك بالكجم
          <input value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="75" dir="ltr" inputMode="numeric" required style={input} />
        </label>
        <button type="submit" style={{ padding: '13px 18px', borderRadius: 12, border: 0, background: '#e8112d', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: 16 }}>
          اعرف مقاسك
        </button>
      </form>
      {error ? <p style={{ color: '#f87171', marginTop: 16 }}>{error}</p> : null}
      {result ? (
        <div style={{ marginTop: 24, padding: 20, borderRadius: 16, background: '#18181b', border: '1px solid #3f3f46', textAlign: 'center' }}>
          <p style={{ color: '#a1a1aa', margin: 0 }}>مقاسك في {title}</p>
          <p style={{ fontSize: 56, fontWeight: 800, margin: '8px 0', color: '#fff' }}>{result.size}</p>
          <a href={'/product/' + encodeURIComponent(slug) + '?size=' + encodeURIComponent(result.size)}
            style={{ display: 'block', padding: '13px 18px', borderRadius: 12, background: '#e8112d', color: '#fff', fontWeight: 700, textDecoration: 'none', fontSize: 16 }}>
            تم — اختار اللون واطلب
          </a>
        </div>
      ) : null}
    </div>
  );
}

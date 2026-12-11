'use client';
/* =========================================================
   SalesChart — رسم خطي متوهج لمبيعات آخر 7 أيام زي الصورة
   المرجعية: خط أحمر + تعبئة متدرجة + نقط بيضا + شبكة خفيفة.
   SVG نقي من غير مكتبات، والبيانات من الطلبات الحقيقية
   (salesLastNDays — المستلم بس). أيام بصفر بتترسم صفر فعلًا.
   ========================================================= */
import { salesLastNDays, fmtMoney } from '../lib/stats';

function dayLabel(key) {
  if (!key) return '';
  try {
    const d = new Date(key + 'T12:00:00Z');
    const wd = new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', weekday: 'short' }).format(d);
    const dm = new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'numeric' }).format(d);
    return wd + ' ' + dm;
  } catch (e) { return key; }
}

/* مسار ناعم (Catmull-Rom → Bezier) من نقط الرسم */
function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = 'M' + pts[0].x.toFixed(1) + ' ' + pts[0].y.toFixed(1);
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = Math.min(242, Math.max(18, p1.y + (p2.y - p0.y) / 6));
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = Math.min(242, Math.max(18, p2.y - (p3.y - p1.y) / 6));
    d += ' C' + c1x.toFixed(1) + ' ' + c1y.toFixed(1) + ', ' + c2x.toFixed(1) + ' ' + c2y.toFixed(1) + ', ' + p2.x.toFixed(1) + ' ' + p2.y.toFixed(1);
  }
  return d;
}

export default function SalesChart({ orders }) {
  const days = salesLastNDays(orders || [], 7);
  const weekTotal = days.reduce((a, d) => a + d.total, 0);
  const rawMax = Math.max.apply(null, days.map((d) => d.total).concat([0]));
  /* سقف محور لطيف: أقرب خطوة نضيفة فوق أكبر قيمة */
  const step = rawMax > 0 ? Math.pow(10, Math.floor(Math.log10(rawMax))) / 2 : 500;
  const max = rawMax > 0 ? Math.ceil(rawMax / step) * step : 1500;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f));

  const W = 760; const H = 280;
  const padL = 62; const padR = 34; const padT = 18; const padB = 38;
  const iw = W - padL - padR; const ih = H - padT - padB;
  const pts = days.map((d, i) => ({
    x: padL + (days.length > 1 ? (i / (days.length - 1)) * iw : iw / 2),
    y: padT + ih - (max > 0 ? (d.total / max) * ih : 0),
    d
  }));
  const line = smoothPath(pts);
  const area = line + ' L' + pts[pts.length - 1].x.toFixed(1) + ' ' + (padT + ih) + ' L' + pts[0].x.toFixed(1) + ' ' + (padT + ih) + ' Z';

  return (
    <div className="card panel">
      <div className="panel-head">
        <span className="panel-ic" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 20V11h3.4v9H4Zm6.3 0V4h3.4v16h-3.4Zm6.3 0v-7H20v7h-3.4Z" /></svg>
        </span>
        <h2>نظرة على المبيعات<span className="sub">آخر 7 أيام · المبيعات المستلمة · الإجمالي {fmtMoney(weekTotal)} ج.م (من آخر 100 طلب)</span></h2>
        <span className="range-pill">آخر 7 أيام<i>▾</i></span>
      </div>
      <div className="chart-wrap">
        <svg className="chart-svg" viewBox={'0 0 ' + W + ' ' + H} role="img" aria-label="رسم بياني لمبيعات آخر 7 أيام">
          <defs>
            <linearGradient id="sc-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="rgba(255,33,56,.55)" />
              <stop offset="100%" stopColor="rgba(165,13,32,.05)" />
            </linearGradient>
            <linearGradient id="sc-line" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#ff4356" />
              <stop offset="100%" stopColor="#ff2138" />
            </linearGradient>
          </defs>
          {ticks.map((t) => {
            const y = padT + ih - (t / max) * ih;
            return (
              <g key={t}>
                <line x1={padL} x2={W - padR} y1={y} y2={y} stroke="rgba(255,255,255,.09)" strokeWidth="1" />
                <text x={padL - 10} y={y + 4} textAnchor="end" fontSize="12.5" fill="#9b9bab" fontWeight="600">{fmtMoney(t)}</text>
              </g>
            );
          })}
          <path d={area} fill="url(#sc-area)" />
          <path d={line} fill="none" stroke="url(#sc-line)" strokeWidth="3.2" strokeLinecap="round"
            style={{ filter: 'drop-shadow(0 0 7px rgba(255,33,56,.85))' }} />
          {pts.map((p) => (
            <g key={p.d.key}>
              <circle cx={p.x} cy={p.y} r="6.5" fill="rgba(255,33,56,.35)" />
              <circle cx={p.x} cy={p.y} r="3.6" fill="#fff" stroke="#ff2138" strokeWidth="2.2">
                <title>{p.d.key}: {fmtMoney(p.d.total)} ج.م</title>
              </circle>
              <text x={p.x} y={H - 12} textAnchor="middle" fontSize="12" fill="#9b9bab" fontWeight="600">{dayLabel(p.d.key)}</text>
            </g>
          ))}
        </svg>
      </div>
      {weekTotal === 0 ? (
        <div className="chart-note">مفيش مبيعات مستلمة في آخر 7 أيام (من آخر 100 طلب) — الخط عند الصفر فعلًا.</div>
      ) : null}
    </div>
  );
}

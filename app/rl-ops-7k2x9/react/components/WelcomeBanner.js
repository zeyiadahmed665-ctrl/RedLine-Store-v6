'use client';
/* =========================================================
   WelcomeBanner — بانر الترحيب زي الصورة المرجعية بالظبط:
   أسود/أحمر متوهج + موجة حمرا + عربة تسوق بأكياس حمرا
   (رسم SVG يدوي، من غير أي صورة أو لوجو مؤقت).
   ========================================================= */

function CartArt() {
  return (
    <svg viewBox="0 0 430 250" role="img" aria-label="عربة تسوق" style={{ display: 'block', width: '100%', height: 'auto' }}>
      <defs>
        <linearGradient id="wb-bag1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ff3348" />
          <stop offset="100%" stopColor="#b30d22" />
        </linearGradient>
        <linearGradient id="wb-bag2" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#e8112d" />
          <stop offset="100%" stopColor="#7d0716" />
        </linearGradient>
        <linearGradient id="wb-metal" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f2f2f7" />
          <stop offset="55%" stopColor="#a9a9b8" />
          <stop offset="100%" stopColor="#e6e6ee" />
        </linearGradient>
        <radialGradient id="wb-floor" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="rgba(255,33,56,.55)" />
          <stop offset="100%" stopColor="rgba(255,33,56,0)" />
        </radialGradient>
      </defs>

      <ellipse cx="225" cy="232" rx="185" ry="16" fill="url(#wb-floor)" />

      {/* أكياس حمرا */}
      <g>
        <path d="M150 118 L162 44 Q164 34 175 34 L232 34 Q243 34 244 45 L250 118 Z" fill="url(#wb-bag2)" />
        <path d="M182 40 Q203 8 226 40" fill="none" stroke="#ff5b6e" strokeWidth="6" strokeLinecap="round" />
        <path d="M228 120 L238 30 Q240 19 252 19 L318 19 Q330 19 331 31 L336 120 Z" fill="url(#wb-bag1)" />
        <path d="M262 27 Q284 -6 308 27" fill="none" stroke="#ff8091" strokeWidth="6" strokeLinecap="round" />
        <path d="M300 122 L312 52 Q314 42 325 42 L372 42 Q383 42 383 53 L384 122 Z" fill="url(#wb-bag2)" opacity=".92" />
        <path d="M330 48 Q348 22 366 48" fill="none" stroke="#ff5b6e" strokeWidth="5" strokeLinecap="round" />
        <path d="M268 66 L300 66 L292 96 L276 96 Z" fill="rgba(255,255,255,.16)" />
        <text x="284" y="90" textAnchor="middle" fontSize="19" fontWeight="800" fill="#fff" fontFamily="Arial, sans-serif">R</text>
      </g>

      {/* يد العربة */}
      <path d="M38 92 L104 112" stroke="url(#wb-metal)" strokeWidth="9" strokeLinecap="round" />
      <rect x="24" y="84" width="30" height="15" rx="7" fill="#e8112d" transform="rotate(14 39 91)" />

      {/* سلة العربة */}
      <path d="M96 108 L392 108 L362 196 Q360 204 351 204 L142 204 Q133 204 130 195 Z"
        fill="rgba(255,255,255,.05)" stroke="url(#wb-metal)" strokeWidth="5" strokeLinejoin="round" />
      <g stroke="rgba(230,230,240,.75)" strokeWidth="3">
        <path d="M96 132 L384 132" />
        <path d="M104 156 L376 156" />
        <path d="M114 180 L368 180" />
        <path d="M140 108 L152 204" />
        <path d="M186 108 L192 204" />
        <path d="M232 108 L232 204" />
        <path d="M278 108 L272 204" />
        <path d="M324 108 L312 204" />
        <path d="M364 108 L344 204" />
      </g>
      <path d="M92 106 L396 106" stroke="url(#wb-metal)" strokeWidth="8" strokeLinecap="round" />

      {/* رجلين وعجل */}
      <path d="M150 204 L146 222 M338 204 L344 222" stroke="url(#wb-metal)" strokeWidth="6" strokeLinecap="round" />
      <circle cx="146" cy="228" r="11" fill="#14141c" stroke="url(#wb-metal)" strokeWidth="5" />
      <circle cx="346" cy="228" r="11" fill="#14141c" stroke="url(#wb-metal)" strokeWidth="5" />
    </svg>
  );
}

export default function WelcomeBanner() {
  return (
    <section className="welcome">
      <div className="welcome-txt">
        <h2>أهلًا بيك، <span className="red">Admin</span> 👋</h2>
        <p>دير متجرك بسهولة</p>
        <div className="welcome-dots" aria-hidden="true"><i className="on" /><i /><i /></div>
      </div>
      <div className="welcome-art" aria-hidden="true"><CartArt /></div>
    </section>
  );
}

'use strict';
/* =========================================================
   admin-render.js — صفحة لوحة التحكم (HTML + CSS + JS)
   صفحة واحدة: دخول بكلمة سر، وبعدها إدارة المنتجات
   ========================================================= */

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const FONT = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;900&display=swap">';

const CSS = `
:root{
  --red:#d71920;--red-dark:#b01218;--ink:#111;--ink2:#3f3f46;--muted:#71717a;
  --line:#e6e6ea;--soft:#f7f7f8;--green:#1f9d55;--radius:14px;
  --font:"Cairo","Segoe UI",Tahoma,Arial,sans-serif;
}
*{box-sizing:border-box}
body{margin:0;background:#f1f1f3;color:var(--ink);font-family:var(--font);line-height:1.6}
a{color:inherit}
button{font-family:inherit}
.top{position:sticky;top:0;z-index:20;background:#fff;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px;padding:10px 16px}
.top .brand{font-weight:900;letter-spacing:.5px;font-size:16px}
.top .brand span{color:var(--red)}
.top .tag{font-size:11px;font-weight:700;color:var(--ink2);background:var(--soft);border:1px solid var(--line);padding:2px 8px;border-radius:999px}
.top .sp{flex:1}
.top a.btn,.top button.btn{font-size:12.5px}
.wrap{max-width:1080px;margin:0 auto;padding:16px}
.card{background:#fff;border:1px solid var(--line);border-radius:var(--radius)}
.banner{background:#fff8e6;border:1px solid #f2d99b;color:#7a5a10;border-radius:12px;padding:10px 14px;font-size:13px;margin-bottom:14px}
.banner b{font-weight:900}
.toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:14px}
.toolbar h1{font-size:18px;margin:0;font-weight:900}
.toolbar .count{font-size:12px;color:var(--muted);font-weight:700}
.toolbar .sp{flex:1}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1px solid transparent;border-radius:11px;padding:9px 14px;font-size:13.5px;font-weight:800;cursor:pointer;background:#fff;color:var(--ink);transition:.15s}
.btn-primary{background:var(--red);color:#fff;box-shadow:0 6px 16px rgba(215,25,32,.2)}
.btn-primary:hover{background:var(--red-dark)}
.btn-ghost{border-color:var(--line);background:#fff}
.btn-ghost:hover{border-color:#c9c9cf}
.btn-danger{background:#fff;color:var(--red);border-color:#f3c9cb}
.btn:disabled{opacity:.55;cursor:not-allowed}
.btn-sm{padding:6px 10px;font-size:12px;border-radius:9px}
.grid{display:grid;grid-template-columns:1fr;gap:12px}
@media(min-width:760px){.grid{grid-template-columns:1fr 1fr}}
.pcard{display:flex;gap:12px;padding:10px;align-items:flex-start}
.pcard img{width:84px;height:104px;object-fit:cover;border-radius:10px;background:var(--soft);flex:0 0 auto;border:1px solid var(--line)}
.pcard .info{flex:1;min-width:0}
.pcard .nm{font-weight:900;font-size:14.5px;line-height:1.4;margin-bottom:2px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.pcard .meta{font-size:12px;color:var(--muted);margin-bottom:6px}
.pcard .price{font-weight:900;font-size:15px}
.chip{display:inline-block;font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;border:1px solid}
.chip.on{color:#12643a;background:#eefaf2;border-color:#c9ecd5}
.chip.off{color:#8a8a91;background:#f4f4f5;border-color:#e2e2e6}
.pcard .acts{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap}
.empty{padding:34px 18px;text-align:center;color:var(--muted);font-size:13.5px}
.savebar{position:sticky;bottom:0;z-index:15;background:#fff;border-top:1px solid var(--line);padding:10px 16px;display:flex;gap:10px;align-items:center;margin-top:16px}
.oscroll{overflow-x:auto}
.otable{width:100%;border-collapse:collapse;font-size:13px;background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden}
.otable th,.otable td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:right;vertical-align:top}
.otable th{background:#fafafa;font-weight:800;white-space:nowrap}
.otable tr:last-child td{border-bottom:0}
.otable td a{color:var(--red);text-decoration:none;font-weight:700}
.savebar .st{font-size:12.5px;color:var(--muted);font-weight:700;flex:1}
.savebar .st.dirty{color:var(--red)}
.hero-admin{padding:14px;margin-bottom:16px}
.hero-admin-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.hero-admin-head h2{font-size:16px;margin:0;font-weight:900}
.hero-admin-head .count{font-size:12px;color:var(--muted);font-weight:700}
.hero-admin-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.hero-admin-item{display:flex;align-items:center;gap:9px;padding:8px;border:1px solid var(--line);border-radius:11px;min-width:0}
.hero-admin-item.selected{border-color:var(--red);background:#fff8f8}
.hero-admin-item img{width:48px;height:58px;object-fit:cover;border-radius:7px;background:var(--soft);flex:0 0 auto}
.hero-admin-item input{width:18px;height:18px;accent-color:var(--red);flex:0 0 auto}
.hero-admin-item .name{font-size:12px;font-weight:800;line-height:1.4;overflow-wrap:anywhere}
.hero-admin-item.disabled{opacity:.5}
.hero-admin-note{font-size:11.5px;color:var(--muted);margin-top:9px}

/* نافذة التعديل */
.ov{position:fixed;inset:0;background:rgba(17,17,17,.5);z-index:40;display:none;padding:12px;overflow:auto}
.ov.on{display:block}
.dlg{background:#fff;border-radius:16px;max-width:720px;margin:20px auto;box-shadow:0 20px 60px rgba(0,0,0,.25)}
.dlg-head{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--line);position:sticky;top:0;background:#fff;border-radius:16px 16px 0 0;z-index:2}
.dlg-head h2{font-size:16px;margin:0;font-weight:900;flex:1}
.dlg-body{padding:14px 16px}
.dlg-foot{padding:12px 16px;border-top:1px solid var(--line);display:flex;gap:10px;justify-content:flex-end;position:sticky;bottom:0;background:#fff;border-radius:0 0 16px 16px}
.close-prompt{display:none;padding:12px 16px;border-top:1px solid var(--line);background:#fff7ed;gap:10px;align-items:center;flex-wrap:wrap}
.close-prompt.on{display:flex}
.close-prompt span{flex:1;font-weight:700}
.f{margin-bottom:12px}
.f > label{display:block;font-size:12.5px;font-weight:800;color:var(--ink2);margin-bottom:5px}
.f input[type=text],.f input[type=number],.f textarea,.f select{width:100%;border:1.5px solid var(--line);border-radius:11px;padding:10px 12px;font-family:inherit;font-size:14px;background:#fff;color:var(--ink)}
.f input:focus,.f textarea:focus{outline:none;border-color:var(--ink)}
.f textarea{min-height:74px;resize:vertical}
.f .hint{font-size:11.5px;color:var(--muted);margin-top:4px}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media(max-width:520px){.row2{grid-template-columns:1fr}}
.thumbs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px}
.thumb{position:relative;width:84px;height:104px;border-radius:10px;overflow:hidden;border:1px solid var(--line);background:var(--soft)}
.thumb img{width:100%;height:100%;object-fit:cover}
.thumb .x{position:absolute;top:2px;left:2px;width:22px;height:22px;border-radius:50%;border:0;background:rgba(0,0,0,.65);color:#fff;font-size:13px;line-height:1;cursor:pointer}
.thumb .mv{position:absolute;bottom:2px;right:2px;display:flex;gap:2px}
.thumb .mv button{width:20px;height:20px;border-radius:5px;border:0;background:rgba(0,0,0,.6);color:#fff;font-size:11px;cursor:pointer}
.thumb .main{position:absolute;bottom:2px;left:2px;background:#111;color:#fff;font-size:9px;font-weight:800;padding:1px 5px;border-radius:5px}
.upload{display:inline-flex;align-items:center;gap:6px;border:1.5px dashed #c9c9cf;border-radius:11px;padding:10px 14px;font-size:12.5px;font-weight:800;color:var(--ink2);cursor:pointer;background:#fcfcfd}
.upload input{display:none}
.colors{display:flex;flex-direction:column;gap:8px}
.crow{display:flex;gap:8px;align-items:center}
.crow input[type=text]{flex:1}
.crow input[type=color]{width:44px;height:38px;border:1.5px solid var(--line);border-radius:9px;padding:2px;background:#fff}
.toggle{display:flex;align-items:center;gap:8px;font-size:13.5px;font-weight:700}
.toggle input{width:20px;height:20px;accent-color:var(--red)}
.toast{position:fixed;left:50%;transform:translateX(-50%);bottom:74px;background:#111;color:#fff;padding:10px 16px;border-radius:11px;font-size:13px;font-weight:700;z-index:60;opacity:0;pointer-events:none;transition:.2s}
.toast.on{opacity:1}
/* شاشة الدخول */
.login{min-height:100vh;display:grid;place-items:center;padding:18px}
.login .box{width:100%;max-width:380px;background:#fff;border:1px solid var(--line);border-radius:18px;padding:26px 22px;box-shadow:0 18px 50px rgba(0,0,0,.08)}
.login .mark{width:46px;height:46px;border-radius:13px;background:var(--red);color:#fff;display:grid;place-items:center;font-weight:900;font-size:22px;margin:0 auto 12px}
.login h1{font-size:19px;text-align:center;margin:0 0 4px;font-weight:900}
.login p{text-align:center;font-size:12.5px;color:var(--muted);margin:0 0 18px}
.login input{width:100%;border:1.5px solid var(--line);border-radius:12px;padding:12px 14px;font-family:inherit;font-size:15px;margin-bottom:10px}
.login .err{background:#fff2f2;color:#b01218;border:1px solid #ffd4d6;border-radius:10px;padding:8px 12px;font-size:12.5px;font-weight:700;margin-bottom:10px}
/* جدول المتغيرات */
.vtable{width:100%;border-collapse:collapse;font-size:12.5px;min-width:640px}
.vtable th,.vtable td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:right;vertical-align:middle;white-space:nowrap}
.vtable th{background:#fafafa;font-weight:800}
.vtable input[type=text],.vtable input[type=number]{width:100%;border:1.5px solid var(--line);border-radius:8px;padding:6px 8px;font-family:inherit;font-size:12.5px;background:#fff;color:var(--ink)}
.vtable input.vsku{min-width:110px}
.vtable input.vnum{width:74px}
.vtable tr.uncounted td{background:#fffaf0}
.vtable tr.orphan td{background:#fff2f2}
.chip.warn{color:#8a5a00;background:#fff8e6;border-color:#f2d99b}
.chip.ok{color:#12643a;background:#eefaf2;border-color:#c9ecd5}
.vsummary{font-size:12px;color:var(--muted);font-weight:700;margin-bottom:8px}
.vwarn{font-size:12px;color:#b01218;font-weight:700;margin-top:8px;line-height:1.7}
.btn,.hero-admin-item{min-height:40px}
.btn-sm{min-height:40px;padding-top:8px;padding-bottom:8px}
.hero-order{display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;background:var(--red);color:#fff;font-size:11px;font-weight:900;margin-inline-end:5px;vertical-align:middle}
`;

function shell({ title, body, extra }) {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)}</title>
${FONT}
<style>${CSS}</style>
</head>
<body>
${body}
${extra || ''}
</body>
</html>`;
}

/* ---------- شاشة الدخول ---------- */
function renderLogin({ error, setupMissing }) {
  const body = `<div class="login">
  <div class="box">
    <div class="mark">R</div>
    <h1>لوحة تحكم RedLine</h1>
    <p>ادخل بكلمة السر عشان تعدل المنتجات</p>
    ${setupMissing ? '<div class="err">كلمة السر مش متظبطة على السيرفر. لازم تضيف <b>ADMIN_PASSWORD</b> في إعدادات Vercel الأول.</div>' : ''}
    ${error ? `<div class="err">${esc(error)}</div>` : ''}
    <form method="post" action="?action=login">
      <input type="password" name="password" placeholder="كلمة السر" autocomplete="current-password" autofocus ${setupMissing ? 'disabled' : ''}>
      <button class="btn btn-primary" style="width:100%" type="submit" ${setupMissing ? 'disabled' : ''}>دخول</button>
    </form>
    <p style="margin-top:14px"><a href="/" style="color:#71717a;font-size:12px">رجوع للموقع</a></p>
  </div>
</div>`;
  return shell({ title: 'لوحة التحكم | RedLine', body });
}

/* ---------- لوحة التحكم ---------- */
function renderPanel({ products, heroProductSlugs, catalogVersion, settingsVersion, storeName, storageMode, ordersDb, error }) {
  const data = JSON.stringify(products || []).replace(/</g, '\\u003c');
  const heroData = JSON.stringify(Array.isArray(heroProductSlugs) ? heroProductSlugs.slice(0, 4) : []).replace(/</g, '\\u003c');
  const catalogVersionData = JSON.stringify(Number.isInteger(catalogVersion) ? catalogVersion : null);
  const settingsVersionData = JSON.stringify(Number.isInteger(settingsVersion) ? settingsVersion : null);
  const banner = storageMode === 'mongodb'
    ? `<div class="banner" style="background:#eef7ee;border-color:#cde8cd;color:#1c6b1c"><b>قاعدة البيانات متصلة:</b> المنتجات والطلبات والصور بتتحفظ في MongoDB.</div>`
    : `<div class="banner"><b>وضع القراءة بس:</b> قاعدة البيانات مش متظبطة، فالمتجر بيعرض البيانات المدمجة والحفظ مش متاح. لازم تضيف <b>MONGODB_URI</b> (قاعدة redline_store).</div>`;

  const ordersSection = ordersDb
    ? `<div class="toolbar" style="margin-top:30px">
    <h1>الطلبات</h1>
    <span class="count" id="ordersCount"></span>
    <span class="sp"></span>
    <button class="btn btn-ghost" id="ordersReload" type="button">تحديث</button>
    <a class="btn btn-primary" href="?action=orders.csv" download>تحميل CSV من الخادم (آخر 1000 طلب)</a>
  </div>
  <div id="ordersWrap"><div class="banner" style="background:#fff">بيحمل...</div></div>`
    : `<div class="toolbar" style="margin-top:30px"><h1>الطلبات</h1></div>
  <div class="banner" style="background:#fff">تسجيل الطلبات في قاعدة البيانات مش متظبط لسه. بعد ما تعمل إعداد MongoDB (دليل <b>docs/guide-db-ar.md</b>) الطلبات هتظهر هنا وتقدر تحمّلها Excel.</div>`;

  const body = `<div class="top">
  <div class="brand">RED<span>LINE</span></div>
  <span class="tag">لوحة التحكم</span>
  <span class="sp"></span>
  <a class="btn btn-ghost btn-sm" href="/" target="_blank" rel="noopener">افتح الموقع ↗</a>
  <form method="post" action="?action=logout" id="logoutForm" style="margin:0"><button class="btn btn-ghost btn-sm" type="submit">خروج</button></form>
</div>
<div class="wrap">
  ${banner}
  ${error ? `<div class="banner" style="background:#fff2f2;border-color:#ffd4d6;color:#b01218">${esc(error)}</div>` : ''}
  <section class="card hero-admin">
    <div class="hero-admin-head">
      <h2>منتجات البانر الرئيسي</h2>
      <span class="count" id="heroCount"></span>
    </div>
    <div class="hero-admin-grid" id="heroChoices"></div>
    <div class="hero-admin-note">اختار لحد 4 منتجات. لازم المنتج يكون متاح للبيع وعنده صورة. ترتيب الاختيار هو ترتيب العرض في البانر.</div>
  </section>
  <div class="toolbar">
    <h1>المنتجات</h1>
    <span class="count" id="count"></span>
    <span class="sp"></span>
    <button class="btn btn-primary" id="addBtn" type="button">＋ منتج جديد</button>
  </div>
  <div class="grid" id="list"></div>
  <div id="saveError" class="banner" style="display:none;background:#fff2f2;border-color:#ffd4d6;color:#b01218;white-space:pre-line"></div>
  <div class="savebar">
    <span class="st" id="saveState">كل حاجة محفوظة</span>
    <button class="btn btn-ghost" id="reloadBtn" type="button">إلغاء التعديلات</button>
    <button class="btn btn-primary" id="saveBtn" type="button" disabled>حفظ التغييرات</button>
  </div>
  ${ordersSection}
</div>

<div class="ov" id="ov">
  <div class="dlg">
    <div class="dlg-head">
      <h2 id="dlgTitle">تعديل منتج</h2>
      <button class="btn btn-ghost btn-sm" id="dlgClose" type="button">✕</button>
    </div>
    <div class="dlg-body" id="dlgBody"></div>
    <div class="close-prompt" id="closePrompt">
      <span>في تعديلات في المحرر مش مطبقة</span>
      <button class="btn btn-primary btn-sm" id="closeApply" type="button">طبّق واقفل</button>
      <button class="btn btn-ghost btn-sm" id="closeDiscard" type="button">اقفل دون تطبيق</button>
      <button class="btn btn-ghost btn-sm" id="closeBack" type="button">ارجع للتعديل</button>
    </div>
    <div class="dlg-foot">
      <button class="btn btn-ghost" id="dlgCancel" type="button">إلغاء</button>
      <button class="btn btn-primary" id="dlgSave" type="button">تمام</button>
    </div>
  </div>
</div>
<div class="toast" id="toast"></div>`;

  const extra = `<script>
(function(){
  var PRODUCTS = ${data};
  var HERO_SLUGS = ${heroData};
  var state = { products: PRODUCTS.slice(), heroProductSlugs: HERO_SLUGS.slice(), catalogVersion: ${catalogVersionData}, settingsVersion: ${settingsVersionData}, dirty: false, idx: -1, work: null, editorDirty: false };

  function $(id){ return document.getElementById(id); }
  function esc(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function money(n){ return (Number(n)||0).toLocaleString('en-US') + ' ج.م'; }
  function toast(msg){
    var t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toast._t); toast._t = setTimeout(function(){ t.classList.remove('on'); }, 2200);
  }
  function markDirty(on){
    state.dirty = !!on;
    $('saveBtn').disabled = !state.dirty;
    $('saveState').textContent = state.dirty ? 'في تعديلات مش محفوظة' : 'كل حاجة محفوظة';
    $('saveState').className = 'st' + (state.dirty ? ' dirty' : '');
  }
  function slugOf(s){
    var map = {'ا':'a','أ':'a','إ':'e','آ':'a','ب':'b','ت':'t','ث':'th','ج':'g','ح':'h','خ':'kh','د':'d','ذ':'z','ر':'r','ز':'z','س':'s','ش':'sh','ص':'s','ض':'d','ط':'t','ظ':'z','ع':'a','غ':'gh','ف':'f','ق':'k','ك':'k','ل':'l','م':'m','ن':'n','ه':'h','و':'w','ي':'y','ى':'a','ة':'a','ء':'','ئ':'e','ؤ':'o'};
    var out=''; for (var i=0;i<s.length;i++){ var ch=s[i]; out += (map[ch]!==undefined?map[ch]:ch); }
    return out.toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/-{2,}/g,'-').replace(/^-+|-+$/g,'').slice(0,60);
  }
  function parseSizesDetailed(v){
    var LETTER = ['XS','S','M','L','XL','2XL','3XL','4XL','5XL','6XL'];
    var out=[]; var invalid=[];
    function norm(s){ return String(s).replace(/[\\u0660-\\u0669\\u06F0-\\u06F9]/g, function(d){ return String(d.charCodeAt(0) & 15); }); }
    String(v||'').split(/[,\\u060C;\\n\\r|]+/).forEach(function(rawTok){
      var original = rawTok.trim();
      var tok = norm(original); if(!tok) return;
      var r = tok.match(/^(\\d+)\\s*(?:-|–|—|to|ل)\\s*(\\d+)$/i);
      if (r){ var a=+r[1], b=+r[2]; if(a>b){var t=a;a=b;b=t;}
        if(a<1||b>999){ invalid.push(original); return; }
        var st=(a%2===0&&b%2===0)?2:1;
        for(var n=a;n<=b&&out.length<40;n+=st){ out.push(n); } return; }
      var u = tok.toUpperCase();
      if (LETTER.indexOf(u) !== -1){ out.push(u); return; }
      if (/^\\d+$/.test(tok)){ var n2=+tok; if(n2>=1&&n2<=999){ out.push(n2); return; } }
      invalid.push(original);
    });
    return { sizes: out.filter(function(t,i,a){ return a.indexOf(t)===i; }), invalid: invalid };
  }
  /* نسخة مكتفية ذاتيًا بنفس قواعد parseSizesDetailed */
  function parseSizes(v){
    var LETTER = ['XS','S','M','L','XL','2XL','3XL','4XL','5XL','6XL'];
    var out=[];
    function norm(s){ return String(s).replace(/[\\u0660-\\u0669\\u06F0-\\u06F9]/g, function(d){ return String(d.charCodeAt(0) & 15); }); }
    String(v||'').split(/[,\\u060C;\\n\\r|]+/).forEach(function(rawTok){
      var tok = norm(rawTok.trim()); if(!tok) return;
      var r = tok.match(/^(\\d+)\\s*(?:-|–|—|to|ل)\\s*(\\d+)$/i);
      if (r){ var a=+r[1], b=+r[2]; if(a>b){var t=a;a=b;b=t;}
        if(a<1||b>999) return;
        var st=(a%2===0&&b%2===0)?2:1;
        for(var n=a;n<=b&&out.length<40;n+=st){ out.push(n); } return; }
      var u = tok.toUpperCase();
      if (LETTER.indexOf(u) !== -1){ out.push(u); return; }
      if (/^\\d+$/.test(tok)){ var n2=+tok; if(n2>=1&&n2<=999) out.push(n2); }
    });
    return out.filter(function(t,i,a){ return a.indexOf(t)===i; });
  }
  /* مسار صورة نسبي assets/... بيتحل غلط تحت مسار الأدمن (404) */
  function imgSrc(src){
    var v = String(src == null ? '' : src).trim();
    if (/^\\.?\\/?assets\\//i.test(v) && v.charAt(0) !== '/') return '/' + v.replace(/^\\.\\//, '');
    return v;
  }
  /* ---------- product variants (color x size) ---------- */
  function variantKey(colorId, size){
    var t = size;
    if (typeof size === 'string'){
      var s = size.trim();
      t = /^\\d+$/.test(s) ? Number(s) : s.toUpperCase();
    }
    return String(colorId || '') + ':' + t;
  }

  /* Stored data can contain damaged variant entries (null, or any
     non-object value) if it was written by older code or edited by
     hand. The editor must never crash on them and never silently
     drop them: they render as locked warning rows, and collect()
     carries them through untouched at their original positions.
     Only the admin can remove one, deliberately, via its own
     remove button - exactly like orphan variants. */
  function isVariantObject(v){ return !!v && typeof v === 'object' && !Array.isArray(v); }

  /* Exact mirror of slugify() in backend/store.js, including the full Arabic
     TRANSLIT table (diacritics and tatweel map to ''). Used ONLY to generate
     IDs for colors that do not have one yet, so a client-generated ID is the
     same ID the server would produce. */
  function serverSlugify(input){
    var map = {'ا':'a','أ':'a','إ':'e','آ':'a','ب':'b','ت':'t','ث':'th','ج':'g','ح':'h','خ':'kh','د':'d','ذ':'z','ر':'r','ز':'z','س':'s','ش':'sh','ص':'s','ض':'d','ط':'t','ظ':'z','ع':'a','غ':'gh','ف':'f','ق':'k','ك':'k','ل':'l','م':'m','ن':'n','ه':'h','و':'w','ي':'y','ى':'a','ة':'a','ء':'','ئ':'e','ؤ':'o'};
    map[String.fromCharCode(0x0671)] = 'a';
    [0x064B, 0x064C, 0x064D, 0x064E, 0x064F, 0x0650, 0x0651, 0x0652, 0x0640].forEach(function(cp){ map[String.fromCharCode(cp)] = ''; });
    var s = String(input == null ? '' : input).trim().toLowerCase();
    var out = '';
    for (var i = 0; i < s.length; i++){ var ch = s[i]; out += (map[ch] !== undefined ? map[ch] : ch); }
    out = out.normalize('NFKD')
      .replace(new RegExp('[' + String.fromCharCode(0x0300) + '-' + String.fromCharCode(0x036F) + ']', 'g'), '')
      .replace(/[^a-z0-9]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
    if (out.length > 60) out = out.slice(0, 60).replace(/-+$/, '');
    return out;
  }

  /* Existing color IDs are preserved EXACTLY as they are - never re-slugged,
     never renamed - so variants stay bound to their colors. Only a color with
     no ID (or an empty/blank one) gets a generated ID, using the server's own
     slugify rules. Duplicate handling mirrors the server for generated IDs:
     the first keeps the slug, later ones get -2, -3... Existing IDs are
     registered as used but are never themselves suffixed or changed. */
  function resolveColorIds(colors){
    var used = Object.create(null);
    (colors || []).forEach(function(c, idx){
      var existing = c.id == null ? '' : String(c.id);
      if (existing.trim()) { c.id = existing; used[c.id] = 1; return; }
      var base = serverSlugify(c.name || '') || ('c' + (idx + 1));
      var id = base, n = 2;
      while (used[id]) id = base + '-' + (n++);
      used[id] = 1;
      c.id = id;
    });
    return colors || [];
  }

  /* Raw count input (stock / low-stock threshold): the exact typed value is
     passed through untouched (whitespace-trimmed only) so the server's strict
     validator sees what the admin actually typed. Empty input means "not
     counted yet" -> null. No flooring, clamping, replacing, or numeric
     conversion happens here: 5.5 must reach the server as "5.5" and be
     rejected there, never silently turned into 5 in the browser. */
  function colorMapById(colors){
    var byId = Object.create(null);
    (colors || []).forEach(function(c){ if (c && c.id) byId[c.id] = c; });
    return byId;
  }

  function rawCountValue(rawValue){
    var raw = String(rawValue == null ? '' : rawValue).trim();
    return raw === '' ? null : raw;
  }

  /* Stock entry rules: empty = not counted yet. A valid non-negative whole
     number = counted now, unless it is the unchanged value of an
     already-counted variant, which keeps its original count timestamp.
     Anything else (decimal, negative, non-numeric) is passed through
     unchanged with the variant's original metadata - the strict server
     validator rejects the whole save, so the client never "repairs" it. */
  function applyStockEdit(orig, rawValue, nowIso){
    var raw = rawCountValue(rawValue);
    if (raw === null) return { stock: null, needsStockCount: true, stockCountedAt: null };
    var n = Number(raw);
    if (Number.isInteger(n) && n >= 0) {
      if (orig && Number(orig.stock) === n && orig.needsStockCount === false && orig.stockCountedAt) {
        return { stock: n, needsStockCount: false, stockCountedAt: orig.stockCountedAt };
      }
      return { stock: n, needsStockCount: false, stockCountedAt: nowIso };
    }
    return {
      stock: raw,
      needsStockCount: orig ? orig.needsStockCount !== false : true,
      stockCountedAt: orig && orig.stockCountedAt ? orig.stockCountedAt : null
    };
  }

  /* Adds only the missing color x size combinations. Existing variants are
     never modified, reordered, or duplicated. New variants start uncounted. */
  function generateMissingVariants(work){
    resolveColorIds(work.colors || []);
    if (!Array.isArray(work.variants)) work.variants = [];
    var have = {};
    work.variants.forEach(function(v){ if (isVariantObject(v)) have[variantKey(v.colorId, v.size)] = 1; });
    var added = 0;
    (work.colors || []).forEach(function(c){
      (work.sizes || []).forEach(function(sz){
        var key = variantKey(c.id, sz);
        if (!have[key]) {
          var tsz = sz;
          if (typeof sz === 'string'){ var ss = sz.trim(); tsz = /^\\d+$/.test(ss) ? Number(ss) : ss.toUpperCase(); }
          work.variants.push({ colorId: c.id, size: tsz, sku: '', stock: null, lowStockThreshold: null, active: true, needsStockCount: true, stockCountedAt: null });
          have[key] = 1;
          added++;
        }
      });
    });
    return added;
  }

  function offersText(p){
    var o = p.offers || [];
    if (!o.length) return '';
    return o.map(function(x){ return x.qty + ' بـ ' + (Number(x.price)||0).toLocaleString('en-US'); }).join(' · ');
  }

  function renderHeroSelector(){
    var wrap = $('heroChoices');
    var count = $('heroCount');
    var selected = state.heroProductSlugs;
    count.textContent = selected.length + ' / 4 منتجات مختارة';

    var choices = state.products.filter(function(p){
      return p && p.slug && p.images && p.images[0];
    });

    if (!choices.length){
      wrap.innerHTML = '<div class="empty" style="grid-column:1/-1">أضف منتجات متاحة بصور عشان تقدر تختارها للبانر.</div>';
      return;
    }

    wrap.innerHTML = choices.map(function(p){
      var selIdx = selected.indexOf(p.slug);
      var isSelected = selIdx !== -1;
      var disabled = p.active === false;
      /* المتوقف المختار يقدر يتشال دايمًا؛ المنع للاختيار الجديد بس */
      var blocked = !isSelected && (disabled || selected.length >= 4);
      return '<label class="hero-admin-item ' + (isSelected ? 'selected ' : '') + (disabled ? 'disabled' : '') + '">' +
        '<input type="checkbox" data-hero="' + esc(p.slug) + '" ' +
          (isSelected ? 'checked ' : '') + (blocked ? 'disabled ' : '') + '>' +
        '<img src="' + esc(imgSrc(p.images[0])) + '" alt="" onerror="this.style.visibility=\\'hidden\\'">' +
        '<span class="name">' + (isSelected ? '<span class="hero-order">' + (selIdx + 1) + '</span>' : '') +
          esc(p.title || 'منتج بدون اسم') +
          (disabled ? '<br><small>' + (isSelected ? 'متوقف — شيل علامة الاختيار لإزالته من البانر' : 'متوقف') + '</small>' : '') + '</span>' +
      '</label>';
    }).join('');
  }

  function render(){
    renderHeroSelector();
    var list = $('list');
    $('count').textContent = state.products.length + ' منتج';
    if (!state.products.length){
      list.innerHTML = '<div class="card empty">مفيش منتجات لسه. اضغط "＋ منتج جديد" وزوّد أول منتج.</div>';
      return;
    }
    list.innerHTML = state.products.map(function(p, i){
      if (!p || typeof p !== 'object') {
        return '<div class="card pcard"><div class="info">' +
          '<div class="nm">⚠ منتج تالف في البيانات (موضع ' + (i + 1) + ')</div>' +
          '<div class="meta">قيمة مخزّنة مش صالحة — مش هتتعدّل ولا هتتحذف لوحدها، والحفظ هيترفض لحد ما تتصلّح البيانات.</div>' +
        '</div></div>';
      }
      var img = (p.images && p.images[0]) ? imgSrc(p.images[0]) : '/assets/img/placeholder.svg';
      return '<div class="card pcard">' +
        '<img src="' + esc(img) + '" alt="" onerror="this.onerror=null;this.src=\\'/assets/img/placeholder.svg\\'">' +
        '<div class="info">' +
          '<div class="nm">' + esc(p.title || 'منتج جديد') + '</div>' +
          '<div class="meta">' + (p.offers && p.offers.length ? esc(offersText(p)) : '') + '</div>' +
          '<div class="price">' + esc(money(p.price)) + ' <span class="chip ' + (p.active === false ? 'off' : 'on') + '">' + (p.active === false ? 'متوقف' : 'متاح') + '</span></div>' +
          '<div class="acts">' +
            '<button class="btn btn-ghost btn-sm" data-edit="' + i + '" type="button">تعديل</button>' +
            '<button class="btn btn-danger btn-sm" data-del="' + i + '" type="button">حذف</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  /* ---------- نافذة التعديل ---------- */
  function openEditor(i){
    state.idx = i;
    state.work = i >= 0 ? JSON.parse(JSON.stringify(state.products[i])) : {
      title: '', titleEn: '', subtitle: '', subtitleEn: '', description: '', descriptionEn: '',
      price: '', offers: [],
      sizes: [32,34,36,38,40,42,44], colors: [{name:'كحلي',hex:'#22304d'},{name:'أسود',hex:'#151515'}],
      images: [], active: true
    };
    if (!state.work.offers || !state.work.offers.length) state.work.offers = [{qty:1,price:Number(state.work.price)||0}];
    $('dlgTitle').textContent = i >= 0 ? 'تعديل المنتج' : 'منتج جديد';
    $('dlgBody').innerHTML = editorHtml(state.work);
    $('closePrompt').classList.remove('on');
    $('ov').classList.add('on');
    bindEditor();
    state.editorDirty = false;
  }
  function closeEditor(force){
    if (!force && state.editorDirty) { $('closePrompt').classList.add('on'); return; }
    $('closePrompt').classList.remove('on');
    $('ov').classList.remove('on'); state.idx = -1; state.work = null; state.editorDirty = false;
  }
  function requestCloseEditor(){ closeEditor(false); }

  function editorHtml(p){
    var price2 = '', price3 = '';
    (p.offers||[]).forEach(function(o){ if (!o || typeof o !== 'object') return; if (+o.qty === 2) price2 = o.price; if (+o.qty === 3) price3 = o.price; });
    var thumbs = (p.images||[]).map(function(src, k){
      return '<div class="thumb">' +
        '<img src="' + esc(imgSrc(src)) + '" alt="">' +
        (k === 0 ? '<span class="main">الرئيسية</span>' : '') +
        '<button class="x" type="button" data-rm="' + k + '" title="حذف">✕</button>' +
        '<span class="mv">' +
          (k > 0 ? '<button type="button" data-mv="' + k + '" data-dir="-1" title="قبل">›</button>' : '') +
          (k < (p.images||[]).length - 1 ? '<button type="button" data-mv="' + k + '" data-dir="1" title="بعد">‹</button>' : '') +
        '</span>' +
      '</div>';
    }).join('');

    var colors = (p.colors||[]).map(function(c, k){
      if (!c || typeof c !== 'object') return '';
      return '<div class="crow"><input type="text" data-cname="' + k + '" data-cid="' + esc(c.id || '') + '" value="' + esc(c.name) + '" placeholder="اسم اللون (مثلاً كحلي)">' +
        '<input type="color" data-chex="' + k + '" value="' + esc(c.hex || '#888888') + '">' +
        '<button class="btn btn-ghost btn-sm" type="button" data-crm="' + k + '">✕</button></div>';
    }).join('');

    var colorById = colorMapById(p.colors || []);
    var vRows = (p.variants || []).map(function(v, k){
      if (!isVariantObject(v)) {
        return '<tr class="orphan">' +
          '<td colspan="7"><b>⚠ متغير تالف</b><div style="font-size:10.5px">قيمة مخزّنة مش صالحة — مش هتتعدّل ولا هتتحذف لوحدها</div></td>' +
          '<td><button class="btn btn-ghost btn-sm" type="button" data-vrm="' + k + '">✕</button></td>' +
        '</tr>';
      }
      var c = colorById[v.colorId];
      var uncounted = v.needsStockCount !== false || v.stock == null;
      var low = !uncounted && v.lowStockThreshold != null && Number(v.stock) <= Number(v.lowStockThreshold);
      var status = uncounted
        ? '<span class="chip warn">لسه متعدّش</span>'
        : '<span class="chip ok">اتعدّ</span>' + (v.stockCountedAt ? '<div style="font-size:10.5px;color:#71717a">' + esc(String(v.stockCountedAt).slice(0, 10)) + '</div>' : '');
      if (low) status += ' <span class="chip warn">مخزون قليل</span>';
      return '<tr class="' + (c ? (uncounted ? 'uncounted' : '') : 'orphan') + '">' +
        '<td>' + (c ? esc(c.name) : '<b>⚠ لون محذوف</b><div style="font-size:10.5px">' + esc(v.colorId || '') + '</div>') + '</td>' +
        '<td>' + esc(v.size) + '</td>' +
        '<td><input type="text" class="vsku" data-vsku="' + k + '" value="' + esc(v.sku || '') + '" placeholder="SKU"></td>' +
        '<td><input type="number" class="vnum" data-vstock="' + k + '" min="0" step="1" value="' + (v.stock == null ? '' : esc(v.stock)) + '" placeholder="متعدّش"></td>' +
        '<td><input type="number" class="vnum" data-vlow="' + k + '" min="0" step="1" value="' + (v.lowStockThreshold == null ? '' : esc(v.lowStockThreshold)) + '"></td>' +
        '<td>' + status + '</td>' +
        '<td><input type="checkbox" data-vactive="' + k + '" ' + (v.active === false ? '' : 'checked') + ' style="width:18px;height:18px;accent-color:var(--red)"></td>' +
        '<td><button class="btn btn-ghost btn-sm" type="button" data-vrm="' + k + '">✕</button></td>' +
      '</tr>';
    }).join('');
    var vUncounted = (p.variants || []).filter(function(v){ return isVariantObject(v) && (v.needsStockCount !== false || v.stock == null); }).length;
    var vOrphans = (p.variants || []).filter(function(v){ return isVariantObject(v) && !colorById[v.colorId]; }).length;
    var vCorrupt = (p.variants || []).filter(function(v){ return !isVariantObject(v); }).length;
    var variantsHtml =
      '<div class="f"><label>متغيرات المنتج (لون × مقاس)</label>' +
      '<div class="vsummary">' + (p.variants || []).length + ' متغير' + (vUncounted ? ' · ' + vUncounted + ' لسه متعدّش' : '') + '</div>' +
      ((p.variants && p.variants.length)
        ? '<div class="oscroll"><table class="vtable"><thead><tr><th>اللون</th><th>المقاس</th><th>SKU</th><th>المخزون</th><th>حد التنبيه</th><th>حالة العدّ</th><th>متاح</th><th></th></tr></thead><tbody>' + vRows + '</tbody></table></div>'
        : '<div style="font-size:12px;color:#71717a">مفيش متغيرات لسه — ولّد التركيبات من الألوان والمقاسات.</div>') +
      '<button class="btn btn-ghost btn-sm" type="button" id="genVariants" style="margin-top:8px">＋ توليد التركيبات الناقصة</button>' +
      '<div class="hint">التوليد بيضيف الناقص بس ومبيغيّرش أي متغير موجود. المتغير الجديد بيبدأ «لسه متعدّش» (مخزونه فاضي) لحد ما تكتب مخزونه بنفسك — وكتابة أي رقم، حتى صفر، بتسجّله كمعدود بتاريخ دلوقتي. الصفر المعدود بيظهر كرقم 0، واللي متعدّش بيظهر مكانه «متعدّش».</div>' +
      (vOrphans ? '<div class="vwarn">⚠ فيه ' + vOrphans + ' متغير مربوط بلون مش موجود على المنتج. الحفظ هيترفض لحد ما ترجّع اللون أو تحذف المتغير — المتغيرات مش هتتحذف ولا هتتنقل لوحدها.</div>' : '') +
      (vCorrupt ? '<div class="vwarn">⚠ فيه ' + vCorrupt + ' متغير تالف في البيانات المخزّنة. المتغيرات دي مش هتتعدّل ولا هتتحذف لوحدها — والحفظ هيترفض من الخادم لحد ما تحذفها بنفسك بعلامة ✕ أو تصلّح البيانات.</div>' : '') +
      '</div>';

    return '' +
      '<div class="f"><label>صور المنتج</label>' +
        '<div class="thumbs" id="thumbs">' + (thumbs || '<span style="font-size:12px;color:#71717a">مفيش صور لسه</span>') + '</div>' +
        '<label class="upload">＋ أضف صور <input type="file" id="fileInput" accept="image/*" multiple></label>' +
        '<div class="hint">أول صورة هي اللي تظهر في اللستة. الصور بتتصغّر أوتوماتيك قبل الرفع.</div>' +
      '</div>' +
      '<div class="row2">' +
        '<div class="f"><label>اسم المنتج</label><input type="text" id="fTitle" value="' + esc(p.title) + '" placeholder="بنطلون كارجو كحلي"></div>' +
        '<div class="f"><label>الاسم بالإنجليزي (اختياري)</label><input type="text" id="fTitleEn" value="' + esc(p.titleEn) + '" placeholder="Navy cargo pants"></div>' +
      '</div>' +
      '<div class="row2">' +
        '<div class="f"><label>سطر تحت الاسم</label><input type="text" id="fSubtitle" value="' + esc(p.subtitle) + '" placeholder="قطن متين - مقاسات 32 لـ 44"></div>' +
        '<div class="f"><label>السطر بالإنجليزي (اختياري)</label><input type="text" id="fSubtitleEn" value="' + esc(p.subtitleEn) + '"></div>' +
      '</div>' +
      '<div class="f"><label>الوصف</label><textarea id="fDesc" placeholder="التفاصيل اللي هتظهر تحت الصور">' + esc(p.description) + '</textarea></div>' +
      '<div class="f"><label>الوصف بالإنجليزي (اختياري)</label><textarea id="fDescEn">' + esc(p.descriptionEn) + '</textarea></div>' +
      '<div class="row2">' +
        '<div class="f"><label>سعر القطعة الواحدة</label><input type="number" id="fPrice" min="1" step="1" value="' + esc(p.price) + '"></div>' +
        '<div class="f"><label>سعر قطعتين</label><input type="text" inputmode="numeric" id="fPrice2" value="' + esc(price2) + '"></div>' +
      '</div>' +
      '<div class="row2">' +
        '<div class="f"><label>سعر 3 قطع</label><input type="text" inputmode="numeric" id="fPrice3" value="' + esc(price3) + '"></div>' +
        '<div class="f"><label>المقاسات</label><input type="text" id="fSizes" value="' + esc((p.sizes||[]).join(',')) + '"><div class="hint">اكتب 32,34,36 أو مدى زي 32-44 أو مقاسات حرفية زي M,L,XL,2XL</div></div>' +
      '</div>' +
      '<div class="f"><label>جدول مقاسات المنتج ده (اعرف مقاسك)</label><textarea id="fSizeChart" placeholder="32: 60-67 : 155-160">' + esc((p.sizeChart||[]).map(function(r){return r.size+': '+r.weight+' : '+r.height;}).join('\\n')) + '</textarea><div class="hint">سطر لكل مقاس: المقاس: الوزن من-إلى : الطول من-إلى — كل بنطلون بجدوله (جينز/بيكا/جبردين). سيبه فاضي يستخدم جدول مقاسات المتجر الموجود.</div></div>' +
      '<div class="f"><label>الألوان</label><div class="colors" id="colors">' + (colors || '<span style="font-size:12px;color:#71717a">مفيش ألوان</span>') + '</div>' +
        '<button class="btn btn-ghost btn-sm" type="button" id="addColor" style="margin-top:8px">＋ أضف لون</button></div>' +
      variantsHtml +
      '<div class="f"><label class="toggle"><input type="checkbox" id="fActive" ' + (p.active === false ? '' : 'checked') + '> متاح للبيع (ظاهر في الموقع)</label></div>';
  }

  function collect(){
    state.editorDirty = true;
    var p = state.work;
    p.title = $('fTitle').value.trim();
    p.titleEn = $('fTitleEn').value.trim();
    p.subtitle = $('fSubtitle').value.trim();
    p.subtitleEn = $('fSubtitleEn').value.trim();
    p.description = $('fDesc').value.trim();
    p.descriptionEn = $('fDescEn').value.trim();
    p.price = Number($('fPrice').value) || 0;
    /* عروض qty>3 بتتحفظ زي ما هي (المحرر ملوش حقل ليها)؛ وقيمة
       قطعتين/3 قطع غير الصالحة بتفضل مكتوبة زي ما هي عشان
       التحقق عند التطبيق يرفضها صراحة بدل ما تسقط بصمت */
    var keptOffers = (p.offers || []).filter(function(o){ return o && typeof o === 'object' && Number(o.qty) > 3; });
    p.offers = [{qty:1, price:p.price}];
    [['fPrice2', 2], ['fPrice3', 3]].forEach(function(pair){
      var raw = String($(pair[0]).value == null ? '' : $(pair[0]).value).trim();
      if (raw === '') return;
      var n = Number(raw);
      p.offers.push({ qty: pair[1], price: (isFinite(n) && n > 0) ? n : raw });
    });
    p.offers = p.offers.concat(keptOffers);
    p.sizes = parseSizes($('fSizes').value);
    p.sizeChart = String(($('fSizeChart')||{}).value||'').split('\\n').map(function(line){
      var m = line.match(/^\s*(\S+)\s*:\s*([0-9]+\s*-\s*[0-9]+)\s*:\s*([0-9]+\s*-\s*[0-9]+)\s*$/);
      return m ? { size: isNaN(Number(m[1])) ? m[1].toUpperCase() : Number(m[1]), weight: m[2].replace(/\s+/g,''), height: m[3].replace(/\s+/g,'') } : null;
    }).filter(Boolean);
    p.active = $('fActive').checked;
    var cs = [];
    document.querySelectorAll('[data-cname]').forEach(function(inp){
      var k = inp.getAttribute('data-cname');
      var hex = document.querySelector('[data-chex="' + k + '"]');
      var name = inp.value.trim();
      var id = inp.getAttribute('data-cid') || '';
      if (name) cs.push({ id: id, name: name, hex: (hex && hex.value) || '#888888' });
    });
    p.colors = cs;
    var nowIso = new Date().toISOString();
    var vs = [];
    var byIdx = {};
    document.querySelectorAll('[data-vsku]').forEach(function(inp){
      var k = inp.getAttribute('data-vsku');
      var orig = (p.variants || [])[Number(k)] || {};
      var stockInp = document.querySelector('[data-vstock="' + k + '"]');
      var lowInp = document.querySelector('[data-vlow="' + k + '"]');
      var actInp = document.querySelector('[data-vactive="' + k + '"]');
      var st = applyStockEdit(orig, stockInp ? stockInp.value : '', nowIso);
      var lowRaw = lowInp ? String(lowInp.value).trim() : '';
      var cv = {
        colorId: orig.colorId, size: orig.size,
        sku: inp.value.trim(),
        stock: st.stock,
        lowStockThreshold: rawCountValue(lowRaw),
        active: actInp ? !!actInp.checked : true,
        needsStockCount: st.needsStockCount,
        stockCountedAt: st.stockCountedAt
      };
      vs.push(cv);
      byIdx[k] = cv;
    });
    if (document.querySelectorAll('[data-vsku]').length || p.variants) {
      var origList = p.variants || [];
      var hasCorrupt = origList.some(function(v){ return !isVariantObject(v); });
      if (hasCorrupt) {
        /* Damaged entries have no editable row, so they never reach
           vs. Carry them through at their original positions instead
           of silently dropping them from the stored data; valid
           entries are replaced by their collected rows, which are
           keyed by their original row index (data-vsku). */
        p.variants = origList.map(function(orig, idx){
          if (!isVariantObject(orig)) return orig;
          return Object.prototype.hasOwnProperty.call(byIdx, idx) ? byIdx[idx] : orig;
        });
      } else {
        p.variants = vs;
      }
    }
    return p;
  }

  function bindEditor(){
    document.querySelectorAll('#dlgBody input, #dlgBody textarea, #dlgBody select').forEach(function(el){
      el.addEventListener('input', function(){ state.editorDirty = true; });
      el.addEventListener('change', function(){ state.editorDirty = true; });
    });
    $('fileInput').addEventListener('change', function(){
      var files = Array.prototype.slice.call(this.files || []);
      this.value = '';
      files.forEach(uploadFile);
    });
    document.querySelectorAll('[data-rm]').forEach(function(b){
      b.addEventListener('click', function(){
        collect();
        state.work.images.splice(Number(this.getAttribute('data-rm')), 1);
        $('dlgBody').innerHTML = editorHtml(state.work); bindEditor();
      });
    });
    document.querySelectorAll('[data-mv]').forEach(function(b){
      b.addEventListener('click', function(){
        collect();
        var i = Number(this.getAttribute('data-mv'));
        var d = Number(this.getAttribute('data-dir'));
        var arr = state.work.images;
        var j = i + d;
        if (j < 0 || j >= arr.length) return;
        var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        $('dlgBody').innerHTML = editorHtml(state.work); bindEditor();
      });
    });
    document.querySelectorAll('[data-crm]').forEach(function(b){
      b.addEventListener('click', function(){
        collect();
        state.work.colors.splice(Number(this.getAttribute('data-crm')), 1);
        $('dlgBody').innerHTML = editorHtml(state.work); bindEditor();
      });
    });
    document.querySelectorAll('[data-vrm]').forEach(function(b){
      b.addEventListener('click', function(){
        collect();
        state.work.variants.splice(Number(this.getAttribute('data-vrm')), 1);
        $('dlgBody').innerHTML = editorHtml(state.work); bindEditor();
      });
    });
    var genBtn = $('genVariants');
    if (genBtn) genBtn.addEventListener('click', function(){
      collect();
      var added = generateMissingVariants(state.work);
      $('dlgBody').innerHTML = editorHtml(state.work); bindEditor();
      toast(added ? ('اتضاف ' + added + ' متغير جديد — لسه متعدّوش') : 'مفيش تركيبات ناقصة');
    });
    $('addColor').addEventListener('click', function(){
      collect();
      state.work.colors.push({ name:'', hex:'#888888' });
      $('dlgBody').innerHTML = editorHtml(state.work); bindEditor();
    });
  }

  function uploadFile(file){
    if (!/^image\\//.test(file.type)) { toast('الملف مش صورة'); return; }
    toast('بنرفع الصورة...');
    var reader = new FileReader();
    reader.onload = function(){
      var img = new Image();
      img.onload = function(){
        var max = 1400, w = img.width, h = img.height;
        if (w > max || h > max){ var r = Math.min(max / w, max / h); w = Math.round(w * r); h = Math.round(h * r); }
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        var data = cv.toDataURL('image/jpeg', 0.85);
        fetch('?action=upload', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ name: file.name, data: data }) })
          .then(function(r){ return r.json(); })
          .then(function(res){
            if (!res.ok) throw new Error(res.error || 'upload');
            collect();
            state.work.images.push(res.url);
            $('dlgBody').innerHTML = editorHtml(state.work); bindEditor();
            toast('تم رفع الصورة');
          })
          .catch(function(){ toast('الصورة مترفعتش، جرب تاني'); });
      };
      img.onerror = function(){ toast('الصورة مش مقروءة'); };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  /* ---------- أحداث ---------- */
  $('addBtn').addEventListener('click', function(){ openEditor(-1); });
  $('dlgClose').addEventListener('click', requestCloseEditor);
  $('dlgCancel').addEventListener('click', requestCloseEditor);
  $('ov').addEventListener('click', function(e){ if (e.target === this) requestCloseEditor(); });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape' && $('ov').classList.contains('on')) requestCloseEditor(); });
  $('closeApply').addEventListener('click', function(){ $('closePrompt').classList.remove('on'); $('dlgSave').click(); });
  $('closeDiscard').addEventListener('click', function(){ closeEditor(true); });
  $('closeBack').addEventListener('click', function(){ $('closePrompt').classList.remove('on'); });

  $('dlgSave').addEventListener('click', function(){
    var offerFields = [['fPrice2', 'سعر قطعتين'], ['fPrice3', 'سعر 3 قطع']];
    for (var oi = 0; oi < offerFields.length; oi++) {
      var rawOffer = String($(offerFields[oi][0]).value == null ? '' : $(offerFields[oi][0]).value).trim();
      if (rawOffer !== '' && !(Number(rawOffer) > 0)) {
        toast(offerFields[oi][1] + ' مش صالح («' + rawOffer + '») — اكتب رقم أكبر من صفر أو سيب الحقل فاضي لإلغاء العرض');
        return;
      }
    }
    var parsedSizes = parseSizesDetailed($('fSizes').value);
    if (parsedSizes.invalid.length) {
      toast('مقاسات مش صالحة: ' + parsedSizes.invalid.join('، ') + ' — اكتب أرقام أو S/M/L/XL');
      return;
    }
    if (!parsedSizes.sizes.length) { toast('اكتب مقاسات صحيحة (أرقام أو S/M/L/XL)'); return; }
    var wasEdit = state.idx >= 0;
    var p = collect();
    if (!p.title) { toast('اكتب اسم المنتج'); return; }
    if (!(p.price > 0)) { toast('اكتب سعر صح'); return; }
    if (!wasEdit && !p.images.length) { toast('ضيف صورة واحدة على الأقل'); return; }
    if (!p.slug) p.slug = slugOf(p.title);
    if (state.idx >= 0) state.products[state.idx] = p;
    else state.products.push(p);
    markDirty(true);
    render();
    closeEditor(true);
    toast((wasEdit ? 'اتعدل' : 'اتضاف') + ' — متنساش تضغط حفظ');
  });

  document.addEventListener('change', function(e){
    var hero = e.target.closest && e.target.closest('[data-hero]');
    if (!hero) return;

    var slug = hero.getAttribute('data-hero');
    var index = state.heroProductSlugs.indexOf(slug);

    if (hero.checked && index === -1) {
      if (state.heroProductSlugs.length >= 4) {
        hero.checked = false;
        toast('مسموح باختيار 4 منتجات فقط');
        return;
      }
      state.heroProductSlugs.push(slug);
    } else if (!hero.checked && index !== -1) {
      state.heroProductSlugs.splice(index, 1);
    }

    markDirty(true);
    renderHeroSelector();
  });

  document.addEventListener('click', function(e){
    var ed = e.target.closest && e.target.closest('[data-edit]');
    if (ed) { openEditor(Number(ed.getAttribute('data-edit'))); return; }
    var dl = e.target.closest && e.target.closest('[data-del]');
    if (dl) {
      var i = Number(dl.getAttribute('data-del'));
      var p = state.products[i];
      if (p && confirm('تحذف "' + (p.title || 'المنتج') + '"؟')) {
        var removedSlug = p.slug;
        state.products.splice(i, 1);
        state.heroProductSlugs = state.heroProductSlugs.filter(function(slug){ return slug !== removedSlug; });
        markDirty(true);
        render();
      }
    }
  });

  $('saveBtn').addEventListener('click', function(){
    var btn = this;
    btn.disabled = true;
    btn.textContent = 'بنحفظ...';
    fetch('?action=save', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ products: state.products, heroProductSlugs: state.heroProductSlugs, catalogVersion: state.catalogVersion, settingsVersion: state.settingsVersion }) })
      .then(function(r){ return r.json(); })
      .then(function(res){
        btn.textContent = 'حفظ التغييرات';
        if (!res.ok) {
          btn.disabled = false;
          if (res.error === 'variants') {
            var se = $('saveError');
            var lines = (res.details && res.details.length) ? res.details : [res.message || 'invalid variants'];
            se.textContent = 'أخطاء في المتغيرات — مفيش حاجة اتحفظت:\\n' + lines.join('\\n');
            se.style.display = 'block';
            se.scrollIntoView({ block: 'center' });
            toast('صلّح أخطاء المتغيرات الأول');
          } else if (res.error === 'conflict') {
            var ce = $('saveError');
            ce.textContent = 'تعارض في الحفظ — الكتالوج اتغيّر في جلسة تانية بعد ما فتحت اللوحة، وحفظك ما اتكتبش فوقه.\\n' +
              'أعد تحميل الصفحة، راجع البيانات الحالية، وبعدين احفظ من جديد.';
            ce.style.display = 'block';
            ce.scrollIntoView({ block: 'center' });
            toast('حصل تعارض — أعد التحميل الأول');
          } else if (res.error === 'empty') {
            var ee = $('saveError');
            ee.textContent = 'الكتالوج فاضي — لازم منتج واحد على الأقل عشان الحفظ يتم. مفيش حاجة اتحفظت.';
            ee.style.display = 'block';
            toast('الكتالوج فاضي — مفيش حاجة اتحفظت');
          } else if (res.error === 'too-many-products') {
            var te = $('saveError');
            te.textContent = 'عدد المنتجات أكبر من الحد المسموح (60 منتج) — مفيش حاجة اتحفظت ولا اتقصّت. قلّل العدد واحفظ تاني.';
            te.style.display = 'block';
            toast('المنتجات أكتر من 60 — مفيش حاجة اتحفظت');
          } else {
            toast(res.error === 'storage' ? 'التخزين مش متظبط' : 'مش اتحفظ، جرب تاني');
          }
          return;
        }
        $('saveError').style.display = 'none';
        state.products = res.products;
        if (typeof res.catalogVersion === 'number') state.catalogVersion = res.catalogVersion;
        if (typeof res.settingsVersion === 'number') state.settingsVersion = res.settingsVersion;
        markDirty(false);
        render();
        toast('تم الحفظ — التغييرات ظاهرة على الموقع');
      })
      .catch(function(){ btn.textContent = 'حفظ التغييرات'; btn.disabled = false; toast('مش اتحفظ، جرب تاني'); });
  });

  var logoutForm = $('logoutForm');
  if (logoutForm) logoutForm.addEventListener('submit', function(e){
    if (state.dirty && !confirm('في تعديلات مش محفوظة — تسجل خروج وتضيّعها؟')) e.preventDefault();
  });

  $('reloadBtn').addEventListener('click', function(){
    if (state.dirty && !confirm('تلغي التعديلات اللي مش محفوظة؟')) return;
    window.location.reload();
  });

  window.addEventListener('beforeunload', function(e){
    if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  /* ---------- الطلبات ---------- */
  function loadOrders(){
    var wrap = $('ordersWrap'); if (!wrap) return;
    fetch('?action=orders').then(function(r){ return r.json(); }).then(function(d){
      if (!d.ok) { wrap.innerHTML = '<div class="banner">معرفناش نجيب الطلبات — جرب تحديث.</div>'; return; }
      var list = d.orders || [];
      $('ordersCount').textContent = list.length ? list.length + ' طلب (آخر 100 طلب)' : 'مفيش طلبات';
      if (!list.length) { wrap.innerHTML = '<div class="banner" style="background:#fff">مفيش طلبات لسه. أول ما حد يطلب من الموقع هيظهر هنا.</div>'; return; }
      var rows = list.map(function(o){
        var items = (o.items || []).map(function(i){ return esc(i.title) + ' × ' + i.qty + ' (مقاس ' + esc(i.size) + (i.color ? ' - ' + esc(i.color) : '') + ')'; }).join('<br>');
        var when = '';
        try { when = new Date(o.at).toLocaleString('ar-EG', { timeZone:'Africa/Cairo' }); } catch(e) {}
        return '<tr>' +
          '<td style="white-space:nowrap"><b>' + esc(o.orderId) + '</b><br><span style="font-size:11px;color:#71717a">' + when + '</span></td>' +
          '<td>' + esc(o.name || '') + '<br><a href="tel:' + esc(o.phone || '') + '" dir="ltr">' + esc(o.phone || '') + '</a></td>' +
          '<td>' + esc(o.governorate || '') + '<br><span style="font-size:11.5px;color:#52525b">' + esc(o.address || '') + '</span>' + (o.notes ? '<br><span style="font-size:11.5px;color:#8a5a00">' + esc(o.notes) + '</span>' : '') + '</td>' +
          '<td>' + items + '</td>' +
          '<td style="white-space:nowrap"><b>' + (Number(o.total)||0).toLocaleString('en-US') + '</b></td>' +
        '</tr>';
      }).join('');
      wrap.innerHTML = '<div class="oscroll"><table class="otable"><thead><tr><th>الطلب</th><th>العميل</th><th>العنوان</th><th>المنتجات</th><th>الإجمالي ج.م</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }).catch(function(){ wrap.innerHTML = '<div class="banner">معرفناش نجيب الطلبات — جرب تحديث.</div>'; });
  }
  loadOrders();
  var orl = $('ordersReload'); if (orl) orl.addEventListener('click', loadOrders);

  render();
  markDirty(false);
})();
</script>`;

  return shell({ title: 'لوحة التحكم | ' + (storeName || 'RedLine'), body, extra });
}

module.exports = { renderLogin, renderPanel };

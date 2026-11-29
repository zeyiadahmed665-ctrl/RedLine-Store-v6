/* اللغة: ?lang=en بيتغلب، وبعدها كوكي rl_lang، وأخيراً العربي.
   بنعدّي اللغة للصفحات في هيدر x-rl-lang وبنحفظ الاختيار سنة في الكوكي. */
import { NextResponse } from 'next/server';

function norm(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s) return '';
  return s.indexOf('en') === 0 ? 'en' : (s.indexOf('ar') === 0 ? 'ar' : '');
}

export function middleware(req) {
  const fromQuery = norm(req.nextUrl.searchParams.get('lang'));
  const fromCookie = norm(req.cookies.get('rl_lang') && req.cookies.get('rl_lang').value);
  const lang = fromQuery || fromCookie || 'ar';

  const headers = new Headers(req.headers);
  headers.set('x-rl-lang', lang);
  const res = NextResponse.next({ request: { headers } });
  if (fromQuery) {
    res.cookies.set('rl_lang', fromQuery, { path: '/', maxAge: 31536000, sameSite: 'lax' });
  }
  return res;
}

export const config = { matcher: ['/', '/product/:path*'] };

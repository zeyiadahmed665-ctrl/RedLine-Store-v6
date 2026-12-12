import './globals.css';
import { getLang, dirOf } from './lib/server';
import PwaRegister from './components/PwaRegister';

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#000000'
};

/* PWA المتجر افتراضيًا؛ صفحة الأدمن بتستبدل الـ manifest بـ admin.webmanifest
   عشان أيقونة التليفون تفتح لوحة التحكم مباشرة. */
export const metadata = {
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Redline'
  },
  icons: {
    apple: '/assets/img/pwa/apple-touch-icon.png'
  },
  other: {
    'apple-mobile-web-app-capable': 'yes'
  }
};

export default async function RootLayout({ children }) {
  const lang = await getLang();
  return (
    <html lang={lang} dir={dirOf(lang)}>
      <head>
        <link rel="icon" href="/assets/img/favicon.png" type="image/png" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Readex+Pro:wght@400;500;600;700&family=Barlow+Condensed:wght@600;700;800&display=swap" />
      </head>
      <body>{children}<PwaRegister installButton /></body>
    </html>
  );
}

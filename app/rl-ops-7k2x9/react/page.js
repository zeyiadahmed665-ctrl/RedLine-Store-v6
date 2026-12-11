/* =========================================================
   صفحة لوحة التحكم React (JavaScript/JSX)
   المسار: /rl-ops-7k2x9/react
   اللوحة الحالية (server-rendered) لسه على /rl-ops-7k2x9
   زي ما هي كنسخة احتياطية لحد ما التكافؤ يتثبت.
   الصفحة دي Shell بس — كل التفاعل في مكوّنات React العميلة
   وبتتكلم مع نفس endpoints الخادم الحالي (?action=...).
   PWA: الـ manifest الخاص بالأدمن هنا بيغلب manifest المتجر في
   الـ root layout، فتثبيت الصفحة دي على التليفون بيفتح الأدمن مباشرة.
   ========================================================= */
import AdminApp from './components/AdminApp';
import PwaRegister from '../../components/PwaRegister';

export const metadata = {
  title: 'لوحة التحكم | RedLine',
  robots: { index: false, follow: false },
  manifest: '/admin.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Redline Admin'
  },
  icons: {
    apple: '/assets/img/pwa/apple-touch-icon.png'
  },
  other: {
    'apple-mobile-web-app-capable': 'yes'
  }
};

export default function ReactAdminPage() {
  return (
    <>
      <AdminApp />
      <PwaRegister installButton />
    </>
  );
}

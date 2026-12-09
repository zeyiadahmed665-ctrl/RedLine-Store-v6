/* =========================================================
   صفحة لوحة التحكم React (JavaScript/JSX)
   المسار: /rl-ops-7k2x9/react
   اللوحة الحالية (server-rendered) لسه على /rl-ops-7k2x9
   زي ما هي كنسخة احتياطية لحد ما التكافؤ يتثبت.
   الصفحة دي Shell بس — كل التفاعل في مكوّنات React العميلة
   وبتتكلم مع نفس endpoints الخادم الحالي (?action=...).
   ========================================================= */
import AdminApp from './components/AdminApp';

export const metadata = {
  title: 'لوحة التحكم | RedLine',
  robots: { index: false, follow: false }
};

export default function ReactAdminPage() {
  return <AdminApp />;
}

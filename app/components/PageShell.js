/* هيكل الصفحة المشترك: شريط الأخبار + الهيدر + المحتوى + الفوتر + السلة */
import StoreProvider from './StoreProvider';
import Header from './Header';
import Floating from './Floating';
import CartDrawer from './CartDrawer';
import { Ticker, Footer } from './Server';
import { clientData, makeT } from '../lib/server';

export default function PageShell({ store, products, lang, children }) {
  const t = makeT(lang);
  return (
    <StoreProvider data={clientData({ store, products, lang })}>
      <Ticker store={store} lang={lang} />
      <Header />
      {children}
      <Footer store={store} lang={lang} t={t} />
      <Floating />
      <CartDrawer />
    </StoreProvider>
  );
}

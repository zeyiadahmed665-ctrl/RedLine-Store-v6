import PageShell from './components/PageShell';
import OrderForm from './components/OrderForm';
import HomeShop from './components/HomeShop';
import { Ticker as _T, TrustBlock } from './components/Server';
import { getLang, getUrls, getStore, getProducts, makeT, govName } from './lib/server';
import { loc, money, storeText, linkFor } from './lib/text';
import { buildMetadata } from './lib/meta';

export const dynamic = 'force-dynamic';

function descriptionOf(store, lang, t, count) {
  const countLabel = count === 1 ? t('home.countOne', { n: count }) : t('home.countMany', { n: count });
  return {
    countLabel,
    description: lang === 'en'
      ? store.storeName + ' - ' + countLabel + ' - free shipping to all governorates, inspect before you pay.'
      : store.storeName + ' - ' + countLabel + ' - شحن مجاني لكل المحافظات ومعاينة قبل الدفع.'
  };
}

export async function generateMetadata() {
  const lang = await getLang();
  const [store, products, urls] = await Promise.all([getStore(), getProducts(), getUrls(lang)]);
  const t = makeT(lang);
  const { description } = descriptionOf(store, lang, t, products.length);
  const tagline = storeText(store, lang, 'footerLine', '') || (lang === 'en' ? 'Pants store' : 'متجر بناطيل');
  return buildMetadata({
    lang, urls, store,
    title: { absolute: store.storeName + ' | ' + tagline },
    description,
    ogImage: (products[0] && products[0].images[0]) || 'assets/img/og-default.png',
    ogType: 'website',
    path: '/'
  });
}

export default async function HomePage() {
  const lang = await getLang();
  const [store, products] = await Promise.all([getStore(), getProducts()]);
  const t = makeT(lang);
  const { countLabel } = descriptionOf(store, lang, t, products.length);
  const items = products.map((p) => ({
    slug: p.slug,
    title: loc(p, lang).title,
    price: Number(p.price) || 0,
    priceLabel: money(p.price, lang),
    image: p.images[0],
    href: linkFor(lang, '/product/' + p.slug)
  }));
  const govs = (store.governorates || []).map((g) => ({ value: g, label: govName(g, lang) }));

  return (
    <PageShell store={store} products={products} lang={lang}>
      <main className="page">
        <section className="block hero">
          <h1>{store.storeName}</h1>
          <p className="subtitle">{storeText(store, lang, 'footerLine', '')}</p>
        </section>
        <HomeShop items={items} countLabel={countLabel} />
        <TrustBlock store={store} lang={lang} />
        <OrderForm govs={govs} />
      </main>
    </PageShell>
  );
}

import PageShell from './components/PageShell';
import OrderForm from './components/OrderForm';
import HomeShop from './components/HomeShop';
import SafeImg from './components/SafeImg';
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
    ogImage: (products[0] && products[0].images[0]) || '/assets/img/og-default.png',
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
  const selectedHeroSlugs = Array.isArray(store.heroProductSlugs)
    ? store.heroProductSlugs.slice(0, 4)
    : [];
  const heroProducts = selectedHeroSlugs
    .map((slug) => products.find((p) => p.slug === slug))
    .filter((p) => p && p.active !== false && Array.isArray(p.images) && p.images[0]);
  const govs = (store.governorates || []).map((g) => ({ value: g, label: govName(g, lang) }));

  return (
    <PageShell store={store} products={products} lang={lang}>
      <main className="page">
        <section
          className={'home-hero' + (heroProducts.length ? ' has-products n-' + heroProducts.length : '')}
          aria-label={lang === 'en' ? 'Featured products' : 'منتجات مختارة'}
        >
          <div className="home-hero-head">
            <div className="home-hero-logo-wrap">
              <img className="home-hero-logo" src="/assets/img/logo-white.png" alt="REDLINE" />
            </div>
            <span className="home-hero-kicker">REDLINE STORE</span>
            <h1>{lang === 'en' ? (<>Style Meets{' '}<span className="hl-red">Performance</span></>) : (<>الأناقة تلتقي{' '}<span className="hl-red">بالأداء</span></>)}</h1>
            <p>{lang === 'en' ? 'Premium Quality • Modern Design • Best Prices' : 'جودة فاخرة • تصميم عصري • أفضل الأسعار'}</p>
            <a className="home-hero-cta" href="#products">
              <span>{lang === 'en' ? 'Shop Now' : 'تسوق الآن'}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </a>
          </div>

          {heroProducts.length > 0 && (
            <div className="home-hero-products">
              {heroProducts.map((product) => {
                const title = loc(product, lang).title;
                return (
                  <a
                    className="home-hero-product"
                    href={linkFor(lang, '/product/' + product.slug)}
                    key={product.slug}
                  >
                    <SafeImg src={product.images[0]} alt={title} loading="lazy" />
                    <span className="hp-info">
                      <b>{title}</b>
                      <i>{money(product.price, lang)}</i>
                    </span>
                  </a>
                );
              })}
            </div>
          )}
        </section>
        <HomeShop items={items} countLabel={countLabel} />
        <TrustBlock store={store} lang={lang} />
        <OrderForm govs={govs} />
      </main>
    </PageShell>
  );
}

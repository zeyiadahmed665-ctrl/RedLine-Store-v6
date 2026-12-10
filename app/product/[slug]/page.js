import Link from 'next/link';
import { notFound } from 'next/navigation';
import PageShell from '../../components/PageShell';
import OrderForm from '../../components/OrderForm';
import Gallery from '../../components/Gallery';
import SafeImg from '../../components/SafeImg';
import { TrustBlock, SizePriceBlock } from '../../components/Server';
import { CopyLinkButton, OffersBlock, ColorsBlock, SizesBlock, QuantityBlock, AddButton, SizeModal } from '../../components/ProductControls';
import { getLang, getUrls, getStore, getProductBySlug, makeT, govName } from '../../lib/server';
import { loc, money, num, currencyOf, shippingText, sizeNote, linkFor } from '../../lib/text';
import { buildMetadata } from '../../lib/meta';

export const dynamic = 'force-dynamic';

const safeSlug = (s) => { try { return decodeURIComponent(s); } catch (e) { return String(s || ''); } };

function textsOf(p, lang, t) {
  const l = loc(p, lang);
  const description = l.description || (lang === 'en'
    ? l.title + ' - free shipping to all governorates, inspect before you pay.'
    : l.title + ' - شحن مجاني لكل المحافظات ومعاينة قبل الدفع.');
  const ogDescription = (lang === 'en'
    ? [
      money(p.price, lang),
      p.offers.length > 1 ? (t('product.qty2') + ' ' + money(p.offers[1].price, lang)) : '',
      l.subtitle,
      'Free shipping and inspection before payment'
    ]
    : [
      money(p.price, lang),
      p.offers.length > 1 ? ('قطعتين ' + money(p.offers[1].price, lang)) : '',
      l.subtitle,
      'شحن مجاني ومعاينة قبل الدفع'
    ]).filter(Boolean).join(' · ').slice(0, 180);
  return { l, description, ogDescription };
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const lang = await getLang();
  const [store, { product: p }, urls] = await Promise.all([getStore(), getProductBySlug(safeSlug(slug)), getUrls(lang)]);
  if (!p) return { title: makeT(lang)('nf.title') + ' | ' + store.storeName, robots: { index: false } };
  const t = makeT(lang);
  const { l, description, ogDescription } = textsOf(p, lang, t);
  const meta = buildMetadata({
    lang, urls, store,
    title: { absolute: l.title + ' | ' + store.storeName },
    description: ogDescription,
    metaDescription: description,
    ogImage: p.images[0],
    ogType: 'product',
    path: '/product/' + p.slug
  });
  return meta;
}

export default async function ProductPage({ params }) {
  const { slug } = await params;
  const lang = await getLang();
  const [store, { product: p, products }, urls] = await Promise.all([getStore(), getProductBySlug(safeSlug(slug)), getUrls(lang)]);
  if (!p) notFound();

  const t = makeT(lang);
  const m = (n) => money(n, lang);
  const { l, description } = textsOf(p, lang, t);
  const others = products.filter((x) => x.slug !== p.slug);
  const govs = (store.governorates || []).map((g) => ({ value: g, label: govName(g, lang) }));
  const chart = Array.isArray(p.sizeChart) ? p.sizeChart : [];

  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: l.title,
    description,
    image: p.images.map(urls.abs),
    brand: { '@type': 'Brand', name: store.storeName },
    offers: {
      '@type': 'Offer',
      price: String(p.price),
      priceCurrency: 'EGP',
      availability: 'https://schema.org/InStock',
      url: urls.selfUrl('/product/' + p.slug)
    }
  };

  return (
    <PageShell store={store} products={products} lang={lang}>
      <meta property="og:type" content="product" />
      <meta property="product:price:amount" content={String(p.price)} />
      <meta property="product:price:currency" content="EGP" />
      <meta property="product:availability" content="in stock" />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonld).replace(/</g, '\\u003c') }} />
      <main className="page">
        <div className="product-layout">
          <div className="gallery-col">
            <Gallery images={p.images} title={l.title} badge={p.badge} />
          </div>
          <div className="product-detail">
            <section className="block product-head">
              <h1>{l.title}</h1>
              <p className="subtitle">{l.subtitle}</p>
              <div className="price-row">
                <span className="price">{num(p.price)}</span>
                <span className="currency">{currencyOf(lang)}</span>
                <span className="ship-pill">{shippingText(store, lang)}</span>
              </div>
              {l.description ? <p className="product-desc">{l.description}</p> : null}
              <CopyLinkButton />
            </section>
            <OffersBlock />
            <div className="opt-row">
              <ColorsBlock />
              <SizesBlock hasChart={chart.length > 0} />
            </div>
            <QuantityBlock />
            <AddButton />
            <TrustBlock store={store} lang={lang} />
            <OrderForm govs={govs} />
            {others.length ? (
              <section className="block">
                <div className="block-head"><h2>{t('product.related')}</h2><Link className="link-btn" href={linkFor(lang, '/')}>{t('product.all')}</Link></div>
                <div className="mini-grid">
                  {others.slice(0, 6).map((o) => {
                    const ol = loc(o, lang);
                    return (
                      <Link className="mini-card" key={o.slug} href={linkFor(lang, '/product/' + o.slug)}>
                        <SafeImg src={o.images[0]} alt={ol.title} loading="lazy" />
                        <span className="mini-card-title">{ol.title}</span>
                        <span className="mini-card-price">{m(o.price)}</span>
                      </Link>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </div>
        </div>
        <SizePriceBlock product={p} store={store} lang={lang} t={t} money={m} />
      </main>
      <SizeModal chart={chart} note={sizeNote(store, lang, p.sizeNote)} />
    </PageShell>
  );
}

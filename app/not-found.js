import Link from 'next/link';
import PageShell from './components/PageShell';
import { TrustBlock } from './components/Server';
import { getLang, getStore, getProducts, makeT } from './lib/server';
import { linkFor } from './lib/text';

export default async function NotFound() {
  const lang = await getLang();
  const [store, products] = await Promise.all([getStore(), getProducts()]);
  const t = makeT(lang);
  return (
    <PageShell store={store} products={products} lang={lang}>
      <title>{t('nf.title') + ' | ' + store.storeName}</title>
      <main className="page">
        <section className="block hero" style={{ textAlign: 'center', padding: '48px 18px' }}>
          <h1>{t('nf.title')}</h1>
          <p className="subtitle">{t('nf.sub')}</p>
          <p style={{ marginTop: 22 }}><Link className="btn btn-primary" href={linkFor(lang, '/')} style={{ display: 'inline-flex' }}>{t('nf.cta')}</Link></p>
        </section>
        <TrustBlock store={store} lang={lang} />
      </main>
    </PageShell>
  );
}

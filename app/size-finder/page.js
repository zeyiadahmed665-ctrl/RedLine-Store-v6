import Link from 'next/link';
import { notFound } from 'next/navigation';
import PageShell from '../components/PageShell';
import SizeFinderForm from './SizeFinderForm';
import { getLang, getStore, getProductBySlug } from '../lib/server';
import { loc } from '../lib/text';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'اعرف مقاسك | Red Line', robots: { index: false } };

export default async function SizeFinderPage({ searchParams }) {
  const sp = await searchParams;
  const slug = String((sp && sp.product) || '');
  const lang = await getLang();
  const [store, { product: p, products }] = await Promise.all([getStore(), getProductBySlug(slug)]);
  if (!p) notFound();
  const l = loc(p, lang);
  const chart = Array.isArray(p.sizeChart) ? p.sizeChart : [];
  return (
    <PageShell store={store} products={products} lang={lang}>
      <main style={{ maxWidth: 480, margin: '0 auto', padding: '48px 20px', color: '#f4f4f5' }}>
        <h1 style={{ fontSize: 28, marginBottom: 8 }}>عايز تعرف مقاسك؟</h1>
        <p style={{ color: '#a1a1aa', lineHeight: 1.8 }}>
          اكتب طولك ووزنك وهنقولك مقاسك في «{l.title}» على طول،
          من جدول مقاسات البنطلون ده نفسه.
        </p>
        {chart.length ? (
          <SizeFinderForm slug={p.slug} title={l.title} chart={chart} />
        ) : (
          <p style={{ marginTop: 24 }}>جدول مقاسات المنتج ده لسه ما اتحطش. كلمنا واتساب وهنساعدك.</p>
        )}
        <p style={{ marginTop: 24 }}>
          <Link href={'/product/' + p.slug} style={{ color: '#f87171' }}>← ارجع للمنتج</Link>
        </p>
      </main>
    </PageShell>
  );
}

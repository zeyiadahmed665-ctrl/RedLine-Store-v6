/* بيبني الـ metadata بتاعة Next (عنوان، OG، hreflang...) زي shell() القديمة */
export function buildMetadata({ lang, urls, store, title, description, metaDescription, ogImage, ogType, path, noindex }) {
  const image = urls.ogImage(ogImage);
  const titleText = typeof title === 'string' ? title : (title && (title.absolute || title.default)) || '';
  const selfUrl = urls.selfUrl(path);
  const arUrl = urls.altUrl(path, 'ar');
  const enUrl = urls.altUrl(path, 'en');
  return {
    title,
    description: metaDescription || description,
    robots: noindex ? { index: false } : undefined,
    alternates: { canonical: selfUrl, languages: { ar: arUrl, en: enUrl, 'x-default': arUrl } },
    openGraph: {
      siteName: store.storeName,
      // Next مش بيقبل og:type=product — بيتكتب يدوي في صفحة المنتج
      ...(ogType && ogType !== 'product' ? { type: ogType } : {}),
      title: titleText,
      description,
      url: selfUrl,
      images: [{ url: image, alt: titleText }],
      locale: lang === 'en' ? 'en_US' : 'ar_EG',
      alternateLocale: lang === 'en' ? 'ar_EG' : 'en_US'
    },
    twitter: { card: 'summary_large_image', title: titleText, description, images: [image] }
  };
}

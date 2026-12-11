/* مكونات بتترندر على السيرفر بس (من غير تفاعل) */
import { FEATURE_ICONS, Truck, Tag, Ruler } from './Icons';
import SizeNote from './SizeNote';
import { tickerItems, featureItems, storeText, sizeNote, sortChart, currencyOf, num } from '../lib/text';

export function Ticker({ store, lang }) {
  const row = tickerItems(store, lang).map((x, i) => <span key={i}>{x}</span>);
  return (
    <div className="ticker"><div className="ticker-track">
      <div className="ticker-group">{row}</div>
      <div className="ticker-group">{row}</div>
      <div className="ticker-group" aria-hidden="true">{row}</div>
    </div></div>
  );
}

export function TrustBlock({ store, lang }) {
  return (
    <section className="block trust">
      {featureItems(store, lang).map((f, i) => {
        const Icon = FEATURE_ICONS[f.icon];
        return <div className="trust-item" key={i}><i>{Icon ? <Icon /> : null}</i><span>{f.text}</span></div>;
      })}
    </section>
  );
}

export function Footer({ store, lang, t }) {
  const wa = 'https://wa.me/' + store.whatsapp;
  return (
    <footer className="footer">
      <img className="footer-logo" src="/assets/img/logo-white.png" alt={store.storeName || 'Red Line'} width="190" height="38" loading="lazy" />
      <p className="footer-line">{storeText(store, lang, 'footerLine', '')}</p>
      <a className="footer-wa" href={wa}>{t('footer.wa', { phone: store.whatsappDisplay || store.whatsapp })}</a>
      {store.deliveryTime ? <div className="footer-blank">{t('footer.delivery', { value: store.deliveryTime })}</div> : null}
      {store.exchangePolicy ? <div className="footer-blank">{t('footer.exchange', { value: store.exchangePolicy })}</div> : null}
      <p className="footer-copy">© {new Date().getFullYear()} {store.storeName}</p>
    </footer>
  );
}

/* المقاسات والأسعار (قلب صفحة المنتج) */
export function SizePriceBlock({ product: p, store, lang, t, money }) {
  const offers = Array.isArray(p.offers) ? p.offers : [];
  const chart = sortChart(p.sizeChart);
  if (!offers.length && !chart.length) return null;
  const base = offers.length ? offers[0].price : 0;
  const note = sizeNote(store, lang, p.sizeNote);
  return (
    <section className="sp-block" id="sizePrice">
      <div className="sp-head">
        <span className="sp-kicker">RED LINE FIT</span>
        <h2>{t('sp.title')}</h2>
        <p className="sp-sub">{t('sp.sub')}</p>
      </div>
      <div className="sp-grid">
        {offers.length ? (
          <div className="sp-card sp-price-card">
            <div className="sp-card-top">
              <span className="sp-ic"><Tag /></span>
              <span className="sp-label">{t('sp.prices')}</span>
            </div>
            <ul className="sp-offers">
              {offers.map((o) => {
                const label = o.qty === 1 ? t('sp.one') : (o.qty === 2 ? t('sp.two') : t('sp.many', { n: o.qty }));
                const save = base * o.qty - o.price;
                return (
                  <li className="sp-offer" key={o.qty}>
                    <span className="sp-offer-q">{label}{save > 0 ? <b className="sp-offer-save">{t('sp.save', { amount: money(save) })}</b> : null}</span>
                    <span className="sp-offer-p">{num(o.price)}<i>{currencyOf(lang)}</i></span>
                  </li>
                );
              })}
            </ul>
            <p className="sp-foot"><Truck /><span>{t('sp.freeShip')}</span></p>
          </div>
        ) : null}
        {chart.length ? (
          <div className="sp-card sp-chart-card">
            <div className="sp-card-top">
              <span className="sp-ic"><Ruler /></span>
              <span className="sp-label">{t('sp.chart')}</span>
              <span className="sp-badge is-light">{t('sp.chartBadge')}</span>
            </div>
            <table className="sp-chart-table">
              <thead><tr><th>{t('size.header')}</th><th>{t('size.weight')}</th><th>{t('size.height')}</th></tr></thead>
              <tbody id="sizeTableBody">
                {chart.map((r, i) => (
                  <tr key={i}><td className="sp-size"><span>{r.size}</span></td><td className="num" dir="ltr">{r.weight}</td><td className="num" dir="ltr">{r.height}</td></tr>
                ))}
              </tbody>
            </table>
            <SizeNote note={note} label={t('size.noteLabel')} className="sp-note" />
          </div>
        ) : null}
      </div>
    </section>
  );
}

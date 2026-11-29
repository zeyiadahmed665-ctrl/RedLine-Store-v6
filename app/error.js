'use client';
/* صفحة خطأ عامة لو حصلت مشكلة غير متوقعة (بالعربي والإنجليزي) */
export default function Error({ reset }) {
  return (
    <main className="page">
      <section className="block hero" style={{ textAlign: 'center', padding: '48px 18px' }}>
        <h1>حصلت مشكلة مؤقتة · Something went wrong</h1>
        <p className="subtitle">جرّب تاني بعد شوية · Please try again in a moment</p>
        <p style={{ marginTop: 22 }}>
          <button className="btn btn-primary" type="button" style={{ display: 'inline-flex' }} onClick={() => reset()}>إعادة المحاولة · Retry</button>
        </p>
      </section>
    </main>
  );
}

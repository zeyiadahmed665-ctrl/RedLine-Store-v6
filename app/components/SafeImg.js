'use client';
/* صورة بتتحول لـ placeholder لو الرابط باظ */
export default function SafeImg({ src, alt = '', ...rest }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      onError={(e) => {
        e.currentTarget.onerror = null;
        e.currentTarget.src = '/assets/img/placeholder.svg';
      }}
      {...rest}
    />
  );
}

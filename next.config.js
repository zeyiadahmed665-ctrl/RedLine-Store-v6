/** @type {import('next').NextConfig} */
module.exports = {
  poweredByHeader: false,
  // mongodb بيتحمّل من node_modules على السيرفر مش جوه الباندل
  serverExternalPackages: ['mongodb'],
  async rewrites() {
    return [
      { source: '/', has: [{type:'host', value:'redline-store-admin.vercel.app'}], destination: '/rl-ops-7k2x9/react' },
      // لوحة التحكم على مسار سري (الـ gate لازم يتطابق مع ADMIN_SLUG في backend/admin.js)
      { source: '/rl-ops-7k2x9', destination: '/api/admin?gate=rl-ops-7k2x9' },
      { source: '/sitemap.xml', destination: '/api/sitemap' }
    ];
  },
  async headers() {
    return [
      { source: '/:path*', headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' }
      ]},
      {
        // الـ service worker لازم يتحدّث فورًا ويسيطر على النطاق كله
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' }
        ]
      },
      {
        source: '/:file(admin|manifest).webmanifest',
        headers: [
          { key: 'Content-Type', value: 'application/manifest+json' },
          { key: 'Cache-Control', value: 'public, max-age=3600' }
        ]
      }
    ];
  }
};

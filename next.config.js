/** @type {import('next').NextConfig} */
module.exports = {
  poweredByHeader: false,
  // mongodb و @vercel/blob بيتحمّلوا من node_modules على السيرفر مش جوه الباندل
  serverExternalPackages: ['mongodb'],
  async rewrites() {
    return [
      // لوحة التحكم على مسار سري (الـ gate لازم يتطابق مع ADMIN_SLUG في backend/admin.js)
      { source: '/rl-ops-7k2x9', destination: '/api/admin?gate=rl-ops-7k2x9' },
      { source: '/sitemap.xml', destination: '/api/sitemap' },
      // صور لوحة التحكم في وضع التجربة المحلي (من غير Vercel Blob)
      { source: '/uploads/:name', destination: '/api/uploads?name=:name' }
    ];
  }
};

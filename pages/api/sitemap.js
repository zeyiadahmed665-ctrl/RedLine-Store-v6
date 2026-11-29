/* مدخل Next رفيع — كل المنطق في backend/sitemap.js */
import handler from '../../backend/sitemap';

// الـ handler بيقرا الـ body بنفسه
export const config = { api: { bodyParser: false } };

export default handler;

/* مدخل Next رفيع — كل المنطق في backend/admin.js */
import handler from '../../backend/admin';

// الـ handler بيقرا الـ body بنفسه
export const config = { api: { bodyParser: false } };

export default handler;

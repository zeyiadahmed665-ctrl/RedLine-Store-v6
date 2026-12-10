/* مدخل Next رفيع — كل المنطق في backend/img.js */
import handler from '../../backend/img';

// الـ handler بيقرا الـ body بنفسه
export const config = { api: { bodyParser: false } };

export default handler;

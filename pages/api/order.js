/* مدخل Next رفيع — كل المنطق في backend/order.js */
import handler from '../../backend/order';

// الـ handler بيقرا الـ body بنفسه
export const config = { api: { bodyParser: false } };

export default handler;

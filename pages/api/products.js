/* مدخل Next رفيع — كل المنطق في backend/products.js */
import handler from '../../backend/products';

// الـ handler بيقرا الـ body بنفسه
export const config = { api: { bodyParser: false } };

export default handler;

/* صور لوحة التحكم في وضع التجربة المحلي فقط (لما مفيش BLOB_READ_WRITE_TOKEN) */
import fs from 'node:fs';
import path from 'node:path';

const TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

export default function handler(req, res) {
  const name = path.basename(String((req.query && req.query.name) || ''));
  const type = TYPES[path.extname(name).toLowerCase()];
  const file = path.resolve(process.cwd(), 'data', 'uploads', name);
  if (!name || !type || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.statusCode = 404;
    return res.end('not found');
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
}

'use strict';
/* اعرف مقاسك: ترشيح مقاس من جدول المنتج نفسه (وزن + طول).
   الجدول صفوف {size, weight:'60 - 67', height:'155 - 160'}
   أو أرقام {weightMin,weightMax,heightMin,heightMax}. */
function parseRange(v) {
  if (v && typeof v === 'object') {
    const a = Number(v.min), b = Number(v.max);
    return isFinite(a) && isFinite(b) ? [Math.min(a, b), Math.max(a, b)] : null;
  }
  const nums = String(v == null ? '' : v).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .match(/\d+(?:\.\d+)?/g);
  if (!nums || !nums.length) return null;
  const a = Number(nums[0]), b = Number(nums[nums.length - 1]);
  return [Math.min(a, b), Math.max(a, b)];
}
function normalizeChart(raw, sizes) {
  const allowed = Array.isArray(sizes) && sizes.length ? new Set(sizes.map(String)) : null;
  const out = [];
  for (const r of (Array.isArray(raw) ? raw : [])) {
    if (!r || typeof r !== 'object') continue;
    const size = /^\d+$/.test(String(r.size).trim()) ? Number(r.size) : String(r.size || '').trim().toUpperCase();
    if (size === '' || (allowed && !allowed.has(String(size)))) continue;
    const w = parseRange(r.weight !== undefined ? r.weight : { min: r.weightMin, max: r.weightMax });
    const h = parseRange(r.height !== undefined ? r.height : { min: r.heightMin, max: r.heightMax });
    if (!w) continue;
    if (out.some((x) => String(x.size) === String(size))) continue;
    out.push({ size, weight: w[0] + ' - ' + w[1], height: h ? h[0] + ' - ' + h[1] : '' });
    if (out.length >= 40) break;
  }
  return out.sort((a, b) => (Number(a.size) || 0) - (Number(b.size) || 0));
}
function dist(v, range) { return v < range[0] ? range[0] - v : v > range[1] ? v - range[1] : 0; }
function recommendSize(chart, heightCm, weightKg) {
  const rows = normalizeChart(chart);
  const h = Number(heightCm), w = Number(weightKg);
  if (!rows.length || !(h >= 120 && h <= 220) || !(w >= 35 && w <= 200)) return null;
  let best = null;
  for (const r of rows) {
    const wr = parseRange(r.weight), hr = parseRange(r.height);
    /* الوزن هو الأساس لمقاس البنطلون، والطول بيظبط بين مقاسين */
    const score = dist(w, wr) * 2 + (hr ? dist(h, hr) * 0.35 : 0);
    if (!best || score < best.score) best = { size: r.size, score, row: r };
  }
  return best ? { size: best.size, row: best.row } : null;
}
module.exports = { parseRange, normalizeChart, recommendSize };

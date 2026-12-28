// The sales sheet as CSV (opens in Excel and Google Sheets): /api/sheet?key=SHEET_KEY
import { loadShop } from '../lib/shop.js';
import { PHONE_ID } from '../lib/wa.js';

const cell = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

export default async function handler(req, res) {
  const key = new URL(req.url, 'http://x').searchParams.get('key');
  if (!process.env.SHEET_KEY || key !== process.env.SHEET_KEY) { res.statusCode = 403; return res.end('Not allowed'); }
  const shop = await loadShop(PHONE_ID());
  const rows = [['Date', 'Time', 'Customer', 'Phone', 'Items', 'Amount (UGX)', 'Transaction ID', 'Note']];
  for (const s of shop.sales) { const d = new Date(s.at + 3 * 3600e3).toISOString(); rows.push([d.slice(0, 10), d.slice(11, 16), s.customer, s.wa ? '+' + s.wa : '', s.items, s.amount, s.tid, s.note]); }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="' + ((shop.profile || {}).name || 'sales').replace(/[^\w ]/g, '') + ' sales.csv"');
  res.end('\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n'));
}

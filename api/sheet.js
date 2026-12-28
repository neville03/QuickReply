// The shop's sheets as CSV (open in Excel, or live in Google Sheets with =IMPORTDATA("link")):
//   /api/sheet?key=SHEET_KEY                 sales, with cost and profit
//   /api/sheet?key=SHEET_KEY&tab=spending    everything paid out
import { loadShop } from '../lib/shop.js';
import { PHONE_ID } from '../lib/wa.js';

const cell = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const kla = ms => new Date(ms + 3 * 3600e3).toISOString();

export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams, key = q.get('key');
  if (!process.env.SHEET_KEY || key !== process.env.SHEET_KEY) { res.statusCode = 403; return res.end('Not allowed'); }
  const shop = await loadShop(PHONE_ID()), tab = q.get('tab') === 'spending' ? 'spending' : 'sales';
  let rows;
  if (tab === 'spending') {
    rows = [['Date', 'Time', 'For month', 'Type', 'Category', 'What', 'Product', 'Quantity', 'Amount (UGX)']];
    for (const x of shop.spend || []) { const d = kla(x.at); rows.push([d.slice(0, 10), d.slice(11, 16), x.month, x.type === 'stock' ? 'Stock' : 'Running cost', x.category, x.what, x.product || '', x.qty || '', x.amount]); }
  } else {
    rows = [['Date', 'Time', 'Customer', 'Phone', 'Items', 'Amount (UGX)', 'Cost (UGX)', 'Profit (UGX)', 'Transaction ID', 'Note']];
    for (const s of shop.sales) { const d = kla(s.at); rows.push([d.slice(0, 10), d.slice(11, 16), s.customer, s.wa ? '+' + s.wa : '', s.items, s.amount, s.cost == null ? '' : s.cost, s.cost == null ? '' : s.amount - s.cost, s.tid, s.note]); }
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="' + ((shop.profile || {}).name || 'shop').replace(/[^\w ]/g, '') + ' ' + tab + '.csv"');
  res.end('\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n'));
}

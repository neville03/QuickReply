// A quotation, invoice or receipt as a PDF: /api/doc?ref=QT-0014&t=<token>  (the token is in the link WhatsApp sends)
// ref=SAMPLE shows the letterhead waiting for the owner's OK.
import { loadShop } from '../lib/shop.js';
import { PHONE_ID } from '../lib/wa.js';
import { DEPS } from '../lib/deps.js';
import { tokenOk, renderPdf, loadLogo, docName } from '../lib/docs.js';
import { get } from '../lib/db.js';

export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams, ref = String(q.get('ref') || ''), pid = PHONE_ID();
  if (!/^(QT|INV|RCPT)-\d{4}$|^SAMPLE$/.test(ref) || !tokenOk(pid, ref, q.get('t'))) { res.statusCode = 404; return res.end('Not found'); }
  const shop = await loadShop(pid);
  let doc, logo, view = shop;
  if (ref === 'SAMPLE') {
    view = Object.assign({}, shop, { brand: shop.brandPending || shop.brand });
    const p = (shop.profile && shop.profile.products) || [];
    doc = { ref: 'QT-0000', kind: 'quote', at: DEPS.now(), until: DEPS.now() + 14 * 864e5, client: { name: 'Sample client', address: 'Kampala' }, items: (p.length ? p.slice(0, 3) : [{ name: 'Sample item', price: 10000 }]).map((x, i) => ({ name: x.name, qty: i + 1, price: Number(x.price) || 10000 })), delivery: null, note: 'This is a sample.' };
    logo = (await get('logo-pending:' + pid)) || await loadLogo(pid);
  } else {
    doc = (shop.docs || []).find(d => d.ref === ref);
    if (!doc) { res.statusCode = 404; return res.end('Not found'); }
    logo = await loadLogo(pid);
  }
  const pdf = await renderPdf(view, doc, logo);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="' + (ref === 'SAMPLE' ? 'Sample.pdf' : docName(doc)) + '"');
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(pdf);
}

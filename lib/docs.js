// Branded documents from WhatsApp: quotations, invoices and receipts as PDFs.
//   shop.brand:  { color, address, phone, email, tin, bank, terms, hasLogo }   (the logo itself is stored under logo:<pid>)
//   shop.docs:   [{ ref: 'QT-0014', kind: 'quote' | 'invoice' | 'receipt', n, at, client: { name, address, phone }, items: [{ name, qty, price }],
//                   delivery: { area, fee }, until, from, paid }]
// A PDF is made when it is asked for (/api/doc?ref=QT-0014&t=<token>), from what is stored: nothing to keep in sync.
import crypto from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { ask } from './ai.js';
import { get, put } from './db.js';
import { DEPS, clip, ugx, dayOf } from './deps.js';
import { findProduct } from './books.js';

const KINDS = { quote: ['QT', 'QUOTATION'], invoice: ['INV', 'INVOICE'], receipt: ['RCPT', 'RECEIPT'] };
const pad = n => String(n).padStart(4, '0');
export const refOf = (kind, n) => KINDS[kind][0] + '-' + pad(n);
const day = ms => new Date(ms + 3 * 3600e3).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const docTotal = d => (d.items || []).reduce((a, i) => a + (Number(i.qty) || 0) * (Number(i.price) || 0), 0) + (Number((d.delivery || {}).fee) || 0);

// The link the PDF is fetched from: the token stops anyone guessing other documents
const secret = () => process.env.DOC_KEY || process.env.SHEET_KEY || process.env.WASENDER_WEBHOOK_SECRET || process.env.WHATSAPP_APP_SECRET || '';
export const docToken = (pid, ref) => crypto.createHmac('sha256', secret()).update(pid + ':' + ref).digest('hex').slice(0, 20);
export const docUrl = (pid, ref) => (process.env.PUBLIC_URL || '') + '/api/doc?ref=' + ref + '&t=' + docToken(pid, ref) + '&f=' + ref + '.pdf';
export const tokenOk = (pid, ref, t) => { const w = docToken(pid, ref); return !!secret() && typeof t === 'string' && t.length === w.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(w)); };

export const saveLogo = (pid, f) => put('logo:' + pid, { mime: f.mime, data: f.data });
export const loadLogo = async pid => (await get('logo:' + pid)) || null;

// ---- the owner's words -> a brand, or a document ----
const BRAND = `You set up the letterhead of a small Ugandan business from what the OWNER sends (a photo of their logo, text, or a voice note).
Merge it into the current brand (keep what is not changed). Never invent details.
"color" is the brand's main colour as a hex code: take it from the logo if there is one, or from what the owner says ("green" -> a clear green like #1A8A4A). It must be dark enough for white text on it.
JSON: {"brand": {"color": "#RRGGBB or null", "address": "", "phone": "", "email": "", "tin": "", "bank": "bank, account name, account number", "terms": "short terms for documents, if the owner gives any"}, "is_logo": true if the attached image is the business's logo}`;

const DOC = `You make quotations, invoices and receipts for a small Ugandan business, from what the OWNER asks (text or a voice note).
Use the shop's product names and prices. If the owner gives a price, use theirs. If a product is not in the list and no price is given, set price to null.
Delivery: if they mention delivery to an area, find the fee in the shop's delivery details; null if it is not there.
"valid_days" for a quotation (default 14), "due_days" for an invoice (default 7).
JSON: {"kind": "quote|invoice|receipt", "client": {"name": "", "address": "", "phone": ""}, "items": [{"name": "", "qty": 1, "price": 0}], "delivery": null or {"area": "", "fee": 0}, "valid_days": 14, "due_days": 7, "note": "", "question": null or "one short question if something important is missing"}`;

export async function readBrand(shop, text, files) {
  const out = await ask('brand', { system: BRAND, input: { current: shop.brandPending || shop.brand || null, owner_says: text || '(see the attached photo)' }, files });
  const b = Object.assign({}, shop.brand || {}, shop.brandPending || {});
  for (const k of ['address', 'phone', 'email', 'tin', 'bank', 'terms']) if (out.brand && out.brand[k]) b[k] = clip(out.brand[k], 200);
  if (out.brand && /^#[0-9a-f]{6}$/i.test(String(out.brand.color || ''))) b.color = out.brand.color.toUpperCase();
  return { brand: b, logo: files.length && out.is_logo !== false && /^image\/(png|jpe?g)$/.test(files[0].mime) ? files[0] : null };
}

export async function readDoc(shop, text, files) {
  const p = shop.profile || {};
  const out = await ask('document', { system: DOC, input: { today: dayOf(DEPS.now()), owner_says: text || '(see the attached voice note)', products: (p.products || []).map(x => ({ name: x.name, price: x.price })), delivery: p.delivery || '', clients_before: [...new Set((shop.docs || []).map(d => d.client.name))].slice(-20) }, files });
  const items = (out.items || []).filter(i => i && i.name).map(i => {
    const pr = findProduct(shop, i.name);
    return { name: clip(pr ? pr.name : i.name, 90), qty: Number(i.qty) > 0 ? Number(i.qty) : 1, price: Number(i.price) > 0 ? Math.round(Number(i.price)) : pr && Number(pr.price) > 0 ? pr.price : null };
  });
  const missing = items.filter(i => i.price == null).map(i => i.name);
  const dl = out.delivery && out.delivery.area ? { area: clip(out.delivery.area, 60), fee: Number(out.delivery.fee) >= 0 && out.delivery.fee !== null ? Math.round(Number(out.delivery.fee)) : null } : null;
  return { kind: KINDS[out.kind] ? out.kind : 'quote', client: { name: clip((out.client || {}).name || '', 80), address: clip((out.client || {}).address || '', 120), phone: clip((out.client || {}).phone || '', 30) },
    items, delivery: dl, valid_days: Number(out.valid_days) > 0 ? Number(out.valid_days) : 14, due_days: Number(out.due_days) > 0 ? Number(out.due_days) : 7, note: clip(out.note || '', 200),
    question: out.question || (missing.length ? 'What price for ' + missing.join(', ') + '?' : dl && dl.fee == null ? 'What is the delivery fee to ' + dl.area + '?' : !items.length ? 'Which items should it list?' : !(out.client || {}).name ? 'Who is it for?' : null) };
}

export function addDoc(shop, kind, d, from) {
  shop.docs = shop.docs || []; shop.dn = shop.dn || {};
  const n = (shop.dn[kind] = (shop.dn[kind] || 0) + 1), now = DEPS.now();
  const doc = { ref: refOf(kind, n), kind, n, at: now, client: d.client, items: d.items, delivery: d.delivery || null, note: d.note || '', from: from || null,
    until: kind === 'quote' ? now + (d.valid_days || 14) * 864e5 : kind === 'invoice' ? now + (d.due_days || 7) * 864e5 : null, paid: d.paid || null };
  shop.docs.push(doc);
  if (shop.docs.length > 500) shop.docs = shop.docs.slice(-500);
  return doc;
}
export const findDoc = (shop, kind, n) => (shop.docs || []).find(d => d.kind === kind && d.n === n) || null;

// ---- the PDF ----
const hex = h => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); const v = m ? parseInt(m[1], 16) : 0x0B5D63; return rgb((v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255); };
const light = c => 0.299 * c.red + 0.587 * c.green + 0.114 * c.blue > 0.62;
// The built-in PDF fonts cannot show emoji or some symbols: keep to what they can
const safe = s => String(s == null ? '' : s).replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, '...').replace(/[^\x20-\x7E\xA0-\xFF]/g, '').trim();
const money = n => Math.round(Number(n) || 0).toLocaleString('en-US');

export async function renderPdf(shop, doc, logo) {
  const pdf = await PDFDocument.create(), page = pdf.addPage([595.28, 841.89]);
  const F = await pdf.embedFont(StandardFonts.Helvetica), B = await pdf.embedFont(StandardFonts.HelveticaBold);
  const brand = shop.brand || {}, prof = shop.profile || {}, C = hex(brand.color), onC = light(C) ? rgb(0.1, 0.1, 0.1) : rgb(1, 1, 1);
  const ink = rgb(0.11, 0.12, 0.14), grey = rgb(0.38, 0.41, 0.45), line = rgb(0.88, 0.9, 0.91), zebra = rgb(0.965, 0.972, 0.975);
  const W = 595.28, L = 50, R = W - 50;
  const txt = (s, x, y, o = {}) => { s = safe(s); const f = o.bold ? B : F, size = o.size || 10; let w = f.widthOfTextAtSize(s, size); while (o.max && w > o.max && s.length > 1) { s = s.slice(0, -2) + '.'; w = f.widthOfTextAtSize(s, size); } page.drawText(s, { x: o.right ? x - w : x, y, size, font: f, color: o.color || ink }); return w; };
  const wrap = (s, size, max, f = F) => { const out = []; let cur = ''; for (const w of safe(s).split(/\s+/)) { const t = cur ? cur + ' ' + w : w; if (f.widthOfTextAtSize(t, size) > max && cur) { out.push(cur); cur = w; } else cur = t; } if (cur) out.push(cur); return out; };

  // header: logo, name, address
  let y = 790, nameX = L;
  if (logo) {
    try {
      const img = /png/.test(logo.mime) ? await pdf.embedPng(Buffer.from(logo.data, 'base64')) : await pdf.embedJpg(Buffer.from(logo.data, 'base64'));
      const s = Math.min(64 / img.width, 64 / img.height); page.drawImage(img, { x: L, y: y - 64 * 0.5 - img.height * s / 2 + 6, width: img.width * s, height: img.height * s }); nameX = L + img.width * s + 12;
    } catch (x) { console.error('logo could not be used', x.message); }
  }
  txt(prof.name || 'Your business', nameX, y - 12, { bold: true, size: 18, color: C, max: 250 });
  if (prof.about) wrap(prof.about, 8.5, 240).slice(0, 2).forEach((l, i) => txt(l, nameX, y - 26 - i * 11, { size: 8.5, color: grey }));
  const addr = [brand.address || prof.location, brand.phone || (prof.momo && prof.momo[0] && 'Tel ' + prof.momo[0].number), brand.email, brand.tin && 'TIN ' + brand.tin].filter(Boolean);
  let ay = y - 4; for (const a of addr) for (const l of wrap(a, 9, 200)) { txt(l, R, ay, { size: 9, color: grey, right: true }); ay -= 12; }
  y = Math.min(y - 60, ay - 6);
  page.drawRectangle({ x: L, y, width: R - L, height: 2.5, color: C });

  // title and details
  y -= 38; txt(KINDS[doc.kind][1], L, y, { bold: true, size: 22, color: C });
  if (doc.kind === 'receipt' || (doc.kind === 'invoice' && doc.paid)) { const w = B.widthOfTextAtSize('PAID', 14) + 20; page.drawRectangle({ x: R - w, y: y - 4, width: w, height: 24, borderColor: rgb(0.1, 0.55, 0.3), borderWidth: 2, color: rgb(0.92, 0.97, 0.93) }); txt('PAID', R - w + 10, y + 3, { bold: true, size: 14, color: rgb(0.1, 0.55, 0.3) }); }
  y -= 30;
  const cols = [[doc.kind === 'receipt' ? 'RECEIVED FROM' : 'FOR', [doc.client.name, doc.client.address, doc.client.phone].filter(Boolean)],
    [doc.kind === 'quote' ? 'QUOTATION NO.' : doc.kind === 'invoice' ? 'INVOICE NO.' : 'RECEIPT NO.', [doc.ref].concat(doc.from ? ['Ref ' + doc.from] : [])],
    ['DATE', [day(doc.at)]]].concat(doc.until ? [[doc.kind === 'quote' ? 'VALID UNTIL' : 'DUE BY', [day(doc.until)]]] : []);
  const cx = [L, L + 200, L + 320, L + 410];
  let low = y;
  cols.forEach(([h, ls], i) => { txt(h, cx[i], y, { bold: true, size: 7.5, color: grey }); let yy = y - 13; for (const l of ls) for (const w of wrap(l, 10, i === 0 ? 190 : 110)) { txt(w, cx[i], yy, { size: 10 }); yy -= 13; } low = Math.min(low, yy); });
  y = low - 14;

  // the table
  const rows = doc.items.map(i => [i.name, i.qty, i.price, i.qty * i.price]).concat(doc.delivery && doc.delivery.fee ? [['Delivery to ' + doc.delivery.area, 1, doc.delivery.fee, doc.delivery.fee]] : []);
  const X = { item: L + 10, qty: L + 300, unit: L + 395, amt: R - 10 };
  page.drawRectangle({ x: L, y: y - 8, width: R - L, height: 24, color: C });
  txt('Item', X.item, y, { bold: true, size: 9, color: onC }); txt('Qty', X.qty, y, { bold: true, size: 9, color: onC, right: true }); txt('Unit price', X.unit, y, { bold: true, size: 9, color: onC, right: true }); txt('Amount', X.amt, y, { bold: true, size: 9, color: onC, right: true });
  y -= 8;
  rows.forEach((r, k) => {
    const ls = wrap(r[0], 10, 270), h = 12 * ls.length + 12;
    if (k % 2) page.drawRectangle({ x: L, y: y - h, width: R - L, height: h, color: zebra });
    ls.forEach((l, j) => txt(l, X.item, y - 15 - j * 12, { size: 10 }));
    txt(String(r[1]), X.qty, y - 15, { size: 10, right: true }); txt(money(r[2]), X.unit, y - 15, { size: 10, right: true }); txt(money(r[3]), X.amt, y - 15, { size: 10, right: true });
    y -= h; page.drawLine({ start: { x: L, y }, end: { x: R, y }, thickness: 0.6, color: line });
  });

  // totals
  const total = docTotal(doc);
  y -= 22; txt('Subtotal', L + 330, y, { size: 10, color: grey }); txt(money(total), X.amt, y, { size: 10, right: true });
  y -= 12; page.drawRectangle({ x: L + 320, y: y - 18, width: R - L - 320, height: 26, color: C });
  txt(doc.kind === 'receipt' ? 'Amount paid (UGX)' : 'Total (UGX)', L + 330, y - 9, { bold: true, size: 11, color: onC }); txt(money(doc.kind === 'receipt' && doc.paid ? doc.paid.amount : total), X.amt, y - 9, { bold: true, size: 11, color: onC, right: true });
  y -= 50;

  // how to pay, terms
  const pay = doc.kind === 'receipt' ? ['Paid ' + (doc.paid && doc.paid.how ? 'by ' + doc.paid.how : '') + (doc.paid && doc.paid.at ? ' on ' + day(doc.paid.at) : ''), doc.paid && doc.paid.tid ? 'Transaction ID ' + doc.paid.tid : ''].filter(Boolean)
    : (prof.momo || []).map(m => [m.network, 'MoMo', m.number, m.name ? '(' + m.name + ')' : ''].filter(Boolean).join(' ')).concat(brand.bank ? [brand.bank] : []);
  const terms = [brand.terms || '', 'Prices in UGX.', doc.note || ''].filter(Boolean);
  txt(doc.kind === 'receipt' ? 'Payment' : 'How to pay', L, y, { bold: true, size: 9.5 }); txt(doc.kind === 'receipt' ? 'Thank you for your business' : 'Terms', L + 270, y, { bold: true, size: 9.5 });
  let py = y - 14; for (const p of pay) for (const l of wrap(p, 9, 240)) { txt(l, L, py, { size: 9, color: grey }); py -= 12; }
  let ty = y - 14; if (doc.kind !== 'receipt') for (const t of terms) for (const l of wrap(t, 9, 225)) { txt(l, L + 270, ty, { size: 9, color: grey }); ty -= 12; }
  y = Math.min(py, ty) - 40;
  page.drawLine({ start: { x: L, y }, end: { x: L + 170, y }, thickness: 0.8, color: grey }); txt('For ' + (prof.name || ''), L, y - 12, { size: 9, color: grey });
  page.drawRectangle({ x: 0, y: 0, width: W, height: 8, color: C });
  txt('Made with QuickReply', R, 16, { size: 7, color: rgb(0.7, 0.72, 0.74), right: true });
  pdf.setTitle(KINDS[doc.kind][1].charAt(0) + KINDS[doc.kind][1].slice(1).toLowerCase() + ' ' + doc.ref + (doc.client.name ? ' ' + safe(doc.client.name) : '')); pdf.setAuthor(safe(prof.name || ''));
  return Buffer.from(await pdf.save());
}

export const docName = d => d.ref + (d.client.name ? ' ' + safe(d.client.name).replace(/[^\w .-]/g, '') : '') + '.pdf';
export function docLine(d) {
  const label = d.kind === 'quote' ? 'Quotation' : d.kind === 'invoice' ? 'Invoice' : 'Receipt';
  return label + ' ' + d.ref + (d.client.name ? ' for ' + d.client.name : '') + ': ' + ugx(d.kind === 'receipt' && d.paid ? d.paid.amount : docTotal(d)) +
    (d.kind === 'quote' && d.until ? ', valid until ' + day(d.until) : d.kind === 'invoice' && d.until && !d.paid ? ', due ' + day(d.until) : d.paid ? ', paid' : '') + '.';
}

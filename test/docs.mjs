// Branded quotations, invoices and receipts from WhatsApp. Run: npm test
import { DEPS } from '../lib/deps.js';

Object.assign(process.env, { WHATSAPP_PHONE_ID: 'P3', WHATSAPP_TOKEN: 't', OWNER_WA: '256700000001', SHEET_KEY: 'k1', PUBLIC_URL: 'https://qr.test' });
delete process.env.WASENDER_API_KEY;
const { handle } = await import('../api/webhook.js');
const { default: docApi } = await import('../api/doc.js');

let n = 0, fails = 0; const check = (name, ok, got) => { n++; if (ok) console.log('ok  ', name); else { fails++; console.log('FAIL', name, '->', JSON.stringify(got).slice(0, 500)); } };
let NOW = Date.parse('2026-12-28T07:30:00Z'); DEPS.now = () => NOW;
DEPS.store = new Map(); DEPS.sleep = async () => { };
// a 1x1 PNG, as the "logo"
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const SENT = [], AI = [];
DEPS.fetch = async (url, o = {}) => {
  if (url.includes('/messages')) { SENT.push(JSON.parse(o.body)); return new Response('{"messages":[{"id":"x"}]}'); }
  if (/\/LOGO1$/.test(url)) return new Response(JSON.stringify({ url: 'https://lookaside.test/logo', mime_type: 'image/png' }));
  if (url === 'https://lookaside.test/logo') return new Response(Buffer.from(PNG, 'base64'));
  throw new Error('unexpected fetch ' + url);
};
const PROFILE = { name: 'CareWell Pharmacy', location: 'Ntinda, Kampala', products: [{ name: 'Panadol Extra, strip of 10', price: 3000, cost: 2600, stock: 300 }, { name: 'ORS sachets, pack of 5', price: 2500, cost: 1800, stock: 100 }], delivery: 'Ntinda 4,000; Kira 7,000', momo: [{ network: 'MTN', number: '0767082327', name: 'Akoragye Neville' }] };
DEPS.ai = (task, input, files) => {
  AI.push({ task, input, files });
  if (task === 'setup') return { profile: JSON.parse(JSON.stringify(PROFILE)), missing: [] };
  if (task === 'owner') {
    const s = input.owner_says;
    if (files.length) return { intent: 'brand' };
    if (/tin/i.test(s)) return { intent: 'brand' };
    if (/quotation|quote/i.test(s)) return { intent: 'document' };
    return { intent: 'other', answer: '?' };
  }
  if (task === 'brand') return files.length ? { brand: { color: '#1a8a4a' }, is_logo: true } : { brand: { tin: '1000123456', bank: 'Stanbic, CareWell Pharmacy Ltd, 9030012345678' } };
  if (task === 'document') {
    if (/thermometer/i.test(input.owner_says)) return { kind: 'quote', client: { name: 'Kampala Family Clinic' }, items: [{ name: 'Digital thermometer', qty: 5, price: null }] };
    return { kind: 'quote', client: { name: 'Kampala Family Clinic', address: 'Kira' }, items: [{ name: 'Panadol Extra', qty: 50, price: null }, { name: 'ORS sachets, pack of 5', qty: 20, price: null }], delivery: { area: 'Kira', fee: 7000 }, valid_days: 14 };
  }
  throw new Error('no mock for ' + task);
};
let id = 0;
const msg = (from, text, extra = {}) => Object.assign({ id: 'd' + (++id), from, name: '', type: 'text', text, pid: 'P3', at: NOW }, extra);
const OWNER = '256700000001';
const texts = () => SENT.filter(s => s.to === OWNER && s.type === 'text').map(s => s.text.body), last = () => texts().slice(-1)[0] || '';
const docs = () => SENT.filter(s => s.to === OWNER && s.type === 'document').map(s => s.document), lastDoc = () => docs().slice(-1)[0];
const shop = () => DEPS.store.get('shop:P3');
const pdfAt = async link => { const u = new URL(link); const r = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } }; await docApi({ url: u.pathname + u.search }, r); return r; };

await handle([msg(OWNER, 'CareWell Pharmacy ...')]); await handle([msg(OWNER, 'OK')]);

// 1. the brand: a photo of the logo, then details, then OK
await handle([msg(OWNER, 'This is our logo, use green', { type: 'image', mediaId: 'LOGO1', mime: 'image/png' })]);
check('a logo photo starts the letterhead, and a sample PDF comes back', /Logo ✓/.test(last()) && /#1A8A4A/.test(last()) && /Reply \*OK\*/.test(last()) && /SAMPLE/.test(lastDoc().link) && DEPS.store.get('logo-pending:P3'), { t: last(), d: lastDoc() });
const sample = await pdfAt(lastDoc().link);
check('the sample link gives a real PDF', sample.statusCode === 200 && sample.headers['Content-Type'] === 'application/pdf' && sample.body.slice(0, 5).toString() === '%PDF-', sample.statusCode);
await handle([msg(OWNER, 'Our TIN is 1000123456, bank Stanbic, CareWell Pharmacy Ltd, 9030012345678')]);
check('more details are added to the same letterhead, keeping the logo and colour', /TIN 1000123456/.test(last()) && /#1A8A4A/.test(last()) && /Logo ✓/.test(last()), last());
await handle([msg(OWNER, 'OK')]);
check('OK saves the brand and the logo', shop().brand && shop().brand.tin === '1000123456' && shop().brand.hasLogo && DEPS.store.get('logo:P3') && !DEPS.store.get('logo-pending:P3') && /Saved ✅/.test(last()), shop().brand);

// 2. a quotation: prices from the price list, delivery fee, PDF to the owner
await handle([msg(OWNER, 'Make a quotation for Kampala Family Clinic, 50 Panadol Extra and 20 ORS, delivery to Kira')]);
const q = shop().docs.slice(-1)[0];
check('the quotation uses the shop\'s names and prices, and adds delivery', q.ref === 'QT-0001' && q.items[0].name === 'Panadol Extra, strip of 10' && q.items[0].price === 3000 && q.items[1].price === 2500 && q.delivery.fee === 7000, q);
check('the PDF is sent with its name and total, then what to do next', /QT-0001 Kampala Family Clinic\.pdf/.test(lastDoc().filename) && /UGX 207,000/.test(lastDoc().caption) && /invoice 1/.test(last()), { d: lastDoc(), t: last() });
const qp = await pdfAt(lastDoc().link);
check('the quotation link gives a PDF', qp.statusCode === 200 && qp.body.slice(0, 5).toString() === '%PDF-' && qp.body.length > 1500, qp.statusCode);
const bad = await pdfAt(lastDoc().link.replace(/t=[0-9a-f]+/, 't=0000000000aaaaaaaaaa'));
check('a wrong token gets nothing', bad.statusCode === 404);

// 3. a price it doesn't know: it asks instead of guessing
const before = shop().docs.length;
await handle([msg(OWNER, 'Quote Kampala Family Clinic 5 thermometers')]);
check('an item with no price: it asks, and makes nothing', shop().docs.length === before && /What price for Digital thermometer\?/.test(last()), last());

// 4. quotation -> invoice -> receipt, and the sale is recorded with its cost
await handle([msg(OWNER, 'invoice 1')]);
const inv = shop().docs.slice(-1)[0];
check('"invoice 1" turns the quotation into an invoice due in 7 days', inv.ref === 'INV-0001' && inv.from === 'QT-0001' && inv.until - inv.at === 7 * 864e5 && /INV-0001/.test(lastDoc().filename) && /receipt 1/.test(last()), inv);
await handle([msg(OWNER, 'receipt 1')]);
const rc = shop().docs.slice(-1)[0], sale = shop().sales.slice(-1)[0];
check('"receipt 1" makes the receipt, marks the invoice paid and records the sale with its cost', rc.ref === 'RCPT-0001' && inv.ref === shop().docs.find(d => d.ref === 'INV-0001').ref && shop().docs.find(d => d.ref === 'INV-0001').paid && sale.amount === 207000 && sale.cost === 166000 && shop().profile.products[0].stock === 250 && /RCPT-0001/.test(lastDoc().filename), { rc, sale });
await handle([msg(OWNER, 'receipt 1')]);
check('a second receipt for the same invoice is refused', /already paid/.test(last()) && shop().docs.filter(d => d.kind === 'receipt').length === 1, last());

// 5. the list, and sending one again
await handle([msg(OWNER, 'documents')]);
check('"documents" lists them, newest first', /Receipt RCPT-0001 for Kampala Family Clinic: UGX 207,000, paid/.test(last()) && /Quotation QT-0001/.test(last()), last());
const nd = docs().length; await handle([msg(OWNER, 'send QT-1')]);
check('"send QT-1" sends the quotation again', docs().length === nd + 1 && /QT-0001/.test(lastDoc().filename), lastDoc());

// 6. "expenses" now ends with the sheet link
await handle([msg(OWNER, 'expenses')]);
check('"expenses" includes the link to the spending sheet', /\/api\/sheet\?key=k1&tab=spending/.test(last()), last());

console.log('\n' + (n - fails) + ' of ' + n + ' passed'); if (fails) process.exit(1);

// The owner keeps the books from WhatsApp: expenses by voice note, buying prices, stock and profit. Run: npm test
import { DEPS } from '../lib/deps.js';

Object.assign(process.env, { WHATSAPP_PHONE_ID: 'P2', WHATSAPP_TOKEN: 't', OWNER_WA: '256700000001', SHEET_KEY: 'k1', PUBLIC_URL: 'https://qr.test' });
delete process.env.WASENDER_API_KEY;
const { handle } = await import('../api/webhook.js');
const { default: sheet } = await import('../api/sheet.js');

let n = 0, fails = 0; const check = (name, ok, got) => { n++; if (ok) console.log('ok  ', name); else { fails++; console.log('FAIL', name, '->', JSON.stringify(got).slice(0, 500)); } };
let NOW = Date.parse('2026-12-28T15:00:00Z'); DEPS.now = () => NOW;
DEPS.store = new Map(); DEPS.sleep = async () => { };
const SENT = [], AI = [];
DEPS.fetch = async (url, o = {}) => {
  if (url.includes('/messages')) { SENT.push(JSON.parse(o.body)); return new Response('{"messages":[{"id":"x"}]}'); }
  if (/\/(VN1|PAY1)$/.test(url)) return new Response(JSON.stringify({ url: 'https://lookaside.test/m', mime_type: 'audio/ogg' }));
  if (url.startsWith('https://lookaside.test')) return new Response(Buffer.from('bytes'));
  throw new Error('unexpected fetch ' + url);
};
const PROFILE = { name: 'CareWell Pharmacy', products: [{ name: 'Panadol Extra, strip of 10', price: 3000, stock: 32 }, { name: 'ORS sachets, pack of 5', price: 2500, stock: 40 }], delivery: 'Ntinda 4,000', momo: [{ network: 'MTN', number: '0767082327', name: 'Akoragye Neville' }] };
const VOICE = 'I bought new stock, Panadol Extra worth 600,000, that is 250 strips. Transport was 50,000. Electricity 40,000 and rent one million.';
const ITEMS = month => [
  { type: 'stock', category: 'stock', what: 'Panadol Extra', amount: 600000, product: 'Panadol Extra, strip of 10', qty: 250 },
  { type: 'stock', category: 'transport', what: 'Transport for the stock', amount: 50000, for_stock: true },
  { type: 'expense', category: 'utilities', what: 'Electricity (Umeme)', amount: 40000 },
  { type: 'expense', category: 'rent', what: 'Rent', amount: 1000000, month }];
DEPS.ai = (task, input, files, system) => {
  AI.push({ task, input, files, system });
  if (task === 'setup') return { profile: JSON.parse(JSON.stringify(input.current || PROFILE)), missing: [] };
  if (task === 'owner') {
    const s = input.owner_says;
    if (files.length && /voice note/.test(s)) return { intent: 'expense', heard: VOICE };
    if (/rent is for january/i.test(s) || /airtime/i.test(s)) return { intent: 'expense' };
    if (/transport this month/i.test(s)) return { intent: 'question', answer: 'BOOKS:' + JSON.stringify(input.data.books.running_costs_by_category) };
    if (/costs me/i.test(s)) return { intent: 'setup' };
    return { intent: 'other', answer: '?' };
  }
  if (task === 'expenses') {
    if (/rent is for january/i.test(input.owner_says)) return { items: ITEMS('2027-01') };
    if (/airtime/i.test(input.owner_says)) return { items: [{ type: 'expense', category: 'airtime', what: 'Airtime', amount: 10000 }] };
    return { heard: '', items: ITEMS(null), question: null };
  }
  if (task === 'customer') {
    if (files.length) return { reply: 'Thank you! The shop will confirm shortly.', stage: 'paid_claimed', payment: { tid: '55500011122', amount: 10000 } };
    return { reply: '2 strips + delivery = UGX 10,000. Pay MTN 0767082327, name: Akoragye Neville.', stage: 'waiting_pay', products: ['Panadol Extra, strip of 10'], order: { items: [{ name: 'Panadol Extra, strip of 10', qty: 2, price: 3000 }], delivery: 'Ntinda', deliveryFee: 4000, total: 10000 } };
  }
  throw new Error('no mock for ' + task);
};
let id = 0;
const msg = (from, text, extra = {}) => Object.assign({ id: 'b' + (++id), from, name: extra.name || '', type: 'text', text, pid: 'P2', at: NOW }, extra);
const OWNER = '256700000001', JOAN = '256772444444';
const to = wa => SENT.filter(s => s.to === wa).map(s => s.text.body), last = wa => to(wa).slice(-1)[0] || '';
const shop = () => DEPS.store.get('shop:P2');
const panadol = () => shop().profile.products.find(p => /Panadol/.test(p.name));

await handle([msg(OWNER, 'CareWell Pharmacy, Panadol Extra 3,000 ...')]); await handle([msg(OWNER, 'OK')]);

// 1. a voice note with four payments
await handle([msg(OWNER, '', { type: 'audio', mediaId: 'VN1', mime: 'audio/ogg' })]);
const rb = last(OWNER);
check('a voice note about spending is understood as expenses, and the audio is heard once', AI.filter(a => a.task === 'owner').slice(-1)[0].files.length === 1 && AI.slice(-1)[0].task === 'expenses' && AI.slice(-1)[0].files.length === 0 && AI.slice(-1)[0].input.owner_says === VOICE, AI.slice(-2).map(a => [a.task, a.files.length]));
check('the read-back lists the four payments and the total, and asks for OK', /600,000/.test(rb) && /50,000/.test(rb) && /40,000/.test(rb) && /1,000,000/.test(rb) && /Total paid out: UGX 1,690,000/.test(rb) && /Reply \*OK\*/.test(rb) && !shop().spend, rb);
check('stock is not a cost until sold, and transport goes into the stock\'s cost', /not a cost until sold/.test(rb) && /added to the stock's cost/.test(rb), rb);
check('it works out the buying price with transport, and the margin', /costs you \*UGX 2,600\* each \(with transport\)/.test(rb) && /make \*400\* each \(13%\)/.test(rb), rb);

// 2. a correction and OK in one message
await handle([msg(OWNER, 'Rent is for January. OK')]);
const sv = last(OWNER), sp = shop().spend;
check('"Rent is for January. OK" corrects and saves in one go', /Saved ✅ 4 payments/.test(sv) && sp.length === 4 && sp.find(x => x.category === 'rent').month === '2027-01', { sv, sp });
check('stock goes up by 250 and the buying price is saved', panadol().stock === 282 && panadol().cost === 2600, panadol());
check('December\'s running costs count electricity, not January\'s rent or the stock', /Running costs in December 2026 so far: \*UGX 40,000\*/.test(sv), sv);

// 3. a sale: its cost is known now, and stock goes down
await handle([msg(JOAN, 'Do you have Panadol Extra? 2 strips to Ntinda', { name: 'Joan' })]);
check('customers are never told the buying price', !/2,600|costs you/.test(AI.filter(a => a.task === 'customer').slice(-1)[0].system), '');
NOW += 60e3; await handle([msg(JOAN, '', { type: 'image', mediaId: 'PAY1', mime: 'image/jpeg' })]);
const pn = (last(OWNER).match(/Payment to check #(\d+)/) || [])[1];
await handle([msg(OWNER, '#' + pn + ' paid')]);
const sale = shop().sales.slice(-1)[0];
check('the sale carries its cost (2 × 2,600) and stock goes down by 2', sale.cost === 5200 && panadol().stock === 280, { sale, stock: panadol().stock });

// 4. the evening report has the money
await handle([msg(OWNER, 'report')]);
const rp = last(OWNER);
check('the report shows today\'s sales and profit, what was paid out, and the month', /Sales confirmed: \*UGX 10,000\* · profit on them: \*UGX 4,800\*/.test(rp) && /Paid out: UGX 1,690,000/.test(rp) && /Running costs: −UGX 40,000/.test(rp) && /Net profit: −UGX 35,200/.test(rp), rp);

// 5. a quick text expense, the list, removing one, a question
await handle([msg(OWNER, 'airtime 10k')]); await handle([msg(OWNER, 'ok')]);
check('a short text expense works too, and OK saves it (not the shop details)', shop().spend.length === 5 && /Saved ✅ 1 payment/.test(last(OWNER)), last(OWNER));
await handle([msg(OWNER, 'expenses')]);
const ls = last(OWNER);
check('"expenses" lists December, numbered, with totals by category', /Spending in December 2026/.test(ls) && /#5 .*Airtime: UGX 10,000/.test(ls) && /Running costs: UGX 50,000/.test(ls) && /Stock bought: UGX 650,000/.test(ls) && !/#4 .*Rent/.test(ls), ls);
await handle([msg(OWNER, 'remove 5')]);
check('"remove 5" takes it out', shop().spend.length === 4 && /Removed #5/.test(last(OWNER)), last(OWNER));
await handle([msg(OWNER, 'How much did I spend on transport this month?')]);
check('questions about spending get the books', /BOOKS:\{"utilities":40000\}/.test(last(OWNER)), last(OWNER));

// 6. "Calpol costs me 9,000" style setup keeps buying prices it did not mention
await handle([msg(OWNER, 'ORS costs me 1,800')]); await handle([msg(OWNER, 'OK')]);
check('changing shop details keeps the buying prices and stock already recorded', panadol().cost === 2600 && panadol().stock === 280, panadol());

// 7. the sheets
const get = async u => { const r = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } }; await sheet({ url: u }, r); return r.body; };
const sales = await get('/api/sheet?key=k1'), spend = await get('/api/sheet?key=k1&tab=spending');
check('the sales sheet has cost and profit columns', /Cost \(UGX\),Profit \(UGX\)/.test(sales) && /,10000,5200,4800,55500011122/.test(sales), sales);
check('the spending sheet lists what was paid out', /For month,Type,Category/.test(spend) && /2027-01,Running cost,rent,Rent,,,1000000/.test(spend) && /Stock,stock,Panadol Extra,"Panadol Extra, strip of 10",250,600000/.test(spend), spend);
check('the owner\'s "sheet" message gives both links', await handle([msg(OWNER, 'sheet')]) === undefined && /&tab=spending/.test(last(OWNER)), last(OWNER));

console.log('\n' + (n - fails) + ' of ' + n + ' passed'); if (fails) process.exit(1);

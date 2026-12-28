// A whole day at a perfume shop, with WhatsApp, the AI and the store simulated. Run: npm test
import crypto from 'node:crypto';
import { DEPS } from '../lib/deps.js';

Object.assign(process.env, { WHATSAPP_PHONE_ID: 'P1', WHATSAPP_TOKEN: 't', WHATSAPP_APP_SECRET: 'sec', WHATSAPP_VERIFY_TOKEN: 'vt', OWNER_WA: '256700000001', SHEET_KEY: 'k1', PUBLIC_URL: 'https://qr.test' });
const { default: webhook, handle } = await import('../api/webhook.js');
const { default: sheet } = await import('../api/sheet.js');
const { default: cron } = await import('../api/cron.js');

let n = 0, fails = 0; const check = (name, ok, got) => { n++; if (ok) console.log('ok  ', name); else { fails++; console.log('FAIL', name, '->', JSON.stringify(got).slice(0, 500)); } };
let NOW = Date.parse('2026-12-27T15:00:00Z'); DEPS.now = () => NOW;
DEPS.store = new Map();
const SENT = [], AI = [];
DEPS.fetch = async (url, o = {}) => {
  if (url.includes('/messages')) { SENT.push(JSON.parse(o.body)); return new Response('{"messages":[{"id":"x"}]}', { status: 200 }); }
  if (url.endsWith('/MED1')) return new Response(JSON.stringify({ url: 'https://lookaside.test/m', mime_type: 'image/jpeg' }));
  if (url.startsWith('https://lookaside.test')) return new Response(Buffer.from('jpegbytes'));
  throw new Error('unexpected fetch ' + url);
};
const PROFILE = { name: 'Amber Scents Kampala', location: 'Kampala Boulevard, shop 14', products: [{ name: 'Oud Royale 50ml', price: 95000 }, { name: 'Bleu Night gift set', price: 140000 }], delivery: 'Ntinda UGX 5,000', momo: [{ network: 'MTN', number: '0772000000', name: 'Amber Scents' }] };
DEPS.ai = (task, input, files, system) => {
  AI.push({ task, input, files, system });
  if (task === 'setup') return { profile: PROFILE, missing: [] };
  if (task === 'customer') {
    const last = input.conversation[input.conversation.length - 1];
    if (/discount|20 sets/i.test(last)) return { reply: 'Let me check with the shop about a discount for 20 sets.', stage: 'asked', products: ['Bleu Night gift set'], handoff: 'Wants 20 gift sets for a company party, asks for a discount.' };
    if (files.length) return { reply: 'Thank you Brenda! The shop will confirm your payment shortly.', stage: 'paid_claimed', payment: { tid: '81234567890', amount: 100000, time: '23:51' } };
    if (/delivery/i.test(last)) return { reply: 'Delivery to Ntinda is UGX 5,000, so UGX 100,000. Pay on MTN 0772000000.', stage: 'waiting_pay', products: ['Oud Royale 50ml'], order: { items: [{ name: 'Oud Royale 50ml', qty: 1, price: 95000 }], delivery: 'Ntinda', deliveryFee: 5000, total: 100000 } };
    return { reply: 'Yes! Oud Royale 50ml is UGX 95,000.', stage: 'priced', products: ['Oud Royale 50ml'] };
  }
  if (task === 'relay') return { text: 'Good news: for 20 sets we can do 10% off, UGX 126,000 each.' };
  if (task === 'follow') return { text: 'Hi Daniel, still thinking about the Oud Royale? I can keep one for you.' };
  if (task === 'momo') return { payments: [{ tid: '81234567890', amount: 100000, from: 'BRENDA A', time: '23:51' }, { tid: '81234611117', amount: 40000, from: '0756111222', time: '14:00' }] };
  if (task === 'owner') return /paid/i.test(input.owner_says) ? { intent: 'question', answer: 'Daniel has not paid yet.' } : { intent: 'setup' };
  throw new Error('no mock for ' + task);
};
let id = 0;
const msg = (from, text, extra = {}) => Object.assign({ id: 'w' + (++id), from, name: extra.name || '', type: 'text', text, pid: 'P1', at: NOW }, extra);
const to = wa => SENT.filter(s => s.to === wa).map(s => s.text.body);
const lastTo = wa => to(wa).slice(-1)[0] || '';
const shop = () => DEPS.store.get('shop:P1');
const OWNER = '256700000001', BRENDA = '256772111111', CORP = '256772222222', DAN = '256772333333';

// 1. the owner sets the shop up in WhatsApp
await handle([msg(OWNER, 'Amber Scents, Kampala Boulevard shop 14. Oud Royale 50ml 95k, Bleu Night set 140k. Delivery Ntinda 5k. MTN 0772000000')]);
check('setup: the owner gets back what the agent will tell customers, and is asked to say OK', /Oud Royale 50ml: UGX 95,000/.test(lastTo(OWNER)) && /Reply \*OK\*/.test(lastTo(OWNER)) && !shop().profile, lastTo(OWNER));
await handle([msg(OWNER, 'OK')]);
check('OK saves the shop', shop().profile && shop().profile.name === 'Amber Scents Kampala' && /Saved/.test(lastTo(OWNER)));

// 2. a customer asks, gets a price, agrees, pays with a screenshot
await handle([msg(BRENDA, 'Hello, do you have Oud Royale 50ml? How much?', { name: 'Brenda' })]);
check('the customer gets an answer from the shop\'s profile', /95,000/.test(lastTo(BRENDA)) && /Oud Royale 50ml: UGX 95,000/.test(AI.slice(-1)[0].system) && /NEVER say the payment is confirmed/.test(AI.slice(-1)[0].system), lastTo(BRENDA));
check('the agent is told the MoMo registered name and to give it with the number', /MTN 0772000000 · registered name: Amber Scents\n/.test(AI.slice(-1)[0].system) && /WITH the registered name/.test(AI.slice(-1)[0].system), AI.slice(-1)[0].system.slice(0, 600));
NOW += 60e3; await handle([msg(BRENDA, 'Delivery to Ntinda please')]);
NOW += 5 * 60e3; await handle([msg(BRENDA, '', { type: 'image', mediaId: 'MED1', mime: 'image/jpeg' })]);
const cb = DEPS.store.get('chat:P1:' + BRENDA);
check('the screenshot is read: a payment claim with the TID and the order, not confirmed', cb.stage === 'paid_claimed' && cb.claims[0].tid === '81234567890' && cb.claims[0].ok === false && cb.order.total === 100000 && AI.slice(-1)[0].files.length === 1, cb);
check('the agent never says the payment is confirmed', !/confirmed/i.test(lastTo(BRENDA)) || /will confirm/i.test(lastTo(BRENDA)), lastTo(BRENDA));
check('the owner is told straight away to check the payment, with the TID, the order and how to confirm', /Payment to check #1/.test(lastTo(OWNER)) && /81234567890/.test(lastTo(OWNER)) && /#1 paid/.test(lastTo(OWNER)) && shop().hand.find(h => h.n === 1).kind === 'pay', lastTo(OWNER));

// 3. a question only the owner can answer goes to the owner, and the owner's answer goes back
await handle([msg(CORP, 'Can I get a discount for 20 sets for our company party?', { name: 'Kato' })]);
check('a discount request is passed to the owner as Needs you #2', /Needs you #2/.test(lastTo(OWNER)) && /20 gift sets/.test(lastTo(OWNER)) && shop().hand.find(h => h.n === 2).open, lastTo(OWNER));
await handle([msg(OWNER, '#2 yes 10% off for 20')]);
check('"#2 answer" reaches the customer from the shop, and closes it', /10% off/.test(lastTo(CORP)) && !shop().hand.find(h => h.n === 2).open && /Sent to Kato/.test(lastTo(OWNER)), { c: lastTo(CORP), o: lastTo(OWNER) });

// 4. a lead goes quiet and gets one follow-up
await handle([msg(DAN, 'How much is Oud Royale?', { name: 'Daniel' })]);
NOW += 3 * 3600e3;
await handle([msg(OWNER, 'follow up')]);
check('the quiet lead gets one follow-up, and the owner is told', /keep one for you/.test(lastTo(DAN)) && /Followed up/.test(lastTo(OWNER)) && /Daniel/.test(lastTo(OWNER)), { d: to(DAN), o: lastTo(OWNER) });
await handle([msg(OWNER, 'follow up')]);
check('never twice', to(DAN).length === 2 && /Nobody to follow up/.test(lastTo(OWNER)), to(DAN));

// 5. the owner pastes the MoMo messages: one matches Brenda, one has no order
await handle([msg(OWNER, 'You have received UGX 100,000 from BRENDA A 0772111111. TID: 81234567890\nYou have received UGX 40,000 from 0756111222. TID: 81234611117')]);
const rc = lastTo(OWNER);
check('MoMo check: Brenda matches, the 40,000 is money with no order', /1 match/.test(rc) && /Brenda/.test(rc) && /Money with no order:\* UGX 40,000/.test(rc) && /Reply \*OK\*/.test(rc), rc);
await handle([msg(OWNER, 'ok')]);
check('OK records both sales and tells Brenda her payment is confirmed', shop().sales.length === 2 && /confirmed by the shop/.test(lastTo(BRENDA)) && DEPS.store.get('chat:P1:' + BRENDA).stage === 'paid', { s: shop().sales, b: lastTo(BRENDA) });
check('pasting the MoMo message and OK also closes the payment check', !shop().hand.find(h => h.n === 1).open);

// 6. a customer whose payment the owner already pasted is confirmed at once
DEPS.store.get('shop:P1').payments.push({ tid: '99999999', amount: 140000, at: NOW });
const ai0 = DEPS.ai; DEPS.ai = (t, i, f) => t === 'customer' ? { reply: 'Thank you!', stage: 'paid_claimed', payment: { tid: '99999999', amount: 140000 } } : ai0(t, i, f);
await handle([msg(CORP, 'Paid. TID 99999999')]);
DEPS.ai = ai0;
check('a payment already in the pasted MoMo messages is confirmed straight away', /confirmed by the shop/.test(lastTo(CORP)) && shop().sales.length === 3, lastTo(CORP));

// 7. the report and questions
await handle([msg(OWNER, 'report')]);
const rp = lastTo(OWNER);
check('the report: people, who bought, interested, most asked', /\*3 people\* messaged \(3 new, 0 returning\)/.test(rp) && /2 bought/.test(rp) && /1 interested/.test(rp) && /Oud Royale 50ml: 2 asked, 1 bought/.test(rp), rp);
await handle([msg(OWNER, 'who hasn\'t paid?')]);
check('the owner can ask about the day', lastTo(OWNER) === 'Daniel has not paid yet.' && AI.slice(-1)[0].input.data.customers.length === 3, lastTo(OWNER));

// 8. the owner tries it as a customer
await handle([msg(OWNER, '#customer')]); await handle([msg(OWNER, 'How much is Oud Royale?')]);
check('#customer: the owner is answered like a customer', /95,000/.test(lastTo(OWNER)));
await handle([msg(OWNER, '#owner')]);
check('#owner: back to the owner\'s assistant', /Welcome back/.test(lastTo(OWNER)) && !shop().asCustomer);

// 9. the same message delivered twice is answered once
const before = SENT.length; const dup = msg(DAN, 'hello again'); await handle([dup]); await handle([dup]);
check('a message Meta delivers twice is answered once', SENT.length === before + 1, SENT.length - before);

// 10. the webhook itself: verification, signatures, Meta's format
const call = async (method, url, body, headers = {}) => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } }; const req = { method, url, headers, rawBody: body }; await webhook(req, res); return res; };
let r = await call('GET', '/api/webhook?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42');
check('Meta\'s verification gets the challenge back', r.statusCode === 200 && r.body === '42');
check('a wrong verify token is refused', (await call('GET', '/api/webhook?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42')).statusCode === 403);
const body = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: 'P1' }, contacts: [{ wa_id: '256772444444', profile: { name: 'Joan' } }], messages: [{ id: 'meta1', from: '256772444444', timestamp: String(NOW / 1000), type: 'text', text: { body: 'Hi, where is your shop?' } }] } }] }] });
check('an unsigned delivery is refused', (await call('POST', '/api/webhook', body, {})).statusCode === 401);
r = await call('POST', '/api/webhook', body, { 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', 'sec').update(body).digest('hex') });
check('a signed message from Meta is answered, with the customer\'s WhatsApp name kept', r.statusCode === 200 && to('256772444444').length === 1 && DEPS.store.get('chat:P1:256772444444').name === 'Joan');

// 11. the sales sheet and the evening run
const sres = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
await sheet({ url: '/api/sheet?key=k1' }, sres);
check('the sales sheet is a CSV with every sale', sres.statusCode === 200 && /81234567890/.test(sres.body) && sres.body.split('\r\n').length === 4 && /Oud Royale 50ml/.test(sres.body), sres.body);
const bad = { headers: {}, setHeader() { }, end(b) { this.body = b; } }; await sheet({ url: '/api/sheet?key=no' }, bad);
check('the sheet needs the key', bad.statusCode === 403);
const cres = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
const nOwner = to(OWNER).length; await cron({ headers: {} }, cres);
check('the evening run sends the owner the report', cres.statusCode === 200 && to(OWNER).length === nOwner + 1 && /Your day/.test(lastTo(OWNER)), cres.body);

console.log('\n' + (n - fails) + ' of ' + n + ' passed'); if (fails) process.exit(1);

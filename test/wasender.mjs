// The same agent on a number linked through WasenderAPI. Run: npm test
import { DEPS } from '../lib/deps.js';

Object.assign(process.env, { WASENDER_API_KEY: 'wk', WASENDER_WEBHOOK_SECRET: 'wsecret', OWNER_WA: '256700000001', WHATSAPP_PHONE_ID: 'P1' });
delete process.env.WHATSAPP_PROVIDER;
const { default: webhook } = await import('../api/webhook.js');

let n = 0, fails = 0; const check = (name, ok, got) => { n++; if (ok) console.log('ok  ', name); else { fails++; console.log('FAIL', name, '->', JSON.stringify(got).slice(0, 400)); } };
DEPS.store = new Map(); const PAUSES = []; DEPS.sleep = async ms => { PAUSES.push(ms); }; let NOW = Date.parse('2026-12-28T09:00:00Z'); DEPS.now = () => NOW;
const SENT = [], CALLS = [];
DEPS.fetch = async (url, o = {}) => {
  CALLS.push({ url, o });
  if (url.endsWith('/api/send-message')) { const b = JSON.parse(o.body); if (o.headers.Authorization !== 'Bearer wk') return new Response('{}', { status: 401 }); SENT.push(b); return new Response('{"success":true,"data":{"msgId":1}}'); }
  if (url.endsWith('/api/decrypt-media')) return new Response(JSON.stringify({ success: true, publicUrl: 'https://files.test/x.jpg' }));
  if (url === 'https://files.test/x.jpg') return new Response(Buffer.from('img'), { headers: { 'content-type': 'image/jpeg' } });
  if (url.endsWith('/api/send-presence-update')) return new Response('{"success":true}');
  if (url.includes('/api/pn-from-lid/')) return new Response(JSON.stringify({ success: true, data: { pn: '256772999999@s.whatsapp.net' } }));
  throw new Error('unexpected ' + url);
};
const AI = [];
DEPS.ai = (task, input, files) => {
  AI.push({ task, files });
  if (task === 'setup') return { profile: { name: 'Amber Scents', products: [{ name: 'Oud Royale 50ml', price: 95000 }], momo: [{ network: 'MTN', number: '0772000000' }] }, missing: [] };
  if (task === 'customer') return files.length ? { reply: 'Thank you, the shop will confirm shortly.', stage: 'paid_claimed', payment: { tid: '81234567890', amount: 95000 } } : { reply: 'Oud Royale 50ml is UGX 95,000.', stage: 'priced', products: ['Oud Royale 50ml'] };
  if (task === 'follow') return { text: 'Still thinking about Oud Royale? I can keep one for you.' };
  return {};
};
let id = 0;
const ev = (msg, key = {}) => ({ event: 'messages.received', data: { messages: Object.assign({ key: Object.assign({ id: 'k' + (++id), fromMe: false }, key), pushName: key.name || 'Brenda', messageTimestamp: Math.floor(NOW / 1000), message: msg }) } });
const post = async (body, sig = 'wsecret') => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } }; await webhook({ method: 'POST', url: '/api/webhook', headers: sig ? { 'x-webhook-signature': sig } : {}, rawBody: JSON.stringify(body) }, res); return res; };
const to = n => SENT.filter(s => s.to === '+' + n).map(s => s.text);

check('a delivery without the webhook secret is refused', (await post(ev({ conversation: 'hi' }, { remoteJid: '256772111111@s.whatsapp.net' }), 'wrong')).statusCode === 401);
await post(ev({ conversation: 'Amber Scents. Oud Royale 50ml 95k. MTN 0772000000' }, { remoteJid: '256700000001@s.whatsapp.net' }));
check('the owner sets the shop up through the linked number', /Reply \*OK\*/.test(to('256700000001').slice(-1)[0] || ''), to('256700000001'));
await post(ev({ conversation: 'OK' }, { remoteJid: '256700000001@s.whatsapp.net' }));
check('OK saves it, stored under the linked number', DEPS.store.get('shop:ws') && DEPS.store.get('shop:ws').profile.name === 'Amber Scents');
await post(ev({ conversation: 'How much is Oud Royale?' }, { remoteJid: '256772111111@s.whatsapp.net' }));
check('a customer is answered through WasenderAPI', /95,000/.test(to('256772111111').slice(-1)[0] || ''), SENT.slice(-1));
await post(ev({ imageMessage: { mimetype: 'image/jpeg', caption: '' } }, { remoteJid: '256772111111@s.whatsapp.net' }));
check('a payment screenshot is decrypted and read', AI.slice(-1)[0].files.length === 1 && DEPS.store.get('chat:ws:256772111111').claims[0].tid === '81234567890', AI.slice(-1)[0]);
const pay = to('256700000001').slice(-1)[0] || '', pn = (pay.match(/Payment to check #(\d+)/) || [])[1];
check('the owner is asked to check the payment straight away', !!pn && /81234567890/.test(pay) && /95,000/.test(pay), pay);
await post(ev({ conversation: '#' + pn + ' paid' }, { remoteJid: '256700000001@s.whatsapp.net' }));
const bc = DEPS.store.get('chat:ws:256772111111'), sh = DEPS.store.get('shop:ws');
check('"#n paid": the customer is told it is confirmed, and the sale is saved', /confirmed by the shop/.test(to('256772111111').slice(-1)[0]) && bc.claims[0].ok && sh.sales.some(x => x.tid === '81234567890' && x.amount === 95000) && /Confirmed/.test(to('256700000001').slice(-1)[0]), { c: to('256772111111').slice(-1), o: to('256700000001').slice(-1) });
await post(ev({ conversation: '#' + pn + ' paid' }, { remoteJid: '256700000001@s.whatsapp.net' }));
check('confirming twice does not save it twice', DEPS.store.get('shop:ws').sales.filter(x => x.tid === '81234567890').length === 1 && /already confirmed/.test(to('256700000001').slice(-1)[0]), to('256700000001').slice(-1));
await post(ev({ conversation: 'Hello, do you deliver?' }, { remoteJid: '1234567@lid', name: 'Joan' }));
check('a chat with a hidden number (@lid) is answered on the real number', to('256772999999').length === 1);
const before = SENT.length;
await post(ev({ conversation: 'my own reply' }, { remoteJid: '256772111111@s.whatsapp.net', fromMe: true }));
await post(ev({ conversation: 'group chat' }, { remoteJid: '1203630@g.us' }));
await post({ event: 'messages.update', data: {} });
check('the shop\'s own messages, groups and other events are ignored', SENT.length === before);


// the safety rules for a QR-linked number
const typing = CALLS.filter(c => c.url.endsWith('/send-presence-update'));
const human = PAUSES.filter(ms => ms >= 2000);   // the rest are the 1.2-second gaps between any two messages
check('customers see "typing" and a 3 to 6 second pause before each reply; the owner does not', typing.length === 3 && human.length === 3 && human.every(ms => ms <= 6000) && typing.every(c => JSON.parse(c.o.body).delayMs >= 3000), { t: typing.length, PAUSES });

await post(ev({ conversation: 'STOP' }, { remoteJid: '256772999999@s.whatsapp.net' }));
check('"stop": one polite goodbye, and the chat is marked', /will not message you again/.test(to('256772999999').slice(-1)[0]) && DEPS.store.get('chat:ws:256772999999').optout);

for (const w of ['256772555551', '256772555552']) await post(ev({ conversation: 'How much is Oud Royale?' }, { remoteJid: w + '@s.whatsapp.net' }));
NOW += 3 * 3600e3;
process.env.FOLLOW_MAX_DAY = '1';
await post(ev({ conversation: 'follow up' }, { remoteJid: '256700000001@s.whatsapp.net' }));
const fol = ['256772555551', '256772555552', '256772999999'].map(w => to(w).filter(t => /keep one/.test(t)).length);
check('follow-ups: at most FOLLOW_MAX_DAY a day, and never to someone who said stop', fol[0] + fol[1] === 1 && fol[2] === 0, fol);
await post(ev({ conversation: 'follow up' }, { remoteJid: '256700000001@s.whatsapp.net' }));
check('the owner is told when the follow-up limit is reached', /follow-up limit \(1\) is reached/.test(to('256700000001').slice(-1)[0]), to('256700000001').slice(-1));

const { default: cron } = await import('../api/cron.js'); delete process.env.FOLLOW_MAX_DAY; NOW += 24 * 3600e3;
for (const w of ['256772555553']) await post(ev({ conversation: 'Price of Oud Royale?' }, { remoteJid: w + '@s.whatsapp.net' }));
NOW += 3 * 3600e3; const s0 = SENT.length;
const cres = { headers: {}, setHeader() { }, end(b) { this.body = b; } }; await cron({ headers: {} }, cres);
check('the evening run sends the report but no automatic follow-ups on WasenderAPI', SENT.length === s0 + 1 && SENT.slice(-1)[0].to === '+256700000001' && /"followed":0/.test(cres.body), SENT.slice(s0));

process.env.WS_DAILY_MAX = String(DEPS.store.get('shop:ws').sent.n);
const o0 = to('256700000001').length;
await post(ev({ conversation: 'Hello?' }, { remoteJid: '256772666661@s.whatsapp.net' }));
await post(ev({ conversation: 'Hello?' }, { remoteJid: '256772666662@s.whatsapp.net' }));
check('past the daily limit customers are not answered, and the owner is told once', to('256772666661').length === 0 && to('256772666662').length === 0 && to('256700000001').length === o0 + 1 && /limit/.test(to('256700000001').slice(-1)[0]), to('256700000001').slice(o0));
await post(ev({ conversation: 'report' }, { remoteJid: '256700000001@s.whatsapp.net' }));
check('the report lists who is waiting', /2 waiting for you/.test(to('256700000001').slice(-1)[0]), to('256700000001').slice(-1));
delete process.env.WS_DAILY_MAX;

// a brand-new shop: the owner's "hi" gets the welcome, without the AI
DEPS.store.delete('shop:ws'); const a0 = AI.length;
await post(ev({ conversation: 'Hi' }, { remoteJid: '256700000001@s.whatsapp.net' }));
check('a new owner\'s "hi" gets the welcome and setup steps, without the AI', /I'm QuickReply/.test(to('256700000001').slice(-1)[0]) && AI.length === a0, to('256700000001').slice(-1));

const { sendDoc } = await import('../lib/wa.js');
await sendDoc('256700000001', 'https://qr.test/api/doc?ref=QT-0001&t=x', 'QT-0001 Clinic.pdf', 'Quotation QT-0001');
const sd = SENT.slice(-1)[0];
check('a PDF goes out through WasenderAPI as a document link with its name and caption', sd.to === '+256700000001' && sd.documentUrl === 'https://qr.test/api/doc?ref=QT-0001&t=x' && sd.fileName === 'QT-0001 Clinic.pdf' && sd.text === 'Quotation QT-0001', sd);

console.log('\n' + (n - fails) + ' of ' + n + ' passed'); if (fails) process.exit(1);

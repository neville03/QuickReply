// The same agent on a number linked through WasenderAPI. Run: npm test
import { DEPS } from '../lib/deps.js';

Object.assign(process.env, { WASENDER_API_KEY: 'wk', WASENDER_WEBHOOK_SECRET: 'wsecret', OWNER_WA: '256700000001', WHATSAPP_PHONE_ID: 'P1' });
delete process.env.WHATSAPP_PROVIDER;
const { default: webhook } = await import('../api/webhook.js');

let n = 0, fails = 0; const check = (name, ok, got) => { n++; if (ok) console.log('ok  ', name); else { fails++; console.log('FAIL', name, '->', JSON.stringify(got).slice(0, 400)); } };
DEPS.store = new Map(); let NOW = Date.parse('2026-12-28T09:00:00Z'); DEPS.now = () => NOW;
const SENT = [], CALLS = [];
DEPS.fetch = async (url, o = {}) => {
  CALLS.push({ url, o });
  if (url.endsWith('/api/send-message')) { const b = JSON.parse(o.body); if (o.headers.Authorization !== 'Bearer wk') return new Response('{}', { status: 401 }); SENT.push(b); return new Response('{"success":true,"data":{"msgId":1}}'); }
  if (url.endsWith('/api/decrypt-media')) return new Response(JSON.stringify({ success: true, publicUrl: 'https://files.test/x.jpg' }));
  if (url === 'https://files.test/x.jpg') return new Response(Buffer.from('img'), { headers: { 'content-type': 'image/jpeg' } });
  if (url.includes('/api/pn-from-lid/')) return new Response(JSON.stringify({ success: true, data: { pn: '256772999999@s.whatsapp.net' } }));
  throw new Error('unexpected ' + url);
};
const AI = [];
DEPS.ai = (task, input, files) => {
  AI.push({ task, files });
  if (task === 'setup') return { profile: { name: 'Amber Scents', products: [{ name: 'Oud Royale 50ml', price: 95000 }], momo: [{ network: 'MTN', number: '0772000000' }] }, missing: [] };
  if (task === 'customer') return files.length ? { reply: 'Thank you, the shop will confirm shortly.', stage: 'paid_claimed', payment: { tid: '81234567890', amount: 95000 } } : { reply: 'Oud Royale 50ml is UGX 95,000.', stage: 'priced', products: ['Oud Royale 50ml'] };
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
await post(ev({ conversation: 'Hello, do you deliver?' }, { remoteJid: '1234567@lid', name: 'Joan' }));
check('a chat with a hidden number (@lid) is answered on the real number', to('256772999999').length === 1);
const before = SENT.length;
await post(ev({ conversation: 'my own reply' }, { remoteJid: '256772111111@s.whatsapp.net', fromMe: true }));
await post(ev({ conversation: 'group chat' }, { remoteJid: '1203630@g.us' }));
await post({ event: 'messages.update', data: {} });
check('the shop\'s own messages, groups and other events are ignored', SENT.length === before);

console.log('\n' + (n - fails) + ' of ' + n + ' passed'); if (fails) process.exit(1);

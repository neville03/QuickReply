// Meta calls this for every WhatsApp message to the shop's number.
//   GET  ?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...  (when you save the webhook in Meta)
//   POST signed with the app secret (X-Hub-Signature-256)
// Messages from OWNER_WA go to the owner's assistant; everyone else is a customer.
import { sigOk, parse, sendText, PHONE_ID } from '../lib/wa.js';
import { wsOn, wsSigOk, wsParse } from '../lib/wasender.js';
import { digits } from '../lib/deps.js';
import { loadShop, saveShop } from '../lib/shop.js';
import { handleCustomer } from '../lib/customer.js';
import { handleOwner, HELP } from '../lib/owner.js';

const send = (res, code, body) => { res.statusCode = code; res.setHeader('Content-Type', typeof body === 'string' ? 'text/plain' : 'application/json'); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };

export default async function handler(req, res) {
  const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  if (req.method === 'GET') {
    if (q['hub.mode'] === 'subscribe' && q['hub.verify_token'] && q['hub.verify_token'] === process.env.WHATSAPP_VERIFY_TOKEN) return send(res, 200, String(q['hub.challenge'] || ''));
    return send(res, 403, 'Not allowed');
  }
  if (req.method !== 'POST') return send(res, 405, 'POST only');
  let raw;
  if (typeof req.rawBody === 'string' || Buffer.isBuffer(req.rawBody)) raw = Buffer.from(req.rawBody);
  else { const ch = []; for await (const c of req) ch.push(Buffer.from(c)); raw = Buffer.concat(ch); }
  const ws = wsOn() && !req.headers['x-hub-signature-256'];
  if (ws ? !wsSigOk(req.headers['x-webhook-signature']) : !sigOk(raw, req.headers['x-hub-signature-256'], process.env.WHATSAPP_APP_SECRET)) return send(res, 401, { error: 'Bad signature' });
  let body; try { body = JSON.parse(raw.toString('utf8') || '{}'); } catch (x) { return send(res, 400, { error: 'Not JSON' }); }
  try { await handle(ws ? await wsParse(body) : parse(body)); } catch (x) { console.error('webhook failed', x); }
  return send(res, 200, { ok: true });   // always 200 once signed, or Meta sends it again
}

export async function handle(msgs) {
  const owner = digits(process.env.OWNER_WA);
  for (const m of msgs) {
    const shop = await loadShop(wsOn() ? 'ws' : m.pid || PHONE_ID());
    if (shop.seen.includes(m.id)) continue;                  // Meta can deliver the same message twice
    shop.seen = shop.seen.concat([m.id]).slice(-300);
    const isOwner = owner && digits(m.from) === owner;
    const t = String(m.text || '').trim().toLowerCase();
    if (isOwner && t === '#customer') { shop.asCustomer = true; await saveShop(shop); await sendText(m.from, 'You are now a customer. Write to the shop as a customer would. Send *#owner* to come back.'); continue; }
    if (isOwner && t === '#owner') { shop.asCustomer = false; await saveShop(shop); await sendText(m.from, 'Welcome back.\n\n' + HELP); continue; }
    await saveShop(shop);                                     // keep "seen" even if the reply fails
    if (isOwner && !shop.asCustomer) await handleOwner(shop, m); else await handleCustomer(shop, m);
    await saveShop(shop);
  }
}

// WhatsApp through WasenderAPI (wasenderapi.com): a normal WhatsApp number linked by QR code, like WhatsApp Web.
// Used instead of Meta when WASENDER_API_KEY is set (WHATSAPP_PROVIDER=meta goes back to Meta).
// In WasenderAPI, set the session's webhook to https://<your-vercel-address>/api/webhook with the event "messages.received"
// (also "messages.upsert" if offered). Wasender sends the session's webhook secret in X-Webhook-Signature.
// Differences from Meta: no 24-hour window or templates, files arrive encrypted (/decrypt-media gives a link),
// and some chats hide the number ("1234@lid"): Wasender is asked for the number behind it.
import crypto from 'node:crypto';
import { DEPS, clip, digits } from './deps.js';

const BASE = 'https://www.wasenderapi.com/api';
const KEY = () => String(process.env.WASENDER_API_KEY || '').trim();
export const wsOn = () => !!KEY() && String(process.env.WHATSAPP_PROVIDER || '').trim().toLowerCase() !== 'meta';

async function call(path, body) {
  const r = await DEPS.fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: Object.assign({ Authorization: 'Bearer ' + KEY(), Accept: 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw Object.assign(new Error('WasenderAPI ' + r.status + ': ' + clip(j.message || JSON.stringify(j), 200)), { status: r.status, retry: j.retry_after });
  return j;
}

export function wsSigOk(header) {
  const s = String(process.env.WASENDER_WEBHOOK_SECRET || '').trim(), h = String(header || '');
  return !!s && h.length === s.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(s));
}

const pnOf = v => { const x = String(v || ''); return /@lid$/.test(x) ? '' : digits(x.split('@')[0].split(':')[0]); };
async function lidToPn(lid) {
  try { const j = await call('/pn-from-lid/' + encodeURIComponent(lid)); const d = j.data || j; const n = pnOf(typeof d === 'string' ? d : d.pn || d.phoneNumber || d.phone || d.jid || d.id); return n.length >= 8 ? n : ''; } catch (x) { return ''; }
}

// Wasender's webhook body -> the same shape as lib/wa.js parse(): [{ id, from, name, type, text, mediaId, mime, pid, at }]
export async function wsParse(body) {
  if (!body || !['messages.received', 'messages-personal.received', 'messages.upsert'].includes(body.event)) return [];
  const d = body.data || {}, list = [].concat(d.messages || (d.key ? d : [])), out = [];
  for (const it of list) {
    const k = it.key || {}; if (!k.id || k.fromMe) continue;
    const jid = String(k.remoteJid || '');
    if (/@g\.us|@broadcast|@newsletter|status@/.test(jid)) continue;           // one-to-one chats only
    let from = [k.cleanedSenderPn, k.senderPn, it.senderPn, k.remoteJidAlt, /@s\.whatsapp\.net$/.test(jid) ? jid : ''].map(pnOf).find(n => n.length >= 8) || '';
    if (!from) { const lid = [jid, k.senderLid, k.remoteJidAlt].map(v => String(v || '')).find(v => /@lid$/.test(v)); if (lid) from = await lidToPn(lid); }
    if (!from) continue;
    const M = it.message || {}, dm = M.documentMessage || ((M.documentWithCaptionMessage || {}).message || {}).documentMessage;
    const ts = Number(it.messageTimestamp || 0);
    const m = { id: k.id, from, name: it.pushName || '', type: 'text', text: '', mediaId: null, mime: null, pid: 'ws', at: ts ? (ts > 1e12 ? ts : ts * 1000) : DEPS.now() };
    if (M.imageMessage) Object.assign(m, { type: 'image', text: M.imageMessage.caption || '', mediaId: { ws: it }, mime: M.imageMessage.mimetype });
    else if (M.audioMessage) Object.assign(m, { type: 'audio', mediaId: { ws: it }, mime: String(M.audioMessage.mimetype || 'audio/ogg').split(';')[0] });
    else if (dm) Object.assign(m, { type: 'document', text: dm.caption || dm.fileName || '', mediaId: { ws: it }, mime: dm.mimetype });
    else {
      m.text = String(M.conversation || (M.extendedTextMessage || {}).text || it.messageBody || '');
      if (!m.text) m.type = M.videoMessage ? 'video' : M.stickerMessage ? 'sticker' : M.locationMessage ? 'location' : 'unknown';
    }
    if (m.type === 'sticker' || m.type === 'unknown') continue;
    out.push(m);
  }
  return out;
}

let last = 0;
export async function wsSend(to, text) {
  const gap = last + 1200 - Date.now(); if (gap > 0) await DEPS.sleep(gap); last = Date.now();   // a little apart, to keep the number safe
  try { await call('/send-message', { to: '+' + digits(to), text: clip(text, 4000) }); return true; }
  catch (x) { console.error('WasenderAPI send failed', x.message); return false; }
}

// A PDF, by link (Wasender fetches it from our /api/doc link)
export async function wsSendDoc(to, url, fileName, caption) {
  const gap = last + 1200 - Date.now(); if (gap > 0) await DEPS.sleep(gap); last = Date.now();
  try { await call('/send-message', { to: '+' + digits(to), documentUrl: url, fileName: clip(fileName, 120), text: caption ? clip(caption, 900) : undefined }); return true; }
  catch (x) { console.error('WasenderAPI document failed', x.message); return false; }
}

// "typing…" in the customer's chat for a few seconds (best effort: a failure changes nothing)
export async function wsTyping(to, ms) {
  try { await call('/send-presence-update', { jid: digits(to) + '@s.whatsapp.net', type: 'composing', delayMs: ms }); } catch (x) { }
}

// A photo, voice note or file someone sent -> { mime, data (base64) }
export async function wsMedia(ref) {
  const j = await call('/decrypt-media', { data: { messages: ref.ws } });
  const url = j.publicUrl || j.url || (j.data && (j.data.publicUrl || j.data.url));
  if (!url) throw new Error('WasenderAPI gave no address for that file');
  const r = await DEPS.fetch(url); if (!r.ok) throw new Error('File download failed (' + r.status + ')');
  const M = (ref.ws && ref.ws.message) || {}, inner = M.imageMessage || M.audioMessage || M.documentMessage || (((M.documentWithCaptionMessage || {}).message) || {}).documentMessage || {};
  return { mime: String(inner.mimetype || r.headers.get('content-type') || 'application/octet-stream').split(';')[0], data: Buffer.from(await r.arrayBuffer()).toString('base64') };
}

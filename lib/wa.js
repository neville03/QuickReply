// WhatsApp Cloud API: read what Meta sends, send text, fetch photos and voice notes.
import crypto from 'node:crypto';
import { DEPS, clip } from './deps.js';
import { wsOn, wsSend, wsMedia, wsSendDoc } from './wasender.js';

const V = () => process.env.WHATSAPP_API_VERSION || 'v21.0';
const TOKEN = () => process.env.WHATSAPP_TOKEN || '';
// With WasenderAPI there is one linked number, so the shop is stored under 'ws'
export const PHONE_ID = () => wsOn() ? 'ws' : process.env.WHATSAPP_PHONE_ID || '';

export function sigOk(raw, header, secret) {
  if (!secret || !header) return false;
  const want = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex'), got = String(header);
  return want.length === got.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
}

// Meta's webhook body -> [{ id, from, name, type, text, mediaId, mime, pid }]
export function parse(body) {
  const out = [];
  for (const e of (body && body.entry) || []) for (const c of e.changes || []) {
    const v = c.value || {}, pid = (v.metadata || {}).phone_number_id || '';
    const names = {}; for (const ct of v.contacts || []) names[ct.wa_id] = (ct.profile || {}).name || '';
    for (const m of v.messages || []) {
      const x = { id: m.id, from: m.from, name: names[m.from] || '', type: m.type, text: '', mediaId: null, mime: null, pid, at: Number(m.timestamp) * 1000 || DEPS.now() };
      if (m.type === 'text') x.text = (m.text || {}).body || '';
      else if (m.type === 'image') { x.mediaId = m.image.id; x.mime = m.image.mime_type; x.text = m.image.caption || ''; }
      else if (m.type === 'audio') { x.mediaId = m.audio.id; x.mime = (m.audio.mime_type || 'audio/ogg').split(';')[0]; }
      else if (m.type === 'document') { x.mediaId = m.document.id; x.mime = m.document.mime_type; x.text = m.document.caption || m.document.filename || ''; }
      else if (m.type === 'interactive') x.text = ((m.interactive || {}).button_reply || (m.interactive || {}).list_reply || {}).title || '';
      else if (m.type === 'button') x.text = (m.button || {}).text || '';
      out.push(x);
    }
  }
  return out;
}

export async function sendText(to, body) {
  if (wsOn()) return wsSend(to, body);
  const r = await DEPS.fetch('https://graph.facebook.com/' + V() + '/' + PHONE_ID() + '/messages', {
    method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: false, body: clip(body, 4000) } })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) console.error('WhatsApp send failed', r.status, JSON.stringify(j).slice(0, 300));
  return r.ok;
}

// A PDF, sent by link, with a caption
export async function sendDoc(to, url, filename, caption) {
  if (wsOn()) return wsSendDoc(to, url, filename, caption);
  const r = await DEPS.fetch('https://graph.facebook.com/' + V() + '/' + PHONE_ID() + '/messages', {
    method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'document', document: { link: url, filename: clip(filename, 120), caption: caption ? clip(caption, 900) : undefined } })
  });
  if (!r.ok) console.error('WhatsApp document failed', r.status, (await r.text().catch(() => '')).slice(0, 300));
  return r.ok;
}

// A photo, voice note or PDF a person sent -> { mime, data (base64) }
export async function media(id) {
  if (id && id.ws) return wsMedia(id);
  const r = await DEPS.fetch('https://graph.facebook.com/' + V() + '/' + id, { headers: { Authorization: 'Bearer ' + TOKEN() } });
  const j = await r.json(); if (!r.ok || !j.url) throw new Error('Media lookup failed');
  const f = await DEPS.fetch(j.url, { headers: { Authorization: 'Bearer ' + TOKEN() } });
  if (!f.ok) throw new Error('Media download failed');
  return { mime: (j.mime_type || 'application/octet-stream').split(';')[0], data: Buffer.from(await f.arrayBuffer()).toString('base64') };
}

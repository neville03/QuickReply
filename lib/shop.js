// The shop and its customer chats, as stored.
import { get, put, list } from './db.js';
import { DEPS, ugx } from './deps.js';

export const shopKey = pid => 'shop:' + pid;
export const chatKey = (pid, wa) => 'chat:' + pid + ':' + wa;

export async function loadShop(pid) {
  return Object.assign({ pid, profile: null, pending: null, recon: null, seen: [], hand: [], n: 0, sales: [], payments: [], asCustomer: false }, await get(shopKey(pid)) || {});
}
export const saveShop = s => put(shopKey(s.pid), s);

export async function loadChat(pid, wa, name) {
  const c = await get(chatKey(pid, wa));
  return c || { wa, name: name || '', first: DEPS.now(), msgs: [], stage: 'new', products: [], order: null, claims: [], followed: null };
}
export const saveChat = (pid, c) => put(chatKey(pid, c.wa), c);
export const allChats = async pid => (await list('chat:' + pid + ':')).map(r => r.v);

// The shop's details as the owner reads them back
export function profileText(p, o = {}) {
  if (!p) return 'No shop details yet.';
  const L = ['*' + (p.name || 'Your shop') + '*'];
  if (p.about) L.push(p.about);
  if (p.location) L.push('📍 ' + p.location);
  if (p.hours) L.push('🕘 ' + p.hours);
  if ((p.products || []).length) { L.push('', '*Products*'); for (const x of p.products) L.push('• ' + x.name + (x.price != null ? ': ' + ugx(x.price) : '') + (o.owner && Number(x.cost) > 0 ? ' · costs you ' + ugx(x.cost).slice(4) : '') + (x.stock != null ? ' (' + x.stock + ' in stock)' : '') + (x.note ? ' · ' + x.note : '')); }
  if (p.delivery) L.push('', '*Delivery*', String(p.delivery));
  if ((p.momo || []).length) { L.push('', '*Payment*'); for (const m of p.momo) L.push('• ' + [m.network, m.number].filter(Boolean).join(' ') + (m.name ? ' · registered name: ' + m.name : '')); }
  if (p.other) L.push('', String(p.other));
  return L.join('\n');
}

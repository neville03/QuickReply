// The store: one Supabase table, qr_kv (k text, v jsonb). See schema.sql.
import { DEPS } from './deps.js';

const base = () => String(process.env.SUPABASE_URL || '').replace(/\/$/, '') + '/rest/v1/qr_kv';
const key = () => process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const H = extra => Object.assign({ apikey: key(), Authorization: 'Bearer ' + key(), 'Content-Type': 'application/json' }, extra || {});

export async function get(k) {
  if (DEPS.store) { const v = DEPS.store.get(k); return v == null ? null : JSON.parse(JSON.stringify(v)); }
  const r = await DEPS.fetch(base() + '?select=v&k=eq.' + encodeURIComponent(k), { headers: H() });
  if (!r.ok) throw new Error('Store read failed: ' + r.status + ' ' + (await r.text()).slice(0, 200));
  const j = await r.json(); return j.length ? j[0].v : null;
}

export async function put(k, v) {
  if (DEPS.store) { DEPS.store.set(k, JSON.parse(JSON.stringify(v))); return; }
  const r = await DEPS.fetch(base(), { method: 'POST', headers: H({ Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify([{ k, v, at: new Date(DEPS.now()).toISOString() }]) });
  if (!r.ok) throw new Error('Store write failed: ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

// Every row whose key starts with prefix, as [{ k, v }]
export async function list(prefix) {
  if (DEPS.store) return [...DEPS.store.entries()].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => ({ k, v: JSON.parse(JSON.stringify(v)) }));
  const r = await DEPS.fetch(base() + '?select=k,v&k=like.' + encodeURIComponent(prefix + '*') + '&limit=5000', { headers: H() });
  if (!r.ok) throw new Error('Store list failed: ' + r.status);
  return r.json();
}

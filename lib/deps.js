// Things the tests replace: the network, the clock, the AI and the store.
export const DEPS = {
  fetch: (...a) => fetch(...a),
  now: () => Date.now(),
  ai: null,      // tests set a function (task, input) => object
  store: null,   // tests set a Map; otherwise Supabase is used
  sleep: ms => new Promise(r => setTimeout(r, ms))
};
export const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
export const digits = s => String(s == null ? '' : s).replace(/\D/g, '');
export const ugx = n => 'UGX ' + Math.round(Number(n) || 0).toLocaleString('en-US');
// The day in Kampala (UTC+3), as 2026-12-28
export const dayOf = ms => new Date(ms + 3 * 3600e3).toISOString().slice(0, 10);

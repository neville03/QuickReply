// Keeping a QR-linked number (WasenderAPI) safe from WhatsApp bans. On Meta's official API these are relaxed.
//   1. Follow-ups: not automatic on WasenderAPI (FOLLOWUPS=auto turns them on), at most FOLLOW_MAX_DAY a day (default 10).
//   2. Human pace: "typing", then a pause that grows with the reply (3 to 6 seconds).
//   3. A daily cap on messages to customers (WS_DAILY_MAX, default 300). Past it, customers wait for the owner.
//   4. "Stop": a customer who asks not to be messaged never gets a follow-up again.
import { DEPS, dayOf } from './deps.js';
import { wsOn, wsTyping } from './wasender.js';

const num = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 0 ? n : d; };
export const autoFollow = () => (process.env.FOLLOWUPS || (wsOn() ? 'manual' : 'auto')).toLowerCase() === 'auto';
export const followMax = () => num(process.env.FOLLOW_MAX_DAY, wsOn() ? 10 : 100);
export const dailyMax = () => num(process.env.WS_DAILY_MAX, wsOn() ? 300 : 100000);

function today(shop) {
  const d = dayOf(DEPS.now());
  if (!shop.sent || shop.sent.day !== d) shop.sent = { day: d, n: 0, follow: 0, capTold: false };
  return shop.sent;
}
export const canSend = shop => today(shop).n < dailyMax();
export const canFollow = shop => today(shop).follow < followMax() && canSend(shop);
export const counted = (shop, follow) => { const t = today(shop); t.n++; if (follow) t.follow++; };
export const capToldToday = shop => { const t = today(shop), was = t.capTold; t.capTold = true; return was; };

// "stop", "don't message me", "unsubscribe" (English, Luganda, Swahili)
export const isStop = t => /^\s*(stop|unsubscribe|opt ?out)\b|don'?t (message|text|contact|write to) me|leave me alone|remove (me|my number)|tolina kuntumira|usinitumie/i.test(String(t || ''));

// Pause like a person typing before a customer gets the reply (WasenderAPI only)
export async function humanPause(to, text) {
  if (!wsOn()) return;
  const ms = Math.min(6000, Math.max(3000, 1500 + String(text || '').length * 25));
  await wsTyping(to, ms);
  await DEPS.sleep(ms);
}

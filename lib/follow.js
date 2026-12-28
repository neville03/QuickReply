// One polite follow-up to customers who asked but went quiet (inside WhatsApp's 24-hour reply window).
import { ask } from './ai.js';
import { sendText } from './wa.js';
import { DEPS, clip } from './deps.js';
import { allChats, saveChat, profileText } from './shop.js';
import { canFollow, counted } from './safety.js';

export async function followUps(shop, minQuietMs = 2 * 3600e3) {
  const now = DEPS.now(), done = [];
  for (const c of await allChats(shop.pid)) {
    if (!['asked', 'priced', 'waiting_pay'].includes(c.stage) || c.followed || c.optout) continue;
    if (!canFollow(shop)) break;                                // today's follow-up limit
    const lastC = [...c.msgs].reverse().find(m => m.r === 'c'), last = c.msgs[c.msgs.length - 1];
    if (!lastC || !last || last.r === 'c') continue;            // they are waiting on us, not the other way round
    const quiet = now - last.at, since = now - lastC.at;
    if (quiet < minQuietMs || since > 23 * 3600e3) continue;     // too soon, or outside the free 24-hour window
    let out;
    try {
      out = await ask('follow', { system: `You are the WhatsApp sales assistant of ${shop.profile.name}. Write ONE short, warm follow-up to a customer who asked but did not buy. Mention what they asked about, help them decide (e.g. offer a cheaper or smaller option from the details, or offer to keep one for them). Never invent prices, stock or discounts. No pressure. Use the customer's language. JSON: {"text": "..."}\n\nShop details:\n${profileText(shop.profile)}`,
        input: { customer: c.name, conversation: c.msgs.slice(-12).map(x => (x.r === 'c' ? 'Customer: ' : 'Shop: ') + x.t) } });
    } catch (x) { console.error('follow-up failed', x.message); continue; }
    const t = clip(String(out.text || '').trim(), 1000); if (!t) continue;
    c.followed = now; c.msgs.push({ r: 'a', t, at: now, follow: true });
    await saveChat(shop.pid, c); counted(shop, true); await sendText(c.wa, t); done.push(c.name || '+' + c.wa);
  }
  return done;
}

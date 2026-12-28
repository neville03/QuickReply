// The evening report: who wrote today, what they asked about, who bought, what needs the owner.
import { DEPS, dayOf, ugx } from './deps.js';
import { allChats } from './shop.js';
import { profitLines } from './books.js';

export async function report(shop, day = dayOf(DEPS.now())) {
  const chats = (await allChats(shop.pid)).filter(c => c.msgs.some(m => m.r === 'c' && dayOf(m.at) === day));
  const isNew = c => dayOf(c.first) === day;
  const boughtToday = c => c.claims.some(x => dayOf(x.at) === day) || shop.sales.some(s => s.wa === c.wa && dayOf(s.at) === day);
  const bought = chats.filter(boughtToday);
  const waiting = chats.filter(c => !boughtToday(c) && ['asked', 'priced', 'waiting_pay'].includes(c.stage));
  const followed = waiting.filter(c => c.followed && dayOf(c.followed) === day);
  const sales = shop.sales.filter(s => dayOf(s.at) === day), confirmed = sales.reduce((a, s) => a + (Number(s.amount) || 0), 0);
  const claimed = bought.flatMap(c => c.claims.filter(x => dayOf(x.at) === day && !x.ok)).reduce((a, x) => a + (Number(x.amount) || 0), 0);

  // how fast the agent answered: customer message -> next reply
  const waits = [];
  for (const c of chats) for (let i = 0; i < c.msgs.length - 1; i++) if (c.msgs[i].r === 'c' && c.msgs[i + 1].r !== 'c' && dayOf(c.msgs[i].at) === day) waits.push(c.msgs[i + 1].at - c.msgs[i].at);
  const avg = waits.length ? waits.reduce((a, b) => a + b, 0) / waits.length : 0;

  const asked = {}, sold = {};
  for (const c of chats) for (const p of c.products) asked[p] = (asked[p] || 0) + 1;
  for (const c of bought) for (const i of ((c.order || {}).items || [])) sold[i.name] = (sold[i.name] || 0) + (Number(i.qty) || 1);
  const top = Object.entries(asked).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const open = (shop.hand || []).filter(h => h.open);

  const L = ['*Your day, ' + new Date(Date.parse(day + 'T12:00:00Z')).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }) + '*'];
  if (!chats.length) { L.push('No customers wrote today.'); }
  else {
    L.push('💬 *' + chats.length + (chats.length === 1 ? ' person' : ' people') + '* messaged (' + chats.filter(isNew).length + ' new, ' + chats.filter(c => !isNew(c)).length + ' returning)');
    L.push('🛍 *' + bought.length + ' bought*' + (confirmed ? ': ' + ugx(confirmed) + ' confirmed' : '') + (claimed ? (confirmed ? ', ' : ': ') + ugx(claimed) + ' waiting for you to check' : ''));
    L.push('⏳ *' + waiting.length + ' interested*, not bought yet' + (followed.length ? '. I followed up ' + followed.length + '.' : '.'));
    L.push('⚡ Average reply time: *' + (avg < 60e3 ? 'under 1 minute' : Math.round(avg / 60e3) + ' minutes') + '*');
    if (top.length) { L.push('', '*Most asked about*'); top.forEach(([p, n], i) => L.push((i + 1) + '. ' + p + ': ' + n + ' asked, ' + (sold[p] || 0) + ' bought')); }
  }
  L.push(...profitLines(shop, day));
  const held = chats.filter(c => c.waiting);
  if (held.length) L.push('', '⚠️ *' + held.length + ' waiting for you* (the day\'s safe limit was reached): ' + held.map(c => c.name || '+' + c.wa).join(', '));
  if (open.length) { L.push('', '*Needs you (' + open.length + ')*'); for (const h of open) L.push('• #' + h.n + ' ' + (h.name || '+' + h.wa) + ': ' + h.q); }
  if (claimed) L.push('', 'Paste today\'s MoMo messages here and I will check them against the orders.');
  L.push('', 'Ask me anything about today, e.g. "who hasn\'t paid?"');
  return L.join('\n');
}

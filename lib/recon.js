// The owner pastes the day's mobile money messages (or a screenshot of them).
// Each payment is matched by transaction ID to what customers sent; the rest is flagged.
import { ask } from './ai.js';
import { DEPS, digits, ugx, dayOf } from './deps.js';
import { allChats, saveChat } from './shop.js';
import { confirmClaim } from './customer.js';

export const looksLikeMomo = t => /(TID|Trans(action)?\.?\s*ID|Financial Transaction Id|Txn\s*ID)/i.test(t) && /(receiv|sent you|UGX|Shs)/i.test(t);

const SYSTEM = `You read mobile money messages (MTN MoMo, Airtel Money) that a Ugandan shop owner pasted or photographed.
Return every incoming payment as JSON: {"payments": [{"tid": "transaction ID, digits only", "amount": 0, "from": "sender name and/or number", "time": "as written"}]}.
Only payments the shop RECEIVED. Skip messages about money the shop sent, balances or fees. Never invent a payment.`;

export async function reconcile(shop, text, files = []) {
  const got = await ask('momo', { system: SYSTEM, input: text || 'See the attached screenshot.', files });
  const pays = []; const seen = new Set();
  for (const p of got.payments || []) { const tid = digits(p.tid); if (tid.length < 6 || seen.has(tid)) continue; seen.add(tid); pays.push({ tid, amount: Number(p.amount) || 0, from: String(p.from || ''), time: String(p.time || ''), at: DEPS.now(), day: dayOf(DEPS.now()) }); }
  if (!pays.length) return 'I could not find any payments in that. Paste the MoMo messages as they are, with the TID in each.';

  // keep every pasted payment, so a customer who sends theirs later is confirmed at once
  for (const p of pays) if (!shop.payments.some(x => x.tid === p.tid)) shop.payments.push(p);
  shop.payments = shop.payments.slice(-500);

  const chats = await allChats(shop.pid), claims = [];
  for (const c of chats) for (const cl of c.claims) if (!cl.ok) claims.push({ c, cl });
  const matched = [], wrongAmount = [];
  for (const p of pays) {
    const hit = claims.find(x => x.cl.tid === p.tid); if (!hit) continue;
    const due = (hit.cl.order || hit.c.order || {}).total || hit.cl.amount;
    (due && Math.abs(due - p.amount) > 1 ? wrongAmount : matched).push({ ...hit, p, due });
  }
  const used = new Set(matched.concat(wrongAmount).map(x => x.p.tid));
  const noOrder = pays.filter(p => !used.has(p.tid) && !shop.sales.some(s => s.tid === p.tid));
  const noMoney = claims.filter(x => !pays.some(p => p.tid === x.cl.tid) && !shop.payments.some(p => p.tid === x.cl.tid));

  shop.awaiting = 'recon'; shop.recon = { tids: matched.map(x => x.p.tid), noOrder: noOrder.map(p => p.tid), at: DEPS.now() };
  const total = matched.reduce((a, x) => a + x.p.amount, 0);
  const L = ['*Checked ' + pays.length + ' MoMo payment' + (pays.length === 1 ? '' : 's') + ' against ' + claims.length + ' customer payment' + (claims.length === 1 ? '' : 's') + '*'];
  L.push('✅ *' + matched.length + ' match* (transaction ID and amount)' + (matched.length ? ': ' + ugx(total) : ''));
  for (const x of matched) L.push('   • ' + (x.c.name || '+' + x.c.wa) + ' · ' + ugx(x.p.amount) + ' · ' + x.p.tid);
  for (const x of wrongAmount) L.push('', '⚠️ *Wrong amount:* ' + (x.c.name || '+' + x.c.wa) + ' owes ' + ugx(x.due) + ' but MoMo shows ' + ugx(x.p.amount) + ' (TID ' + x.p.tid + ').');
  for (const x of noMoney) L.push('', '⚠️ *Order with no money:* ' + (x.c.name || '+' + x.c.wa) + ' sent TID ' + x.cl.tid + (x.cl.amount ? ', ' + ugx(x.cl.amount) : '') + '. That ID is not in your MoMo messages. Don\'t release the order until it shows up.');
  for (const p of noOrder) L.push('', '⚠️ *Money with no order:* ' + ugx(p.amount) + ' from ' + (p.from || 'unknown') + ', TID ' + p.tid + '. Tell me what it was for, or I will save it as "no order".');
  if (matched.length || noOrder.length) L.push('', 'Reply *OK* to save ' + (matched.length + noOrder.length) + ' payment' + (matched.length + noOrder.length === 1 ? '' : 's') + ' to your sales sheet and tell the customers their payment is confirmed.');
  return L.join('\n');
}

// OK after a check: record the sales and tell each customer
export async function saveRecon(shop, tell) {
  const R = shop.recon; if (!R) return null;
  const chats = await allChats(shop.pid); let n = 0;
  for (const tid of R.tids) {
    const c = chats.find(x => x.claims.some(cl => cl.tid === tid && !cl.ok)), p = shop.payments.find(x => x.tid === tid);
    if (!c || !p) continue;
    const msg = confirmClaim(shop, c, tid, p);
    if (msg) { n++; c.msgs.push({ r: 'a', t: msg, at: DEPS.now() }); await saveChat(shop.pid, c); await tell(c.wa, msg); }
  }
  for (const tid of R.noOrder) {
    const p = shop.payments.find(x => x.tid === tid); if (!p || p.used) continue;
    p.used = true; n++; shop.sales.push({ at: p.at, day: p.day, tid, amount: p.amount, customer: p.from, wa: '', items: '', note: R.notes && R.notes[tid] || 'no order' });
  }
  shop.recon = null;
  return n;
}

// A customer writes to the shop: the agent answers as the shop, keeps the lead's stage and order,
// takes payment details (text or screenshot), and passes anything it cannot answer to the owner.
import { ask } from './ai.js';
import { sendText, media } from './wa.js';
import { DEPS, clip, digits, ugx } from './deps.js';
import { loadChat, saveChat, profileText } from './shop.js';
import { costSale } from './books.js';
import { canSend, counted, capToldToday, isStop, humanPause } from './safety.js';

const STAGES = ['asked', 'priced', 'waiting_pay', 'paid_claimed', 'paid', 'lost', 'other'];

const SYSTEM = shop => `You are the WhatsApp sales assistant of ${shop.profile.name || 'this shop'}, a small business in Uganda. You reply to customers on the shop's own WhatsApp number, day and night.

The shop's details (the ONLY facts you may use):
${profileText(shop.profile)}

Rules:
- Only talk about this shop, its products, prices, delivery, location and orders. Politely decline anything else.
- Never invent a product, price, size, stock level, delivery fee or discount that is not in the details above. If you do not know, say you will check with the shop and set "handoff" to the question.
- Discounts, bulk or company orders, complaints, refunds and anything unusual: say the shop will reply shortly and set "handoff".
- Be warm, short and clear, like a good shop attendant in Kampala. Match the customer's language (English, Luganda or Swahili). At most one emoji.
- Help the customer decide and move towards buying: give the price, suggest the right option, ask delivery or pick-up, then give the total and how to pay.
- When they are ready to pay, give the mobile money number(s) above WITH the registered name the payment will show (e.g. "MTN 0767 082 327, name: Akoragye Neville"), so they can check it before sending, and ask them to send the payment message or a screenshot here.
- If they ask what name the number shows ("what names does it bring?"), give the registered name from the details above. If no name is in the details, say you will check with the shop and set "handoff".
- When they send a payment message or screenshot: read the transaction ID (TID), amount and time. Thank them and say the shop will confirm the payment shortly. NEVER say the payment is confirmed or received: only the shop can confirm it.
- If they send a voice note, understand it and reply in text.

Reply with JSON only:
{"reply": "your WhatsApp message to the customer",
 "stage": one of ${STAGES.map(s => '"' + s + '"').join(', ')} (asked = asked about a product; priced = got a price; waiting_pay = agreed to buy, has not paid; paid_claimed = sent a payment message or screenshot; lost = said no),
 "products": ["names of the shop's products they asked about, exactly as in the details"],
 "order": null or {"items": [{"name": "...", "qty": 1, "price": 0}], "delivery": "area or pick-up", "deliveryFee": 0, "total": 0},
 "payment": null or {"tid": "digits", "amount": 0, "time": "as written", "from": "sender name or number"},
 "handoff": null or "the question the owner must answer, in one line"}`;

export async function handleCustomer(shop, m) {
  const pid = shop.pid, c = await loadChat(pid, m.from, m.name);
  if (m.name) c.name = m.name;
  const files = [];
  if (m.mediaId) { try { files.push(await media(m.mediaId)); } catch (x) { console.error(x.message); } }
  const said = m.text || (m.type === 'image' ? '[photo]' : m.type === 'audio' ? '[voice note]' : m.type === 'document' ? '[document]' : '[' + m.type + ']');
  c.msgs.push({ r: 'c', t: clip(said, 2000), at: m.at || DEPS.now() });

  // they asked not to be messaged: say so once, and never follow up again
  if (isStop(m.text)) {
    c.optout = DEPS.now(); c.stage = 'lost';
    const t = 'Okay, we will not message you again. You can write to us any time if you need anything.';
    c.msgs.push({ r: 'a', t, at: DEPS.now() }); await saveChat(pid, c); counted(shop); await sendText(m.from, t); return { reply: t };
  }
  if (c.optout) c.optout = null;                             // they wrote again: they are back

  // the day's limit for this number is reached: the owner answers, so the number stays safe
  if (!canSend(shop)) {
    c.waiting = DEPS.now(); await saveChat(pid, c);
    if (!capToldToday(shop)) await sendText(process.env.OWNER_WA, '⚠️ Today\'s safe message limit for this number is reached, so I have stopped replying until tomorrow. Customers who write now are waiting: please answer them from the shop\'s phone. Send *report* to see who wrote.');
    return { reply: null, capped: true };
  }

  if (!shop.profile) {
    const t = 'Thank you for your message! We will reply shortly.';
    c.msgs.push({ r: 'a', t, at: DEPS.now() }); await saveChat(pid, c); counted(shop); await sendText(m.from, t); return { reply: t };
  }

  let out;
  try {
    out = await ask('customer', { system: SYSTEM(shop), files, input: {
      customer: c.name || 'customer', now_in_kampala: new Date(DEPS.now() + 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' '),
      current_order: c.order, conversation: c.msgs.slice(-16).map(x => (x.r === 'c' ? 'Customer: ' : x.r === 'o' ? 'Shop owner: ' : 'You: ') + x.t),
      note: files.length ? 'The customer\'s last message includes the attached ' + (m.type === 'audio' ? 'voice note' : m.type === 'image' ? 'image' : 'file') + '.' : undefined } });
  } catch (x) {
    console.error('agent failed', x.message);
    out = { reply: 'Thank you! Let me check and get back to you shortly.', handoff: 'The assistant could not answer: "' + clip(said, 200) + '"' };
  }

  if (STAGES.includes(out.stage)) c.stage = out.stage;
  for (const p of out.products || []) if (p && !c.products.includes(p)) c.products.push(p);
  if (out.order && (out.order.items || []).length) c.order = out.order;
  let confirmed = null, payNote = '';
  if (out.payment && digits(out.payment.tid).length >= 6) {
    const tid = digits(out.payment.tid);
    if (!c.claims.some(x => x.tid === tid)) c.claims.push({ tid, amount: Number(out.payment.amount) || 0, time: out.payment.time || '', from: out.payment.from || '', at: DEPS.now(), order: c.order, ok: false });
    // the owner already pasted this payment: confirm straight away
    const p = (shop.payments || []).find(x => x.tid === tid);
    if (p) confirmed = confirmClaim(shop, c, tid, p);
    // not in the owner's MoMo messages yet: ask the owner to check, once per payment
    else if (!(shop.hand || []).some(h => h.kind === 'pay' && h.tid === tid)) {
      const cl = c.claims.find(x => x.tid === tid), n = (shop.n = (shop.n || 0) + 1), o = cl.order || c.order || {};
      const items = (o.items || []).map(i => (i.qty > 1 ? i.qty + ' × ' : '') + i.name).join(', ');
      shop.hand.push({ n, kind: 'pay', tid, wa: c.wa, name: c.name, q: 'Payment to check: ' + (cl.amount ? ugx(cl.amount) + ', ' : '') + 'TID ' + tid, at: DEPS.now(), open: true });
      const due = Number(o.total) || 0, off = due && cl.amount && due !== cl.amount;
      payNote = '💰 *Payment to check #' + n + '*: ' + (c.name || '+' + c.wa) + ' (+' + c.wa + ') says they paid' + (cl.amount ? ' *' + ugx(cl.amount) + '*' : '') +
        '\nTransaction ID: ' + tid + (cl.time ? ' · ' + cl.time : '') + (cl.from ? ' · from ' + cl.from : '') +
        (items ? '\nFor: ' + items + (o.delivery ? ', delivery ' + o.delivery : '') + (due ? ' (total ' + ugx(due) + ')' : '') : '') +
        (off ? '\n⚠️ That is not the order total of ' + ugx(due) + '.' : '') +
        '\n\nCheck your MoMo messages, then:\n• reply *#' + n + ' paid* if the money is there: I\'ll tell them it\'s confirmed\n• or paste your MoMo message here and I\'ll match it\n• or reply *#' + n + ' your message* if something is wrong';
    }
  }
  let reply = String(out.reply || '').trim() || 'Thank you! We will get back to you shortly.';
  if (confirmed) reply += '\n\n✅ ' + confirmed;
  c.msgs.push({ r: 'a', t: reply, at: DEPS.now() });

  if (out.handoff) {
    const n = (shop.n = (shop.n || 0) + 1);
    shop.hand.push({ n, wa: c.wa, name: c.name, q: clip(out.handoff, 400), at: DEPS.now(), open: true });
    await sendText(process.env.OWNER_WA, '🙋 *Needs you #' + n + '*: ' + (c.name || '+' + c.wa) + ' (+' + c.wa + ')\n' + out.handoff + '\n\nReply *#' + n + ' your answer* and I will send it to them from the shop.');
  }
  if (payNote) await sendText(process.env.OWNER_WA, payNote);
  c.waiting = null; await saveChat(pid, c);
  await humanPause(m.from, reply); counted(shop); await sendText(m.from, reply);
  return { reply, out };
}

// A payment the owner pasted matches what this customer sent: record the sale
export function confirmClaim(shop, c, tid, p) {
  const cl = c.claims.find(x => x.tid === tid); if (!cl || cl.ok) return null;
  cl.ok = true; c.stage = 'paid';
  for (const h of shop.hand || []) if (h.kind === 'pay' && h.tid === tid) h.open = false;
  const items = ((cl.order || c.order || {}).items || []).map(i => (i.qty > 1 ? i.qty + ' × ' : '') + i.name).join(', ');
  shop.sales.push({ at: p.at || DEPS.now(), day: p.day, tid, amount: p.amount, customer: c.name || '', wa: c.wa, items, cost: costSale(shop, (cl.order || c.order || {}).items), note: '' });
  p.used = true;
  return 'Payment of ' + ugx(p.amount) + ' confirmed by the shop. Thank you!';
}

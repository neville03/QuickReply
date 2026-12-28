// The owner talks to QuickReply in WhatsApp: set up the shop, read the report, check payments,
// answer the customers the agent passed on, and ask questions about the day.
import { ask } from './ai.js';
import { sendText, sendDoc, media } from './wa.js';
import { DEPS, clip, ugx, dayOf } from './deps.js';
import { saveChat, loadChat, allChats, profileText } from './shop.js';
import { report } from './report.js';
import { reconcile, saveRecon, looksLikeMomo } from './recon.js';
import { followUps } from './follow.js';
import { confirmClaim } from './customer.js';
import { canFollow, followMax } from './safety.js';
import { readExpenses, readBack, saveBooks, spendList, removeSpend, booksData, costSale } from './books.js';
import { readBrand, readDoc, addDoc, findDoc, docUrl, docName, docLine, docTotal, saveLogo } from './docs.js';
import { get, put } from './db.js';

const WELCOME = `👋 Hi! I'm QuickReply. I'll answer your customers on this number, day and night, using your real prices.

To set me up, send me (as text or a photo of your price list):
• the shop's name and what you sell, with prices
• your location and delivery fees
• your mobile money number

I'll read it back to you, and you reply *OK*. Send *help* any time to see what else I can do.`;

const HELP = `*QuickReply* is answering your customers on this number.

You can send me:
• Your price list, location, delivery fees and MoMo number (text or a photo) to set up or change the shop
• *report*: today's report
• *follow up*: follow up the customers who went quiet
• What you paid for, by text or voice note ("transport 20k, rent 1m"): I keep your books
• *expenses*: this month's spending, and *remove 3* to take one out
• "Make a quotation for …" (text or voice note): a branded PDF. Then *invoice 14* and *receipt 31*
• Your logo, colours, TIN and bank details: for your quotations and invoices
• *documents*: your recent quotations, invoices and receipts
• Your MoMo messages, pasted: I check them against the orders
• *#3 your answer*: reply to a customer I passed to you
• *sheet*: your sales sheet (opens in Excel)
• *profile*: what I tell customers
• *#customer*: try it yourself as a customer (send *#owner* to come back)
• Or just ask, e.g. "who hasn't paid?"`;

const SETUP = `You set up a small Ugandan shop's WhatsApp sales assistant from what the owner sends (text, a photo of a price list, or a voice note).
Merge it into the current details (keep what is not changed, including each product's cost and stock). Prices are numbers in UGX. "cost" is what one unit costs the shop to buy, only when the owner says it ("Calpol costs me 9,000"). Never invent anything the owner did not give.
JSON: {"profile": {"name": "", "about": "one line", "location": "", "hours": "", "products": [{"name": "", "price": 0, "cost": null, "stock": null, "note": ""}], "delivery": "fees by area, as text", "momo": [{"network": "MTN or Airtel", "number": "", "name": "the name the number is registered in, exactly as the owner wrote it (customers see it when paying)"}], "other": "anything else customers should know"},
 "missing": ["the important things still missing, from: name, products with prices, location, delivery, mobile money number, the name the mobile money number is registered in"]}`;

const ROUTER = `You are QuickReply, the WhatsApp assistant of a small Ugandan shop, talking to the OWNER.
Decide what the owner's message is:
- "setup": it gives or changes shop details (products, selling or buying prices, location, hours, delivery, payment numbers, policies)
- "expense": it tells you about money the shop PAID OUT (stock bought, transport, rent, electricity, salaries, airtime...), or corrects payments waiting for OK, or a photo of a receipt
- "momo": a photo or text of mobile money messages showing payments the shop RECEIVED
- "brand": the business's logo (a photo of it), brand colours, TIN, bank details, address or email for its documents
- "document": a request to make a quotation, invoice or receipt for a client
- "question": a question about customers, sales, leads or the day (answer it from the data; be specific, short, use names and numbers; never invent)
- "other": anything else (answer briefly and helpfully)
The data has the shop's customers, sales, spending and products (with buying prices and stock): use it for questions about profit, costs and stock.
JSON: {"intent": "setup|expense|momo|brand|document|question|other", "heard": "for a voice note: what the owner said, written out", "answer": "your WhatsApp reply for question/other"}`;

export async function handleOwner(shop, m) {
  const t = String(m.text || '').trim(), low = t.toLowerCase();
  const say = msg => sendText(m.from, msg);
  const sendTheDoc = async (d, after) => { await sendDoc(m.from, docUrl(shop.pid, d.ref), docName(d), docLine(d)); return after ? say(after + (d.kind === 'quote' || d.kind === 'invoice' ? '\nForward the PDF to your client, or send *documents* to see them all.' : '')) : true; };
  const files = [];
  if (m.mediaId) { try { files.push(await media(m.mediaId)); } catch (x) { console.error(x.message); } }

  // answer a customer the agent passed on: "#3 yes, 10% off for 20 sets"
  const hm = t.match(/^#(\d+)\s+([\s\S]+)/);
  if (hm) {
    const h = (shop.hand || []).find(x => x.n === Number(hm[1]));
    if (!h) return say('I can\'t find #' + hm[1] + '. Send *report* to see what needs you.');
    const c = await loadChat(shop.pid, h.wa);
    let text = hm[2].trim();
    // "#3 paid": the owner saw the money, so the payment is confirmed without pasting the MoMo message
    if (h.kind === 'pay' && /^(paid|ok|okay|yes|confirm(ed)?|received|seen|it'?s there)\W*$/i.test(text)) {
      const cl = c.claims.find(x => x.tid === h.tid);
      if (!cl || cl.ok) { h.open = false; return say('That payment is already confirmed.'); }
      const p = { tid: h.tid, amount: cl.amount, from: c.name || '', at: DEPS.now(), day: dayOf(DEPS.now()), used: false, byOwner: true };
      shop.payments = (shop.payments || []).concat(p);
      const msg = confirmClaim(shop, c, h.tid, p);
      c.msgs.push({ r: 'a', t: msg, at: DEPS.now() }); await saveChat(shop.pid, c); await sendText(h.wa, msg);
      return say('✅ Confirmed. I told ' + (h.name || '+' + h.wa) + ' and saved ' + ugx(cl.amount) + ' to your sales sheet.');
    }
    try { const o = await ask('relay', { system: 'Turn the shop owner\'s answer into a short, warm WhatsApp reply to the customer, written as the shop. Keep every fact exactly; add nothing. Use the customer\'s language. JSON: {"text": "..."}', input: { customer_asked: h.q, owner_answer: text, conversation: c.msgs.slice(-6).map(x => (x.r === 'c' ? 'Customer: ' : 'Shop: ') + x.t) } }); if (o.text) text = String(o.text); } catch (x) { }
    c.msgs.push({ r: 'o', t: text, at: DEPS.now() }); await saveChat(shop.pid, c); await sendText(h.wa, text);
    h.open = false;
    return say('Sent to ' + (h.name || '+' + h.wa) + ':\n"' + clip(text, 600) + '"');
  }

  if (/^(ok|okay|yes|save|confirm)\b/i.test(t) && t.length < 40) {
    if (shop.brandPending && (shop.awaiting === 'brand' || (!shop.pending && !shop.recon && !shop.pendingExp))) {
      shop.brand = shop.brandPending; shop.brandPending = null;
      const lp = await get('logo-pending:' + shop.pid); if (lp) { await saveLogo(shop.pid, lp); await put('logo-pending:' + shop.pid, null); shop.brand.hasLogo = true; }
      return say('Saved ✅ Your quotations, invoices and receipts will look like that.\n\nTry it: "Make a quotation for Kampala Family Clinic: 50 Panadol Extra, delivery to Kira".');
    }
    if (shop.pendingExp && (shop.awaiting === 'exp' || (!shop.pending && !shop.recon))) return say(saveBooks(shop));
    if (shop.pending) { shop.profile = shop.pending; shop.pending = null; return say('Saved ✅ I now answer your customers with these details, day and night.\n\nSend *help* to see what else I can do.'); }
    if (shop.recon) { const n = await saveRecon(shop, sendText); return say('Saved ' + n + ' payment' + (n === 1 ? '' : 's') + ' to your sales sheet' + (n ? ' and told the customers their payment is confirmed.' : '.') + '\nSend *sheet* to open it.'); }
  }
  if (/^(help|menu|\?)$/.test(low)) return say(HELP);
  if (/^report\b/.test(low)) return say(await report(shop));
  if (/^follow[\s-]?ups?\b/.test(low)) {
    const done = await followUps(shop, 60e3);
    return say(done.length ? 'Followed up ' + done.length + ': ' + done.join(', ') + '. I\'ll tell you who replies.' : canFollow(shop) ? 'Nobody to follow up right now: everyone who went quiet has had a follow-up, or is waiting less than a minute.' : 'Today\'s follow-up limit (' + followMax() + ') is reached, to keep this number safe. Try again tomorrow.');
  }
  if (/^(sheet|sheets|excel|sales|books)\b/.test(low)) {
    const base = (process.env.PUBLIC_URL || '') + '/api/sheet?key=' + encodeURIComponent(process.env.SHEET_KEY || '');
    const today = shop.sales.filter(s => dayOf(s.at) === dayOf(DEPS.now()));
    return say('*Your books* (' + shop.sales.length + ' sales, ' + ugx(today.reduce((a, s) => a + s.amount, 0)) + ' today)\n\n📈 Sales, with cost and profit:\n' + base + '\n\n💸 Spending:\n' + base + '&tab=spending\n\nThey open in Excel. For a Google Sheet that updates itself: make a new sheet, and in cell A1 type =IMPORTDATA("the link"). Use one tab for each link.');
  }

  if (/^(expenses|spending|costs)\W*$/.test(low)) return say(spendList(shop) + '\n\n💸 All your spending as a sheet (opens in Excel):\n' + (process.env.PUBLIC_URL || '') + '/api/sheet?key=' + encodeURIComponent(process.env.SHEET_KEY || '') + '&tab=spending');
  if (/^(documents|docs|quotations|quotes|invoices|receipts)\W*$/.test(low)) {
    const ds = (shop.docs || []).slice(-12).reverse();
    return say(ds.length ? '*Your recent documents*\n' + ds.map(d => '• ' + docLine(d)).join('\n') + '\n\nSend *send QT-0014* to get one again.' : 'No documents yet. Try: "Make a quotation for Kampala Family Clinic: 50 Panadol Extra, delivery to Kira".');
  }
  const again = t.match(/^(?:send|resend|show)\s+((?:QT|INV|RCPT)-?\d+)\W*$/i);
  if (again) { const r = again[1].toUpperCase().replace(/^([A-Z]+)-?0*(\d+)$/, (_, k, n) => k + '-' + String(n).padStart(4, '0')); const d = (shop.docs || []).find(x => x.ref === r); return d ? sendTheDoc(d) : say('I can\'t find ' + r + '. Send *documents* to see the list.'); }
  const conv = t.match(/^(invoice|receipt)\s+(?:for\s+|from\s+)?(?:(QT|INV)-?)?0*(\d+)\W*$/i);
  if (conv) {
    const to = conv[1].toLowerCase(), fromKind = conv[2] ? (conv[2].toUpperCase() === 'QT' ? 'quote' : 'invoice') : to === 'invoice' ? 'quote' : 'invoice';
    const src = findDoc(shop, fromKind, Number(conv[3]));
    if (!src) return say('I can\'t find ' + (fromKind === 'quote' ? 'quotation QT-' : 'invoice INV-') + String(conv[3]).padStart(4, '0') + '. Send *documents* to see the list.');
    if (to === 'receipt') {
      if (src.paid) return say(src.ref + ' is already paid. Send *documents* to find its receipt.');
      const amount = docTotal(src), now = DEPS.now();
      src.paid = { amount, at: now, how: 'mobile money or cash' };
      const d = addDoc(shop, 'receipt', { client: src.client, items: src.items, delivery: src.delivery, paid: { amount, at: now, how: '' } }, src.ref);
      shop.sales.push({ at: now, day: dayOf(now), tid: d.ref, amount, customer: src.client.name, wa: '', items: src.items.map(i => (i.qty > 1 ? i.qty + ' × ' : '') + i.name).join(', '), cost: costSale(shop, src.items), note: 'Invoice ' + src.ref });
      return sendTheDoc(d, 'Saved to your sales sheet.');
    }
    const d = addDoc(shop, 'invoice', { client: src.client, items: src.items, delivery: src.delivery, note: src.note, due_days: 7 }, src.ref);
    return sendTheDoc(d, 'When they pay, send *receipt ' + d.n + '*: I\'ll make the receipt and record the sale.');
  }
  const rm = low.match(/^(remove|delete)\s+(?:expense\s+)?#?(\d+)\W*$/); if (rm) return say(removeSpend(shop, Number(rm[2])));
  if (/^profile\b/.test(low)) return say(profileText(shop.profile, { owner: true }) + '\n\nSend changes any time, e.g. "Oud Royale is now 90,000".');

  // pasted MoMo messages, or a screenshot of them once the shop is set up
  if (looksLikeMomo(t) || (files.length && shop.profile && /momo|airtel|payment|statement/i.test(t))) return say(await reconcile(shop, t, files));

  // and anything else: setup, spending, payments received, or a question (voice notes and photos too)
  let intent = 'setup', heard = '';
  if (shop.profile) {
    try {
      const chats = await allChats(shop.pid);
      const data = { shop: shop.profile.name, today: dayOf(DEPS.now()), customers: chats.slice(-60).map(c => ({ name: c.name || '+' + c.wa, stage: c.stage, products: c.products, order: c.order, claims: c.claims.map(x => ({ tid: x.tid, amount: x.amount, confirmed: x.ok })), last: (c.msgs[c.msgs.length - 1] || {}).at ? new Date(c.msgs[c.msgs.length - 1].at + 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '' })),
        sales: shop.sales.slice(-60).map(x => ({ day: dayOf(x.at), customer: x.customer, items: x.items, amount: x.amount, cost: x.cost })), books: booksData(shop), waiting_for_ok: shop.pendingExp ? 'payments' : shop.pending ? 'shop details' : null };
      const r = await ask('owner', { system: ROUTER, input: { owner_says: t || '(see the attached ' + (m.type === 'audio' ? 'voice note' : m.type === 'image' ? 'photo' : 'file') + ')', data }, files });
      intent = r.intent || 'other'; heard = String(r.heard || '');
      if (intent === 'momo') return say(await reconcile(shop, t || heard, files));
      if (intent === 'brand') {
        const { brand, logo } = await readBrand(shop, t || heard, heard ? [] : files);
        shop.brandPending = brand; shop.awaiting = 'brand';
        if (logo) await put('logo-pending:' + shop.pid, { mime: logo.mime, data: logo.data });
        await sendDoc(m.from, docUrl(shop.pid, 'SAMPLE') + '&v=' + DEPS.now(), 'Sample quotation.pdf', 'Here\'s how your quotations, invoices and receipts will look.');
        return say('Your letterhead:\n' + [logo || brand.hasLogo || await get('logo-pending:' + shop.pid) ? '• Logo ✓' : '• No logo yet: send a photo of it', '• Colour ' + (brand.color || 'not set'), brand.address && '• ' + brand.address, brand.phone && '• ' + brand.phone, brand.email && '• ' + brand.email, brand.tin && '• TIN ' + brand.tin, brand.bank && '• Bank: ' + brand.bank].filter(Boolean).join('\n') + '\n\nReply *OK* to use it, or tell me what to change.');
      }
      if (intent === 'document') {
        const D = await readDoc(shop, t || heard, heard ? [] : files);
        if (D.question) return say('Before I make it: ' + D.question);
        const d = addDoc(shop, D.kind, D);
        return sendTheDoc(d, d.kind === 'quote' ? 'When they accept, send *invoice ' + d.n + '* and I\'ll turn it into an invoice.' : d.kind === 'invoice' ? 'When they pay, send *receipt ' + d.n + '*.' : '');
      }
      if (intent === 'expense') {
        const P = await readExpenses(shop, t || heard, heard ? [] : files);
        if (!P.items.length) return say(P.question || 'I couldn\'t find any amounts in that. Try e.g. "transport 20,000, rent 1,000,000".');
        if (!P.heard && heard) P.heard = heard;
        shop.pendingExp = P; shop.awaiting = 'exp';
        if (/\b(ok|okay|save it)\W*$/i.test(t) && !P.question) return say(saveBooks(shop));   // "Rent is for January. OK"
        return say(readBack(shop, P));
      }
      if (intent !== 'setup') return say(String(r.answer || 'Sorry, I didn\'t get that. Send *help* to see what I can do.'));
    } catch (x) { console.error('router failed', x.message); return say('Sorry, I couldn\'t process that just now. Please try again in a minute.'); }
  }
  if (!t && !files.length) return say(HELP);
  // a new owner saying hello: explain what to send, without the AI
  if (!shop.profile && !shop.pending && !files.length && /^(hi+|hello|hey|hallo|good (morning|afternoon|evening)|start|oli otya|habari|mambo)\W*$/i.test(t.trim()))
    return say(WELCOME);
  let s;
  try { s = await ask('setup', { system: SETUP, input: { current: shop.pending || shop.profile || null, owner_sent: t || heard || '(see the attached file)' }, files: heard ? [] : files }); }
  catch (x) { console.error('setup failed', x.message); return say('Sorry, I couldn\'t process that just now. Please try again in a minute.'); }
  // buying prices and stock are the books' business: keep them even if the AI left them out
  for (const p of (s.profile && s.profile.products) || []) {
    const old = ((shop.profile || {}).products || []).find(x => x.name.toLowerCase() === String(p.name || '').toLowerCase());
    if (old && !(Number(p.cost) > 0) && Number(old.cost) > 0) p.cost = old.cost;
    if (old && p.stock == null && old.stock != null) p.stock = old.stock;
  }
  shop.pending = s.profile; shop.awaiting = 'profile';
  const miss = (s.missing || []).filter(Boolean);
  return say((shop.profile ? 'Here are your updated details:' : 'Welcome to QuickReply 👋 Here is what I will tell your customers:') + '\n\n' + profileText(s.profile, { owner: true }) + (miss.length ? '\n\n*Still missing:* ' + miss.join(', ') + '. Send them, or reply OK to start without.' : '\n\nReply *OK* to save, or tell me what to change.'));
}

export { HELP };

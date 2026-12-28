// The shop's books, kept from WhatsApp: what the owner spends (by text or voice note), buying prices, stock and profit.
//   shop.spend:    everything paid out: { id, at, day, month, type: 'stock' | 'expense', category, what, amount, product, qty }
//                  type 'stock' is stock bought (and the transport to bring it): not a cost until it is sold.
//                  type 'expense' is a running cost (rent, electricity, salaries...), counted in its month.
//   product.cost:  what one unit costs the shop (with transport), kept as an average as new stock comes in.
//   sale.cost:     the cost of what was sold, when every item has a buying price.
import { ask } from './ai.js';
import { DEPS, clip, ugx, dayOf } from './deps.js';

const money = n => n < 0 ? '−' + ugx(-n) : ugx(n);
export const monthOf = ms => dayOf(ms).slice(0, 7);
const monthName = m => new Date(Date.parse(m + '-15T12:00:00Z')).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const CATS = ['stock', 'transport', 'rent', 'utilities', 'salaries', 'airtime', 'marketing', 'repairs', 'supplies', 'licences', 'tax', 'other'];
const LABEL = { transport: 'Transport', rent: 'Rent', utilities: 'Utilities', salaries: 'Salaries', airtime: 'Airtime & data', marketing: 'Marketing', repairs: 'Repairs', supplies: 'Shop supplies', licences: 'Licences & fees', tax: 'Tax', other: 'Other', stock: 'Stock' };
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const findProduct = (shop, name) => {
  const ps = (shop.profile || {}).products || [], n = norm(name); if (!n) return null;
  return ps.find(p => norm(p.name) === n) || ps.find(p => norm(p.name).startsWith(n) || n.startsWith(norm(p.name))) || null;
};

const EXPENSES = `You keep the books of a small Ugandan shop. The OWNER tells you what they paid for (in text or a voice note, in English, Luganda or Swahili).
Turn it into a list of payments. Amounts are numbers in UGX ("600k" = 600000, "one million" = 1000000, "1.2m" = 1200000).
- Stock the shop bought to sell: type "stock", category "stock", the product's name (use the name from the shop's product list when it is the same product), the quantity in selling units (strips, bottles, packs) and the total paid.
- Transport, delivery or other costs of bringing that stock: type "stock", category "transport", for_stock true.
- Everything else is a running cost: type "expense", with a category from: ${CATS.filter(c => c !== 'stock').join(', ')}.
- Rent, salaries and other monthly bills: set "month" (YYYY-MM) when the owner says which month it is for; otherwise null.
- If there are already payments waiting for the owner's OK, the owner may be correcting them: return the whole corrected list.
- Never invent a payment or an amount. If an amount or quantity is unclear, still list it and ask one short question.
JSON: {"heard": "what the owner said, in one line (write out a voice note)", "items": [{"type": "stock|expense", "category": "", "what": "short description", "amount": 0, "product": null, "qty": null, "for_stock": false, "month": null}], "question": null}`;

export async function readExpenses(shop, text, files) {
  const products = ((shop.profile || {}).products || []).map(p => p.name);
  const out = await ask('expenses', { system: EXPENSES, input: { today: dayOf(DEPS.now()), owner_says: text || '(see the attached voice note or photo)', products, waiting_for_ok: shop.pendingExp ? shop.pendingExp.items : null }, files });
  const items = (out.items || []).filter(x => x && Number(x.amount) > 0).map(x => ({
    type: x.type === 'stock' ? 'stock' : 'expense', category: CATS.includes(x.category) ? x.category : 'other', what: clip(x.what || x.category || '', 80),
    amount: Math.round(Number(x.amount)), product: x.product ? clip(x.product, 80) : null, qty: Number(x.qty) > 0 ? Number(x.qty) : null,
    for_stock: !!x.for_stock || (x.type === 'stock' && x.category !== 'stock'), month: /^\d{4}-\d{2}$/.test(String(x.month || '')) ? x.month : null
  }));
  return { items, question: out.question ? clip(out.question, 200) : null, heard: clip(out.heard || '', 300) };
}

// What one unit of each product bought now costs, with the transport shared out by value
function unitCosts(items) {
  const stock = items.filter(x => x.category === 'stock' && x.qty), extra = items.filter(x => x.for_stock && x.category !== 'stock').reduce((a, x) => a + x.amount, 0);
  const base = stock.reduce((a, x) => a + x.amount, 0);
  return stock.map(x => ({ item: x, unit: Math.round((x.amount + (base ? extra * x.amount / base : 0)) / x.qty) }));
}

export function readBack(shop, P) {
  const L = [P.heard ? '🎙 _"' + P.heard + '"_\n' : '', 'Here\'s what I have:'];
  let total = 0;
  P.items.forEach((x, i) => {
    total += x.amount;
    const note = x.category === 'stock' ? (x.qty ? x.qty + ' units · ' : '') + 'added to stock, not a cost until sold'
      : x.for_stock ? 'added to the stock\'s cost' : (LABEL[x.category] || x.category) + (x.month ? ' · for ' + monthName(x.month) : /rent|salaries/.test(x.category) ? ' · which month is it for? (otherwise ' + monthName(monthOf(DEPS.now())) + ')' : '');
    L.push((i + 1) + '. ' + (x.category === 'stock' && x.product ? 'Stock: ' + x.product : x.what) + ': *' + ugx(x.amount) + '*\n    _' + note + '_');
  });
  L.push('*Total paid out: ' + ugx(total) + '*');
  for (const { item, unit } of unitCosts(P.items)) {
    const p = findProduct(shop, item.product), price = p && Number(p.price);
    L.push('', '📦 ' + (p ? p.name : item.product) + ' costs you *' + ugx(unit) + '* each' + (P.items.some(x => x.for_stock && x.category !== 'stock') ? ' (with transport)' : '') + '.' +
      (price ? (price > unit ? ' You sell at ' + ugx(price).slice(4) + ', so you make *' + ugx(price - unit).slice(4) + '* each (' + Math.round((price - unit) / price * 100) + '%).' : ' ⚠️ You sell at ' + ugx(price).slice(4) + ', which is not more than it costs you.') : ''));
  }
  if (P.question) L.push('', '❓ ' + P.question);
  L.push('', 'Reply *OK* to save, or tell me what to change.');
  return L.join('\n').replace(/^\n/, '');
}

// OK: write it into the books and update stock and buying prices
export function saveBooks(shop) {
  const P = shop.pendingExp; if (!P) return null;
  shop.spend = shop.spend || []; shop.en = shop.en || 0;
  const now = DEPS.now(), lines = [];
  for (const x of P.items) shop.spend.push({ id: ++shop.en, at: now, day: dayOf(now), month: x.month || monthOf(now), type: x.type, category: x.category, what: x.what, amount: x.amount, product: x.product, qty: x.qty });
  for (const { item, unit } of unitCosts(P.items)) {
    let p = findProduct(shop, item.product);
    if (!p && shop.profile) { p = { name: item.product, price: null, stock: null, note: '' }; (shop.profile.products = shop.profile.products || []).push(p); lines.push('➕ New product added: ' + p.name + ' (send its selling price so I can tell customers)'); }
    if (!p) continue;
    const had = Number(p.stock) > 0 ? Number(p.stock) : 0;
    p.cost = had && Number(p.cost) > 0 ? Math.round((had * p.cost + item.qty * unit) / (had + item.qty)) : unit;
    p.stock = had + item.qty;
    lines.push('📦 ' + p.name + ': ' + p.stock + ' in stock, costing you ' + ugx(p.cost) + ' each');
  }
  shop.pendingExp = null;
  const run = P.items.filter(x => x.type === 'expense').reduce((a, x) => a + x.amount, 0), stock = P.items.filter(x => x.type === 'stock').reduce((a, x) => a + x.amount, 0);
  const m = monthOf(now), monthRun = runningCosts(shop, m);
  return ['Saved ✅ ' + P.items.length + ' payment' + (P.items.length === 1 ? '' : 's') + ': ' + [stock ? ugx(stock) + ' of stock' : '', run ? ugx(run) + ' of running costs' : ''].filter(Boolean).join(' and ') + '.', ...lines,
    ...P.items.filter(x => x.type === 'expense' && x.month && x.month !== m).map(x => '🗓 ' + x.what + ' is counted in ' + monthName(x.month) + '.'),
    '', 'Running costs in ' + monthName(m) + ' so far: *' + ugx(monthRun) + '*.', 'Send *expenses* to see them all.'].join('\n');
}

export const runningCosts = (shop, m) => (shop.spend || []).filter(x => x.type === 'expense' && x.month === m).reduce((a, x) => a + x.amount, 0);

// A sale's cost from the order's items, and stock goes down. null when an item has no buying price.
export function costSale(shop, items) {
  let cost = 0, known = true;
  for (const i of items || []) {
    const p = findProduct(shop, i.name), q = Number(i.qty) || 1;
    if (!p) { if (!/deliver/i.test(i.name)) known = false; continue; }
    if (Number(p.cost) > 0) cost += p.cost * q; else known = false;
    if (p.stock != null && Number.isFinite(Number(p.stock))) p.stock = Math.max(0, Number(p.stock) - q);
  }
  return (items || []).length && known ? Math.round(cost) : null;
}

// "expenses": this month's payments, numbered
export function spendList(shop, m = monthOf(DEPS.now())) {
  const xs = (shop.spend || []).filter(x => x.month === m || (x.type === 'stock' && monthOf(x.at) === m));
  if (!xs.length) return 'Nothing recorded for ' + monthName(m) + ' yet. Tell me what you paid for, by text or voice note, e.g. "transport 20,000, airtime 10,000".';
  const by = {};
  for (const x of xs.filter(x => x.type === 'expense')) by[x.category] = (by[x.category] || 0) + x.amount;
  const L = ['*Spending in ' + monthName(m) + '*'];
  for (const x of xs) L.push('#' + x.id + ' ' + x.day.slice(8) + '/' + x.day.slice(5, 7) + ' · ' + (x.type === 'stock' ? (x.category === 'stock' ? 'Stock: ' + (x.product || x.what) + (x.qty ? ' × ' + x.qty : '') : x.what + ' (for stock)') : x.what) + ': ' + ugx(x.amount));
  L.push('', '*Running costs: ' + ugx(runningCosts(shop, m)) + '*');
  for (const [c, a] of Object.entries(by).sort((a, b) => b[1] - a[1])) L.push('• ' + (LABEL[c] || c) + ': ' + ugx(a));
  const st = xs.filter(x => x.type === 'stock').reduce((a, x) => a + x.amount, 0); if (st) L.push('• Stock bought: ' + ugx(st) + ' (not a cost until sold)');
  L.push('', 'Reply *remove ' + xs[xs.length - 1].id + '* to take one out.');
  return L.join('\n');
}

export function removeSpend(shop, id) {
  const i = (shop.spend || []).findIndex(x => x.id === id); if (i < 0) return 'I can\'t find #' + id + '. Send *expenses* to see the list.';
  const [x] = shop.spend.splice(i, 1);
  if (x.category === 'stock' && x.qty) { const p = findProduct(shop, x.product); if (p && p.stock != null) p.stock = Math.max(0, Number(p.stock) - x.qty); }
  return 'Removed #' + id + ': ' + x.what + ', ' + ugx(x.amount) + '.' + (x.category === 'stock' ? ' Stock was reduced by ' + (x.qty || 0) + '; the buying price stays as it was.' : '');
}

// The money part of the evening report
export function profitLines(shop, day) {
  const sales = (shop.sales || []).filter(s => dayOf(s.at) === day), m = day.slice(0, 7);
  const sum = xs => xs.reduce((a, s) => a + (Number(s.amount) || 0), 0);
  const gross = xs => { const k = xs.filter(s => s.cost != null); return { sales: sum(k), profit: sum(k) - k.reduce((a, s) => a + s.cost, 0), missing: xs.length - k.length }; };
  const L = [], t = gross(sales), mo = (shop.sales || []).filter(s => dayOf(s.at).slice(0, 7) === m), g = gross(mo), run = runningCosts(shop, m);
  const paid = (shop.spend || []).filter(x => x.day === day);
  if (!sales.length && !paid.length && !mo.length && !run) return L;
  L.push('', '*Money today*');
  L.push('💵 Sales confirmed: *' + ugx(sum(sales)) + '*' + (t.sales ? ' · profit on them: *' + ugx(t.profit) + '*' : ''));
  if (paid.length) L.push('💸 Paid out: ' + ugx(paid.reduce((a, x) => a + x.amount, 0)) + ' (' + paid.map(x => x.category === 'stock' ? 'stock' : (LABEL[x.category] || x.category).toLowerCase()).filter((v, i, a) => a.indexOf(v) === i).join(', ') + ')');
  L.push('', '*' + monthName(m) + ' so far*', 'Sales: ' + ugx(sum(mo)), 'Profit on sales: ' + money(g.profit) + (g.missing ? ' (' + g.missing + ' sale' + (g.missing === 1 ? '' : 's') + ' without a buying price left out)' : ''), 'Running costs: −' + ugx(run), '*Net profit: ' + money(g.profit - run) + '*');
  if (g.missing) L.push('_Tell me what things cost you, e.g. "Calpol costs me 9,000", so every sale counts._');
  const low = ((shop.profile || {}).products || []).filter(p => p.stock != null && Number(p.stock) <= 5);
  if (low.length) L.push('', '⚠️ Running low: ' + low.map(p => p.name + ' (' + p.stock + ' left)').join(', '));
  return L;
}

// For the owner's questions: a short summary of the books
export function booksData(shop) {
  const m = monthOf(DEPS.now()), by = {};
  for (const x of (shop.spend || []).filter(x => x.month === m && x.type === 'expense')) by[x.category] = (by[x.category] || 0) + x.amount;
  return { month: m, running_costs_by_category: by, recent_payments: (shop.spend || []).slice(-40).map(x => ({ day: x.day, type: x.type, category: x.category, what: x.what, amount: x.amount, product: x.product, qty: x.qty, for_month: x.month })),
    products: ((shop.profile || {}).products || []).map(p => ({ name: p.name, selling_price: p.price, buying_price: p.cost || null, stock: p.stock })) };
}

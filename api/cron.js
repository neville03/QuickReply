// Every evening (vercel.json: 17:00 UTC = 8 pm in Kampala): follow up quiet leads, then send the owner the report.
import { loadShop, saveShop } from '../lib/shop.js';
import { PHONE_ID, sendText } from '../lib/wa.js';
import { followUps } from '../lib/follow.js';
import { report } from '../lib/report.js';
import { autoFollow } from '../lib/safety.js';

export default async function handler(req, res) {
  if (process.env.CRON_SECRET && req.headers.authorization !== 'Bearer ' + process.env.CRON_SECRET) { res.statusCode = 401; return res.end('Not allowed'); }
  const shop = await loadShop(PHONE_ID());
  if (!shop.profile) { res.statusCode = 200; return res.end('Not set up'); }
  const done = autoFollow() ? await followUps(shop) : [];   // on WasenderAPI the owner sends "follow up" instead
  await saveShop(shop);
  await sendText(process.env.OWNER_WA, await report(shop));
  res.statusCode = 200; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, followed: done.length }));
}

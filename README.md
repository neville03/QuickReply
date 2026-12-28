# QuickReply

A WhatsApp sales agent for small businesses in Uganda. It:

- answers every customer on the shop's own WhatsApp number, day and night, using only the shop's own prices and details;
- follows up once on customers who asked but went quiet;
- passes anything it can't answer (discounts, big orders, complaints) to the owner, and sends the owner's answer back;
- reads payment screenshots and payment messages from customers, and never says a payment is confirmed until the owner's own MoMo messages show it;
- checks the owner's pasted MoMo messages against those payments by transaction ID, and flags money with no order and orders with no money;
- sends the owner a report every evening (who wrote, who bought, most-asked products, what needs them), and answers questions like "who hasn't paid?";
- keeps a sales sheet that opens in Excel or Google Sheets.

The owner sets everything up by chatting on WhatsApp: send the price list (text or a photo), location, delivery fees and MoMo number, then reply OK.

## How it is built

Plain Node.js on Vercel, no framework and no dependencies.

| File | What it does |
|---|---|
| `api/webhook.js` | Meta calls it for every message. Messages from `OWNER_WA` go to the owner's assistant; everyone else is a customer. |
| `lib/customer.js` | The sales agent. |
| `lib/owner.js` | The owner's assistant: setup, `#3 answer`, report, follow up, MoMo check, sheet, questions. |
| `lib/recon.js` | Matches pasted MoMo messages to customers' payments. |
| `lib/report.js` | The evening report. |
| `lib/follow.js` | One follow-up per quiet lead, inside WhatsApp's free 24-hour window. |
| `api/cron.js` | 8 pm Kampala: follow-ups, then the report to the owner. |
| `api/sheet.js` | The sales sheet as CSV. |
| `lib/wasender.js` | WasenderAPI: the same sending and receiving on a QR-linked number. |
| `lib/books.js` | The books: expenses, buying prices, stock and profit. |
| `lib/docs.js`, `api/doc.js` | Branded quotations, invoices and receipts as PDFs (pdf-lib). |
| `lib/ai.js` | Gemini (also reads photos, screenshots and voice notes); Groq as a fallback for text. |
| `lib/db.js` | One Supabase table, `qr_kv` (see `schema.sql`). |

Tests: `npm test` plays a whole day at a shop with WhatsApp, the AI and the store simulated.

## Keeping the books (owner, in WhatsApp)

The owner tells QuickReply what they paid for, by text or voice note ("bought 250 Panadol for 600k, transport 50k, rent 1m"). It reads the list back, and *OK* saves it (`lib/books.js`):

- **Stock** goes into stock, with the transport to bring it added to its cost, so each product gets a buying price (averaged as new stock comes in). It is not a cost until it is sold.
- **Running costs** (rent, electricity, salaries, airtime...) count in their month; rent can be for next month.
- Each confirmed sale records its cost, so the evening report shows today's sales and profit on them, what was paid out, and the month's net profit. Low stock is flagged.
- *expenses* lists the month, *remove 5* takes one out, and questions like "how much did I spend on transport?" are answered from the books.
- *sheet* gives two links: sales (with cost and profit) and spending. They open in Excel, or stay live in Google Sheets with `=IMPORTDATA("link")`.

## Quotations, invoices and receipts (owner, in WhatsApp)

Branded PDFs, made in the chat (`lib/docs.js`, served by `api/doc.js`):

- **Letterhead, once:** the owner sends a photo of the logo, and the colour, TIN, bank details and address, by text or voice note. A sample PDF comes back; *OK* saves it.
- **"Make a quotation for Kampala Family Clinic: 50 Panadol Extra, 20 ORS, delivery to Kira"** (text or voice note): prices come from the price list, the delivery fee from the delivery details. If a price is missing, it asks instead of guessing. The PDF arrives in the chat to forward to the client.
- **invoice 14** turns quotation QT-0014 into an invoice (due in 7 days). **receipt 31** makes the receipt for INV-0031, marks it paid and records the sale (with its cost) in the books.
- **documents** lists the recent ones; **send QT-14** sends one again.
- Each PDF is made when its link is opened, from what is stored. The link carries a token (from `DOC_KEY`, or `SHEET_KEY` if that is not set), so other documents can't be guessed.

## Running it on WasenderAPI (while Meta is paused)

WasenderAPI links a normal WhatsApp number by QR code, like WhatsApp Web. When `WASENDER_API_KEY` is set, QuickReply sends and receives through it instead of Meta (set `WHATSAPP_PROVIDER=meta` to go back).

1. In WasenderAPI, create a session for the shop's number and scan the QR code with that phone (WhatsApp › Linked devices).
2. In the session's settings, set the webhook URL to `https://<your-vercel-address>/api/webhook`, turn on the event **messages.received** (and **messages.upsert** if offered), and copy the webhook secret.
3. In Vercel, add `WASENDER_API_KEY` (the session's API key) and `WASENDER_WEBHOOK_SECRET`, plus `OWNER_WA`, `GEMINI_API_KEY`, the two Supabase values, `SHEET_KEY`, `PUBLIC_URL` and `CRON_SECRET` from the table below. The `WHATSAPP_*` Meta values are not needed. Redeploy.
4. From the owner's phone (a different number from the linked one), send "hi" to the linked number and follow the setup.

Keeping the number safe (`lib/safety.js`). A number linked this way can still be banned by WhatsApp, so on WasenderAPI QuickReply:

- only answers people who wrote first, and spaces messages at least 1.2 seconds apart;
- shows "typing" and pauses 3 to 6 seconds before each reply to a customer, like a person would;
- does not send follow-ups on its own: the owner sends *follow up*, at most `FOLLOW_MAX_DAY` a day (default 10). `FOLLOWUPS=auto` makes the evening run send them too;
- stops answering customers after `WS_DAILY_MAX` messages in a day (default 300; use a lower number for a new number), tells the owner once, and lists who is waiting in the report;
- when someone says "stop" (or "don't message me", in English, Luganda or Swahili), says goodbye once and never follows up with them again.

Use a dedicated number (a spare SIM with WhatsApp Business), turn off the WhatsApp Business app's own greeting and away messages, and keep the phone charged and online.

## Setting it up for a demo

1. **Supabase.** Create a new project for QuickReply. In the SQL editor, run `schema.sql`. Copy the project URL and the service role key.
2. **Vercel.** Import this repository as a new project and add these environment variables:

   | Name | Value |
   |---|---|
   | `WHATSAPP_TOKEN` | The access token from the Meta app's WhatsApp › API Setup page (it lasts 24 hours; use a System User token later) |
   | `WHATSAPP_PHONE_ID` | The Phone number ID on the same page |
   | `WHATSAPP_APP_SECRET` | App settings › Basic › App secret |
   | `WHATSAPP_VERIFY_TOKEN` | Any password you make up |
   | `OWNER_WA` | The owner's WhatsApp number, digits only, e.g. 2567XXXXXXXX |
   | `GEMINI_API_KEY` | Gemini key (and/or `GROQ_API_KEY`) |
   | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | From step 1 |
   | `SHEET_KEY` | Any long random text: the password in the sales sheet link |
   | `PUBLIC_URL` | The Vercel address, e.g. https://quickreply.vercel.app |
   | `CRON_SECRET` | Any long random text |

3. **Meta.** In the app: WhatsApp › Configuration › Webhook. Callback URL `https://<your-vercel-address>/api/webhook`, verify token = `WHATSAPP_VERIFY_TOKEN`. Then subscribe to the **messages** field.
4. **Who can take part.** Meta's test number only talks to numbers on its list (up to 5). Add the owner's phone and each phone that will play a customer in WhatsApp › API Setup, and enter the codes they receive.
5. **Try it.** From the owner's phone, send "hi" to the test number and follow the setup. Then message the number from a customer phone, or send `#customer` from the owner's phone to play a customer (`#owner` to come back).

## Known limits of this demo

- One shop per deployment, and the owner talks to the shop's own number. The product will give owners a separate QuickReply number.
- Messages the shop starts more than 24 hours after a customer's last message need Meta-approved templates; the demo only follows up inside the 24 hours.
- Two messages arriving at exactly the same moment can overwrite each other's notes; fine for a demo, to be fixed before real shops use it.
- QuickBooks comes later; the sales sheet is the first step.

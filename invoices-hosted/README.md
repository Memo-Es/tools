# invoices-hosted

A connector that lets Claude make my invoices, estimates and receipts, added by its address like any other connector, with nothing installed on my computer.

## Why

[`../invoices-mcp`](../invoices-mcp) does the same thing from Claude Desktop, but it has to be built on each computer, needs a Chromium there, and is added by editing Claude's config file and restarting the app. This one runs on Vercel, so adding it is pasting an address into Claude's connector settings, the way I add the travel planner.

## Usage

Set it up once.

1. In Vercel, add a new project from this repo and set its Root Directory to `invoices-hosted`. The project for the tools site is a different one, and its Root Directory stays empty.
2. In the new project's Storage tab, create a Redis store and connect it to the project. The free one is enough. That adds `REDIS_URL`. An Upstash store works too, and adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` instead.
3. In Settings, Environment Variables, add `OWNER_PASSWORD`, which is the password you type when Claude connects. Then redeploy.
4. Open the project's address. If something above is missing, the page says which.
5. In Claude, go to Settings, Connectors, and add a custom connector with the address followed by `/mcp`. Claude opens a page that asks for the password.

Then ask for things in a chat. Start with your own details if they aren't saved yet: "set my sender details to ...". After that, "invoice Acme Studio for the website design, $2,200" is enough.

Tools, the same six as in `invoices-mcp`:

- **get_sender** your saved FROM details and the next invoice, estimate and receipt numbers.
- **set_sender** update them. They are saved for every document after.
- **list_clients** clients and people you have invoiced or issued a receipt to before.
- **create_invoice** a client and line items in, a link to the PDF out. Advances the invoice number.
- **create_estimate** a client and line items in, a link to the PDF out. It shows a valid until date (30 days unless `validForDays` says otherwise) and no bank details. Advances the estimate number.
- **create_receipt** a role (payee or payer), the other party, and either items or a flat amount. Advances the receipt number.

A client given by name alone reuses their saved address and tax id. The link opens the PDF and works for 30 days.

Settings, all in the Vercel project:

| | |
| --- | --- |
| `OWNER_PASSWORD` | required, the password for connecting |
| `REDIS_URL`, or `KV_REST_API_URL` and `KV_REST_API_TOKEN` | required, set by the Redis store |
| `INVOICES_URL` | optional, defaults to `https://tools.memoesparza.com/invoices/` |

To run it on a laptop:

```sh
npm install
npm run build
OWNER_PASSWORD=pick-one ALLOW_MEMORY_STORE=1 CHROMIUM_PATH=/path/to/chrome npm start
```

That serves it on http://localhost:3001. `ALLOW_MEMORY_STORE` keeps everything in memory, so it is forgotten when the server stops, and `CHROMIUM_PATH` points at a Chrome or Chromium you already have, which is used instead of the one that ships with the project. Point `INVOICES_URL` at `http://localhost:5173` while `npm run dev -w invoices` is running to try a change in the app before it is deployed.

## How it works

- It is a Next.js project with route handlers and no pages. `/mcp` is the MCP endpoint, and every request builds its own server, so nothing is kept in the function between requests.
- Signing in is the flow the travel planner has (`src/lib/oauth.ts` there). Claude registers itself, sends me to `/oauth/authorize` for the password, and trades the code for tokens with PKCE. There is one owner and one password, so there are no accounts. Tokens are random and only their SHA-256 hashes are stored, five wrong passwords lock an address out for 15 minutes, and refreshing a token replaces both halves of its pair.
- A function forgets everything when it ends and the app has no backend, so one Redis holds the sender details, saved clients, the next numbers, the last draft, the PDFs and the sign in state. It is reached with `REDIS_URL` over a normal connection, opened for each command because a function can be frozen between requests, or with Upstash's REST API when those variables are there.
- Each document starts a Chromium (`@sparticuz/chromium` with `puppeteer-core`), opens the real app at `INVOICES_URL`, and prints to PDF the way SAVE_PDF does. Chromium's print to PDF already applies the app's `@media print` rule, which swaps the form for the plain paper.
- The settings and the invoice are put in localStorage before the app's first script runs. The app writes its own empty defaults while it starts, and values set after that can be written over, which gave a blank invoice when I set them after loading.
- Numbers are read, used and advanced in separate steps, so a lock in Redis lets one document be made at a time. A second one is told to try again, and the lock lets go by itself after 90 seconds.
- `src/lib/types.ts` and `src/lib/invoice.ts` mirror the same two files in `invoices-mcp` and the app, kept in step by hand.
- `next.config.mjs` copies Chromium's files in beside the `/mcp` route, because they are read from disk when it runs.

## Limits

- Anyone who has a link can open that PDF until it expires, because the link is the only protection on it.
- There is no screen for signing Claude out. To do it, delete the `oauth:` keys in the Redis store, and Claude asks for the password again. Changing `OWNER_PASSWORD` alone does not end tokens that were already issued, which last an hour for access and 60 days for refresh.
- The templates load their fonts from Google Fonts, so the function needs to be able to reach it.
- The Chromium package recommends 1600 MB of memory or more for the function, and `/mcp` is allowed 60 seconds.
- Same ceiling as the app: one page per document.
- Sender details and numbers here are separate from the ones in the app and in `invoices-mcp`, which each keep their own.

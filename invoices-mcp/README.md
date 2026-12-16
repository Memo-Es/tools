# invoices-mcp

An MCP server for [invoices](../invoices), so I can say "invoice Acme Studio for the website design, $2,200" in a chat and get the real PDF, instead of opening the app and filling in the form.

## Why

Invoices has no backend. Everything it knows lives in one browser's localStorage, which is right for a tool I open and fill in by hand, and wrong for a tool I want to drive from a chat. This gives a chat client the same form, through a real page instead of a copy of its rules.

It runs on the computer where the chat client is. [`../invoices-hosted`](../invoices-hosted) is the same six tools on Vercel, added to Claude by its address.

## Usage

```sh
npm install
npm run build -w invoices-mcp
npx playwright install chromium
```

Point an MCP client at `invoices-mcp/dist/index.js`. In Claude Desktop or Claude Code, that's an entry in `.mcp.json` or `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "invoices": {
      "command": "node",
      "args": ["/path/to/tools/invoices-mcp/dist/index.js"]
    }
  }
}
```

Tools:

- **get_sender** your saved FROM details and the next invoice, estimate and receipt numbers.
- **set_sender** update them. Saved for every document after, same as the app.
- **list_clients** clients and people you've invoiced or issued a receipt to before.
- **create_invoice** a client and line items in, a PDF out. Advances the invoice number.
- **create_estimate** a client and line items in, a PDF out. It shows a valid until date (30 days unless `validForDays` says otherwise) and no bank details. Advances the estimate number.
- **create_receipt** a role (payee or payer), the other party, and either items or a flat amount. Advances the receipt number.

A client given by name alone reuses their saved address and tax id, the way typing a known name into the app's NAME field does.

Three environment variables, all optional:

| | default |
| --- | --- |
| `INVOICES_URL` | `https://tools.memoesparza.com/invoices/` |
| `INVOICES_OUTPUT_DIR` | `~/invoices` |
| `INVOICES_PROFILE_DIR` | `~/.invoices-mcp/profile` |

Point `INVOICES_URL` at `http://localhost:5173` while `npm run dev -w invoices` is running, to try a change in the app before it's deployed.

## How it works

- Playwright keeps one headless Chromium around, in its own persistent profile, and reads and writes the same three keys the app's `usePersisted` hook does: `invoices.settings`, `invoices.clients`, `invoices.draft`. Nothing here imports the app's code; `src/types.ts` and `src/invoice.ts` mirror the shapes and the numbering by hand.
- Creating a document writes the draft, reloads the page so the real app renders it, and prints to PDF the way SAVE_PDF does: Chromium's print-to-PDF already applies the app's own `@media print` rule, which is what swaps the form out for the plain paper.
- The profile is its own browser, not the one I use day to day, so FROM details and saved clients live here once set with `set_sender`, separately from what's in my own browser's copy of the app.

## Limits

- Needs a Chromium build Playwright can drive, which `npx playwright install chromium` gets once and `CHROMIUM_PATH` can point at instead if one is already on the machine.
- Same ceiling as the app: one page per document, and nothing is kept after the next one starts. The PDF is the record.
- A receipt without `items` needs `amount`, optionally with `description` for the one line it becomes.

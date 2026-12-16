import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  createEstimate,
  createInvoice,
  createReceipt,
  getSender,
  listClients,
  setSender,
  type CreateEstimateInput,
  type CreateInvoiceInput,
  type CreateReceiptInput,
} from './docs'

// Three tools for the owner's details and clients plus one, create_document, for
// all three kinds of document, so a new kind is a new value and not a new tool.
// invoices-mcp still has one create tool per kind. What differs is the answer: a PDF can't land in a folder on a laptop
// from here, so the result carries a link to it, kept for 30 days.

const INSTRUCTIONS = `Invoices makes invoices, estimates and receipts as PDFs with the owner's saved details, rendered by their invoices app.

Start with get_sender to see the saved FROM details and the numbers that come next, and set_sender if they are empty. A client given by name alone reuses the address and tax id saved the last time. create_document makes an invoice, an estimate or a receipt, chosen with kind, and returns a link to the PDF; give the owner that link as it is, and don't make a second document for the same request. Each one uses up the next number of its own kind (invoices, estimates and receipts are numbered separately), so only call them when a document is really wanted.`

const Party = z.object({
  name: z.string().describe('Exact name of a saved client reuses their address and tax id.'),
  email: z.string().optional(),
  address: z.string().optional(),
  taxId: z.string().optional(),
})

const Item = z.object({
  description: z.string(),
  detail: z.string().optional().describe('A second, smaller line under the description.'),
  qty: z.number().optional().describe('Defaults to 1.'),
  price: z.number().describe('Unit price, before tax.'),
})

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] }
}

function errorText(err: unknown) {
  return { content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }], isError: true }
}

function saved(kind: string, who: string, r: { id: string; number: string; total: number; currency: string }, origin: string) {
  return `Saved ${kind} ${r.number} for ${who}: ${r.currency} ${r.total.toFixed(2)}\n${origin}/d/${r.id}\nThe link opens the PDF and works for 30 days.`
}

export function buildServer(origin: string) {
  const server = new McpServer(
    { name: 'invoices', title: 'Invoices', version: '1.0.0' },
    { instructions: INSTRUCTIONS },
  )

  server.registerTool(
    'get_sender',
    {
      title: 'Get your FROM details',
      description:
        'Your saved sender details (name, address, tax id, bank, mark) and the invoice, estimate and receipt numbers that will be used next.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        return text(await getSender())
      } catch (err) {
        return errorText(err)
      }
    },
  )

  server.registerTool(
    'set_sender',
    {
      title: 'Update your FROM details',
      description:
        'Updates your saved sender details. Only the fields you pass change; this is saved for every invoice and receipt afterward, the same as filling in FROM in the app.',
      inputSchema: {
        name: z.string().optional(),
        email: z.string().optional(),
        address: z.string().optional(),
        taxId: z.string().optional(),
        mark: z.string().optional().describe('Short mark on the Editorial template, e.g. "W. F. D.".'),
        phone: z.string().optional(),
        website: z.string().optional(),
        bank: z.string().optional().describe('Bank, account/CLABE/IBAN, SWIFT - whatever goes on the invoice.'),
      },
      annotations: { idempotentHint: true },
    },
    async (args) => {
      try {
        return text(await setSender(args))
      } catch (err) {
        return errorText(err)
      }
    },
  )

  server.registerTool(
    'list_clients',
    {
      title: 'List saved clients',
      description: 'Clients and people you have invoiced or issued a receipt to before.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        return text(await listClients())
      } catch (err) {
        return errorText(err)
      }
    },
  )

  server.registerTool(
    'create_document',
    {
      title: 'Create an invoice, estimate or receipt',
      description:
        'Creates one document with your saved FROM details, renders it with the real app, and returns a link to the PDF. kind says which: invoice (asks for payment, has a due date and your bank details), estimate (a quote, has a valid until date and no bank details) or receipt (proof of a payment). Each kind has its own numbering and advances its own number.',
      inputSchema: {
        kind: z.enum(['invoice', 'estimate', 'receipt']),
        client: Party.describe('Who it is for. For a receipt, the other side: who paid you, or who you paid.'),
        items: z.array(Item).optional().describe('Required for an invoice or estimate. A receipt can give amount instead.'),
        currency: z.string().optional().describe('ISO code, e.g. MXN, USD. Defaults to the last one used.'),
        taxLabel: z.string().optional().describe('Defaults to "IVA".'),
        taxRate: z.number().nullable().optional().describe('Percent, e.g. 16. Omit or null for no tax.'),
        issued: z.string().optional().describe('ISO date. Defaults to today.'),
        notes: z.string().optional(),
        number: z.string().optional().describe('Override the number instead of using the next one for this kind.'),
        template: z.enum(['editorial', 'mono', 'grotesk']).optional().describe('Invoice and estimate only. Defaults to your saved template.'),
        dueInDays: z.number().optional().describe('Invoice only. Defaults to 14.'),
        validForDays: z.number().optional().describe('Estimate only. Days from the issue date the estimate stays valid. Defaults to 30.'),
        role: z.enum(['payee', 'payer']).optional().describe('Receipt only, required. payee: someone paid you, you sign. payer: you paid them, they sign.'),
        lang: z.enum(['es', 'en']).optional().describe("Receipt only. Defaults to Spanish, or the last receipt's language."),
        amount: z.number().optional().describe('Receipt only. A flat total when there is no item breakdown.'),
        description: z.string().optional().describe('Receipt only. Used with amount as the single line item.'),
        title: z.string().optional().describe('Receipt only. Replaces the heading, e.g. "Recibo de arrendamiento".'),
        concept: z.string().optional().describe('Receipt only. Finishes "... por concepto de / for ...". Defaults to the item names.'),
        method: z.string().optional().describe('Receipt only. efectivo, transferencia, cheque, or anything else.'),
        place: z.string().optional().describe('Receipt only, e.g. "Guadalajara, Jal."'),
      },
    },
    async (args) => {
      try {
        const { kind, client, items } = args
        if (kind === 'receipt') {
          if (!args.role) throw new Error('A receipt needs role: payee if someone paid you, payer if you paid them.')
          const { kind: _k, client: _c, ...rest } = args
          const result = await createReceipt({ ...rest, party: client } as CreateReceiptInput)
          return text(saved(kind, client.name, result, origin))
        }
        if (!items?.length) throw new Error(`An ${kind} needs at least one item.`)
        const input = { ...args, items } as CreateInvoiceInput & CreateEstimateInput
        const result = kind === 'estimate' ? await createEstimate(input) : await createInvoice(input)
        return text(saved(kind, client.name, result, origin))
      } catch (err) {
        return errorText(err)
      }
    },
  )

  return server
}

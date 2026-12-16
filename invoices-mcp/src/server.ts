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
} from './actions.js'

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

export function registerTools(server: McpServer) {
  server.registerTool(
    'get_sender',
    {
      title: 'Get your FROM details',
      description:
        'Your saved sender details (name, address, tax id, bank, mark) and the invoice, estimate and receipt numbers that will be used next.',
      inputSchema: {},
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
    'create_invoice',
    {
      title: 'Create an invoice',
      description:
        'Creates an invoice with your saved FROM details, a client and line items, renders it with the real app, and saves the PDF. Advances the invoice number the way SAVE_PDF does.',
      inputSchema: {
        client: Party,
        items: z.array(Item).min(1),
        currency: z.string().optional().describe('ISO code, e.g. MXN, USD. Defaults to the last one used.'),
        taxLabel: z.string().optional().describe('Defaults to "IVA".'),
        taxRate: z.number().nullable().optional().describe('Percent, e.g. 16. Omit or null for no tax.'),
        dueInDays: z.number().optional().describe('Defaults to 14.'),
        issued: z.string().optional().describe('ISO date. Defaults to today.'),
        notes: z.string().optional(),
        template: z.enum(['editorial', 'mono', 'grotesk']).optional().describe('Defaults to your saved template.'),
        number: z.string().optional().describe('Override the invoice number instead of using the next one.'),
      },
    },
    async (args) => {
      try {
        const result = await createInvoice(args as CreateInvoiceInput)
        return text(
          `Saved ${result.number} for ${args.client.name}: ${result.currency} ${result.total.toFixed(2)}\n${result.file}`,
        )
      } catch (err) {
        return errorText(err)
      }
    },
  )

  server.registerTool(
    'create_estimate',
    {
      title: 'Create an estimate',
      description:
        'Creates an estimate (a quote) with your saved FROM details, a client and line items, renders it with the real app, and saves the PDF. It shows a valid until date instead of a due date and leaves out the bank details. Advances the estimate number, which is counted apart from invoices.',
      inputSchema: {
        client: Party,
        items: z.array(Item).min(1),
        currency: z.string().optional().describe('ISO code, e.g. MXN, USD. Defaults to the last one used.'),
        taxLabel: z.string().optional().describe('Defaults to "IVA".'),
        taxRate: z.number().nullable().optional().describe('Percent, e.g. 16. Omit or null for no tax.'),
        validForDays: z.number().optional().describe('How many days from the issue date the estimate stays valid. Defaults to 30.'),
        issued: z.string().optional().describe('ISO date. Defaults to today.'),
        notes: z.string().optional(),
        template: z.enum(['editorial', 'mono', 'grotesk']).optional().describe('Defaults to your saved template.'),
        number: z.string().optional().describe('Override the estimate number instead of using the next one.'),
      },
    },
    async (args) => {
      try {
        const result = await createEstimate(args as CreateEstimateInput)
        return text(
          `Saved ${result.number} for ${args.client.name}: ${result.currency} ${result.total.toFixed(2)}\n${result.file}`,
        )
      } catch (err) {
        return errorText(err)
      }
    },
  )

  server.registerTool(
    'create_receipt',
    {
      title: 'Create a receipt',
      description:
        'Creates a signed receipt (ES or EN) for money received or paid, renders it with the real app, and saves the PDF. Give either items or a flat amount.',
      inputSchema: {
        role: z
          .enum(['payee', 'payer'])
          .describe('payee: someone paid you, you sign. payer: you paid them, they sign.'),
        party: Party.describe('The other side: who paid, or who you paid.'),
        lang: z.enum(['es', 'en']).optional().describe('Defaults to Spanish, or the last receipt\'s language.'),
        items: z.array(Item).optional(),
        amount: z.number().optional().describe('A flat total when there is no item breakdown.'),
        description: z.string().optional().describe('Used with amount as the single line item.'),
        currency: z.string().optional(),
        taxLabel: z.string().optional(),
        taxRate: z.number().nullable().optional(),
        title: z.string().optional().describe('Replaces the heading, e.g. "Recibo de arrendamiento".'),
        concept: z.string().optional().describe('Finishes "... por concepto de / for ...". Defaults to the item names.'),
        method: z.string().optional().describe('efectivo, transferencia, cheque, or anything else.'),
        place: z.string().optional().describe('e.g. "Guadalajara, Jal."'),
        issued: z.string().optional().describe('ISO date. Defaults to today.'),
        notes: z.string().optional(),
        number: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const result = await createReceipt(args as CreateReceiptInput)
        return text(
          `Saved ${result.number} for ${args.party.name}: ${result.currency} ${result.total.toFixed(2)}\n${result.file}`,
        )
      } catch (err) {
        return errorText(err)
      }
    },
  )
}

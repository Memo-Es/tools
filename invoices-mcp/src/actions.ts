// The MCP tools' own logic: what the app does when you fill the form and
// hit SAVE_PDF, done here instead through localStorage and a headless page.
import { randomUUID } from 'node:crypto'
import { readStore, renderPdf, writeClients, writeSettings } from './browser.js'
import { addDays, defaultReceipt, emptyParty, estimateNote, invoiceNote, nextNumber, today, totals } from './invoice.js'
import type { Invoice, Item, Party, TemplateId } from './types.js'

export interface ItemInput {
  description: string
  detail?: string
  qty?: number
  price: number
}

function toItems(items: ItemInput[]): Item[] {
  return items.map((i) => ({
    id: randomUUID(),
    description: i.description,
    detail: i.detail ?? '',
    qty: i.qty ?? 1,
    price: i.price,
  }))
}

export interface PartyInput {
  name: string
  email?: string
  address?: string
  taxId?: string
}

// A saved client picked by name brings its address and tax id along, the
// way typing a known name into BILL_TO/NAME does in the app; anything
// passed here still overrides it.
function resolveParty(input: PartyInput, saved: Party[]): Party {
  const existing = saved.find((c) => c.name === input.name)
  return { ...emptyParty, ...existing, ...input }
}

function saveClient(client: Party, saved: Party[]): Party[] {
  if (!client.name.trim()) return saved
  return [client, ...saved.filter((c) => c.name !== client.name)]
}

export interface CreateInvoiceInput {
  client: PartyInput
  items: ItemInput[]
  currency?: string
  taxLabel?: string
  taxRate?: number | null
  dueInDays?: number
  issued?: string
  notes?: string
  template?: TemplateId
  number?: string
}

export interface DocumentResult {
  file: string
  number: string
  total: number
  currency: string
}

export async function createInvoice(input: CreateInvoiceInput): Promise<DocumentResult> {
  const store = await readStore()
  const settings = store.settings
  const previous = store.draft?.kind === 'invoice' ? store.draft : null

  const upcoming = nextNumber(settings, 'invoice')
  const number = input.number ?? upcoming
  const issued = input.issued ?? today()
  const client = resolveParty(input.client, store.clients)
  const items = toItems(input.items)

  const invoice: Invoice = {
    kind: 'invoice',
    receipt: { ...defaultReceipt, ...previous?.receipt },
    number,
    issued,
    due: addDays(issued, input.dueInDays ?? 14),
    currency: input.currency ?? previous?.currency ?? 'MXN',
    client,
    items,
    taxLabel: input.taxLabel ?? previous?.taxLabel ?? 'IVA',
    taxRate: input.taxRate !== undefined ? input.taxRate : (previous?.taxRate ?? null),
    notes: input.notes ?? previous?.notes ?? invoiceNote,
  }

  // Template is a saved default, not part of the invoice itself. An
  // override here renders this one PDF in it without changing that default.
  if (input.template && input.template !== settings.template) {
    await writeSettings({ ...settings, template: input.template })
  }

  const file = await renderPdf(invoice, `${invoice.number} ${client.name}`)

  if (input.template && input.template !== settings.template) {
    await writeSettings(settings)
  }
  // Advances the first time this number is issued, same as the app: typing
  // a different number before saving means the counter hasn't caught up yet.
  if (number === upcoming) {
    await writeSettings({ ...settings, next: settings.next + 1 })
  }
  await writeClients(saveClient(client, store.clients))

  const t = totals(items, invoice.taxRate)
  return { file, number, total: t.total, currency: invoice.currency }
}

export interface CreateEstimateInput {
  client: PartyInput
  items: ItemInput[]
  currency?: string
  taxLabel?: string
  taxRate?: number | null
  validForDays?: number
  issued?: string
  notes?: string
  template?: TemplateId
  number?: string
}

// An estimate is an invoice that asks for no payment yet: the app draws it
// with the same templates, with "valid until" where an invoice has its due
// date, and it counts its own numbers (EST-0001).
export async function createEstimate(input: CreateEstimateInput): Promise<DocumentResult> {
  const store = await readStore()
  const settings = store.settings
  const previous = store.draft?.kind === 'estimate' ? store.draft : null

  const upcoming = nextNumber(settings, 'estimate')
  const number = input.number ?? upcoming
  const issued = input.issued ?? today()
  const client = resolveParty(input.client, store.clients)
  const items = toItems(input.items)

  const estimate: Invoice = {
    kind: 'estimate',
    receipt: { ...defaultReceipt, ...previous?.receipt },
    number,
    issued,
    due: addDays(issued, input.validForDays ?? 30),
    currency: input.currency ?? previous?.currency ?? 'MXN',
    client,
    items,
    taxLabel: input.taxLabel ?? previous?.taxLabel ?? 'IVA',
    taxRate: input.taxRate !== undefined ? input.taxRate : (previous?.taxRate ?? null),
    notes: input.notes ?? previous?.notes ?? estimateNote,
  }

  if (input.template && input.template !== settings.template) {
    await writeSettings({ ...settings, template: input.template })
  }

  const file = await renderPdf(estimate, `${estimate.number} ${client.name}`)

  if (input.template && input.template !== settings.template) {
    await writeSettings(settings)
  }
  if (number === upcoming) {
    await writeSettings({ ...settings, estimateNext: settings.estimateNext + 1 })
  }
  await writeClients(saveClient(client, store.clients))

  const t = totals(items, estimate.taxRate)
  return { file, number, total: t.total, currency: estimate.currency }
}

export interface CreateReceiptInput {
  role: 'payee' | 'payer'
  party: PartyInput
  lang?: 'es' | 'en'
  items?: ItemInput[]
  amount?: number
  description?: string
  currency?: string
  taxLabel?: string
  taxRate?: number | null
  title?: string
  concept?: string
  method?: string
  place?: string
  issued?: string
  notes?: string
  number?: string
}

export async function createReceipt(input: CreateReceiptInput): Promise<DocumentResult> {
  if (!input.items?.length && input.amount == null) {
    throw new Error('Give either items or an amount (with an optional description).')
  }

  const store = await readStore()
  const settings = store.settings
  const previous = store.draft?.kind === 'receipt' ? store.draft : null

  const upcoming = nextNumber(settings, 'receipt')
  const number = input.number ?? upcoming
  const issued = input.issued ?? today()
  const client = resolveParty(input.party, store.clients)
  const items = input.items?.length
    ? toItems(input.items)
    : toItems([{ description: input.description ?? '', price: input.amount ?? 0 }])

  const invoice: Invoice = {
    kind: 'receipt',
    receipt: {
      role: input.role,
      lang: input.lang ?? previous?.receipt.lang ?? 'es',
      title: input.title ?? '',
      concept: input.concept ?? '',
      method: input.method ?? previous?.receipt.method ?? '',
      place: input.place ?? previous?.receipt.place ?? '',
    },
    number,
    issued,
    due: issued,
    currency: input.currency ?? previous?.currency ?? 'MXN',
    client,
    items,
    taxLabel: input.taxLabel ?? previous?.taxLabel ?? 'IVA',
    taxRate: input.taxRate !== undefined ? input.taxRate : null,
    notes: input.notes ?? '',
  }

  const file = await renderPdf(invoice, `${invoice.number} ${client.name}`)

  if (number === upcoming) {
    await writeSettings({ ...settings, receiptNext: settings.receiptNext + 1 })
  }
  await writeClients(saveClient(client, store.clients))

  const t = totals(items, invoice.taxRate)
  return { file, number, total: t.total, currency: invoice.currency }
}

export async function getSender() {
  const store = await readStore()
  return {
    sender: store.settings.sender,
    template: store.settings.template,
    nextInvoiceNumber: nextNumber(store.settings, 'invoice'),
    nextReceiptNumber: nextNumber(store.settings, 'receipt'),
    nextEstimateNumber: nextNumber(store.settings, 'estimate'),
  }
}

export interface SenderPatch {
  name?: string
  email?: string
  address?: string
  taxId?: string
  mark?: string
  phone?: string
  website?: string
  bank?: string
}

export async function setSender(patch: SenderPatch) {
  const store = await readStore()
  const sender = { ...store.settings.sender, ...patch }
  await writeSettings({ ...store.settings, sender })
  return sender
}

export async function listClients(): Promise<Party[]> {
  const store = await readStore()
  return store.clients
}

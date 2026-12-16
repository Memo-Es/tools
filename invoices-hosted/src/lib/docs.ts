// What the six tools do, the same as ../../../invoices-mcp/src/actions.ts:
// what the app does when you fill the form and hit SAVE_PDF. The differences
// are where things are kept (the store, not a browser profile) and what comes
// back (a link to the PDF, not a path on a disk).
import { randomBytes, randomUUID } from 'node:crypto'
import { addDays, defaultReceipt, defaultSettings, emptyParty, estimateNote, invoiceNote, mergeShallow, nextNumber, today, totals } from './invoice'
import { renderPdf } from './render'
import { getStore } from './store'
import type { Invoice, Item, Party, Settings, TemplateId } from './types'

const PDF_TTL_S = 30 * 24 * 60 * 60

interface State {
  settings: Settings
  clients: Party[]
  draft: Invoice | null
}

async function readState(): Promise<State> {
  const store = getStore()
  const [settings, clients, draft] = await Promise.all([
    store.get('inv:settings'),
    store.get('inv:clients'),
    store.get('inv:draft'),
  ])
  return {
    settings: mergeShallow(defaultSettings, settings ? JSON.parse(settings) : null),
    clients: clients ? (JSON.parse(clients) as Party[]) : [],
    draft: draft ? (JSON.parse(draft) as Invoice) : null,
  }
}

async function writeSettings(settings: Settings) {
  await getStore().set('inv:settings', JSON.stringify(settings))
}

// Numbers are read, used and advanced in separate steps, so two documents made
// at once would get the same one. One at a time, then; the lock lets go by
// itself after a minute and a half in case a function dies holding it.
async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const store = getStore()
  if (!(await store.setIfAbsent('inv:lock', '1', 90))) {
    throw new Error('Another document is being made right now. Try again in a moment.')
  }
  try {
    return await fn()
  } finally {
    await store.del('inv:lock')
  }
}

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

/** Keeps the PDF for a month and returns the id its link is made from. */
async function keepPdf(invoice: Invoice, client: Party, pdf: Buffer) {
  const id = randomBytes(24).toString('base64url')
  const name = `${invoice.number} ${client.name}`.replace(/[\\/:*?"<>|\r\n]/g, '-').trim() || invoice.number
  await getStore().set(`pdf:${id}`, JSON.stringify({ name: `${name}.pdf`, b64: pdf.toString('base64') }), PDF_TTL_S)
  return id
}

export interface DocumentResult {
  id: string
  number: string
  total: number
  currency: string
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

export function createInvoice(input: CreateInvoiceInput): Promise<DocumentResult> {
  return exclusive(async () => {
    const { settings, clients, draft } = await readState()
    const previous = draft?.kind === 'invoice' ? draft : null

    const upcoming = nextNumber(settings, 'invoice')
    const number = input.number ?? upcoming
    const issued = input.issued ?? today()
    const client = resolveParty(input.client, clients)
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
    // override renders this one PDF in it without changing that default.
    const pdf = await renderPdf(input.template ? { ...settings, template: input.template } : settings, invoice)
    const id = await keepPdf(invoice, client, pdf)

    // Advances the first time this number is issued, same as the app: typing
    // a different number before saving means the counter hasn't caught up yet.
    if (number === upcoming) {
      await writeSettings({ ...settings, next: settings.next + 1 })
    }
    await getStore().set('inv:clients', JSON.stringify(saveClient(client, clients)))
    await getStore().set('inv:draft', JSON.stringify(invoice))

    return { id, number, total: totals(items, invoice.taxRate).total, currency: invoice.currency }
  })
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
export function createEstimate(input: CreateEstimateInput): Promise<DocumentResult> {
  return exclusive(async () => {
    const { settings, clients, draft } = await readState()
    const previous = draft?.kind === 'estimate' ? draft : null

    const upcoming = nextNumber(settings, 'estimate')
    const number = input.number ?? upcoming
    const issued = input.issued ?? today()
    const client = resolveParty(input.client, clients)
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

    const pdf = await renderPdf(input.template ? { ...settings, template: input.template } : settings, estimate)
    const id = await keepPdf(estimate, client, pdf)

    if (number === upcoming) {
      await writeSettings({ ...settings, estimateNext: settings.estimateNext + 1 })
    }
    await getStore().set('inv:clients', JSON.stringify(saveClient(client, clients)))
    await getStore().set('inv:draft', JSON.stringify(estimate))

    return { id, number, total: totals(items, estimate.taxRate).total, currency: estimate.currency }
  })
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

export function createReceipt(input: CreateReceiptInput): Promise<DocumentResult> {
  if (!input.items?.length && input.amount == null) {
    throw new Error('Give either items or an amount (with an optional description).')
  }
  return exclusive(async () => {
    const { settings, clients, draft } = await readState()
    const previous = draft?.kind === 'receipt' ? draft : null

    const upcoming = nextNumber(settings, 'receipt')
    const number = input.number ?? upcoming
    const issued = input.issued ?? today()
    const client = resolveParty(input.party, clients)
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

    const pdf = await renderPdf(settings, invoice)
    const id = await keepPdf(invoice, client, pdf)

    if (number === upcoming) {
      await writeSettings({ ...settings, receiptNext: settings.receiptNext + 1 })
    }
    await getStore().set('inv:clients', JSON.stringify(saveClient(client, clients)))
    await getStore().set('inv:draft', JSON.stringify(invoice))

    return { id, number, total: totals(items, invoice.taxRate).total, currency: invoice.currency }
  })
}

export async function getSender() {
  const { settings } = await readState()
  return {
    sender: settings.sender,
    template: settings.template,
    nextInvoiceNumber: nextNumber(settings, 'invoice'),
    nextReceiptNumber: nextNumber(settings, 'receipt'),
    nextEstimateNumber: nextNumber(settings, 'estimate'),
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

export function setSender(patch: SenderPatch) {
  return exclusive(async () => {
    const { settings } = await readState()
    const sender = { ...settings.sender, ...patch }
    await writeSettings({ ...settings, sender })
    return sender
  })
}

export async function listClients(): Promise<Party[]> {
  return (await readState()).clients
}

import type { Invoice, Item, Kind, Party, ReceiptFields, Sender, Settings } from './types'

export const emptyParty: Party = { name: '', email: '', address: '', taxId: '' }

export const emptySender: Sender = {
  ...emptyParty,
  mark: '',
  phone: '',
  website: '',
  logo: '',
  bank: '',
}

export const defaultSettings: Settings = {
  prefix: 'INV-',
  next: 1,
  receiptPrefix: 'REC-',
  receiptNext: 1,
  estimatePrefix: 'EST-',
  estimateNext: 1,
  template: 'grotesk',
  sender: emptySender,
}

export function formatNumber(prefix: string, n: number) {
  return prefix + String(n).padStart(4, '0')
}

export function nextNumber(settings: Settings, kind: Kind) {
  if (kind === 'receipt') return formatNumber(settings.receiptPrefix, settings.receiptNext)
  if (kind === 'estimate') return formatNumber(settings.estimatePrefix, settings.estimateNext)
  return formatNumber(settings.prefix, settings.next)
}

export const invoiceNote = 'Payment due within 14 days. Thank you.'
export const estimateNote = 'This estimate is valid for 30 days.'

// Days an estimate stays valid when none is chosen.
export const estimateDays = 30

// The notes a new document of each kind starts with.
export function defaultNote(kind: Kind) {
  return kind === 'estimate' ? estimateNote : kind === 'receipt' ? '' : invoiceNote
}

// The words that change between an invoice and an estimate. Receipts have
// their own text in receipt.ts.
export function docWords(kind: Kind) {
  return kind === 'estimate'
    ? { title: 'Estimate', billTo: 'Prepared for', due: 'Valid until', date: 'Estimate Date', number: 'Estimate Number', short: 'Estimate-No.' }
    : { title: 'Invoice', billTo: 'Bill to', due: 'Due', date: 'Invoice Date', number: 'Invoice Number', short: 'Invoice-No.' }
}

export const defaultReceipt: ReceiptFields = {
  role: 'payee',
  lang: 'es',
  title: '',
  concept: '',
  method: '',
  place: '',
}

export function today() {
  return new Date().toISOString().slice(0, 10)
}

export function addDays(iso: string, days: number) {
  const d = new Date(iso + 'T00:00:00')
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

export function newItem(): Item {
  return { id: crypto.randomUUID(), description: '', detail: '', qty: 1, price: 0 }
}

export function newInvoice(settings: Settings, previous?: Invoice): Invoice {
  const issued = today()
  const kind = previous?.kind ?? 'invoice'
  return {
    kind,
    // Receipts tend to repeat (the same rent every month), so a new one keeps all of it.
    receipt: { ...defaultReceipt, ...previous?.receipt },
    number: nextNumber(settings, kind),
    issued,
    due: addDays(issued, kind === 'estimate' ? estimateDays : 14),
    currency: previous?.currency ?? 'MXN',
    client: emptyParty,
    items: [newItem()],
    taxLabel: previous?.taxLabel ?? 'IVA',
    taxRate: previous?.taxRate ?? null,
    notes: previous?.notes ?? defaultNote(kind),
  }
}

export function totals(invoice: Invoice) {
  const subtotal = invoice.items.reduce((sum, i) => sum + i.qty * i.price, 0)
  const tax = invoice.taxRate ? (subtotal * invoice.taxRate) / 100 : 0
  return { subtotal, tax, total: subtotal + tax, hasTax: invoice.taxRate !== null }
}

export function amount(n: number, currency: string) {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      currencyDisplay: 'code',
    })
      .format(n)
      .replace(/[A-Z]{3}\s?/, '')
      .trim()
  } catch {
    return n.toFixed(2)
  }
}

export function money(n: number, currency: string) {
  return `${currency} ${amount(n, currency)}`
}

export function qty(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

export function longDate(iso: string) {
  if (!iso) return ''
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

export function shortDate(iso: string) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-')
  return `${d}.${m}.${y}`
}

// "Writing for Design" -> "W. F. D." unless the sender typed their own mark.
export function markOf(sender: Sender) {
  if (sender.mark.trim()) return sender.mark.trim().split(/\s+/)
  const words = sender.name.split(/\s+/).filter((w) => /^[\p{L}]/u.test(w))
  return words.slice(0, 4).map((w) => w[0].toUpperCase() + '.')
}

export function lines(text: string) {
  return text.split('\n').filter((l) => l.trim() !== '')
}

const common = ['MXN', 'USD', 'EUR', 'GBP', 'CAD']
export const currencies = [
  ...common,
  ...Intl.supportedValuesOf('currency').filter((c) => !common.includes(c)),
]

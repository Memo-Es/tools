// The small slice of ../../../invoices/src/lib/invoice.ts this server needs,
// the same one ../../../invoices-mcp/src/invoice.ts keeps. The invoice itself
// is still rendered by the real app, in a real page - this just has to agree
// on numbering and defaults. Keep it in step by hand with both.
import type { Kind, Party, ReceiptFields, Sender, Settings } from './types'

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

export const defaultReceipt: ReceiptFields = {
  role: 'payee',
  lang: 'es',
  title: '',
  concept: '',
  method: '',
  place: '',
}

export const invoiceNote = 'Payment due within 14 days. Thank you.'
export const estimateNote = 'This estimate is valid for 30 days.'

export function formatNumber(prefix: string, n: number) {
  return prefix + String(n).padStart(4, '0')
}

export function nextNumber(settings: Settings, kind: Kind) {
  if (kind === 'receipt') return formatNumber(settings.receiptPrefix, settings.receiptNext)
  if (kind === 'estimate') return formatNumber(settings.estimatePrefix, settings.estimateNext)
  return formatNumber(settings.prefix, settings.next)
}

export function today() {
  return new Date().toISOString().slice(0, 10)
}

export function addDays(iso: string, days: number) {
  const d = new Date(iso + 'T00:00:00')
  d.setDate(d.getDate() + days)
  return d.toISOString().slice(0, 10)
}

export function totals(items: { qty: number; price: number }[], taxRate: number | null) {
  const subtotal = items.reduce((sum, i) => sum + i.qty * i.price, 0)
  const tax = taxRate ? (subtotal * taxRate) / 100 : 0
  return { subtotal, tax, total: subtotal + tax }
}

// usePersisted's own merge: a stored array replaces the fallback outright,
// a stored object is spread over it one level deep. Settings.sender is
// always saved whole (the app never patches a lone field in storage), so
// one level is enough to match what the app itself would show.
export function mergeShallow<T>(initial: T, stored: unknown): T {
  if (stored == null) return initial
  if (Array.isArray(initial)) return stored as T
  return { ...(initial as object), ...(stored as object) } as T
}

// Mirrors the localStorage shape in ../../../invoices/src/lib/types.ts, the
// same way ../../../invoices-mcp/src/types.ts does. This server never imports
// the app's code: it only has to agree with it on the shape of
// invoices.settings / invoices.clients / invoices.draft, because that's the
// only thing the two sides actually share. Keep it in step by hand with both.

export type TemplateId = 'editorial' | 'mono' | 'grotesk'
export type Kind = 'invoice' | 'receipt' | 'estimate'
export type Lang = 'es' | 'en'

export interface Party {
  name: string
  email: string
  address: string
  taxId: string
}

export interface Sender extends Party {
  mark: string
  phone: string
  website: string
  logo: string
  bank: string
}

export interface Item {
  id: string
  description: string
  detail: string
  qty: number
  price: number
}

export interface ReceiptFields {
  role: 'payee' | 'payer'
  lang: Lang
  title: string
  concept: string
  method: string
  place: string
}

export interface Invoice {
  kind: Kind
  receipt: ReceiptFields
  number: string
  issued: string
  due: string
  currency: string
  client: Party
  items: Item[]
  taxLabel: string
  taxRate: number | null
  notes: string
}

export interface Settings {
  prefix: string
  next: number
  receiptPrefix: string
  receiptNext: number
  estimatePrefix: string
  estimateNext: number
  template: TemplateId
  sender: Sender
}

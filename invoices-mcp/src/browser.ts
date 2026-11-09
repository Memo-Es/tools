// Drives the real invoices app in a real page, the same thing you'd get
// opening it and filling the form by hand. There's no backend to call
// instead: everything the app knows lives in that page's localStorage, so
// this keeps one headless Chromium around (launchPersistentContext, so the
// profile survives between calls) and reads and writes the same three keys
// the app's usePersisted hook does.
import { chromium, type BrowserContext, type Page } from 'playwright'
import { mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { defaultSettings, mergeShallow } from './invoice.js'
import type { Invoice, Party, Settings } from './types.js'

const PROFILE_DIR = process.env.INVOICES_PROFILE_DIR ?? path.join(os.homedir(), '.invoices-mcp', 'profile')
const APP_URL = process.env.INVOICES_URL ?? 'https://tools.memoesparza.com/invoices/'
export const OUTPUT_DIR = process.env.INVOICES_OUTPUT_DIR ?? path.join(os.homedir(), 'invoices')

let context: BrowserContext | null = null
let page: Page | null = null

async function getPage(): Promise<Page> {
  if (page && !page.isClosed()) return page
  await mkdir(PROFILE_DIR, { recursive: true })
  context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: (process.env.CHROMIUM_ARGS ?? '').split(',').filter(Boolean),
  })
  page = context.pages()[0] ?? (await context.newPage())
  return page
}

export interface Store {
  settings: Settings
  clients: Party[]
  draft: Invoice | null
}

export async function readStore(): Promise<Store> {
  const p = await getPage()
  await p.goto(APP_URL, { waitUntil: 'domcontentloaded' })
  const raw = await p.evaluate(() => ({
    settings: localStorage.getItem('invoices.settings'),
    clients: localStorage.getItem('invoices.clients'),
    draft: localStorage.getItem('invoices.draft'),
  }))
  return {
    settings: mergeShallow(defaultSettings, raw.settings ? JSON.parse(raw.settings) : null),
    clients: raw.clients ? (JSON.parse(raw.clients) as Party[]) : [],
    draft: raw.draft ? (JSON.parse(raw.draft) as Invoice) : null,
  }
}

export async function writeSettings(settings: Settings) {
  const p = await getPage()
  await p.evaluate((s) => localStorage.setItem('invoices.settings', JSON.stringify(s)), settings)
}

export async function writeClients(clients: Party[]) {
  const p = await getPage()
  await p.evaluate((c) => localStorage.setItem('invoices.clients', JSON.stringify(c)), clients)
}

// Writes the draft, reloads so the app renders it (same page, same print
// stylesheet), and prints it exactly the way SAVE_PDF does - Chromium's
// print-to-PDF already applies the app's @media print rule, which is what
// swaps the editable form out for the plain paper.
export async function renderPdf(invoice: Invoice, fileBase: string): Promise<string> {
  const p = await getPage()
  await p.evaluate((inv) => localStorage.setItem('invoices.draft', JSON.stringify(inv)), invoice)
  await p.reload({ waitUntil: 'networkidle' })
  await mkdir(OUTPUT_DIR, { recursive: true })
  const safe = fileBase.replace(/[\\/:*?"<>|]/g, '-').trim() || invoice.number
  const file = path.join(OUTPUT_DIR, `${safe}.pdf`)
  await p.pdf({
    path: file,
    format: 'A4',
    printBackground: true,
    margin: { top: '0', right: '0', bottom: '0', left: '0' },
  })
  return file
}

export async function close() {
  await context?.close()
  context = null
  page = null
}

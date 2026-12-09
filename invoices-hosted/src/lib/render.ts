// Prints an invoice the way the app's own SAVE_PDF does: it opens the real
// app in a real page, puts the settings and the invoice where the app reads
// them (localStorage, since the app has no backend), loads it so the app
// renders it, and prints to PDF. Chromium's print-to-PDF already applies the
// app's @media print rule, which swaps the editable form for the plain paper.
//
// invoices-mcp does the same on a laptop with a browser profile that lives
// between calls. A function has no profile to keep, so each call starts a
// clean page and the settings come from the store instead.
import puppeteer, { type Browser } from 'puppeteer-core'
import type { Invoice, Settings } from './types'

const APP_URL = () => process.env.INVOICES_URL ?? 'https://tools.memoesparza.com/invoices/'

async function launch(): Promise<Browser> {
  // On a laptop, point CHROMIUM_PATH at any Chrome or Chromium.
  const local = process.env.CHROMIUM_PATH
  if (local) {
    return puppeteer.launch({
      executablePath: local,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    })
  }
  // On Vercel, the Chromium that @sparticuz/chromium unpacks into /tmp.
  const { default: chromium } = await import('@sparticuz/chromium')
  chromium.setGraphicsMode = false
  return puppeteer.launch({
    args: await puppeteer.defaultArgs({ args: chromium.args, headless: 'shell' }),
    executablePath: await chromium.executablePath(),
    headless: 'shell',
  })
}

export async function renderPdf(settings: Settings, invoice: Invoice): Promise<Buffer> {
  const browser = await launch()
  try {
    const page = await browser.newPage()
    // The app writes its own empty defaults into localStorage as it starts,
    // so values set after it has loaded can be written over. Setting them
    // before its first script runs means its first read already sees them.
    const origin = new URL(APP_URL()).origin
    await page.evaluateOnNewDocument(
      (o, s, d) => {
        if (location.origin !== o) return
        localStorage.setItem('invoices.settings', s)
        localStorage.setItem('invoices.draft', d)
      },
      origin,
      JSON.stringify(settings),
      JSON.stringify(invoice),
    )
    await page.goto(APP_URL(), { waitUntil: 'networkidle0' })
    // The templates set their type in web fonts; print once they are in.
    await page.evaluate(() => document.fonts.ready)
    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
    })
    return Buffer.from(pdf)
  } finally {
    await browser.close()
  }
}

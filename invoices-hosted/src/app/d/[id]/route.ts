import { getStore } from '@/lib/store'

// A PDF made by create_invoice or create_receipt. The id in the address is 24
// random bytes, so the link is the only way to it, and it stops working after
// 30 days.
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const raw = /^[A-Za-z0-9_-]{20,64}$/.test(id) ? await getStore().get(`pdf:${id}`) : null
  if (!raw) return new Response('Not found, or it was made more than 30 days ago.', { status: 404 })
  const { name, b64 } = JSON.parse(raw) as { name: string; b64: string }
  return new Response(Buffer.from(b64, 'base64'), {
    headers: {
      'Content-Type': 'application/pdf',
      // The name is kept free of anything a header can't carry.
      'Content-Disposition': `inline; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
      'Referrer-Policy': 'no-referrer',
    },
  })
}

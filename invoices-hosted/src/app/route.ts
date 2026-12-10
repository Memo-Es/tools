// What someone sees opening the bare address. It says what is still missing
// from the setup, by name and never by value, because a connector that fails
// to connect doesn't say why.
import { getStore, redisEnv } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const origin = new URL(req.url).origin
  const missing: string[] = []
  if (!process.env.OWNER_PASSWORD) missing.push('OWNER_PASSWORD, the password you will type when Claude connects')
  const redis = redisEnv()
  if (!((redis.url && redis.token) || redis.tcp)) {
    const seen = Object.keys(process.env).filter((k) => /KV|REDIS|UPSTASH|STORAGE/i.test(k))
    missing.push(
      'a Redis store connected to this project, which sets REDIS_URL. ' +
        (seen.length ? `Variables here that look related: ${seen.join(', ')}.` : 'No variables here look related, so the store is not connected to this project for Production.'),
    )
  }
  // Variables being present doesn't mean the store answers, so write and read
  // one key, and say what went wrong if it can't.
  if ((redis.url && redis.token) || redis.tcp) {
    try {
      const store = getStore()
      await store.set('health:ping', 'ok', 60)
      if ((await store.get('health:ping')) !== 'ok') throw new Error('wrote a key and could not read it back')
    } catch (e) {
      missing.push(`a working Redis connection, because it failed with: ${String(e instanceof Error ? e.message : e).slice(0, 200).replace(/</g, '&lt;')}`)
    }
  }
  const setup = missing.length
    ? `<p><strong>Not finished.</strong> This project still needs:</p><ul>${missing.map((m) => `<li>${m}</li>`).join('')}</ul>`
    : ''
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Invoices</title>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem">
<h1 style="font-size:1.25rem">Invoices</h1>
<p>This is a connector for Claude. To use it, add <code>${origin}/mcp</code> as a custom connector in Claude's settings.</p>
${setup}`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' } },
  )
}

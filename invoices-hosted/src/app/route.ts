// What someone sees opening the bare address. It says what is still missing
// from the setup, by name and never by value, because a connector that fails
// to connect doesn't say why.
export function GET(req: Request) {
  const origin = new URL(req.url).origin
  const missing: string[] = []
  if (!process.env.OWNER_PASSWORD) missing.push('OWNER_PASSWORD, the password you will type when Claude connects')
  if (!(process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL)) {
    missing.push('a Redis store (Storage, Upstash Redis), which sets KV_REST_API_URL and KV_REST_API_TOKEN')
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

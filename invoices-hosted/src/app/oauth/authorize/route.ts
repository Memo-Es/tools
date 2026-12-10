import {
  checkAuthorizeRequest,
  clearFailures,
  clientIp,
  createCode,
  originOf,
  passwordConfigured,
  passwordMatches,
  recordFailure,
  tooManyFailures,
} from '@/lib/oauth'

// Where Claude sends the owner to approve it. A plain HTML form rather than a
// React page, so the browser follows the redirect back to whatever scheme the
// app uses, and so there is nothing here to hydrate.

const FIELDS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
  'resource',
] as const

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  // A password form has no business inside someone else's frame.
  'X-Frame-Options': 'DENY',
  // No form-action: it would also govern the redirect back to the app, which
  // may use its own URL scheme.
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
}

function page(body: string, status = 200) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Invoices</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.5 system-ui, sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; box-sizing: border-box; }
  main { width: 100%; max-width: 380px; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p { margin: 0 0 16px; }
  label { display: block; font-size: 14px; margin-bottom: 4px; }
  input[type=password] { width: 100%; box-sizing: border-box; font: inherit; padding: 10px 12px; border: 1px solid #8887; border-radius: 8px; background: transparent; color: inherit; }
  button { margin-top: 16px; width: 100%; font: inherit; font-weight: 600; padding: 12px; border: 0; border-radius: 8px; background: #111; color: #fff; cursor: pointer; }
  @media (prefers-color-scheme: dark) { button { background: #eee; color: #111; } }
  .error { color: #b3261e; }
  @media (prefers-color-scheme: dark) { .error { color: #f2b8b5; } }
</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`
  return new Response(html, { status, headers: HEADERS })
}

function form(params: URLSearchParams, clientName: string, error?: string) {
  const hidden = FIELDS.filter((f) => params.get(f) !== null)
    .map((f) => `<input type="hidden" name="${f}" value="${escapeHtml(params.get(f)!)}">`)
    .join('\n')
  return `<h1>Let ${escapeHtml(clientName)} use your invoices?</h1>
<p>It will be able to make invoices and receipts, and read and change your sender details and saved clients.</p>
<form method="post" action="/oauth/authorize">
${hidden}
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" autofocus required>
${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ''}
<button type="submit">Allow</button>
</form>`
}

function paramsFrom(source: URLSearchParams) {
  const params = new URLSearchParams()
  for (const f of FIELDS) {
    const v = source.get(f)
    if (v !== null) params.set(f, v)
  }
  return params
}

const see = (url: string) => new Response(null, { status: 303, headers: { Location: url } })

export async function GET(req: Request) {
  if (!passwordConfigured()) {
    return page('<h1>Not set up yet</h1><p>Add an OWNER_PASSWORD to this project in Vercel, then connect again.</p>', 503)
  }
  const params = paramsFrom(new URL(req.url).searchParams)
  const check = await checkAuthorizeRequest(params, originOf(req))
  if (check.kind === 'fatal') return page(`<h1>Can't connect</h1><p>${escapeHtml(check.message)}</p>`, 400)
  if (check.kind === 'redirect') return see(check.url)
  return page(form(params, check.request.client.name))
}

/**
 * Whether the form was sent from this site. The browser says where it came
 * from, and the address the function sees can differ from the one in the
 * browser behind Vercel's proxy, so any host the request carries counts, and
 * so does the browser's own same origin marker.
 */
function fromThisSite(req: Request): boolean {
  if (req.headers.get('sec-fetch-site') === 'same-origin') return true
  const from = req.headers.get('origin')
  if (!from) return true
  let host: string
  try {
    host = new URL(from).host
  } catch {
    return false
  }
  const hosts = [
    ...(req.headers.get('x-forwarded-host') ?? '').split(','),
    req.headers.get('host') ?? '',
    new URL(req.url).host,
  ].map((h) => h.trim())
  return hosts.includes(host)
}

export async function POST(req: Request) {
  const origin = originOf(req)
  // A form on another site could post here; the browser says where it came from.
  if (!fromThisSite(req)) return new Response('Forbidden', { status: 403 })
  if (!passwordConfigured()) {
    return page('<h1>Not set up yet</h1><p>Add an OWNER_PASSWORD to this project in Vercel, then connect again.</p>', 503)
  }

  const body = new URLSearchParams(await req.text())
  const password = body.get('password') ?? ''
  const params = paramsFrom(body)

  const check = await checkAuthorizeRequest(params, origin)
  if (check.kind === 'fatal') return page(`<h1>Can't connect</h1><p>${escapeHtml(check.message)}</p>`, 400)
  if (check.kind === 'redirect') return see(check.url)
  const { client, redirectUri, codeChallenge, state, scope } = check.request

  const ip = clientIp(req)
  if (await tooManyFailures(ip)) {
    return page(form(params, client.name, 'Too many wrong passwords. Wait 15 minutes and try again.'), 429)
  }
  if (!passwordMatches(password)) {
    await recordFailure(ip)
    return page(form(params, client.name, 'That password is not right.'), 401)
  }
  await clearFailures(ip)

  const code = await createCode({ clientId: client.id, redirectUri, codeChallenge, scope })
  const back = new URL(redirectUri)
  if (state) back.searchParams.set('state', state)
  back.searchParams.set('iss', origin)
  back.searchParams.set('code', code)
  return see(back.toString())
}

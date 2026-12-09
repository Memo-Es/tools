import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { CORS_HEADERS, MCP_PATH, originOf, verifyAccessToken } from '@/lib/oauth'
import { buildServer } from '@/lib/mcp'

// The MCP server Claude talks to once it has been connected (see lib/oauth.ts).
// Stateless, so every request builds its own server and nothing is kept
// between them, which is what a serverless function needs.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// Starting Chromium and printing a page takes a few seconds, the first time
// more.
export const maxDuration = 60

async function handle(req: Request) {
  const origin = originOf(req)
  const challenge = (error?: string) =>
    new Response(JSON.stringify({ error: error ?? 'unauthorized' }), {
      status: 401,
      headers: {
        'Content-Type': 'application/json',
        ...CORS_HEADERS,
        'WWW-Authenticate':
          `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource${MCP_PATH}"` +
          (error ? `, error="${error}"` : ''),
      },
    })

  const header = req.headers.get('authorization')
  if (!header?.startsWith('Bearer ')) return challenge()
  const token = header.slice(7).trim()
  const grant = await verifyAccessToken(token)
  if (!grant) return challenge('invalid_token')

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await buildServer(origin).connect(transport)
  const response = await transport.handleRequest(req, {
    authInfo: { token, clientId: grant.clientId, scopes: grant.scope.split(' ') },
  })
  const headers = new Headers(response.headers)
  for (const [k, v] of Object.entries(CORS_HEADERS)) headers.set(k, v)
  return new Response(response.body, { status: response.status, headers })
}

export const POST = handle

// A stateless server has no stream to open and no session to end, and
// answering GET with a stream would hold a serverless function open until it
// times out. 405 is how the spec says "not offered here", and clients carry
// on with POST alone.
function notAllowed() {
  return new Response(null, { status: 405, headers: { Allow: 'POST, OPTIONS', ...CORS_HEADERS } })
}
export const GET = notAllowed
export const DELETE = notAllowed

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

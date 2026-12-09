import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { getStore } from './store'

// The OAuth 2.1 server Claude signs in through before it can use /mcp. It is
// the one travel-planner has (src/lib/oauth.ts there), following the MCP
// authorization spec: the app finds this server from
// /.well-known/oauth-protected-resource, registers itself at
// /api/oauth/register, sends the owner to /oauth/authorize, then trades the
// code for tokens at /api/oauth/token with PKCE.
//
// What differs is who signs in. There are no accounts here, only one owner
// and one password (OWNER_PASSWORD), and the state lives in Redis instead of
// a database. Tokens are random strings and only their SHA-256 hashes are
// stored, so a copy of the store can't be used to call the server.

export const SCOPE = 'invoices'
export const MCP_PATH = '/mcp'

export const CODE_TTL_S = 10 * 60
export const ACCESS_TTL_S = 60 * 60
export const REFRESH_TTL_S = 60 * 24 * 60 * 60
const CLIENT_TTL_S = 365 * 24 * 60 * 60

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** PKCE S256: the code challenge is base64url(sha256(code_verifier)). */
export function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false
  const computed = createHash('sha256').update(verifier).digest('base64url')
  return sameHash(computed, challenge)
}

/** The site's origin as the request reached it, e.g. on a Vercel domain. */
export function originOf(req: Request): string {
  const url = new URL(req.url)
  const host = req.headers.get('x-forwarded-host') ?? url.host
  const proto = req.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')
  return `${proto}://${host}`
}

export function authServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
  }
}

export function resourceMetadata(origin: string) {
  return {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [origin],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Invoices',
  }
}

/** Open to any origin: these endpoints use bearer tokens, never cookies. */
export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
}

export function json(body: unknown, status = 200, extra: HeadersInit = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...CORS_HEADERS, ...extra },
  })
}

export function oauthError(error: string, description: string, status = 400) {
  return json({ error, error_description: description }, status)
}

/**
 * Where an app may be sent back to after the owner approves it: https
 * anywhere, http only on this machine (desktop apps listen on localhost), or
 * an app's own scheme like cursor:// (RFC 8252). Never javascript:, data:
 * and the like.
 */
export function isAllowedRedirectUri(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.hash) return false
  const scheme = url.protocol.slice(0, -1)
  if (scheme === 'https') return true
  if (scheme === 'http') return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const blocked = ['javascript', 'data', 'file', 'vbscript', 'blob', 'about', 'ftp', 'ws', 'wss']
  return /^[a-z][a-z0-9+.-]*$/.test(scheme) && !blocked.includes(scheme)
}

/**
 * The redirect URI the request names must be one the app registered, exactly.
 * Loopback URIs may use any port, since a desktop app picks a free one each
 * time it signs in (RFC 8252 section 7.3).
 */
export function redirectUriRegistered(requested: string, registered: string[]) {
  if (registered.includes(requested)) return true
  let req: URL
  try {
    req = new URL(requested)
  } catch {
    return false
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]']
  if (req.protocol !== 'http:' || !loopback.includes(req.hostname)) return false
  return registered.some((r) => {
    try {
      const u = new URL(r)
      return (
        u.protocol === req.protocol &&
        u.hostname === req.hostname &&
        u.pathname === req.pathname &&
        u.search === req.search
      )
    } catch {
      return false
    }
  })
}

// --- clients -------------------------------------------------------------

export interface OAuthClient {
  id: string
  name: string
  redirectUris: string[]
  secretHash: string | null
  createdAt: number
}

export async function createClient(input: {
  name: string
  redirectUris: string[]
  withSecret: boolean
}) {
  const id = randomToken(16)
  const secret = input.withSecret ? randomToken() : null
  const client: OAuthClient = {
    id,
    name: input.name,
    redirectUris: input.redirectUris,
    secretHash: secret ? hashToken(secret) : null,
    createdAt: Date.now(),
  }
  await getStore().set(`oauth:client:${id}`, JSON.stringify(client), CLIENT_TTL_S)
  return { client, secret }
}

export async function getClient(id: string): Promise<OAuthClient | null> {
  if (!id || id.length > 200) return null
  const raw = await getStore().get(`oauth:client:${id}`)
  return raw ? (JSON.parse(raw) as OAuthClient) : null
}

/** Reads the client's credentials from Basic auth or the form body. */
export function clientCredentials(req: Request, form: URLSearchParams) {
  const header = req.headers.get('authorization')
  if (header?.startsWith('Basic ')) {
    try {
      const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8')
      const i = decoded.indexOf(':')
      if (i > 0) {
        return {
          clientId: decodeURIComponent(decoded.slice(0, i)),
          clientSecret: decodeURIComponent(decoded.slice(i + 1)),
        }
      }
    } catch {
      // Fall through to the body.
    }
  }
  return { clientId: form.get('client_id') ?? '', clientSecret: form.get('client_secret') }
}

/** Finds the client and checks its secret, if it was registered with one. */
export async function authenticateClient(clientId: string, clientSecret: string | null) {
  const client = await getClient(clientId)
  if (!client) return null
  if (client.secretHash) {
    if (!clientSecret || !sameHash(hashToken(clientSecret), client.secretHash)) return null
  }
  return client
}

// --- the authorization request -------------------------------------------

export interface AuthorizeRequest {
  client: OAuthClient
  redirectUri: string
  codeChallenge: string
  state: string | null
  scope: string
}

export type AuthorizeCheck =
  | { kind: 'ok'; request: AuthorizeRequest }
  // Something wrong enough that sending the person back to the app would be
  // sending them somewhere nobody vouched for: say so on this page instead.
  | { kind: 'fatal'; message: string }
  // The redirect URI is the app's own, so the error goes back to it.
  | { kind: 'redirect'; url: string }

export async function checkAuthorizeRequest(
  params: URLSearchParams,
  origin: string,
): Promise<AuthorizeCheck> {
  const client = await getClient(params.get('client_id') ?? '')
  if (!client) return { kind: 'fatal', message: 'This app is not registered with this server.' }

  const requested = params.get('redirect_uri')
  const redirectUri = requested ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : null)
  if (!redirectUri || !redirectUriRegistered(redirectUri, client.redirectUris)) {
    return { kind: 'fatal', message: 'The address this app asked to return to was not registered.' }
  }

  const state = params.get('state')
  const fail = (error: string, description: string): AuthorizeCheck => {
    const back = new URL(redirectUri)
    if (state) back.searchParams.set('state', state)
    back.searchParams.set('iss', origin)
    back.searchParams.set('error', error)
    back.searchParams.set('error_description', description)
    return { kind: 'redirect', url: back.toString() }
  }

  if (params.get('response_type') !== 'code') {
    return fail('unsupported_response_type', 'response_type must be code')
  }
  const codeChallenge = params.get('code_challenge') ?? ''
  if (params.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9\-._~]{43,128}$/.test(codeChallenge)) {
    return fail('invalid_request', 'PKCE with code_challenge_method S256 is required')
  }
  return {
    kind: 'ok',
    request: { client, redirectUri, codeChallenge, state, scope: SCOPE },
  }
}

// --- codes and tokens ----------------------------------------------------

interface CodeRecord {
  clientId: string
  redirectUri: string
  codeChallenge: string
  scope: string
}

export async function createCode(record: CodeRecord): Promise<string> {
  const code = randomToken()
  await getStore().set(`oauth:code:${hashToken(code)}`, JSON.stringify(record), CODE_TTL_S)
  return code
}

/** Read and removed in one step, so a code works once even if two requests race. */
export async function consumeCode(code: string): Promise<CodeRecord | null> {
  const raw = await getStore().getdel(`oauth:code:${hashToken(code)}`)
  return raw ? (JSON.parse(raw) as CodeRecord) : null
}

/** Each half of a pair remembers the other's hash, so ending one ends both. */
interface TokenRecord {
  clientId: string
  scope: string
  pair: string
}

/** Issues a fresh access and refresh token pair. */
export async function issueTokens(clientId: string, scope: string) {
  const accessToken = randomToken()
  const refreshToken = randomToken()
  const access = hashToken(accessToken)
  const refresh = hashToken(refreshToken)
  const store = getStore()
  await store.set(`oauth:access:${access}`, JSON.stringify({ clientId, scope, pair: refresh } satisfies TokenRecord), ACCESS_TTL_S)
  await store.set(`oauth:refresh:${refresh}`, JSON.stringify({ clientId, scope, pair: access } satisfies TokenRecord), REFRESH_TTL_S)
  return { accessToken, refreshToken }
}

/** Trades a refresh token for a new pair; the old pair stops working. */
export async function rotateRefreshToken(refreshToken: string, clientId: string) {
  const store = getStore()
  const raw = await store.getdel(`oauth:refresh:${hashToken(refreshToken)}`)
  if (!raw) return null
  const record = JSON.parse(raw) as TokenRecord
  await store.del(`oauth:access:${record.pair}`)
  if (record.clientId !== clientId) return null
  return { scope: record.scope || SCOPE, tokens: await issueTokens(clientId, record.scope || SCOPE) }
}

export function tokenResponse(tokens: { accessToken: string; refreshToken: string }, scope: string) {
  return json(
    {
      access_token: tokens.accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_S,
      refresh_token: tokens.refreshToken,
      scope,
    },
    200,
    { Pragma: 'no-cache' },
  )
}

/** Whether an access token is known and unexpired. */
export async function verifyAccessToken(token: string) {
  const raw = await getStore().get(`oauth:access:${hashToken(token)}`)
  return raw ? (JSON.parse(raw) as TokenRecord) : null
}

/** Ends the token and the other half of its pair. */
export async function revokeToken(token: string) {
  const store = getStore()
  const hash = hashToken(token)
  for (const [kind, other] of [['access', 'refresh'], ['refresh', 'access']] as const) {
    const raw = await store.get(`oauth:${kind}:${hash}`)
    if (!raw) continue
    await store.del(`oauth:${kind}:${hash}`)
    await store.del(`oauth:${other}:${(JSON.parse(raw) as TokenRecord).pair}`)
  }
}

// --- the owner's password ------------------------------------------------

const MAX_FAILURES = 5
const FAILURE_WINDOW_S = 15 * 60

export function passwordConfigured(): boolean {
  return !!process.env.OWNER_PASSWORD
}

export async function tooManyFailures(ip: string): Promise<boolean> {
  const count = Number((await getStore().get(`oauth:fail:${ip}`)) ?? 0)
  return count >= MAX_FAILURES
}

export async function recordFailure(ip: string) {
  await getStore().incr(`oauth:fail:${ip}`, FAILURE_WINDOW_S)
}

export async function clearFailures(ip: string) {
  await getStore().del(`oauth:fail:${ip}`)
}

export function passwordMatches(given: string): boolean {
  const expected = process.env.OWNER_PASSWORD
  if (!expected) return false
  return sameHash(hashToken(given), hashToken(expected))
}

export function clientIp(req: Request): string {
  return (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown'
}

import { CORS_HEADERS, createClient, isAllowedRedirectUri, json, oauthError } from '@/lib/oauth'

// Dynamic client registration (RFC 7591). Claude registers itself the first
// time it is connected, which is how it gets a client_id without anyone
// setting one up by hand. Registering grants nothing: the owner still has to
// enter the password and approve it.
export async function POST(req: Request) {
  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return oauthError('invalid_client_metadata', 'Body must be JSON')
  }

  const uris = body.redirect_uris
  if (
    !Array.isArray(uris) ||
    uris.length === 0 ||
    uris.length > 10 ||
    !uris.every((u) => typeof u === 'string' && u.length <= 500 && isAllowedRedirectUri(u))
  ) {
    return oauthError(
      'invalid_redirect_uri',
      'redirect_uris must list 1 to 10 https, loopback http or app scheme URIs',
    )
  }

  const method =
    typeof body.token_endpoint_auth_method === 'string' ? body.token_endpoint_auth_method : 'none'
  if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method)) {
    return oauthError('invalid_client_metadata', 'Unsupported token_endpoint_auth_method')
  }

  const grantTypes = Array.isArray(body.grant_types)
    ? body.grant_types
    : ['authorization_code', 'refresh_token']
  if (!grantTypes.includes('authorization_code')) {
    return oauthError('invalid_client_metadata', 'grant_types must include authorization_code')
  }

  const name =
    typeof body.client_name === 'string' && body.client_name.trim()
      ? body.client_name.trim().slice(0, 80)
      : 'An app'

  let created: Awaited<ReturnType<typeof createClient>>
  try {
    created = await createClient({
      name,
      redirectUris: uris as string[],
      withSecret: method !== 'none',
    })
  } catch (e) {
    console.error('register failed', e)
    return oauthError('server_error', e instanceof Error ? e.message : 'Could not save the client', 500)
  }
  const { client, secret } = created

  return json(
    {
      client_id: client.id,
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: Math.floor(client.createdAt / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: method,
    },
    201,
  )
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

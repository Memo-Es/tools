import { CORS_HEADERS, authenticateClient, clientCredentials, json, revokeToken } from '@/lib/oauth'

// RFC 7009. Answers 200 whether or not the token existed, so it can't be used
// to find out which tokens are real.
export async function POST(req: Request) {
  const form = new URLSearchParams(await req.text())
  const { clientId, clientSecret } = clientCredentials(req, form)
  if (!(await authenticateClient(clientId, clientSecret))) {
    return json({ error: 'invalid_client' }, 401)
  }
  const token = form.get('token')
  if (token) await revokeToken(token)
  return json({})
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

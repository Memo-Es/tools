import {
  CORS_HEADERS,
  SCOPE,
  authenticateClient,
  clientCredentials,
  consumeCode,
  issueTokens,
  oauthError,
  pkceMatches,
  rotateRefreshToken,
  tokenResponse,
} from '@/lib/oauth'

export async function POST(req: Request) {
  const form = new URLSearchParams(await req.text())
  const { clientId, clientSecret } = clientCredentials(req, form)
  const client = await authenticateClient(clientId, clientSecret)
  if (!client) return oauthError('invalid_client', 'Unknown client or wrong secret', 401)

  const grantType = form.get('grant_type')

  if (grantType === 'authorization_code') {
    const code = form.get('code') ?? ''
    const verifier = form.get('code_verifier') ?? ''
    const redirectUri = form.get('redirect_uri') ?? ''

    // Removed as it's read, so a code works once even if two requests race.
    const record = await consumeCode(code)
    if (!record || record.clientId !== client.id) {
      return oauthError('invalid_grant', 'The code is invalid or has expired')
    }
    if (record.redirectUri !== redirectUri) {
      return oauthError('invalid_grant', "redirect_uri doesn't match the authorization request")
    }
    if (!pkceMatches(verifier, record.codeChallenge)) {
      return oauthError('invalid_grant', "code_verifier doesn't match the code challenge")
    }
    return tokenResponse(await issueTokens(client.id, record.scope), record.scope)
  }

  if (grantType === 'refresh_token') {
    const rotated = await rotateRefreshToken(form.get('refresh_token') ?? '', client.id)
    if (!rotated) {
      return oauthError('invalid_grant', 'The refresh token is invalid, expired or already used')
    }
    // Both tokens are replaced, so an old refresh token stops working.
    return tokenResponse(rotated.tokens, rotated.scope || SCOPE)
  }

  return oauthError('unsupported_grant_type', 'grant_type must be authorization_code or refresh_token')
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS })
}

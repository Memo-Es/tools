// Where everything this server remembers lives. The app has no backend and a
// function here forgets everything when it ends, so the sender details, saved
// clients, invoice numbers, the PDFs it has made and the sign in state all go
// in one small Redis, reached over HTTPS so it works from a serverless
// function. Upstash is what Vercel's Redis storage is.
//
// Without those variables it falls back to memory, which is enough to run it
// on a laptop and to test it, and which a deploy refuses to use because it
// would forget everything on the next request.

import { createClient } from 'redis'

export interface Store {
  get(key: string): Promise<string | null>
  set(key: string, value: string, ttlSeconds?: number): Promise<void>
  /** Sets only if nothing is there, in one step, and says whether it did. */
  setIfAbsent(key: string, value: string, ttlSeconds: number): Promise<boolean>
  del(key: string): Promise<void>
  /** Reads and removes in one step, so something that must work once does. */
  getdel(key: string): Promise<string | null>
  /** Adds one and returns the new count; a ttl starts when the count does. */
  incr(key: string, ttlSeconds?: number): Promise<number>
}

class UpstashStore implements Store {
  constructor(
    private url: string,
    private token: string,
  ) {}

  private async run(command: (string | number)[]): Promise<unknown> {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
      cache: 'no-store',
    })
    const body = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string }
    if (!res.ok || body.error) {
      throw new Error(`Storage error: ${body.error ?? res.status}`)
    }
    return body.result
  }

  async get(key: string) {
    return ((await this.run(['GET', key])) as string | null) ?? null
  }

  async set(key: string, value: string, ttlSeconds?: number) {
    await this.run(ttlSeconds ? ['SET', key, value, 'EX', ttlSeconds] : ['SET', key, value])
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number) {
    return (await this.run(['SET', key, value, 'NX', 'EX', ttlSeconds])) === 'OK'
  }

  async del(key: string) {
    await this.run(['DEL', key])
  }

  async getdel(key: string) {
    return ((await this.run(['GETDEL', key])) as string | null) ?? null
  }

  async incr(key: string, ttlSeconds?: number) {
    const count = Number(await this.run(['INCR', key]))
    if (count === 1 && ttlSeconds) await this.run(['EXPIRE', key, ttlSeconds])
    return count
  }
}

/**
 * A Redis reached over a normal connection (REDIS_URL), which is what Vercel's
 * Redis store sets. A function can be frozen between requests, which leaves an
 * open socket dead, so each command opens its own short connection.
 */
function tcpClient(url: string) {
  return createClient({ url, socket: { connectTimeout: 8000, reconnectStrategy: false } })
}

class TcpStore implements Store {
  constructor(private url: string) {}

  private async run<T>(fn: (c: ReturnType<typeof tcpClient>) => Promise<T>): Promise<T> {
    const client = tcpClient(this.url)
    client.on('error', () => {})
    await client.connect()
    try {
      return await fn(client)
    } finally {
      client.destroy()
    }
  }

  async get(key: string) {
    return this.run((c) => c.get(key))
  }

  async set(key: string, value: string, ttlSeconds?: number) {
    await this.run((c) => (ttlSeconds ? c.set(key, value, { EX: ttlSeconds }) : c.set(key, value)))
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number) {
    return (await this.run((c) => c.set(key, value, { NX: true, EX: ttlSeconds }))) === 'OK'
  }

  async del(key: string) {
    await this.run((c) => c.del(key))
  }

  async getdel(key: string) {
    return this.run((c) => c.getDel(key))
  }

  async incr(key: string, ttlSeconds?: number) {
    return this.run(async (c) => {
      const count = await c.incr(key)
      if (count === 1 && ttlSeconds) await c.expire(key, ttlSeconds)
      return count
    })
  }
}

class MemoryStore implements Store {
  private data = new Map<string, { value: string; expires: number | null }>()

  private live(key: string) {
    const entry = this.data.get(key)
    if (!entry) return null
    if (entry.expires !== null && entry.expires <= Date.now()) {
      this.data.delete(key)
      return null
    }
    return entry
  }

  async get(key: string) {
    return this.live(key)?.value ?? null
  }

  async set(key: string, value: string, ttlSeconds?: number) {
    this.data.set(key, { value, expires: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null })
  }

  async setIfAbsent(key: string, value: string, ttlSeconds: number) {
    if (this.live(key)) return false
    this.data.set(key, { value, expires: Date.now() + ttlSeconds * 1000 })
    return true
  }

  async del(key: string) {
    this.data.delete(key)
  }

  async getdel(key: string) {
    const entry = this.live(key)
    this.data.delete(key)
    return entry?.value ?? null
  }

  async incr(key: string, ttlSeconds?: number) {
    const entry = this.live(key)
    const count = entry ? Number(entry.value) + 1 : 1
    this.data.set(key, {
      value: String(count),
      expires: entry ? entry.expires : ttlSeconds ? Date.now() + ttlSeconds * 1000 : null,
    })
    return count
  }
}

/**
 * The REST address and token of the Redis store. Vercel's Upstash integration
 * can add a prefix of the owner's choosing, as in STORAGE_KV_REST_API_URL, so
 * any variable ending the same way counts, and the read only token never does.
 */
export function redisEnv() {
  const env = process.env
  const find = (exact: string[], suffix: RegExp) =>
    exact.map((n) => env[n]).find(Boolean) ??
    Object.entries(env).find(([k, v]) => v && suffix.test(k) && !/READ_ONLY/.test(k))?.[1]
  const tcp = find(['REDIS_URL'], /REDIS_URL$/)
  return {
    tcp,
    url: find(['KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL'], /(KV_REST_API_URL|UPSTASH_REDIS_REST_URL)$/),
    token: find(['KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_TOKEN'], /(KV_REST_API_TOKEN|UPSTASH_REDIS_REST_TOKEN)$/),
  }
}

// Shared across route modules, which a dev server compiles separately.
const globalForStore = globalThis as unknown as { __invoicesStore?: Store }

export function getStore(): Store {
  if (globalForStore.__invoicesStore) return globalForStore.__invoicesStore
  const { url, token, tcp } = redisEnv()
  let store: Store
  if (url && token) {
    store = new UpstashStore(url, token)
  } else if (tcp) {
    store = new TcpStore(tcp)
  } else if (process.env.NODE_ENV === 'production' && !process.env.ALLOW_MEMORY_STORE) {
    throw new Error(
      'Storage is not set up. Add a Redis store to this project in Vercel (Storage, Upstash Redis) so KV_REST_API_URL and KV_REST_API_TOKEN exist.',
    )
  } else {
    store = new MemoryStore()
  }
  globalForStore.__invoicesStore = store
  return store
}

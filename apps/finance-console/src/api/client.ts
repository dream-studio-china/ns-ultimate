import { z } from 'zod'
import { browserStorage, safeRead, safeRemove, safeWrite, TOKEN_KEY, type KeyValueStorage } from '../domain/storage'

const tokensSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
})

export type ApiErrorKind = 'unauthorized' | 'forbidden' | 'network' | 'invalid' | 'request' | 'aborted'

export class ApiError extends Error {
  constructor(
    public readonly kind: ApiErrorKind,
    public readonly status = 0,
    public readonly serverMessage?: string,
    public readonly serverClass?: string,
  ) {
    super(kind)
    this.name = 'ApiError'
  }
}

const envelopeSchema = z.object({
  code: z.number(),
  data: z.unknown().optional(),
  paginator: z.unknown().optional(),
}).passthrough()

export type ApiEnvelope = z.infer<typeof envelopeSchema>

export interface RequestOptions {
  signal?: AbortSignal
  timeoutMs?: number
  /** Let the caller handle this 403 locally instead of triggering a global reload. */
  suppressForbiddenHandler?: boolean
}

type FetchLike = typeof fetch

export class ApiClient {
  private tokens: z.infer<typeof tokensSchema> | null = null
  private refreshTask: Promise<void> | null = null
  private epoch = 0
  private expiredHandler: () => void = () => {}
  private forbiddenHandler: () => void = () => {}

  constructor(
    private readonly fetcher: FetchLike = fetch,
    private readonly storage: KeyValueStorage | null = browserStorage(),
  ) {
    this.restoreTokens()
  }

  setExpiredHandler(handler: () => void): void {
    this.expiredHandler = handler
  }

  setForbiddenHandler(handler: () => void): void {
    this.forbiddenHandler = handler
  }

  private restoreTokens(): void {
    const raw = safeRead(this.storage, TOKEN_KEY)
    if (!raw) return
    try {
      const parsed = tokensSchema.safeParse(JSON.parse(raw))
      if (parsed.success) this.tokens = parsed.data
      else safeRemove(this.storage, TOKEN_KEY)
    } catch {
      safeRemove(this.storage, TOKEN_KEY)
    }
  }

  private persistTokens(): void {
    if (!this.tokens) safeRemove(this.storage, TOKEN_KEY)
    else safeWrite(this.storage, TOKEN_KEY, JSON.stringify(this.tokens))
  }

  hasSession(): boolean {
    return this.tokens !== null
  }

  private timeoutSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
    const timeout = AbortSignal.timeout(timeoutMs)
    if (!signal) return timeout
    if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout])
    return signal
  }

  private async send(path: string, method: string, body?: unknown, token?: string, options: RequestOptions = {}): Promise<Response> {
    if (!path.startsWith('/api/') || path.includes('..')) throw new ApiError('invalid')
    const timeoutMs = options.timeoutMs ?? 20_000
    const signal = this.timeoutSignal(options.signal, timeoutMs)
    const formData = typeof FormData !== 'undefined' && body instanceof FormData
    try {
      // Invoke unbound: browsers throw "Illegal invocation" when fetch is called
      // with an ApiClient receiver.
      const fetcher = this.fetcher
      return await fetcher(path, {
        method,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal,
        headers: {
          Accept: 'application/json',
          ...(body === undefined || formData ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: formData ? body : JSON.stringify(body) }),
      })
    } catch (error) {
      if (options.signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw new ApiError('aborted')
      throw new ApiError('network')
    }
  }

  private async check(response: Response, options: RequestOptions = {}): Promise<void> {
    if (response.ok) return
    let serverMessage: string | undefined
    let serverClass: string | undefined
    try {
      const parsed = z.object({ message: z.string().max(300).optional(), class: z.string().max(200).optional() }).passthrough().safeParse(await response.clone().json())
      if (parsed.success) {
        serverMessage = parsed.data.message
        serverClass = parsed.data.class
      }
    } catch { /* Some failures have no JSON body. */ }
    const kind: ApiErrorKind = response.status === 401 ? 'unauthorized' : response.status === 403 ? 'forbidden' : 'request'
    if (response.status === 403 && !options.suppressForbiddenHandler) this.forbiddenHandler()
    throw new ApiError(kind, response.status, serverMessage, serverClass)
  }

  private expire(): void {
    this.epoch += 1
    this.tokens = null
    this.persistTokens()
    this.expiredHandler()
  }

  async login(identifier: string, password: string): Promise<void> {
    const epoch = ++this.epoch
    this.tokens = null
    this.persistTokens()
    this.refreshTask = null
    const response = await this.send('/api/auth/login', 'POST', { identifier, password })
    await this.check(response)
    let payload: unknown
    try {
      payload = await response.json()
    } catch {
      throw new ApiError('invalid')
    }
    const parsed = tokensSchema.safeParse(payload)
    if (!parsed.success) throw new ApiError('invalid')
    if (epoch !== this.epoch) throw new ApiError('unauthorized')
    this.tokens = parsed.data
    this.persistTokens()
  }

  private async refresh(): Promise<void> {
    if (this.refreshTask) return this.refreshTask
    const epoch = this.epoch
    const current = this.tokens
    if (!current) throw new ApiError('unauthorized')
    const task = (async () => {
      try {
        const response = await this.send('/api/auth/token/refresh', 'POST', { refresh_token: current.refresh_token })
        await this.check(response)
        const parsed = tokensSchema.safeParse(await response.json())
        if (!parsed.success) throw new ApiError('invalid')
        if (epoch !== this.epoch) throw new ApiError('unauthorized')
        this.tokens = parsed.data
        this.persistTokens()
      } catch (error) {
        // A rotating refresh token is never replayed after an ambiguous outcome.
        if (epoch === this.epoch) this.expire()
        throw error
      }
    })()
    this.refreshTask = task
    try {
      await task
    } finally {
      if (this.refreshTask === task) this.refreshTask = null
    }
  }

  private async authenticatedResponse(path: string, method: string, body?: unknown, options: RequestOptions = {}): Promise<Response> {
    const epoch = this.epoch
    const token = this.tokens?.access_token
    if (!token) throw new ApiError('unauthorized')
    let response = await this.send(path, method, body, token, options)
    if (epoch !== this.epoch) throw new ApiError('unauthorized')
    if (response.status === 401) {
      if (this.tokens?.access_token === token) await this.refresh()
      if (epoch !== this.epoch || !this.tokens) throw new ApiError('unauthorized')
      response = await this.send(path, method, body, this.tokens.access_token, options)
      if (epoch !== this.epoch) throw new ApiError('unauthorized')
      if (response.status === 401) this.expire()
    }
    await this.check(response, options)
    if (epoch !== this.epoch) throw new ApiError('unauthorized')
    return response
  }

  async requestEnvelope(path: string, method = 'GET', body?: unknown, options: RequestOptions = {}): Promise<ApiEnvelope> {
    const epoch = this.epoch
    const response = await this.authenticatedResponse(path, method, body, options)
    if (response.status === 204) return { code: 0, data: undefined }
    let json: unknown
    try {
      json = await response.json()
    } catch {
      throw new ApiError('invalid')
    }
    if (epoch !== this.epoch) throw new ApiError('unauthorized')
    const parsed = envelopeSchema.safeParse(json)
    if (!parsed.success) throw new ApiError('invalid')
    if (parsed.data.code !== 0) throw new ApiError('request', response.status, typeof (json as { message?: unknown }).message === 'string' ? String((json as { message: unknown }).message) : undefined)
    return parsed.data
  }

  async requestData<T>(path: string, method: string, body: unknown, schema: z.ZodType<T>, options: RequestOptions = {}): Promise<T> {
    const envelope = await this.requestEnvelope(path, method, body, options)
    const parsed = schema.safeParse(envelope.data)
    if (!parsed.success) throw new ApiError('invalid')
    return parsed.data
  }

  async logout(): Promise<void> {
    const tokens = this.tokens
    this.expire()
    if (!tokens) return
    try {
      await this.check(await this.send('/api/auth/logout', 'POST', tokens, tokens.access_token))
    } catch { /* Local credentials are already cleared; revoke is best effort. */ }
  }
}

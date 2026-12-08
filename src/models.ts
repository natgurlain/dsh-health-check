/**
 * Does each configured model server answer, and how fast?
 *
 * The question is `GET /models`, which costs nothing. It goes only to the
 * address configured for that provider, with the key and headers configured
 * for it, and never follows a redirect elsewhere. Keys are read from DSH's own
 * store for that one request and appear nowhere in the result.
 *
 * @module @natgurlain/dsh-health-check/models
 */

import { shortError } from './redact.ts'
import { configOf, entriesOf, type Item, type Message, type Services } from './types.ts'

/** Slower than this to list its models, a server is worth a look. */
const SLOW_MS = 3_000
/** An answer slower than this is timed once more: the first one may have waited for DSH, not for the server. */
const DOUBTFUL_MS = 150
const TIMEOUT_MS = 10_000
const MAX_LIST_BYTES = 4 * 1024 * 1024
const DEEPSEEK_URL = 'https://api.deepseek.com/anthropic'

/** Protocols whose model list this can ask for with a key; the same ones DSH itself can list. */
const LISTABLE = new Set(['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'])

export interface Target {
  id: string
  name: string
  /** Full address of the model list; undefined when the provider has no fixed address. */
  url?: string
  headers: Record<string, string>
  /** `sent`: the request carries it. `missing`: configured, but DSH has none. `unchecked`: not sent, so a refusal says nothing about it. */
  key: 'sent' | 'missing' | 'unchecked' | 'none'
  /** The settings name a key and DSH has none: it then refuses every request before asking the server. */
  unusable?: boolean
  /** Values that must never appear in the result. */
  secrets: string[]
  /** A mistake in its settings that DSH reports while the rest still works. */
  problem?: string
  /** Set when there is nothing to ask: the provider is not set up, or DSH reports a mistake in its settings. */
  settled?: Pick<Item, 'status' | 'detail'> & Partial<Pick<Item, 'fix' | 'error'>>
}

interface ProviderInfo { id: string; name?: string }
interface Configurable {
  provider: string
  displayName?: string
  settingsNs?: string
  settingsPath?: readonly string[]
  defaultBaseURL?: string
  nativeAuth?: { env: readonly string[]; oauth: boolean }
  error?: string
}
interface Llm { listProviders?(): ProviderInfo[]; listConfigurableProviders?(): Configurable[] }
interface Credentials { resolve(ref: string): Promise<{ value: string } | undefined> }
interface DeepSeekAuth { authorize(request: unknown): Promise<{ headers: Record<string, string> } | undefined> }

const text = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined

/** Where a server lists its models, by protocol. */
export function listUrl(baseURL: string, api: string): string {
  const base = baseURL.replace(/\/+$/u, '')
  if (api !== 'anthropic-messages') return `${base}/models`
  return `${base.endsWith('/v1') ? base.slice(0, -3) : base}/v1/models`
}

function keyHeaders(api: string, key: string): Record<string, string> {
  if (api === 'anthropic-messages') return { 'x-api-key': key }
  if (api === 'google-generative-ai') return { 'x-goog-api-key': key }
  return { authorization: `Bearer ${key}` }
}

const isSecretHeader = (name: string): boolean => /auth|key|token|secret|cookie/iu.test(name)

/** What to ask for every provider DSH has running. */
export async function modelTargets(services: Services): Promise<Target[]> {
  const llm = services.get('llm') as Llm | undefined
  const credentials = services.get('credentials') as Credentials | undefined
  const environment = services.get('launchEnvironment') as { get?(name: string): { value?: string } | undefined } | undefined
  const directory = new Map((llm?.listConfigurableProviders?.() ?? []).map((entry) => [entry.provider, entry]))
  const entries = entriesOf(services)
  const stored = async (ref: string): Promise<string | undefined> => {
    try {
      const value = credentials === undefined ? environment?.get?.(ref)?.value : (await credentials.resolve(ref))?.value
      return text(value?.trim())
    } catch {
      return undefined
    }
  }

  return Promise.all((llm?.listProviders?.() ?? []).map(async (provider): Promise<Target> => {
    const known = directory.get(provider.id)
    const entry = entries.find((candidate) => candidate.id === known?.settingsNs || candidate.options.id === known?.settingsNs)
    let profile: unknown = configOf(known === undefined ? undefined : entry)
    for (const key of known?.settingsPath ?? []) profile = (profile as Record<string, unknown> | undefined)?.[key]
    const settings = (profile ?? {}) as Record<string, unknown>
    const target: Target = { id: provider.id, name: text(settings.displayName) ?? known?.displayName ?? provider.name ?? provider.id, headers: {}, key: 'none', secrets: [], ...(known?.error === undefined ? {} : { problem: known.error }) }
    const plugin = entry?.options.name

    if (plugin === '@deepseek-ai/dsh-llm-deepseek-api-key' || plugin === '@deepseek-ai/dsh-llm-deepseek-account') {
      const baseURL = text(settings.baseURL) ?? text(environment?.get?.('DEEPSEEK_BASE_URL')?.value) ?? DEEPSEEK_URL
      const url = new URL('/models', new URL(baseURL).origin).href
      if (plugin === '@deepseek-ai/dsh-llm-deepseek-api-key') {
        const key = await stored(text(settings.apiKeyEnv) ?? 'DEEPSEEK_API_KEY')
        if (key === undefined) return { ...target, settled: { status: 'off', detail: [['models.notSetUp']] } }
        return { ...target, url, headers: { 'x-api-key': key }, key: 'sent', secrets: [key] }
      }
      const auth = services.get('deepseekAuth') as DeepSeekAuth | undefined
      let signedIn: { headers: Record<string, string> } | undefined
      try {
        signedIn = await auth?.authorize({ consumer: 'health-check', accepts: ['account'], billing: 'account', destination: { url }, connections: { account: { baseURL } } })
      } catch (error) {
        return { ...target, settled: { status: 'unknown', detail: [['models.signInUnreadable']], error: shortError(error instanceof Error ? error.message : String(error)) } }
      }
      if (signedIn === undefined) return { ...target, settled: { status: 'off', detail: [['models.notSignedIn']] } }
      return { ...target, url, headers: { ...signedIn.headers }, key: 'sent', secrets: Object.values(signedIn.headers) }
    }

    const api = text(settings.api)
    const baseURL = text(settings.baseURL) ?? known?.defaultBaseURL
    if (baseURL === undefined || !/^https?:\/\//iu.test(baseURL)) return { ...target, settled: { status: 'unknown', detail: [['models.noAddress']] } }
    const ref = text(settings.apiKeyEnv)
    const refs = ref === undefined ? known?.nativeAuth?.env ?? [] : [ref]
    const own = Object.fromEntries(Object.entries((settings.headers ?? {}) as Record<string, unknown>).filter((pair): pair is [string, string] => typeof pair[1] === 'string'))
    target.secrets = Object.entries(own).filter(([name]) => isSecretHeader(name)).flatMap(([, value]) => [value, value.replace(/^(?:Bearer|Basic)\s+/iu, '')])
    // A provider DSH ships may speak any protocol. Without knowing which, the key is not sent: the wrong header would look like a wrong key.
    if (api === undefined || !LISTABLE.has(api)) {
      return { ...target, url: listUrl(baseURL, api ?? 'openai-completions'), key: 'unchecked' }
    }
    target.url = listUrl(baseURL, api)
    target.headers = { ...own, ...(api === 'anthropic-messages' ? { 'anthropic-version': '2023-06-01' } : {}) }
    if (Object.keys(own).some((name) => /^(?:authorization|x-api-key|x-goog-api-key)$/iu.test(name))) target.key = 'sent'
    for (const name of refs) {
      const key = await stored(name)
      if (key === undefined) continue
      target.headers = { ...target.headers, ...keyHeaders(api, key) }
      return { ...target, key: 'sent', secrets: [...target.secrets, key] }
    }
    if (target.key === 'none' && refs.length > 0) target.key = 'missing'
    if (ref !== undefined) target.unusable = true
    return target
  }))
}

/** Why a request did not get through, from the error fetch gives. */
function networkProblem(error: unknown, url: string): { detail: Message; fix: Message } {
  const codes: string[] = []
  for (let at: unknown = error, depth = 0; at !== null && typeof at === 'object' && depth < 5; depth++) {
    const { code, name, cause, errors } = at as { code?: unknown; name?: unknown; cause?: unknown; errors?: unknown[] }
    codes.push(String(code), String(name))
    at = cause ?? errors?.[0]
  }
  const has = (pattern: RegExp): boolean => codes.some((code) => pattern.test(code))
  const { host, hostname } = new URL(url)
  const local = /^(?:localhost|127\.|\[?::1|0\.0\.0\.0)/u.test(hostname)
  if (has(/TimeoutError|TIMEOUT|TIMEDOUT/u)) return { detail: ['models.timeout', Math.round(TIMEOUT_MS / 1000)], fix: ['models.fix.timeout', host] }
  if (has(/ENOTFOUND|EAI_AGAIN/u)) return { detail: ['models.dns', hostname], fix: ['models.fix.dns'] }
  if (has(/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_/u)) return { detail: ['models.tls'], fix: ['models.fix.tls'] }
  if (has(/ECONNREFUSED/u)) return { detail: ['models.refused', host], fix: local ? ['models.fix.startLocal', host] : ['models.fix.startRemote', host] }
  return { detail: ['models.unreachable', host], fix: local ? ['models.fix.startLocal', host] : ['models.fix.startRemote', host] }
}

async function countModels(response: Response): Promise<number | undefined> {
  if (response.body === null) return undefined
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > MAX_LIST_BYTES) return undefined
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { data?: unknown; models?: unknown } | null
    const list = body?.data ?? body?.models
    return Array.isArray(list) ? list.length : list !== null && typeof list === 'object' ? Object.keys(list).length : undefined
  } catch {
    return undefined
  }
}

/** Ask one server. */
export async function checkTarget(target: Target, request: typeof fetch = fetch, timeoutMs = TIMEOUT_MS): Promise<Item> {
  const base = { id: target.id, name: target.name }
  if (target.settled !== undefined || target.url === undefined) return { ...base, ...(target.settled ?? { status: 'unknown', detail: [['models.noAddress']] }) }
  const { url } = target
  const ask = async (): Promise<{ response: Response; ms: number }> => {
    const started = performance.now()
    const response = await request(url, { method: 'GET', headers: { accept: 'application/json', ...target.headers }, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    return { response, ms: Math.max(1, Math.round(performance.now() - started)) }
  }
  let response: Response
  let ms: number
  let models: number | undefined
  try {
    ;({ response, ms } = await ask())
    if (response.ok) models = await countModels(response).catch(() => undefined)
    else await response.body?.cancel().catch(() => undefined)
    if (ms > DOUBTFUL_MS && response.status < 500 && response.status !== 429) {
      const again = await ask().catch(() => undefined)
      await again?.response.body?.cancel().catch(() => undefined)
      ms = Math.min(ms, again?.ms ?? ms)
    }
  } catch (error) {
    const { detail, fix } = networkProblem(error, target.url)
    return { ...base, status: 'fail', detail: [detail], fix }
  }
  const { status } = response
  const answered: Message = ['models.answers', ms]
  if (status >= 500) return { ...base, status: 'fail', detail: [['models.serverError', status]], fix: ['models.fix.serverError'] }
  if (status === 429) return { ...base, status: 'warn', detail: [['models.tooMany']], fix: ['models.fix.tooMany'] }
  if (status === 401 || status === 403) {
    if (target.key === 'sent') return { ...base, status: 'fail', detail: [answered, ['models.keyRefused', status]], fix: ['models.fix.key'] }
    if (target.key === 'unchecked') return { ...base, status: 'ok', detail: [answered, ['models.keyUnchecked']] }
    return { ...base, status: 'fail', detail: [answered, ['models.keyMissing']], fix: ['models.fix.keyMissing'] }
  }
  if (!response.ok) return { ...base, status: 'ok', detail: [answered, ['models.noList', status]] }
  if (target.unusable === true) return { ...base, status: 'fail', detail: [answered, ['models.keyNone']], fix: ['models.fix.keyMissing'] }
  // Some clouds list their models to anyone, so this answer says nothing about the key.
  const open = target.key === 'sent' && url.startsWith('https:') && await request(url, { method: 'GET', headers: { accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    .then(async (other) => { await other.body?.cancel().catch(() => undefined); return other.ok }).catch(() => false)
  const detail: Message[] = [answered, ...(models === undefined ? [] : [['models.count', models] as Message]), ...(target.key === 'unchecked' ? [['models.keyUnchecked'] as Message] : []), ...(open ? [['models.keyOpenList'] as Message] : [])]
  if (models === 0) return { ...base, status: 'warn', detail, fix: ['models.fix.empty'] }
  if (ms > SLOW_MS) return { ...base, status: 'warn', detail: [...detail, ['models.slow']], fix: ['models.fix.slow'] }
  return { ...base, status: 'ok', detail }
}

export async function checkModels(services: Services, request: typeof fetch = fetch): Promise<Item[]> {
  return Promise.all((await modelTargets(services)).map(async (target) => {
    const item = await checkTarget(target, request)
    if (target.problem === undefined) return item
    return { ...item, status: item.status === 'fail' ? 'fail' : 'warn', fix: item.fix ?? ['models.fix.settings'], error: shortError(target.problem, target.secrets) }
  }))
}

import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, test } from 'vitest'
import { checkModels, checkTarget, listUrl } from '../src/models.ts'
import { loader, running, services } from './support.ts'

const KEY = 'sk-test-value-that-must-stay-hidden-1234'
const closers: (() => void)[] = []
afterEach(() => { for (const close of closers.splice(0)) close() })

async function serve(answer: (request: IncomingMessage, response: ServerResponse) => void): Promise<string> {
  const server = createServer(answer).listen(0, '127.0.0.1')
  await once(server, 'listening')
  closers.push(() => { server.closeAllConnections(); server.close() })
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** A DSH with one provider, set up under `llm-pi-ai`. */
function dsh(settings: Record<string, unknown>, extra: { known?: Record<string, unknown>; keys?: Record<string, string> } = {}) {
  return services({
    llm: {
      listProviders: () => [{ id: 'p', name: 'p' }],
      listConfigurableProviders: () => [{ provider: 'p', displayName: 'P', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'p'], ...extra.known }],
    },
    credentials: { resolve: async (ref: string) => extra.keys?.[ref] === undefined ? undefined : { value: extra.keys[ref] } },
    loader: loader(running('@deepseek-ai/dsh-llm-pi-ai', { providers: { get: () => ({ p: settings }) } }, 'llm-pi-ai')),
  })
}

test('GET /models with the configured key and headers, and nothing of either in the result', async () => {
  const seen: [string | undefined, string | undefined, string | string[] | undefined, string | string[] | undefined][] = []
  const base = await serve((request, response) => {
    seen.push([request.method, request.url, request.headers.authorization, request.headers['x-team']])
    response.end(JSON.stringify({ data: [{ id: 'a' }, { id: 'b' }] }))
  })
  const [item] = await checkModels(dsh({ displayName: 'Mine', api: 'openai-completions', baseURL: `${base}/v1/`, apiKeyEnv: 'K', headers: { 'x-team': 'red' } }, { keys: { K: KEY } }))
  // On a busy machine the first answer is slow and is timed once more.
  expect(seen.length).toBeLessThanOrEqual(2)
  for (const request of seen) expect(request).toEqual(['GET', '/v1/models', `Bearer ${KEY}`, 'red'])
  expect(item).toMatchObject({ id: 'p', name: 'Mine', status: 'ok', detail: [['models.answers', expect.any(Number)], ['models.count', 2]] })
  expect(JSON.stringify(item)).not.toContain(KEY)
})

test('says what is wrong: no server, wrong key, no key, broken server, no list', async () => {
  const gone = await serve(() => undefined)
  closers.pop()!()
  const check = async (settings: Record<string, unknown>, keys: Record<string, string> = { K: KEY }) => (await checkModels(dsh({ api: 'openai-completions', apiKeyEnv: 'K', ...settings }, { keys })))[0]
  expect(await check({ baseURL: gone })).toMatchObject({ status: 'fail', detail: [['models.refused', new URL(gone).host]], fix: ['models.fix.startLocal', new URL(gone).host] })
  const status = (code: number) => serve((_, response) => { response.writeHead(code).end(`your key ${KEY}`) })
  const locked = await status(401)
  expect(await check({ baseURL: locked })).toMatchObject({ status: 'fail', fix: ['models.fix.key'] })
  expect(await check({ baseURL: locked }, {})).toMatchObject({ status: 'fail', fix: ['models.fix.keyMissing'] })
  expect(await check({ baseURL: await status(503) })).toMatchObject({ status: 'fail', detail: [['models.serverError', 503]] })
  expect(await check({ baseURL: await status(404) })).toMatchObject({ status: 'ok', detail: [expect.anything(), ['models.noList', 404]] })
  expect(await check({ baseURL: await status(429) })).toMatchObject({ status: 'warn' })
})

test('a server that never answers is given up on, and a redirect is not followed', async () => {
  const silent = await serve(() => undefined)
  const target = { id: 'p', name: 'P', headers: {}, key: 'none' as const, secrets: [] }
  expect(await checkTarget({ ...target, url: `${silent}/models` }, fetch, 100)).toMatchObject({ status: 'fail', detail: [['models.timeout', 10]] })
  let reached = false
  const other = await serve((_, response) => { reached = true; response.end('{}') })
  const moved = await serve((_, response) => { response.writeHead(302, { location: other }).end() })
  expect(await checkTarget({ ...target, url: `${moved}/models`, headers: { 'x-api-key': KEY }, key: 'sent' })).toMatchObject({ status: 'ok' })
  expect(reached).toBe(false)
})

test('a provider DSH ships is asked at its usual address, without the key when its protocol is not known', async () => {
  let headers: IncomingMessage['headers'] = {}
  const base = await serve((request, response) => { headers = request.headers; response.writeHead(401).end() })
  const [item] = await checkModels(dsh({ apiKeyEnv: 'K' }, { known: { defaultBaseURL: base, declared: false }, keys: { K: KEY } }))
  expect(item).toMatchObject({ status: 'ok', detail: [['models.answers', expect.any(Number)], ['models.keyUnchecked']] })
  expect(JSON.stringify(headers)).not.toContain(KEY)
  expect((await checkModels(dsh({})))[0]).toMatchObject({ status: 'unknown', detail: [['models.noAddress']] })
})

test('DeepSeek without a key or a sign-in is not in use and not contacted', async () => {
  const requests: string[] = []
  const request = (async (url: string) => { requests.push(String(url)); return new Response('{"data":[{"id":"a"}]}') }) as unknown as typeof fetch
  const all = (keys: Record<string, string>, signedIn: boolean) => services({
    llm: {
      listProviders: () => [{ id: 'key' }, { id: 'account' }],
      listConfigurableProviders: () => [{ provider: 'key', displayName: 'DeepSeek API', settingsNs: 'k', settingsPath: [] }, { provider: 'account', displayName: 'DeepSeek Account', settingsNs: 'a', settingsPath: [] }],
    },
    credentials: { resolve: async (ref: string) => keys[ref] === undefined ? undefined : { value: keys[ref] } },
    deepseekAuth: { authorize: async () => signedIn ? { headers: { authorization: 'Bearer account-token' } } : undefined },
    loader: loader(running('@deepseek-ai/dsh-llm-deepseek-api-key', {}, 'k'), running('@deepseek-ai/dsh-llm-deepseek-account', {}, 'a')),
  })
  expect((await checkModels(all({}, false), request)).map(({ status }) => status)).toEqual(['off', 'off'])
  expect(requests).toEqual([])
  const items = await checkModels(all({ DEEPSEEK_API_KEY: KEY }, true), request)
  expect(items.map(({ status }) => status)).toEqual(['ok', 'ok'])
  expect(new Set(requests)).toEqual(new Set(['https://api.deepseek.com/models']))
  expect(JSON.stringify(items)).not.toMatch(/account-token|sk-test/u)
})

test('where each protocol lists its models', () => {
  expect(listUrl('https://a.example/openai/v1/', 'openai-completions')).toBe('https://a.example/openai/v1/models')
  expect(listUrl('https://a.example/v1', 'anthropic-messages')).toBe('https://a.example/v1/models')
  expect(listUrl('https://a.example', 'anthropic-messages')).toBe('https://a.example/v1/models')
})

test('a mistake DSH reports in a provider\'s settings is shown without its secrets', async () => {
  const base = await serve((_, response) => { response.end('{"data":[{"id":"a"}]}') })
  const [item] = await checkModels(dsh({ api: 'openai-completions', baseURL: base, apiKeyEnv: 'K' }, { known: { error: `bad model near ${KEY}` }, keys: { K: KEY } }))
  expect(item).toMatchObject({ status: 'warn', fix: ['models.fix.settings'], error: 'bad model near [hidden]' })
})

test('a late first answer is timed again, and the quicker one counts', async () => {
  let asked = 0
  const base = await serve((_, response) => { asked += 1; setTimeout(() => { response.end('{"data":[{"id":"a"}]}') }, asked === 1 ? 400 : 0) })
  const item = await checkTarget({ id: 'p', name: 'P', headers: {}, key: 'none', secrets: [], url: `${base}/models` })
  expect(asked).toBe(2)
  expect(item.detail[0]![1]).toBeLessThan(400)
})

test('a list that anyone may read does not vouch for the key', async () => {
  const ask = async (keys: Record<string, string>, open: boolean) => {
    const sent: (string | null)[] = []
    const request = (async (_url: string, init: RequestInit) => {
      const key = new Headers(init.headers).get('authorization')
      sent.push(key)
      return new Response(JSON.stringify({ data: [{ id: 'a' }] }), { status: open || key !== null ? 200 : 401 })
    }) as typeof fetch
    const [item] = await checkModels(dsh({ api: 'openai-completions', baseURL: 'https://cloud.example/v1', apiKeyEnv: 'K' }, { keys }), request)
    return { item, sent }
  }
  const open = await ask({ K: KEY }, true)
  expect(open.sent).toEqual([`Bearer ${KEY}`, null])
  expect(open.item).toMatchObject({ status: 'ok', detail: [expect.anything(), ['models.count', 1], ['models.keyOpenList']] })
  expect((await ask({ K: KEY }, false)).item).toMatchObject({ status: 'ok', detail: [expect.anything(), ['models.count', 1]] })
  // DSH does not even ask a server whose key it lacks.
  expect((await ask({}, true)).item).toMatchObject({ status: 'fail', detail: [expect.anything(), ['models.keyNone']], fix: ['models.fix.keyMissing'] })
})

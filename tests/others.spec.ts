import { join } from 'node:path'
import { expect, test } from 'vitest'
import { BROWSER_PLUGIN, checkBrowser } from '../src/browser.ts'
import { Cached } from '../src/cached.ts'
import { checkHosts, REMOTE_PLUGIN } from '../src/hosts.ts'
import { redact } from '../src/redact.ts'
import { buildReport, handleReportRequest, type Checks } from '../src/report.ts'
import { folder, loader, put, running, services } from './support.ts'

const T = '2026-01-02T03:04:05.000Z'

test('SSH hosts: connected or not, DSH there, and plugins in step as far as dsh-remote tells', async () => {
  const remoteDir = await folder()
  const write = (host: string, ...lines: string[]) => put(join(remoteDir, host, 'plugin.log'), lines.map((text) => `${T} ${text}\n`).join(''))
  // "a's DSH has no X" names a part that comes with DSH: the app's own window part, which no host has, or one a
  // host on another DSH lacks, which the version check says. Upgrading dsh-remote would not change it.
  await write('a', 'warn a: could not update its plugins (old)', 'info connected to a (box, DSH 1.0.0)', "warn a's DSH has no @deepseek-ai/dsh-desktop-host; conversations there run without it (a newer DSH there may have it)")
  await write('b', 'info connected to b (box, DSH 1.0.0)', 'warn b: could not update its plugins (no space)')
  await write('c', 'info connected to c (box, DSH 0.9.0)', 'warn c: ssh did not set up the connection within 20 s')
  await write('d', 'info connected to d (box, DSH 0.9.0)')
  const hosts = ['a', 'b', 'c', 'd'].map((alias) => ({ alias, socket: 's' }))
  const all = (extra: Record<string, unknown>) => services({ loader: loader(running(REMOTE_PLUGIN, { hosts })), ...extra })
  const items = await checkHosts(all({ dshRemoteLink: { side: 'app', peers: () => [{ name: 'a' }, { name: 'b' }, { name: 'd' }] } }), { remoteDir, dshVersion: '1.0.0' })
  expect(items).toMatchObject([
    { name: 'a', status: 'ok', version: 'DSH 1.0.0', detail: [['hosts.connected'], ['hosts.pluginsQuiet']] },
    { name: 'b', status: 'warn', detail: [['hosts.connected'], ['hosts.pluginsProblem']], error: 'b: could not update its plugins (no space)' },
    { name: 'c', status: 'fail', detail: [['hosts.disconnected'], ['hosts.lastConnected', T]], error: 'c: ssh did not set up the connection within 20 s' },
    { name: 'd', status: 'warn', detail: [['hosts.connected'], ['hosts.pluginsQuiet'], ['hosts.otherVersion', '0.9.0', '1.0.0']] },
  ])
  expect((await checkHosts(all({}), { remoteDir }))?.map(({ status }) => status)).toEqual(['unknown', 'unknown', 'unknown', 'unknown'])
  expect(await checkHosts(services({ loader: loader(running('other')) }), { remoteDir })).toBeUndefined()
  expect(await checkHosts(services({ loader: loader(running(REMOTE_PLUGIN, { hosts: [] })) }), { remoteDir })).toBeUndefined()
})

test('browser: compares the installed extension with the plugin\'s, and claims a connection only when the plugin says so', async () => {
  const dir = await folder()
  const options = { extensionDir: join(dir, 'installed'), recordsDir: join(dir, 'records') }
  const all = services({ loader: loader(running(BROWSER_PLUGIN)), pluginPackages: { packageOf: () => ({ name: BROWSER_PLUGIN, version: '1.0.0', dir: join(dir, 'plugin') }) } })
  await put(join(dir, 'plugin', 'extension', 'manifest.json'), '{"version":"1.0.0.5"}')
  expect(await checkBrowser(all, options)).toMatchObject([{ status: 'unknown', detail: [['browser.unknown'], ['browser.neverAnswered']] }, { status: 'unknown', detail: [['browser.noCopy']] }])
  await put(join(dir, 'installed', 'manifest.json'), '{"version":"1.0.0.4"}')
  await put(join(dir, 'records', 's.jsonl'), `{"kind":"result","outcome":"ok","ts":"${T}"}\n{"kind":"result","outcome":"error","ts":"2026-02-02T00:00:00.000Z"}\n{"kind":"resu`)
  expect(await checkBrowser(all, options)).toMatchObject([{ status: 'unknown', detail: [['browser.unknown'], ['browser.lastAnswered', T]] }, { status: 'warn', version: '1.0.0.4', detail: [['browser.mismatch', '1.0.0.4', '1.0.0.5']] }])
  await put(join(dir, 'installed', 'manifest.json'), '{"version":"1.0.0.5"}')
  expect((await checkBrowser(all, options))?.[1]).toMatchObject({ status: 'ok' })
  for (const [connected, status] of [[true, 'ok'], [false, 'off']] as const) {
    expect((await checkBrowser(services({ loader: loader(running(BROWSER_PLUGIN)), browserAgentStatus: { connected: () => connected } }), options))?.[0]).toMatchObject({ status })
  }
  expect(await checkBrowser(services({ loader: loader() }), options)).toBeUndefined()
})

test('secrets in error texts are hidden', () => {
  const text = redact('GET https://me:pw@a.example/x Authorization: Bearer abc.def api_key="qwertyuiop" sk-abcdefgh12345678 0123456789abcdef0123456789abcdef01 \u001b[31mred\u001b[0m')
  expect(text).not.toMatch(/pw@|abc\.def|qwertyuiop|abcdefgh|0123456789abcdef|\u001b/u)
  expect(text).toContain('a.example')
  expect(redact('Cannot find package \'left-pad\' imported from /opt/plugins/@scope/name/lib/index.js')).toBe('Cannot find package \'left-pad\' imported from /opt/plugins/@scope/name/lib/index.js')
})

test('a slow check does not hold the page up, and a failed one does not take the others with it', async () => {
  let finish: (() => void) | undefined
  const checks = {
    models: new Cached(() => new Promise<never[]>((resolve) => { finish = () => { resolve([]) } }), 1000),
    plugins: new Cached(async () => { throw new Error('token=abcdef broke') }, 1000),
    hosts: new Cached(async () => null, 1000),
    browser: new Cached(async () => [], 1000),
    activity: new Cached(async () => ({ since: 0, cards: 0, refusals: 0, causes: [], unreadable: 0 }), 1000),
  } as unknown as Checks
  const first = await buildReport(checks, { waitMs: 20 })
  expect(first).toMatchObject({ updating: true, sections: [{ id: 'models', pending: true }, { id: 'plugins', failed: 'token=[hidden] broke' }, { id: 'browser' }] })
  finish?.()
  expect(await buildReport(checks, { waitMs: 20 })).toMatchObject({ updating: false, sections: [{ id: 'models', items: [] }, {}, {}] })
})

test('a value is used until it is old, and asked for again on demand', async () => {
  let now = 0
  let loads = 0
  const cached = new Cached(async () => ++loads, 100, () => now)
  expect((await cached.read(50)).value).toBe(1)
  expect((await cached.read(50)).value).toBe(1)
  expect((await cached.read(50, true)).value).toBe(2)
  now = 100
  expect((await cached.read(50)).value).toBe(3)
})

test('the route takes JSON only and passes "check again" on', async () => {
  const forced: boolean[] = []
  const report = async (force: boolean) => { forced.push(force); return { ok: true as const, generatedAt: 1, updating: false, sections: [] } }
  const post = (body: string, type = 'application/json') => handleReportRequest(new Request('http://x/api', { method: 'POST', headers: { 'content-type': type }, body }), report)
  expect((await post('{}', 'text/plain')).status).toBe(415)
  expect((await post('{')).status).toBe(400)
  expect((await post('{"refresh":true}')).headers.get('cache-control')).toBe('no-store')
  await post('{}')
  expect(forced).toEqual([true, false])
})

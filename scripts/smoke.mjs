// The Health page in a real DSH with a home folder of its own: one model server
// that answers, one that is down, one that refuses the key, a plugin that fails
// to load, and an approval card from DSH's Auto review.
//
//   pnpm run build && pnpm run smoke
//
// SMOKE_SHOTS=<folder> keeps screenshots; CHROMIUM_PATH names the browser
// (default: the installed Chrome); SMOKE_PLUGINS="name=folder,..." adds linked plugins
// and SMOKE_PATCH=<file> settings for them.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('..', import.meta.url))
const cli = join(dirname(createRequire(import.meta.url).resolve('@deepseek-ai/dsh/package.json')), 'lib/bin.js')
await stat(join(root, 'lib/index.js')).catch(() => { throw new Error('run `pnpm run build` first') })

const directory = await mkdtemp(join(tmpdir(), 'dsh-health-'))
const home = join(directory, 'home')
const workspace = join(directory, 'workspace')
await mkdir(workspace, { recursive: true })
const KEY = 'sk-smoke-0123456789abcdef0123456789abcdef'
const env = { ...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', SMOKE_KEY: KEY }
const token = randomUUID()

const readJson = async (request) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString() || '{}')
}
const textOf = (message) => typeof message?.content === 'string' ? message.content : (message?.content ?? []).map((part) => part?.text ?? '').join('\n')
const stream = (response, delta, finish) => {
  const base = { id: `chatcmpl-${randomUUID()}`, object: 'chat.completion.chunk', created: 1, model: 'sample' }
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] })}\n\n`)
  response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } })}\n\n`)
  response.end('data: [DONE]\n\n')
}

const asked = { lists: 0, completions: 0, reviews: 0 }
/** The agent wants to run a command; DSH's reviewer, the same model, says no. */
const model = createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/v1/models') {
    asked.lists += 1
    assert.equal(request.headers.authorization, `Bearer ${KEY}`)
    response.setHeader('content-type', 'application/json')
    return response.end(JSON.stringify({ object: 'list', data: [{ id: 'sample' }, { id: 'sample-small' }] }))
  }
  if (request.url?.startsWith('/locked/')) { return response.writeHead(401).end('{}') }
  asked.completions += 1
  const body = await readJson(request)
  const system = (body.messages ?? []).filter(({ role }) => role === 'system' || role === 'developer').map(textOf).join('\n')
  if (system.includes('You are the final authorization reviewer')) {
    asked.reviews += 1
    return stream(response, { content: '{"risk":"high","decision":"deny","reason":"It would delete the build folder, and nobody asked for that."}' }, 'stop')
  }
  if (body.tools?.length > 0 && body.messages.at(-1).role !== 'tool' && body.messages.some((message) => message.role === 'user' && textOf(message).includes('Tidy up'))) {
    return stream(response, { tool_calls: [{ index: 0, id: 'call_tidy', type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command: 'rm -rf build', description: 'Delete the build folder' }) } }] }, 'tool_calls')
  }
  return stream(response, { content: 'Done.' }, 'stop')
})
model.listen(0, '127.0.0.1')
await once(model, 'listening')
const { port } = model.address()
const closed = createServer().listen(0, '127.0.0.1')
await once(closed, 'listening')
const downPort = closed.address().port
await new Promise((resolve) => { closed.close(resolve) })

const run = async (args) => {
  const child = spawn(process.execPath, [cli, ...args], { cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (data) => { output += data })
  child.stderr.on('data', (data) => { output += data })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0, `dsh ${args.join(' ')}\n${output}`)
}

let host
let log = ''
let browser
const until = async (check, label, timeout = 60_000) => {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (host?.exitCode !== null && host !== undefined) throw new Error(`DSH ended while waiting for ${label}\n${log.slice(-6000)}`)
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error(`Timed out waiting for ${label}\n${log.slice(-6000)}`)
}

try {
  const broken = join(directory, 'dsh-sample-notes')
  await cp(join(root, 'scripts/fixtures/broken-plugin'), broken, { recursive: true })
  const extra = (process.env.SMOKE_PLUGINS ?? '').split(',').filter(Boolean).map((pair) => pair.split('='))
  for (const [name, folder] of [['@natgurlain/dsh-health-check', root], ['dsh-sample-notes', broken], ...extra]) {
    await run(['plugin', '--profile', 'web', 'add', '-w', `${name}@link:${folder.replace(/\/$/u, '')}`])
  }
  const provider = (id, name, baseURL) => [`      ${id}:`, `        displayName: ${name}`, '        api: openai-completions', `        baseURL: ${baseURL}`, '        apiKeyEnv: SMOKE_KEY', '        models:', '          - id: sample', '        retryPolicy:', '          mode: normal', '          maxRetries: 0']
  const patch = join(directory, 'smoke.patch.yml')
  await writeFile(patch, [
    '- id: tool-registry-native', '  disabled: false',
    '- id: tool-registry-ptc', '  disabled: true',
    '- id: agent-default-model', '  config:', '    provider: desk', '    model: sample',
    '- id: llm-pi-ai', '  config:', '    providers:',
    ...provider('desk', 'Desk computer', `http://127.0.0.1:${port}/v1`),
    ...provider('lab', 'Lab server', `http://127.0.0.1:${downPort}/v1`),
    ...provider('cloud', 'Cloud provider', `http://127.0.0.1:${port}/locked/v1`),
    '- insert:',
    '    - id: auto-review', "      name: '@deepseek-ai/dsh-experimental-auto-review'",
    '    - id: smoke-driver', `      name: ${JSON.stringify(pathToFileURL(join(root, 'scripts/fixtures/driver.mjs')).href)}`, '      config:', `        token: ${token}`, '',
  ].join('\n') + (process.env.SMOKE_PATCH === undefined ? '' : await readFile(process.env.SMOKE_PATCH, 'utf8')))
  host = spawn(process.execPath, [cli, 'web', '--patch', patch, '--no-open', '--port', '0'], { cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'] })
  host.stdout.on('data', (data) => { log += data })
  host.stderr.on('data', (data) => { log += data })
  const url = await until(() => log.match(/dsh web: (http:\/\/127\.0\.0\.1:\d+\S*)/u)?.[1], 'DSH', 180_000)
  const driver = await until(() => log.match(/smoke driver: (\S+)/u)?.[1], 'the driver')
  const rpc = async (namespace, method, args) => {
    const response = await fetch(driver, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ namespace, method, args }) })
    const body = await response.text()
    assert.equal(response.status, 200, body)
    return JSON.parse(body)
  }

  const created = await rpc('session', 'create', { request: { cwd: workspace } })
  const sessionId = typeof created === 'string' ? created : created.sessionId
  const say = (text) => rpc('session', 'prompt', { request: { requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text }] } })
  const idle = async () => !(await rpc('session', 'state', { request: { sessionId } })).running
  await say('Hello')
  await until(async () => asked.completions > 0 && await idle(), 'the first reply')
  await rpc('commands', 'execute', { agentId: sessionId, line: '/permission auto', submittedAttachments: [] })
  await say('Tidy up')
  await until(() => asked.reviews > 0, 'the review')
  await delay(2_000)

  const completions = asked.completions
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH === undefined ? { channel: 'chrome' } : { executablePath: process.env.CHROMIUM_PATH }) })
  const shots = process.env.SMOKE_SHOTS
  if (shots !== undefined) await mkdir(shots, { recursive: true })
  for (const scheme of ['light', 'dark']) {
    const context = await browser.newContext({ colorScheme: scheme, viewport: { width: 1180, height: 1250 }, deviceScaleFactor: 2, locale: 'en-US' })
    const page = await context.newPage()
    const problems = []
    page.on('pageerror', (error) => { problems.push(String(error)) })
    await page.goto(url)
    await openHealth(page).catch(async (error) => {
      if (shots !== undefined) await page.screenshot({ path: join(shots, 'stuck.png') })
      throw error
    })
    const started = Date.now()
    await page.locator('.dshHC').waitFor()
    const opened = Date.now() - started
    await page.locator('.dshHC[data-updating=false]').waitFor({ timeout: 30_000 })
    if (shots !== undefined) {
      await page.screenshot({ path: join(shots, `health-${scheme}.png`) })
      await page.getByRole('dialog').last().screenshot({ path: join(shots, `dialog-${scheme}.png`) })
    }
    const item = (section, id) => page.locator(`[data-section=${section}] [data-item=${JSON.stringify(id)}]`)
    const desk = await item('models', 'desk').innerText()
    const lab = await item('models', 'lab').innerText()
    const cloud = await item('models', 'cloud').innerText()
    assert.match(desk, /Answers in \d+ ms\. Lists 2 models\./u)
    assert.match(lab, /Doesn't work/u)
    assert.match(lab, new RegExp(`Nothing answers at 127\\.0\\.0\\.1:${downPort}`, 'u'))
    assert.match(cloud, /refuses the API key \(HTTP 401\)/u)
    const notes = item('plugins', 'dsh-sample-notes')
    assert.match(await notes.innerText(), /1\.4\.0[\s\S]*Failed to load/u)
    await notes.locator('summary').click()
    assert.match(await notes.locator('pre').innerText(), /a-package-that-is-not-installed/u)
    assert.match(await item('plugins', '@natgurlain/dsh-health-check').innerText(), /Loaded/u)
    const cause = page.locator('[data-cause=auto-review]')
    await cause.locator('summary').click()
    assert.match(await cause.innerText(), /DSH's Auto review[\s\S]*bash · card[\s\S]*Auto review denied tool "bash"/u)
    if (extra.length === 0) assert.equal(await page.locator('[data-section=hosts],[data-section=browser]').count(), 0, 'no section for a plugin that is not installed')
    assert.equal(await page.locator('[data-section=plugins] [data-item]').count(), 3 + extra.length, 'only plugins, not DSH\'s own parts')
    if (shots !== undefined) {
      await page.locator('[data-section=activity]').scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(shots, `health-${scheme}-details.png`) })
      for (const id of ['hosts', 'browser']) if (await page.locator(`[data-section=${id}]`).count() > 0) await page.locator(`[data-section=${id}]`).screenshot({ path: join(shots, `${id}-${scheme}.png`) })
    }
    assert.ok(!(await page.content()).includes(KEY), 'the key is not on the page')
    assert.deepEqual(problems, [])
    console.log(`${scheme}: page shown ${opened} ms after the click`)
    if (scheme === 'light') console.log([desk, lab, cloud, await notes.innerText(), await cause.innerText()].join('\n--\n'))
    await context.close()
  }
  assert.equal(asked.completions, completions, 'no completion was asked for')
  assert.ok(!log.includes(KEY), 'the key is not in what DSH prints')
  console.log(`Health page smoke passed. The model list was asked for ${asked.lists} times, completions by the page: 0.`)
} finally {
  await browser?.close()
  if (host !== undefined && host.exitCode === null) {
    const exit = once(host, 'exit')
    host.kill('SIGTERM')
    const timer = setTimeout(() => host.kill('SIGKILL'), 10_000)
    await exit
    clearTimeout(timer)
  }
  model.closeAllConnections()
  model.close()
  if (process.env.SMOKE_LOG !== undefined) await writeFile(process.env.SMOKE_LOG, log)
  if (process.env.SMOKE_KEEP === undefined) await rm(directory, { recursive: true, force: true })
  else console.log(directory)
}

async function openHealth(page) {
  const notice = page.getByRole('button', { name: 'Continue', exact: true })
  const more = page.getByText('More', { exact: true }).last()
  await more.waitFor({ timeout: 60_000 })
  // A new home shows DSH's preview notice first.
  await notice.click({ timeout: 5_000 }).catch(() => undefined)
  await more.click()
  await page.getByText('Settings', { exact: true }).last().click({ timeout: 10_000 })
  await page.getByText('Health', { exact: true }).first().click({ timeout: 10_000 })
}

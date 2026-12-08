/**
 * The page's data, and the route it comes from.
 *
 * @module @natgurlain/dsh-health-check/report
 */

import type { Activity } from './activity.ts'
import type { Cached, Reading } from './cached.ts'
import type { PluginsResult } from './plugins.ts'
import { shortError } from './redact.ts'
import type { Item, Message, Section } from './types.ts'

export const REPORT_API_PATH = '/api/health-check.report'
/** How long a request waits for checks that are still running; the page asks again for the rest. */
const WAIT_MS = 400

export interface Report {
  ok: true
  generatedAt: number
  /** True while a check is still running; the page then asks again soon. */
  updating: boolean
  dshVersion?: string
  sections: Section[]
  activity?: Activity
  activityFailed?: string
}

export interface Checks {
  models: Cached<Item[]>
  plugins: Cached<PluginsResult>
  /** Their value is `null` when the plugin they are about is not installed. */
  hosts: Cached<Item[] | null>
  browser: Cached<Item[] | null>
  activity: Cached<Activity>
}

export async function buildReport(checks: Checks, options: { force?: boolean; dshVersion?: string; waitMs?: number; now?: () => number } = {}): Promise<Report> {
  const wait = options.waitMs ?? WAIT_MS
  const force = options.force === true
  const [models, plugins, hosts, browser, activity] = await Promise.all([
    checks.models.read(wait, force), checks.plugins.read(wait, force), checks.hosts.read(wait, force), checks.browser.read(wait, force), checks.activity.read(wait, force),
  ])
  const section = (id: Section['id'], reading: Reading<unknown>, items: Item[] | undefined, notes: Message[] = []): Section => ({
    id,
    items: items ?? [],
    ...(reading.value === undefined && reading.error === undefined ? { pending: true } : {}),
    ...(reading.error === undefined ? {} : { failed: shortError(reading.error) }),
    ...(notes.length === 0 ? {} : { notes }),
  })
  const sections = [section('models', models, models.value), section('plugins', plugins, plugins.value?.items, plugins.value?.notes)]
  if (hosts.value || hosts.error !== undefined) sections.push(section('hosts', hosts, hosts.value ?? undefined))
  if (browser.value || browser.error !== undefined) sections.push(section('browser', browser, browser.value ?? undefined))
  return {
    ok: true,
    generatedAt: (options.now ?? Date.now)(),
    updating: [models, plugins, hosts, browser, activity].some(({ updating }) => updating),
    ...(options.dshVersion === undefined ? {} : { dshVersion: options.dshVersion }),
    sections,
    ...(activity.value === undefined ? {} : { activity: activity.value }),
    ...(activity.error === undefined ? {} : { activityFailed: shortError(activity.error) }),
  }
}

/** The part of `ctx.connection.fetch` used here. */
export interface FetchRegistry {
  register(route: {
    readonly path: string
    readonly methods: readonly ('GET' | 'HEAD' | 'POST')[]
    readonly requestBody: 'buffered' | 'streaming'
    readonly fetch: (request: Request) => Promise<Response>
  }): () => unknown
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
}

/**
 * Handle `POST /api/health-check.report` with `{ "refresh": true }` or `{}`.
 * DSH has already made sure the caller is the owner; asking for a JSON body
 * also keeps another site's page from sending it.
 */
export async function handleReportRequest(request: Request, report: (force: boolean) => Promise<Report>): Promise<Response> {
  if (!/^application\/json\b/iu.test(request.headers.get('content-type') ?? '')) return json({ ok: false, error: 'bad-request' }, 415)
  let body: { refresh?: unknown } | null
  try {
    body = await request.json() as { refresh?: unknown } | null
  } catch {
    return json({ ok: false, error: 'bad-request' }, 400)
  }
  try {
    return json(await report(body?.refresh === true))
  } catch (error) {
    return json({ ok: false, error: 'failed', message: error instanceof Error ? error.message : String(error) }, 500)
  }
}

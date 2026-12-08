/**
 * `@natgurlain/dsh-health-check`: one page for DeepSeek Harness that shows
 * what works and what doesn't.
 *
 * Settings → Health lists the model servers, the plugins, the SSH hosts of
 * dsh-remote, the browser of dsh-browser-agent, and the approval cards and
 * refused tools of the last day, each with how to fix it. It only reads.
 *
 * @module @natgurlain/dsh-health-check
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import z from '@deepseek-ai/schemastery'
import { checkBrowser } from './browser.ts'
import { Cached } from './cached.ts'
import { checkHosts } from './hosts.ts'
import { checkModels } from './models.ts'
import { checkPlugins, LoggedErrors } from './plugins.ts'
import { buildReport, handleReportRequest, REPORT_API_PATH, type Checks, type FetchRegistry } from './report.ts'
import { ScanThread } from './scan-thread.ts'
import type { Services } from './types.ts'

export type { Activity, CauseGroup, Happening } from './activity.ts'
export type { Report } from './report.ts'
export type { Item, Message, Section, Status } from './types.ts'

export const name = 'health-check'

export interface Config {
  sessionsDir?: string
  remoteDir?: string
}

export const Config: z<Config> = z.object({
  sessionsDir: z.string().description('Session logs to read; defaults to ~/.dsh/sessions.'),
  remoteDir: z.string().description('dsh-remote\'s folder; defaults to ~/.dsh/remote.'),
}) as z<Config>

/** How old an answer may be when the page asks. */
const MAX_AGE_MS = { models: 55_000, plugins: 3_000, files: 10_000, activity: 30_000 }

function runningVersion(services: Services): string | undefined {
  const profile = services.get('profileContext') as { installAnchor?: unknown } | undefined
  if (typeof profile?.installAnchor !== 'string') return undefined
  for (const file of [profile.installAnchor, join(profile.installAnchor, 'package.json')]) {
    try {
      const { version } = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown }
      if (typeof version === 'string') return version
    } catch {
      // Not that one.
    }
  }
  return undefined
}

export function apply(ctx: Context, config: Config): void {
  const services: Services = { get: (service) => ctx.get(service as never) }
  const errors = new LoggedErrors()
  ctx.effect(() => errors.follow(ctx.logger as never), 'health-check: errors DSH logs')

  const remoteDir = config.remoteDir ?? dshHomePath('remote')
  const scan = new ScanThread({ sessionsDir: config.sessionsDir ?? dshHomePath('sessions'), remoteDir })
  ctx.effect(() => () => { scan.stop() }, 'health-check: log reading')
  let dshVersion: string | undefined
  const version = (): string | undefined => dshVersion ??= runningVersion(services)
  const checks: Checks = {
    models: new Cached(() => checkModels(services), MAX_AGE_MS.models),
    plugins: new Cached(() => checkPlugins(services, errors), MAX_AGE_MS.plugins),
    hosts: new Cached(async () => {
      const here = version()
      return await checkHosts(services, { remoteDir, ...(here === undefined ? {} : { dshVersion: here }) }) ?? null
    }, MAX_AGE_MS.files),
    browser: new Cached(async () => await checkBrowser(services, { extensionDir: dshHomePath('browser-extension'), recordsDir: dshHomePath('browser-audit') }) ?? null, MAX_AGE_MS.files),
    activity: new Cached(() => scan.run(), MAX_AGE_MS.activity),
  }

  // The page (client.js) asks here, on DSH's `/api` channel, which only the owner can use.
  // A DSH without a web page (headless, terminal) never mounts it.
  ctx.inject(['connection' as never], (inner) => {
    inner.effect(() => {
      const registry = (inner.get('connection' as never) as { fetch?: FetchRegistry } | undefined)?.fetch
      const dispose = registry?.register({
        path: REPORT_API_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: (request) => handleReportRequest(request, (force) => {
          const here = version()
          return buildReport(checks, { force, ...(here === undefined ? {} : { dshVersion: here }) })
        }),
      })
      return () => { dispose?.() }
    }, 'health-check: /api/health-check.report')
  })
}

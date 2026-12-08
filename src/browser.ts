/**
 * dsh-browser-agent: its plugin, and the extension in the user's browser.
 *
 * From 0.4.2 the plugin says whether a browser is connected (the DSH service
 * `browserAgentStatus`); the extension does not say which version it is. What
 * else can be read are the files: the
 * extension that came with the plugin, the copy its installer put in DSH's
 * home folder, and the plugin's record of browser calls, which says when a
 * browser last answered.
 *
 * @module @natgurlain/dsh-health-check/browser
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { configOf, entriesOf, packageOf, type EntryLike, type Item, type Message, type Services } from './types.ts'

export const BROWSER_PLUGIN = '@natgurlain/dsh-browser-agent'
/** Record files read for the last answer; each holds one conversation. */
const RECORDS = 5

const manifestVersion = async (dir: string | undefined): Promise<string | undefined> => {
  if (dir === undefined) return undefined
  try {
    const { version } = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as { version?: unknown }
    return typeof version === 'string' ? version : undefined
  } catch {
    return undefined
  }
}

/** When a browser last carried out a call, from the newest records. */
export async function lastAnswer(dir: string): Promise<number | undefined> {
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.jsonl'))
  const files = (await Promise.all(names.map(async (name) => ({ path: join(dir, name), time: (await stat(join(dir, name)).catch(() => undefined))?.mtimeMs ?? 0 }))))
    .sort((a, b) => b.time - a.time).slice(0, RECORDS)
  let latest: number | undefined
  for (const { path, time } of files) {
    if (latest !== undefined && time < latest) break
    const lines = (await readFile(path, 'utf8').catch(() => '')).split('\n')
    for (const line of lines.reverse()) {
      if (!line.includes('"outcome":"ok"')) continue
      try {
        const entry = JSON.parse(line) as { kind?: unknown; outcome?: unknown; ts?: unknown }
        const at = entry.kind === 'result' && entry.outcome === 'ok' ? Date.parse(String(entry.ts)) : NaN
        if (Number.isNaN(at)) continue
        latest = Math.max(latest ?? 0, at)
        break
      } catch {
        // A line still being written.
      }
    }
  }
  return latest
}

/** Undefined when dsh-browser-agent is not installed: then there is no section. */
export async function checkBrowser(services: Services, options: { extensionDir: string; recordsDir: string }): Promise<Item[] | undefined> {
  const entry = entriesOf(services).find((candidate: EntryLike) => candidate.options.name === BROWSER_PLUGIN && candidate.options.disabled !== true)
  if (entry === undefined) return undefined
  const facts = packageOf(services, entry)
  const config = configOf(entry)
  const packaged = await manifestVersion(facts?.dir === undefined ? undefined : join(facts.dir, 'extension'))
  const installed = await manifestVersion(options.extensionDir)
  const recordsDir = typeof config.auditLogPath === 'string' && config.auditLogPath !== '' ? config.auditLogPath : options.recordsDir

  const version: Item = { id: 'extension', name: 'extension', status: 'unknown', detail: [], ...(installed === undefined ? {} : { version: installed }) }
  if (installed === undefined) version.detail = [['browser.noCopy']]
  else if (packaged === undefined) version.detail = [['browser.noPackaged']]
  else if (installed === packaged) Object.assign(version, { status: 'ok', detail: [['browser.match']] })
  else Object.assign(version, { status: 'warn', detail: [['browser.mismatch', installed, packaged]], fix: ['browser.fix.mismatch'] })

  const answered = await lastAnswer(recordsDir)
  const last: Message = answered === undefined ? ['browser.neverAnswered'] : ['browser.lastAnswered', new Date(answered).toISOString()]
  const connected = (services.get('browserAgentStatus') as { connected?(): boolean } | undefined)?.connected?.()
  const base = { id: 'connection', name: 'connection' }
  // Not connected is no fault: the extension rests while no agent needs it and its panel is closed.
  const connection: Item = connected === undefined
    ? { ...base, status: 'unknown', detail: [['browser.unknown'], last], fix: ['browser.fix.check'] }
    : connected
      ? { ...base, status: 'ok', detail: [['browser.connected'], last] }
      : { ...base, status: 'off', detail: [['browser.resting'], last], fix: ['browser.fix.check'] }
  return [connection, version]
}

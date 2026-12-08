/**
 * Which plugins are installed, and did they load?
 *
 * DSH keeps one entry per configured plugin. An entry without a running part
 * failed to import; DSH logs that error once and keeps no other record, so the
 * errors are collected from its log and matched to the plugin they name.
 * Nothing is imported or restarted to find out.
 *
 * @module @natgurlain/dsh-health-check/plugins
 */

import { realpathSync } from 'node:fs'
import { sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { shortError } from './redact.ts'
import { entriesOf, errorText, packageNameOf, packageOf, type EntryLike, type Item, type Message, type Services, type Status } from './types.ts'

/** Cordis's states of a running plugin. */
const PENDING = 0
const LOADING = 1
const ACTIVE = 2
const FAILED = 3

const MAX_ERRORS = 200

interface LogMessage { type?: string; args?: unknown[] }
interface LoggerLike { buffer?: LogMessage[]; exporter?(exporter: { levels?: Record<string, number>; export(message: LogMessage): void }): unknown }

interface LoggedError { specifier?: string; message: string; where: string }

/** Errors DSH logged, from the start of the process on. */
export class LoggedErrors {
  private readonly errors: LoggedError[] = []

  add(message: LogMessage): void {
    for (const error of message.type === 'error' ? message.args ?? [] : []) {
      if (!(error instanceof Error)) continue
      const specifier = (error as { specifier?: unknown }).specifier
      const cause = error.cause instanceof Error ? `\n${error.cause.stack ?? error.cause.message}` : ''
      this.errors.push({ ...(typeof specifier === 'string' ? { specifier } : {}), message: error.message, where: `${error.message}\n${error.stack ?? ''}${cause}` })
      if (this.errors.length > MAX_ERRORS) this.errors.shift()
    }
  }

  /** Read what was logged before this plugin started, then follow along. */
  follow(logger: LoggerLike | undefined): () => void {
    for (const message of logger?.buffer ?? []) this.add(message)
    const stop = logger?.exporter?.({ levels: { default: 0 }, export: (message) => { this.add(message) } })
    return typeof stop === 'function' ? () => { (stop as () => void)() } : () => undefined
  }

  /** The latest error that names this plugin: by the name it was loaded under, or by a file inside its folder. */
  find(specifier: string, dirs: readonly string[]): LoggedError | undefined {
    const places = dirs.flatMap((dir) => [`${dir}${sep}`, `${pathToFileURL(dir).href}/`])
    if (specifier.startsWith('file:')) places.push(specifier, fileURLToPath(specifier))
    return this.errors.findLast((error) => error.specifier === specifier) ?? this.errors.findLast((error) => places.some((place) => error.where.includes(place)))
  }
}

interface Bundle {
  name: string
  official?: boolean
  version?: string
  enabled?: boolean
  installed?: boolean
  error?: { code: string; diagnostic?: string; platforms?: string[]; incompatible?: { name: string; version?: string; runtimeVersion?: string; requirements?: unknown }[] }
}

/** `{ range: '>=1' }`, `['>=1']` or `'>=1'`: the versions a plugin says it needs, whatever shape DSH reports them in. */
function rangesOf(requirements: unknown): string[] {
  if (typeof requirements === 'string') return [requirements]
  if (Array.isArray(requirements)) return requirements.flatMap(rangesOf)
  if (requirements === null || typeof requirements !== 'object') return []
  const { range, requirement } = requirements as { range?: unknown; requirement?: unknown }
  return rangesOf(range ?? requirement ?? Object.values(requirements))
}

const ORDER: Record<Status, number> = { fail: 0, warn: 1, unknown: 2, ok: 3, off: 4 }

function dirsOf(dir: string | undefined): string[] {
  if (dir === undefined) return []
  try {
    return [...new Set([dir, realpathSync(dir)])]
  } catch {
    return [dir]
  }
}

async function failureOf(entry: EntryLike): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, 200) })
  try {
    await Promise.race([entry.fiber?.await?.(), late])
    return undefined
  } catch (error) {
    return error
  } finally {
    clearTimeout(timer)
  }
}

/** Services a waiting plugin asked for that nothing provides. */
function missingServices(entry: EntryLike): string[] {
  const { fiber } = entry
  return Object.keys(fiber?.inject ?? {}).filter((name) => {
    try { return fiber?.ctx?.get(name) === undefined } catch { return true }
  })
}

type Finding = Pick<Item, 'status' | 'detail'> & Partial<Pick<Item, 'fix' | 'error'>>

async function checkEntry(entry: EntryLike, dir: string | undefined, errors: LoggedErrors): Promise<Finding> {
  let disabled: boolean
  try {
    disabled = entry.disabled === true
  } catch (error) {
    return { status: 'fail', detail: [['plugins.badSettings']], fix: ['plugins.fix.settings'], error: shortError(errorText(error)) }
  }
  if (disabled) return { status: 'off', detail: [['plugins.off']] }
  const state = entry.fiber?.state
  if (state === ACTIVE) return { status: 'ok', detail: [['plugins.loaded']] }
  if (state === LOADING) return { status: 'unknown', detail: [['plugins.loading']] }
  if (state === PENDING) {
    const missing = missingServices(entry)
    return { status: 'warn', detail: [missing.length === 0 ? ['plugins.waiting'] : ['plugins.waitingFor', missing.join(', ')]], fix: ['plugins.fix.waiting'] }
  }
  if (state === FAILED) {
    const error = await failureOf(entry)
    const logged = error === undefined ? errors.find(entry.options.name, dirsOf(dir))?.message : errorText(error)
    const settings = (error as { issues?: unknown } | undefined)?.issues !== undefined || /invalid config/iu.test(logged ?? '')
    return { status: 'fail', detail: [[settings ? 'plugins.badSettings' : 'plugins.crashed']], fix: [settings ? 'plugins.fix.settings' : 'plugins.fix.crashed'], ...(logged === undefined ? {} : { error: shortError(logged) }) }
  }
  const logged = errors.find(entry.options.name, dirsOf(dir))
  if (logged === undefined) return { status: 'fail', detail: [['plugins.notLoaded'], ['plugins.noText']], fix: ['plugins.fix.noText'] }
  const absent = logged.specifier === entry.options.name
  return { status: 'fail', detail: [[absent ? 'plugins.notFound' : 'plugins.notLoaded']], fix: [absent ? 'plugins.fix.notFound' : 'plugins.fix.notLoaded'], error: shortError(logged.message) }
}

function bundleFinding(bundle: Bundle): Finding | undefined {
  const { error } = bundle
  if (error === undefined || bundle.enabled !== true) return undefined
  if (error.code === 'incompatible-version') {
    const issue = error.incompatible?.find(({ name }) => name === bundle.name) ?? error.incompatible?.[0]
    const ranges = [...new Set(rangesOf(issue?.requirements))]
    const detail: Message = ranges.length === 0 || issue?.runtimeVersion === undefined ? ['plugins.incompatible'] : ['plugins.incompatibleWith', ranges.join(', '), issue.runtimeVersion]
    return { status: 'fail', detail: [detail], fix: ['plugins.fix.incompatible'] }
  }
  if (error.code === 'unsupported-platform') return { status: 'fail', detail: [['plugins.platform', (error.platforms ?? []).join(', ')]], fix: ['plugins.fix.remove'] }
  return { status: 'fail', detail: [['plugins.skipped']], fix: ['plugins.fix.notFound'], error: shortError(error.diagnostic ?? error.code) }
}

const isOfficial = (name: string): boolean => name.startsWith('@deepseek-ai/')

export interface PluginsResult { items: Item[]; notes: Message[] }

/** Every plugin the user installed, and those of DSH's own that have a problem. */
export async function checkPlugins(services: Services, errors: LoggedErrors): Promise<PluginsResult> {
  const found = new Map<string, Item>()
  let own = 0
  let ownWorking = 0
  for (const entry of entriesOf(services)) {
    const facts = packageOf(services, entry)
    const name = facts?.name ?? packageNameOf(entry.options.name) ?? entry.options.id ?? entry.options.name
    const finding = await checkEntry(entry, facts?.dir, errors)
    if (isOfficial(name)) {
      if (finding.status === 'off') continue
      own += 1
      if (finding.status === 'ok' || finding.status === 'unknown') { ownWorking += 1; continue }
    }
    const item: Item = { id: name, name, ...(facts?.version === undefined ? {} : { version: facts.version }), ...finding }
    const known = found.get(name)
    if (known === undefined || ORDER[item.status] < ORDER[known.status]) found.set(name, item)
  }

  const manager = services.get('pluginManager') as { listBundles?(): Promise<Bundle[]> | Bundle[] } | undefined
  const bundles = await Promise.resolve(manager?.listBundles?.()).catch(() => undefined)
  for (const bundle of bundles ?? []) {
    const finding = bundleFinding(bundle)
    const version = bundle.version === undefined ? {} : { version: bundle.version }
    const known = found.get(bundle.name)
    if (finding !== undefined) found.set(bundle.name, { id: bundle.name, name: bundle.name, ...version, ...finding })
    else if (known !== undefined) found.set(bundle.name, { ...version, ...known })
    else if (bundle.installed === true && bundle.enabled !== true && !isOfficial(bundle.name)) found.set(bundle.name, { id: bundle.name, name: bundle.name, ...version, status: 'off', detail: [['plugins.off']] })
  }

  const items = [...found.values()].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.name.localeCompare(b.name))
  return { items, notes: own === 0 ? [] : [['plugins.own', ownWorking, own]] }
}

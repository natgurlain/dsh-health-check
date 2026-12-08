/**
 * The machines dsh-remote runs conversations on.
 *
 * dsh-remote offers other plugins one live fact: which hosts are connected
 * now. Everything else here is read from the end of the log it keeps per host
 * (`<DSH home>/remote/<host>/plugin.log`): the DSH version it found there, and
 * what it warned about since it last connected. A host with nothing to
 * complain about writes nothing, so "in step" means "no problem reported".
 *
 * @module @natgurlain/dsh-health-check/hosts
 */

import { open } from 'node:fs/promises'
import { join } from 'node:path'
import { shortError } from './redact.ts'
import { configOf, entriesOf, type EntryLike, type Item, type Message, type Services } from './types.ts'

export const REMOTE_PLUGIN = '@natgurlain/dsh-remote'
const TAIL_BYTES = 256 * 1024

export interface HostLog {
  /** DSH's version on the host when it last connected. */
  dsh?: string
  connectedAt?: string
  /** Warnings since it last connected, newest last. */
  warnings: string[]
  /** Those about its plugins that no later plugin update settled. */
  plugins: string[]
}

/** Read the lines `<time> info|warn <message>` of one host's log. */
export function readHostLog(alias: string, body: string): HostLog {
  let log: HostLog = { warnings: [], plugins: [] }
  for (const line of body.split('\n')) {
    const [, time, level, message] = /^(\d{4}-\S+)\s+(info|warn)\s+(.*)$/u.exec(line) ?? []
    if (time === undefined || message === undefined) continue
    if (message.startsWith(`connected to ${alias} (`)) {
      const version = /, DSH ([^\s,)]+)\)$/u.exec(message)?.[1]
      log = { connectedAt: time, warnings: [], plugins: [], ...(version === undefined ? {} : { dsh: version }) }
    } else if (level === 'warn') {
      log.warnings.push(message)
      if (/^[^:]+: (?:could not update its plugins|not sending |not following plugin changes|reading the .* profile's plugins)/u.test(message) || /'s DSH has no /u.test(message)) log.plugins.push(message)
    } else if (message.startsWith(`${alias}: installed `) || message.startsWith(`${alias}: removed `) || message.startsWith(`${alias}: plugins updated`)) {
      log.plugins = log.plugins.filter((warning) => !warning.includes('could not update its plugins'))
    }
  }
  return log
}

async function tail(file: string): Promise<string> {
  const handle = await open(file, 'r').catch(() => undefined)
  if (handle === undefined) return ''
  try {
    const { size } = await handle.stat()
    const length = Math.min(size, TAIL_BYTES)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, size - length)
    return buffer.toString('utf8')
  } finally {
    await handle.close()
  }
}

interface HostConfig { alias?: unknown; syncPlugins?: unknown }

/** Undefined when dsh-remote is not installed or has no hosts: then there is no section. */
export async function checkHosts(services: Services, options: { remoteDir: string; dshVersion?: string }): Promise<Item[] | undefined> {
  const entry = entriesOf(services).find((candidate: EntryLike) => candidate.options.name === REMOTE_PLUGIN && candidate.options.disabled !== true)
  if (entry === undefined) return undefined
  const config = configOf(entry)
  const hosts = (Array.isArray(config.hosts) ? config.hosts as HostConfig[] : []).filter((host): host is HostConfig & { alias: string } => typeof host?.alias === 'string')
  if (hosts.length === 0) return undefined
  const link = services.get('dshRemoteLink') as { side?: string; peers?(): { name: string }[] } | undefined
  const peers = link?.side === 'app' ? link.peers?.().map(({ name }) => name) : undefined
  const root = typeof config.root === 'string' && config.root !== '' ? config.root : options.remoteDir

  return Promise.all(hosts.map(async ({ alias, syncPlugins }): Promise<Item> => {
    const log = readHostLog(alias, await tail(join(root, alias, 'plugin.log')))
    const base = { id: alias, name: alias, ...(log.dsh === undefined ? {} : { version: `DSH ${log.dsh}` }) }
    if (peers === undefined) return { ...base, status: 'unknown', detail: [['hosts.unknown']], fix: ['hosts.fix.unknown'] }
    if (!peers.includes(alias)) {
      const last = log.warnings.at(-1)
      const detail: Message[] = [['hosts.disconnected'], ...(log.connectedAt === undefined ? [] : [['hosts.lastConnected', log.connectedAt] as Message])]
      return { ...base, status: 'fail', detail, fix: ['hosts.fix.disconnected', alias], ...(last === undefined ? {} : { error: shortError(last) }) }
    }
    const detail: Message[] = [['hosts.connected']]
    if (log.plugins.length > 0) return { ...base, status: 'warn', detail: [...detail, ['hosts.pluginsProblem']], fix: ['hosts.fix.plugins', alias], error: shortError(log.plugins.slice(-3).join('\n')) }
    detail.push(syncPlugins === false ? ['hosts.pluginsOff'] : ['hosts.pluginsQuiet'])
    if (log.dsh !== undefined && options.dshVersion !== undefined && log.dsh !== options.dshVersion) {
      return { ...base, status: 'warn', detail: [...detail, ['hosts.otherVersion', log.dsh, options.dshVersion]], fix: ['hosts.fix.otherVersion', alias] }
    }
    return { ...base, status: 'ok', detail }
  }))
}

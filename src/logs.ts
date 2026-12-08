/**
 * Reading the recent end of DSH's session logs.
 *
 * A log is `<DSH home>/sessions/<workspace>/<session>/session.vN.jsonl.zstd`:
 * one zstd frame per write, and Node decodes only the first frame it is given,
 * so each frame is located and decoded on its own. Logs grow to many MB, so
 * they are read from the end and only as far back as the last day reaches. A
 * log that grew is read on from where the last reading stopped.
 *
 * @module @natgurlain/dsh-health-check/logs
 */

import { open, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { promisify } from 'node:util'
import { gunzip, zstdDecompressSync } from 'node:zlib'

const unzip = promisify(gunzip)
const ZSTD_MAGIC = 0xfd2fb528
/** Decoding holds the process up; after this long, everything else gets a turn. */
const SLICE_MS = 12
const PLAIN_CHUNK = 1024 * 1024

export interface LogEvent {
  type: string
  seq?: number
  time: number
  data: Record<string, unknown>
}

export interface LogFile { path: string; size: number; mtimeMs: number }

/** Byte ranges of the complete zstd frames in a buffer; a truncated last one (being written) is left out. */
export function zstdFrames(buffer: Buffer): { frames: Buffer[]; end: number } {
  const frames: Buffer[] = []
  let at = 0
  while (at + 8 <= buffer.length) {
    const magic = buffer.readUInt32LE(at)
    if ((magic & 0xfffffff0) === 0x184d2a50) {
      const next = at + 8 + buffer.readUInt32LE(at + 4)
      if (next > buffer.length) break
      at = next
      continue
    }
    if (magic !== ZSTD_MAGIC) break
    const descriptor = buffer[at + 4] ?? 0
    const singleSegment = (descriptor >> 5) & 1
    let cursor = at + 5 + (singleSegment === 1 ? 0 : 1) + [0, 1, 2, 4][descriptor & 3]! + [singleSegment, 2, 4, 8][descriptor >> 6]!
    let complete = false
    while (cursor + 3 <= buffer.length) {
      const header = buffer.readUIntLE(cursor, 3)
      const type = (header >> 1) & 3
      if (type === 3) break
      cursor += 3 + (type === 1 ? 1 : header >>> 3)
      if ((header & 1) === 1) { complete = true; break }
    }
    cursor += ((descriptor >> 2) & 1) === 1 ? 4 : 0
    if (!complete || cursor > buffer.length) break
    frames.push(buffer.subarray(at, cursor))
    at = cursor
  }
  return { frames, end: at }
}

/** The events this plugin is interested in; everything else is skipped before it is parsed. */
const WANTED = /"type":"(?:approval\/asked|approval\/decided|tool\/result|tool\/ptc-dispatch)"/u
const isWanted = (line: string): boolean => WANTED.test(line) && (line.includes('"approval/') || line.includes('"isError":true'))

function parse(line: string): LogEvent | undefined {
  try {
    const event = JSON.parse(line) as LogEvent
    return typeof event.time === 'number' && event.data !== null && typeof event.data === 'object' ? event : undefined
  } catch {
    return undefined
  }
}

/** A line's own time, without parsing all of it. */
const timeOf = (line: string): number | undefined => {
  const found = /"time":(\d{12,})/u.exec(line.slice(0, 400))?.[1]
  return found === undefined ? undefined : Number(found)
}

/**
 * The wanted events since `since`, in log order. Chunks are read last to
 * first until one reaches further back, or until `session/end-seed`: what is
 * before that was copied from another conversation's log.
 */
export async function recentEvents(chunks: readonly Buffer[], decode: (chunk: Buffer) => Buffer, since: number): Promise<LogEvent[]> {
  const found: LogEvent[] = []
  let done = false
  /** The first line of the chunk after this one, which may have begun in this one. */
  let head = ''
  let started = performance.now()
  const take = (lines: readonly string[]): void => {
    for (let i = lines.length - 1; i >= 0 && !done; i--) {
      const line = lines[i]!
      if (line.startsWith('{"type":"session/end-seed"') || (line.length < 1000 && line.includes('"type":"session/end-seed"'))) { done = true; break }
      if (!isWanted(line)) continue
      const event = parse(line)
      if (event !== undefined && event.time >= since) found.push(event)
    }
  }
  for (let i = chunks.length - 1; i >= 0 && !done; i--) {
    if (performance.now() - started > SLICE_MS) { await nextTurn(); started = performance.now() }
    let text: string
    try { text = decode(chunks[i]!).toString('utf8') } catch { head = ''; continue }
    if (text.endsWith('\n')) take([head])
    else text += head
    const lines = text.split('\n')
    head = lines.shift() ?? ''
    take(lines)
    const oldest = timeOf(head) ?? lines.map(timeOf).find((time) => time !== undefined)
    if (!done && oldest !== undefined && oldest < since) { take([head]); head = ''; break }
  }
  if (!done) take([head])
  return found.reverse()
}

interface Progress { size: number; mtimeMs: number; end: number; events: LogEvent[] }

/** Reads logs and remembers how far it got in each. */
export class LogReader {
  private readonly known = new Map<string, Progress>()
  /** Bytes read from disk so far, for the tests. */
  bytesRead = 0

  async read(file: LogFile, since: number): Promise<LogEvent[]> {
    const before = this.known.get(file.path)
    if (before !== undefined && before.size === file.size && before.mtimeMs === file.mtimeMs) return before.events.filter((event) => event.time >= since)
    let progress: Progress | undefined
    if (file.path.endsWith('.json.gz')) progress = await this.readCopy(file, since)
    else {
      if (before !== undefined && before.end > 0 && file.size > before.size) progress = await this.readFrom(file, before.end, since, before.events)
      progress ??= await this.readFrom(file, 0, since, [])
    }
    if (progress === undefined) return []
    this.known.set(file.path, progress)
    return progress.events.filter((event) => event.time >= since)
  }

  /** Forget logs that are no longer recent. */
  keepOnly(paths: ReadonlySet<string>): void {
    for (const path of this.known.keys()) if (!paths.has(path)) this.known.delete(path)
  }

  private async readFrom(file: LogFile, start: number, since: number, earlier: readonly LogEvent[]): Promise<Progress | undefined> {
    const handle = await open(file.path, 'r')
    let buffer: Buffer
    try {
      buffer = Buffer.alloc(Math.max(0, file.size - start))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, start)
      buffer = buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
    this.bytesRead += buffer.length
    let chunks: Buffer[]
    let end: number
    if (file.path.endsWith('.zstd')) {
      ;({ frames: chunks, end } = zstdFrames(buffer))
      // Nothing readable where the last reading stopped: the log was rewritten.
      if (start > 0 && chunks.length === 0 && buffer.length >= 4 && buffer.readUInt32LE(0) !== ZSTD_MAGIC) return undefined
    } else {
      end = buffer.lastIndexOf(0x0a) + 1
      chunks = []
      for (let at = 0; at < end; at += PLAIN_CHUNK) chunks.push(buffer.subarray(at, Math.min(end, at + PLAIN_CHUNK)))
    }
    const events = await recentEvents(chunks, file.path.endsWith('.zstd') ? (chunk) => zstdDecompressSync(chunk) : (chunk) => chunk, since)
    return { size: file.size, mtimeMs: file.mtimeMs, end: start + end, events: [...earlier.filter((event) => event.time >= since), ...events] }
  }

  /** dsh-remote's copy of a conversation that runs on a host: one gzipped `{ header, events }`. */
  private async readCopy(file: LogFile, since: number): Promise<Progress> {
    const body = await readFile(file.path)
    this.bytesRead += body.length
    const log = JSON.parse((await unzip(body)).toString('utf8')) as { events?: unknown }
    const all = Array.isArray(log.events) ? log.events as LogEvent[] : []
    const own = all.slice(all.findLastIndex((event) => event?.type === 'session/end-seed') + 1)
    const events = own.filter((event) => typeof event?.time === 'number' && event.time >= since && event.data !== null && typeof event.data === 'object'
      && (event.type === 'approval/asked' || event.type === 'approval/decided' || (event.type === 'tool/result' && (event.data.message as { isError?: unknown } | undefined)?.isError === true) || (event.type === 'tool/ptc-dispatch' && event.data.isError === true)))
    return { size: file.size, mtimeMs: file.mtimeMs, end: 0, events }
  }
}

const list = async (dir: string): Promise<string[]> => readdir(dir).catch(() => [])

async function changedSince(path: string, since: number): Promise<LogFile | undefined> {
  const info = await stat(path).catch(() => undefined)
  return info?.isFile() === true && info.mtimeMs >= since ? { path, size: info.size, mtimeMs: info.mtimeMs } : undefined
}

/** Session logs written to since `since`, here and dsh-remote's copies of those on hosts. */
export async function recentLogs(sessionsDir: string, remoteDir: string, since: number): Promise<LogFile[]> {
  const paths: string[] = []
  for (const workspace of await list(sessionsDir)) {
    for (const session of await list(join(sessionsDir, workspace))) {
      for (const name of await list(join(sessionsDir, workspace, session))) {
        if (/^session\.v\d+\.jsonl(\.zstd)?$/u.test(name)) paths.push(join(sessionsDir, workspace, session, name))
      }
    }
  }
  for (const host of await list(remoteDir)) {
    for (const name of await list(join(remoteDir, host, 'logs'))) if (name.endsWith('.json.gz')) paths.push(join(remoteDir, host, 'logs', name))
  }
  const files: LogFile[] = []
  for (const path of paths) {
    const file = await changedSince(path, since)
    if (file !== undefined) files.push(file)
  }
  return files.sort((a, b) => b.mtimeMs - a.mtimeMs)
}

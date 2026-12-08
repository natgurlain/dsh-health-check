import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gzipSync, zstdCompressSync } from 'node:zlib'
import { afterEach } from 'vitest'
import type { EntryLike, Services } from '../src/types.ts'

const folders: string[] = []
afterEach(async () => { for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true }) })

export async function folder(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'health-check-'))
  folders.push(path)
  return path
}

export async function put(path: string, body: string | Buffer): Promise<string> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, body)
  return path
}

export const line = (event: unknown): string => `${JSON.stringify(event)}\n`
/** A log as DSH writes it: one zstd frame per write. */
export const zstdLog = (...writes: string[]): Buffer => Buffer.concat(writes.map((write) => zstdCompressSync(Buffer.from(write))))
export const gzipLog = (log: unknown): Buffer => gzipSync(JSON.stringify(log))

export const asked = (time: number, id: string, toolName: string, reason?: string, callId = `call-${id}`) => ({ type: 'approval/asked', seq: 1, time, data: { id, toolName, callId, ...(reason === undefined ? {} : { reason }) } })
export const decided = (time: number, id: string, outcome: string) => ({ type: 'approval/decided', seq: 2, time, data: { id, outcome } })
export const refused = (time: number, text: string, callId = 'call-r') => ({ type: 'tool/result', seq: 3, time, data: { turn: 1, step: 1, message: { role: 'tool', toolCallId: callId, content: [{ type: 'text', text: `Error: ${text}` }], isError: true } } })

export const services = (all: Record<string, unknown>): Services => ({ get: (name) => all[name] })
export const loader = (...entries: EntryLike[]) => ({ entries: () => entries })
export const running = (name: string, config: unknown = {}, id = name): EntryLike => ({ id, options: { id, name, config }, fiber: { state: 2, effectiveConfig: config }, parent: { tree: { ctx: { baseUrl: 'file:///profile/' } } } })

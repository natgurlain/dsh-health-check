import { appendFile, stat, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { ActivityScan, DAY_MS, happeningsOf } from '../src/activity.ts'
import { causeOfCard, causeOfRefusal } from '../src/causes.ts'
import { LogReader, zstdFrames, type LogFile } from '../src/logs.ts'
import { asked, decided, folder, gzipLog, line, put, refused, zstdLog } from './support.ts'

const now = Date.now()
const hour = 60 * 60 * 1000
const file = async (path: string): Promise<LogFile> => { const info = await stat(path); return { path, size: info.size, mtimeMs: info.mtimeMs } }

test('reads every frame of a log, from the end back to the last day, and what is copied from another log not at all', async () => {
  const dir = await folder()
  const path = await put(join(dir, 'session.v4.jsonl.zstd'), zstdLog(
    line({ type: 'session', id: 's', isSeeded: true, time: now }),
    line(asked(now - hour, 'copied', 'bash')) + line({ type: 'session/end-seed', time: now - hour, data: {} }),
    line(asked(now - hour, 'a', 'bash', 'escalate sandbox to full')),
    line({ type: 'assistant/message', time: now, data: { text: 'x'.repeat(5000) } }) + line(decided(now, 'a', 'rejected')),
  ))
  const events = await new LogReader().read(await file(path), now - DAY_MS)
  expect(events.map(({ type, data }) => [type, data.id])).toEqual([['approval/asked', 'a'], ['approval/decided', 'a']])
})

test('stops at the first frame older than a day, and joins a line that was split over two writes', async () => {
  const dir = await folder()
  const whole = line(asked(now, 'split', 'bash'))
  const path = await put(join(dir, 'session.v4.jsonl.zstd'), zstdLog(
    line(asked(now - 3 * DAY_MS, 'oldest', 'bash')), line(asked(now - 2 * DAY_MS, 'old', 'bash')),
    line(asked(now - hour, 'first', 'bash')) + whole.slice(0, 40), whole.slice(40), line(asked(now, 'last', 'bash')),
  ))
  expect((await new LogReader().read(await file(path), now - DAY_MS)).map(({ data }) => data.id)).toEqual(['first', 'split', 'last'])
})

test('a log that grew is read on from where it was, a torn last write waits, and a rewritten one is read again', async () => {
  const dir = await folder()
  const path = await put(join(dir, 'session.v4.jsonl.zstd'), zstdLog(line({ type: 'x', time: now, data: { pad: Array.from({ length: 4000 }, (_, i) => i * 7919).join() } }), line(asked(now, 'a', 'bash'))))
  const reader = new LogReader()
  const first = await file(path)
  await reader.read(first, now - DAY_MS)
  await reader.read(first, now - DAY_MS)
  expect(reader.bytesRead).toBe(first.size)

  const more = zstdLog(line(asked(now, 'b', 'bash')))
  await appendFile(path, more.subarray(0, 20))
  expect((await reader.read(await file(path), now - DAY_MS)).map(({ data }) => data.id)).toEqual(['a'])
  await appendFile(path, more.subarray(20))
  expect((await reader.read(await file(path), now - DAY_MS)).map(({ data }) => data.id)).toEqual(['a', 'b'])
  expect(reader.bytesRead).toBeLessThan(first.size + 2 * more.length + 1)

  await put(path, Buffer.concat([zstdLog(...Array.from({ length: 200 }, (_, i) => line({ type: 'y', time: now, data: { i } }))), zstdLog(line(asked(now, 'c', 'bash')))]))
  expect((await reader.read(await file(path), now - DAY_MS)).map(({ data }) => data.id).at(-1)).toBe('c')
})

test('a damaged frame list ends without an endless loop', () => {
  expect(zstdFrames(Buffer.alloc(64)).frames).toEqual([])
  expect(zstdFrames(zstdLog('a').subarray(0, 9)).frames).toEqual([])
})

test('only logs changed in the last day are read, here and in dsh-remote\'s copies', async () => {
  const dir = await folder()
  const sessionsDir = join(dir, 'sessions')
  const remoteDir = join(dir, 'remote')
  await put(join(sessionsDir, 'w', 'new', 'session.v4.jsonl.zstd'), zstdLog(line(asked(now, 'n', 'bash', 'Auto review denied tool "bash"'))))
  await put(join(sessionsDir, 'w', 'plain', 'session.v4.jsonl'), line(refused(now, 'Auto review rejected tool "write"; its body was not executed')))
  const old = await put(join(sessionsDir, 'w', 'old', 'session.v4.jsonl.zstd'), zstdLog(line(asked(now, 'o', 'bash'))))
  await utimes(old, new Date(now - 2 * DAY_MS), new Date(now - 2 * DAY_MS))
  await put(join(remoteDir, 'host', 'logs', 's.json.gz'), gzipLog({ header: {}, events: [asked(now, 'seed', 'bash'), { type: 'session/end-seed', time: now, data: {} }, asked(now, 'h', 'deploy', 'Please confirm'), refused(now - 2 * DAY_MS, 'x')] }))
  await put(join(remoteDir, 'host', 'logs', 'broken.json.gz'), 'not gzip')
  const activity = await new ActivityScan({ sessionsDir, remoteDir }).run()
  expect(activity).toMatchObject({ cards: 2, refusals: 1, unreadable: 1 })
  expect(activity.causes.map(({ cause, cards, refusals }) => [cause, cards, refusals])).toEqual(expect.arrayContaining([['auto-review', 1, 1], ['unknown', 1, 0]]))
  expect((await new ActivityScan({ sessionsDir: join(dir, 'none'), remoteDir: join(dir, 'none') }).run()).causes).toEqual([])
})

test('a card and the refusal after it count once, with how the card ended', () => {
  const found = happeningsOf([
    asked(1, 'a', 'bash', 'Auto review denied tool "bash": too risky'), decided(2, 'a', 'rejected'), refused(3, 'the user rejected tool "bash"', 'call-a'),
    asked(4, 'b', 'write'), decided(5, 'b', 'allowed-once'),
    refused(6, 'ENOENT: no such file'), refused(7, 'the user rejected tool "x"', 'other'),
    { type: 'tool/ptc-dispatch', time: 8, data: { subCallId: 'p', name: 'todo_write', isError: true, content: [{ type: 'text', text: 'Timeline replaces Todo. Use timeline_tree and timeline_tasks.' }] } },
  ] as never)
  expect(found.map(({ kind, cause, tool, outcome }) => [kind, cause, tool, outcome])).toEqual([
    ['card', 'auto-review', 'bash', 'rejected'], ['card', 'unknown', 'write', 'allowed'], ['refusal', 'unknown', 'x', undefined], ['refusal', 'timeline', 'todo_write', undefined],
  ])
})

test('a text belongs to a plugin only when it starts with that plugin\'s own words', () => {
  expect(causeOfCard('escalate sandbox to danger-full-access: npm install')).toBe('sandbox')
  expect(causeOfCard('This conversation read untrusted web content (browser_snapshot), so a page may be steering it. ')).toBe('browser-agent')
  expect(causeOfCard('Browser action awaiting approval (dsh-browser-agent; the side panel is closed).')).toBe('browser-agent')
  expect(causeOfCard('My plugin asks: Auto review denied tool "x"')).toBe('unknown')
  expect(causeOfCard(undefined)).toBe('unknown')
  expect(causeOfRefusal('Error: Tool "skill" is disabled in this session: it has read untrusted web page content')).toEqual({ cause: 'browser-agent', tool: 'skill' })
  expect(causeOfRefusal('Error: Tool "edit" may only write inside this session\'s workspace while the session holds untrusted web page content (x).')).toEqual({ cause: 'browser-agent', tool: 'edit' })
  expect(causeOfRefusal('grep found: the user rejected tool "x"')).toBeUndefined()
  expect(causeOfRefusal('Error: command failed')).toBeUndefined()
})

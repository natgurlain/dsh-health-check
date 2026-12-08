/**
 * Approval cards and refused tools of the last 24 hours, by cause.
 *
 * @module @natgurlain/dsh-health-check/activity
 */

import { CAUSE_PACKAGES, causeOfCard, causeOfRefusal, type CauseId } from './causes.ts'
import { LogReader, recentLogs, type LogEvent } from './logs.ts'
import { shortError } from './redact.ts'

export const DAY_MS = 24 * 60 * 60 * 1000
const EXAMPLES = 10

export type Outcome = 'allowed' | 'rejected' | 'cancelled' | 'unavailable' | 'open'

export interface Happening {
  kind: 'card' | 'refusal'
  cause: CauseId
  tool?: string
  time: number
  /** The reason on the card or the refusal's text, shortened and with secrets removed. */
  text?: string
  /** How a card ended. */
  outcome?: Outcome
}

export interface CauseGroup {
  cause: CauseId
  package?: string
  cards: number
  refusals: number
  latest: Happening[]
}

export interface Activity {
  since: number
  cards: number
  refusals: number
  causes: CauseGroup[]
  /** Logs that could not be read. */
  unreadable: number
}

const text = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined
const firstText = (content: unknown): string => Array.isArray(content) ? text((content.find((part: { type?: unknown }) => part?.type === 'text') as { text?: unknown } | undefined)?.text) ?? '' : text(content) ?? ''

function outcomeOf(value: unknown): Outcome {
  const word = String(value)
  if (word.startsWith('allowed')) return 'allowed'
  return word === 'rejected' || word === 'cancelled' || word === 'unavailable' ? word : 'open'
}

/** One conversation's events, in log order. A card and the refusal that followed from it count once, as the card. */
export function happeningsOf(events: readonly LogEvent[]): Happening[] {
  const cards = new Map<string, Happening>()
  const asked = new Set<string>()
  const all: Happening[] = []
  for (const { type, time, data } of events) {
    if (type === 'approval/asked') {
      const reason = text(data.reason)
      const card: Happening = { kind: 'card', cause: causeOfCard(reason), time, outcome: 'open', ...(text(data.toolName) === undefined ? {} : { tool: text(data.toolName)! }), ...(reason === undefined ? {} : { text: shortError(reason, [], 300) }) }
      cards.set(String(data.id), card)
      if (text(data.callId) !== undefined) asked.add(String(data.callId))
      all.push(card)
    } else if (type === 'approval/decided') {
      const card = cards.get(String(data.id))
      if (card !== undefined) card.outcome = outcomeOf(data.outcome)
    } else {
      const message = data.message as { toolCallId?: unknown; content?: unknown } | undefined
      const callId = text(message?.toolCallId ?? data.subCallId)
      if (callId !== undefined && asked.has(callId)) continue
      const body = firstText(message?.content ?? data.content)
      const refusal = causeOfRefusal(body)
      if (refusal === undefined) continue
      const tool = refusal.tool ?? text(data.name)
      all.push({ kind: 'refusal', cause: refusal.cause, time, text: shortError(body.replace(/^Error: /u, ''), [], 300), ...(tool === undefined ? {} : { tool }) })
    }
  }
  return all
}

export function summarize(happenings: readonly Happening[], since: number, unreadable = 0): Activity {
  const groups = new Map<CauseId, CauseGroup>()
  for (const happening of happenings.toSorted((a, b) => b.time - a.time)) {
    const name = CAUSE_PACKAGES[happening.cause]
    const group = groups.get(happening.cause) ?? { cause: happening.cause, ...(name === undefined ? {} : { package: name }), cards: 0, refusals: 0, latest: [] }
    group[happening.kind === 'card' ? 'cards' : 'refusals'] += 1
    if (group.latest.length < EXAMPLES) group.latest.push(happening)
    groups.set(happening.cause, group)
  }
  return {
    since,
    cards: happenings.filter(({ kind }) => kind === 'card').length,
    refusals: happenings.filter(({ kind }) => kind === 'refusal').length,
    causes: [...groups.values()].sort((a, b) => b.cards + b.refusals - a.cards - a.refusals),
    unreadable,
  }
}

/** Reads the logs that changed in the last day; what it read once it does not read again. */
export class ActivityScan {
  readonly reader = new LogReader()

  constructor(private readonly dirs: { sessionsDir: string; remoteDir: string }, private readonly now: () => number = Date.now) {}

  async run(): Promise<Activity> {
    const since = this.now() - DAY_MS
    const files = await recentLogs(this.dirs.sessionsDir, this.dirs.remoteDir, since)
    this.reader.keepOnly(new Set(files.map(({ path }) => path)))
    const happenings: Happening[] = []
    let unreadable = 0
    for (const file of files) {
      try { happenings.push(...happeningsOf(await this.reader.read(file, since))) } catch { unreadable += 1 }
    }
    return summarize(happenings, since, unreadable)
  }
}

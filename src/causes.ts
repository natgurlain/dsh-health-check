/**
 * Who asked for approval, or refused a tool?
 *
 * A session log does not record which plugin it was: an approval card holds
 * the tool and a reason, a refused tool only its error text. DSH and
 * dsh-browser-agent use fixed wording for both, so a text that starts with
 * one of these is theirs. Any other text is nobody's: the cause is unknown.
 *
 * @module @natgurlain/dsh-health-check/causes
 */

export type CauseId = 'auto-review' | 'sandbox' | 'browser-agent' | 'timeline' | 'unknown'

/** The package each cause belongs to, for the page. */
export const CAUSE_PACKAGES: Record<CauseId, string | undefined> = {
  'auto-review': '@deepseek-ai/dsh-experimental-auto-review',
  sandbox: '@deepseek-ai/dsh-sandbox',
  'browser-agent': '@natgurlain/dsh-browser-agent',
  timeline: '@deepseek-ai/dsh-timeline',
  unknown: undefined,
}

const CARDS: readonly [RegExp, CauseId][] = [
  [/^Auto review (?:denied tool "|of tool ")/u, 'auto-review'],
  [/^escalate sandbox to /u, 'sandbox'],
  [/^This conversation read untrusted web content/u, 'browser-agent'],
  [/^Browser (?:action|page read) awaiting approval \(dsh-browser-agent;/u, 'browser-agent'],
]

export function causeOfCard(reason: string | undefined): CauseId {
  return CARDS.find(([pattern]) => pattern.test(reason ?? ''))?.[1] ?? 'unknown'
}

const TOOL = '[Tt]ool "([^"]+)"'

/**
 * Texts that mean "this call was not run", with the tool's name where they
 * give it. Errors of tools that did run are not refusals and match none.
 */
const REFUSALS: readonly [RegExp, CauseId][] = [
  [new RegExp(`^Auto review rejected ${TOOL}; its body was not executed`, 'u'), 'auto-review'],
  [new RegExp(`^Auto review of ${TOOL} failed; its body was not executed`, 'u'), 'auto-review'],
  [new RegExp(`^${TOOL} is disabled in this session: it has read untrusted web page content`, 'u'), 'browser-agent'],
  [new RegExp(`^${TOOL} was not run: this session holds untrusted web page content`, 'u'), 'browser-agent'],
  [new RegExp(`^${TOOL} (?:is limited to|may only write inside) this session's workspace while the session holds untrusted web page content`, 'u'), 'browser-agent'],
  [/^The user denied the browser approval request for "([^"]+)"/u, 'browser-agent'],
  [/^The browser approval request for "([^"]+)" (?:timed out|was cancelled)/u, 'browser-agent'],
  [/^No browser side panel was available to receive or complete the approval request for "([^"]+)"/u, 'browser-agent'],
  [/^the user rejected escalating this /u, 'sandbox'],
  [/^approval for escalating to /u, 'sandbox'],
  [/^sandbox escalation to "[^"]*" requires approval, but /u, 'sandbox'],
  [/^Timeline replaces Todo\. /u, 'timeline'],
  [/^The delegating agent owns the shared task tree\. /u, 'timeline'],
  // What DSH answers after any plugin's card; on their own they do not say whose it was.
  [new RegExp(`^the user rejected ${TOOL}`, 'u'), 'unknown'],
  [new RegExp(`^approval for ${TOOL} was cancelled`, 'u'), 'unknown'],
  [new RegExp(`^${TOOL} requires approval, but `, 'u'), 'unknown'],
]

/** Undefined when the text is an ordinary error, not a refusal. */
export function causeOfRefusal(text: string): { cause: CauseId; tool?: string } | undefined {
  const body = text.replace(/^Error: /u, '')
  for (const [pattern, cause] of REFUSALS) {
    const match = pattern.exec(body)
    if (match !== null) return { cause, ...(match[1] === undefined ? {} : { tool: match[1] }) }
  }
  return undefined
}

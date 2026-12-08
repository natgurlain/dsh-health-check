/**
 * What the page is told. Sentences travel as a key plus values, so the page
 * shows them in the user's language (see the dictionaries in client.js).
 *
 * @module @natgurlain/dsh-health-check/types
 */

/** A sentence: its key in the page's dictionaries, then the values that go into it. */
export type Message = readonly [key: string, ...values: (string | number)[]]

/**
 * `ok` works, `warn` works but something needs a look, `fail` does not work,
 * `unknown` cannot be told from here, `off` is not in use.
 */
export type Status = 'ok' | 'warn' | 'fail' | 'unknown' | 'off'

/** One checked thing: a model server, a plugin, a host. */
export interface Item {
  id: string
  name: string
  status: Status
  version?: string
  /** What was found. */
  detail: Message[]
  /** What to do about it. */
  fix?: Message
  /** The original error text, with anything that looks like a secret removed. */
  error?: string
}

export interface Section {
  id: 'models' | 'plugins' | 'hosts' | 'browser'
  items: Item[]
  /** True while the first answer is still on its way. */
  pending?: boolean
  /** The check itself did not work. */
  failed?: string
  notes?: Message[]
}

/** The services of DSH this plugin reads, by name; any of them may be missing. */
export interface Services {
  get(name: string): unknown
}

/** The part of a loader entry (one configured plugin) that is read here. */
export interface EntryLike {
  id?: string
  options: { id?: string; name: string; config?: unknown; group?: boolean | null; disabled?: unknown }
  readonly disabled?: boolean
  fiber?: FiberLike
  parent?: { tree?: { ctx?: { baseUrl?: string } } }
}

export interface FiberLike {
  state: number
  inject?: Record<string, unknown>
  ctx?: { get(name: string): unknown }
  effectiveConfig?: unknown
  await?(): Promise<unknown>
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object'

/** Every configured plugin of the running DSH; groups and included files (`cordis:…`) only hold others. */
export function entriesOf(services: Services): EntryLike[] {
  const loader = services.get('loader') as { entries?: () => Iterable<EntryLike> } | undefined
  if (typeof loader?.entries !== 'function') return []
  return [...loader.entries()].filter((entry) => isObject(entry.options) && typeof entry.options.name === 'string' && entry.options.group !== true && !entry.options.name.startsWith('cordis:') && entry.options.name !== '@deepseek-ai/cordis-plugin-include')
}

/** Settings as plain data: DSH wraps the ones that can change while it runs in `{ get() }`. */
export function plain(value: unknown, depth = 0): unknown {
  if (!isObject(value) || depth > 8) return value
  if (typeof (value as { get?: unknown }).get === 'function' && !(value instanceof Map)) return plain((value as { get(): unknown }).get(), depth + 1)
  if (Array.isArray(value)) return value.map((item) => plain(item, depth + 1))
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item, depth + 1)]))
}

/** An entry's settings as they apply now, or as written when it is not running. */
export function configOf(entry: EntryLike | undefined): Record<string, unknown> {
  const config = plain(entry?.fiber?.effectiveConfig ?? entry?.options.config)
  return isObject(config) ? config : {}
}

/** `@scope/name/sub` → `@scope/name`; undefined for a path or a URL. */
export function packageNameOf(specifier: string): string | undefined {
  return /^(@[^/]+\/[^/]+|[a-z0-9~][^/:]*)(?:\/.*)?$/iu.exec(specifier)?.[1]
}

export interface PackageFacts { name?: string; version?: string; dir?: string }

/** The installed package behind an entry, when DSH can resolve it. */
export function packageOf(services: Services, entry: EntryLike): PackageFacts | undefined {
  try {
    const packages = services.get('pluginPackages') as { packageOf?: (name: string, from: string) => PackageFacts | undefined } | undefined
    const from = entry.parent?.tree?.ctx?.baseUrl
    return from === undefined ? undefined : packages?.packageOf?.(entry.options.name, from)
  } catch {
    return undefined
  }
}

export const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error)

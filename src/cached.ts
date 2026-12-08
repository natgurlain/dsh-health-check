/**
 * A value that takes a while to work out: the last one is served at once and
 * a new one is fetched behind it, so the page never waits long.
 *
 * @module @natgurlain/dsh-health-check/cached
 */

export interface Reading<T> {
  value?: T
  updating: boolean
  /** Set when the last attempt failed; `value` is then the one before it. */
  error?: string
}

export class Cached<T> {
  private value: T | undefined
  private at: number | undefined
  private error: string | undefined
  private running: Promise<void> | undefined

  constructor(private readonly load: () => Promise<T>, private readonly maxAgeMs: number, private readonly now: () => number = Date.now) {}

  /** The value known now, waiting at most `waitMs` for a newer one. `force` asks again even when it is fresh. */
  async read(waitMs: number, force = false): Promise<Reading<T>> {
    const age = this.at === undefined ? Infinity : this.now() - this.at
    if (this.running === undefined && (force || age >= this.maxAgeMs)) {
      this.running = this.load()
        .then((value) => { this.value = value; this.error = undefined }, (error: unknown) => { this.error = error instanceof Error ? error.message : String(error) })
        .finally(() => { this.at = this.now(); this.running = undefined })
    }
    if (this.running !== undefined) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const waited = new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMs) })
      try { await Promise.race([this.running, waited]) } finally { clearTimeout(timer) }
    }
    return { ...(this.value === undefined ? {} : { value: this.value }), ...(this.error === undefined ? {} : { error: this.error }), updating: this.running !== undefined }
  }
}

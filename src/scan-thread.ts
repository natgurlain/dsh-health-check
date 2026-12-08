/**
 * The other end of scan-worker.ts: starts the thread when the page first asks
 * and ends it when nobody has asked for a while.
 *
 * @module @natgurlain/dsh-health-check/scan-thread
 */

import { Worker } from 'node:worker_threads'
import type { Activity } from './activity.ts'
import type { ScanAnswer } from './scan-worker.ts'

const IDLE_MS = 15 * 60_000

export class ScanThread {
  private worker: Worker | undefined
  private idle: ReturnType<typeof setTimeout> | undefined
  private readonly dirs: { sessionsDir: string; remoteDir: string }
  private readonly file: URL

  constructor(dirs: { sessionsDir: string; remoteDir: string }, file: URL = new URL('./scan-worker.js', import.meta.url)) {
    this.dirs = dirs
    this.file = file
  }

  async run(): Promise<Activity> {
    clearTimeout(this.idle)
    const worker = this.worker ??= new Worker(this.file, { workerData: this.dirs, execArgv: [], env: {} })
    try {
      const answer = await new Promise<ScanAnswer>((resolve, reject) => {
        const settle = (): void => { worker.off('message', onMessage).off('error', onError).off('exit', onExit) }
        const onMessage = (message: ScanAnswer): void => { settle(); resolve(message) }
        const onError = (error: Error): void => { settle(); this.worker = undefined; reject(error) }
        const onExit = (): void => { settle(); this.worker = undefined; reject(new Error('reading the session logs stopped early')) }
        worker.on('message', onMessage).on('error', onError).on('exit', onExit)
        worker.postMessage('scan')
      })
      if ('error' in answer) throw new Error(answer.error)
      return answer.activity
    } finally {
      this.idle = setTimeout(() => { this.stop() }, IDLE_MS)
      this.idle.unref()
      this.worker?.unref()
    }
  }

  stop(): void {
    clearTimeout(this.idle)
    const { worker } = this
    this.worker = undefined
    void worker?.terminate()
  }
}

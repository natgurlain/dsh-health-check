/**
 * Runs the log scan in a thread of its own: a busy day is hundreds of MB to
 * decode, and conversations must not stutter while the page reads them.
 *
 * @module @natgurlain/dsh-health-check/scan-worker
 */

import { parentPort, workerData } from 'node:worker_threads'
import { ActivityScan, type Activity } from './activity.ts'

export type ScanAnswer = { activity: Activity } | { error: string }

const scan = new ActivityScan(workerData as { sessionsDir: string; remoteDir: string })
parentPort?.on('message', () => {
  void scan.run().then(
    (activity): ScanAnswer => ({ activity }),
    (error: unknown): ScanAnswer => ({ error: error instanceof Error ? error.message : String(error) }),
  ).then((answer) => { parentPort?.postMessage(answer) })
})

import { runScan } from '../core/index'
import type { RunEvent, RunInput, RunResult } from '../shared/contracts'

export type ScanMessage = RunEvent | { type: 'complete'; result: RunResult } | { type: 'error'; message: string }
const scope = self as unknown as DedicatedWorkerGlobalScope
scope.onmessage = async ({ data }: MessageEvent<RunInput>) => {
  try {
    // Clone core events so the engine retains its input buffers until finish().
    const result = await runScan(data, event => scope.postMessage(event))
    scope.postMessage({ type: 'complete', result }, [result.ply.buffer as ArrayBuffer])
  } catch (error) {
    scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Scan failed.' })
  }
}

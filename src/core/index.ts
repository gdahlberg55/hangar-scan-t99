import { rig } from '../../config/rig'
import { createPlanner } from '../planner/index'
import { createSimulator } from '../sim/index'
import type { OnEvent, RunInput, RunResult } from '../shared/contracts'
import { verifiedInput } from './access'
import { acquire } from './session'
export type { OnEvent, RunEvent, RunInput, RunLog, RunResult } from '../shared/contracts'

export async function runScan(input: RunInput, onEvent?: OnEvent): Promise<RunResult> {
  return acquire(await verifiedInput(input), { rig, createSimulator, createPlanner }, onEvent)
}

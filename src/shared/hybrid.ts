import type { Fiducial, Station } from './contracts'

export type { Observation, Pose, Rig, RunResult, Station } from './contracts'
export type Stack = 'roof4' | 'roof4-rovers2' | 'C' | 'A6' | 'A-rovers' | 'A' | 'A-select' | 'B-no-wrist' | 'B'
export type Profile = 'newer' | 'earlier'

export type EngineStack = Extract<Stack, 'C' | 'roof4' | 'roof4-rovers2'>

/** Guard every acquisition and replay entry point before touching its inputs. */
export function engineStack(value: unknown): EngineStack {
  if (value !== 'C' && value !== 'roof4' && value !== 'roof4-rovers2') throw new Error('Unreleased engine stack: ' + value)
  return value
}

// Physical PLY IDs. Only roof4-rovers2 enables the mobile pair.
// C keeps its original wall stations 4–7 under its own layout key.
export const ROOF_IDS = Object.freeze([0, 1, 2, 3] as const)
export const C_IDS = Object.freeze([...ROOF_IDS, 4, 5, 6, 7] as const)
export const RESERVED_ROVER_IDS = Object.freeze([6, 7] as const)

/** Resolve a physical sensor ID, never its position in the active array. */
export function stationById(rig: { stations: readonly Station[] }, id: number): Station {
  if (!Number.isInteger(id) || id < 0 || id > 255) throw new Error('Invalid station ID: ' + id)
  const matches = rig.stations.filter(s => s.id === id)
  if (!matches.length) throw new Error('Unknown station ID: ' + id)
  if (matches.length > 1) throw new Error('Duplicate station ID: ' + id)
  return matches[0]
}

/** Simulator and independent survey audit only. Planners receive a Rig. */
export interface SurveyReference {
  controls: Fiducial[]
  checks: Fiducial[]
}

import { expect, it } from 'vitest'
import { rig } from '../../config/rig'
import { createPlanner } from '../../src/planner/index'
import type { ScanRequest } from '../../src/shared/contracts'

// Two boundaries at floor and roof height for a synthetic room. No object input.
function room() {
  const buffer = new ArrayBuffer(184)
  const v = new DataView(buffer)
  v.setUint32(80, 2, true)
  for (const [i, z] of [0, 31].entries()) {
    const corners = [-40, -36, z, 40, -36, z, 40, 36, z]
    corners.forEach((n, j) => v.setFloat32(96 + 50 * i + 4 * j, n, true))
  }
  return buffer
}

// Give each station a broad patch of synthetic returns at 25 m. Vary only
// the yield of the first precision scan, keeping discovery identical.
function precisionPlan(dense: boolean) {
  const planner = createPlanner({ mapStl: room(), rig, seed: 17 })
  const requests: ScanRequest[] = []
  let firstYield = 0
  try {
    for (let r; (r = planner.next());) {
      const estimatedPose = rig.stations.find(s => s.id === r.sensorId)!.pose
      const discovery = r.stage === 'discovery'
      if (!discovery) requests.push(r)
      const xyz: number[] = []
      if (discovery || (dense && requests.length === 1)) {
        const centreEl = estimatedPose.position[2] < 2 ? 0.16 : -0.23
        for (let i = 0; i < r.cols && xyz.length < 450000; i++) {
          const a = r.azStartRad + i * r.azStepRad
          if (discovery && Math.abs(a) > 0.45) continue
          for (let j = 0; j < r.rows && xyz.length < 450000; j++) {
            const e = r.elStartRad + j * r.elStepRad
            if (discovery && Math.abs(e - centreEl) > 0.12) continue
            xyz.push(25 * Math.cos(a) * Math.cos(e), 25 * Math.sin(a) * Math.cos(e), 25 * Math.sin(e))
          }
        }
      }
      const { accepted } = planner.observe({ sensorId: r.sensorId, estimatedPose, xyzLocal: new Float32Array(xyz) })
      if (requests.length === 1) firstYield = accepted
    }
  } finally {
    planner.dispose?.()
  }
  return { requests, firstYield }
}

it('never reschedules a concurrent peer using an unfinished precision scan', () => {
  const empty = precisionPlan(false)
  const dense = precisionPlan(true)
  expect(empty.firstYield).toBe(0)
  expect(dense.firstYield).toBeGreaterThan(0)
  const peer = empty.requests.findIndex(r => r.sensorId !== empty.requests[0].sensorId)
  expect(peer).toBeGreaterThan(0)
  expect(dense.requests[peer]).toEqual(empty.requests[peer])
  expect(dense.requests).toEqual(empty.requests)
})

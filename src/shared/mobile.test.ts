import { describe, expect, expectTypeOf, it } from 'vitest'
import type { Pose } from './contracts'
import {
  MOBILE_ROLE, MOBILE_SENSOR, measuredMobileOnly,
  type CaptureCommand, type MobileCapture, type MobileCommand, type MobileObservation,
  type MobileReplay, type MobileRunResult, type Pass,
} from './mobile'

const survey: CaptureCommand = { kind: 'capture', sensorId: 21, durationS: 1 }

function capture(hidden: number, measured = 2) {
  const exactPose: Pose = { position: [hidden, 0, 1], quaternion: [0, 0, 0, 1] }
  const estimatedPose: Pose = { position: [1, 2, 3], quaternion: [0, 0, 0.6, 0.8] }
  Object.assign(estimatedPose.position, { exactPose })
  return {
    startS: hidden, endS: hidden + 1, exactPose,
    collisions: [{ timeS: hidden, partA: 'mast', partB: 'object', position: exactPose.position }],
    telemetry: { batteryWh: hidden }, futureCaptures: [hidden],
    observation: {
      sensorId: 21 as const, positionSigmaM: 0.01, rotationSigmaRad: 0.002,
      estimatedPose: { ...estimatedPose, exactPose },
      xyzLocal: new Float32Array([hidden, measured, 3, 4, hidden]).subarray(1, 4),
      objectId: hidden, rayIds: [hidden], exactPose,
    },
  }
}

describe('mobile measurement boundary', () => {
  it('preserves PLY attribution for each sensor and allows empty packets', () => {
    const sensors = [MOBILE_SENSOR.mid360, MOBILE_SENSOR.phoxiM, MOBILE_SENSOR.avia]
    const packets = sensors.map(sensorId => {
      const raw = capture(10)
      const observation = { ...raw.observation, sensorId, xyzLocal: new Float32Array() }
      return measuredMobileOnly({ ...raw, observation }, { ...survey, sensorId }, 'combined')
    })
    expect(packets.map(p => [p.sensorId, MOBILE_ROLE[p.sensorId], p.xyzLocal.length])).toEqual([
      [21, 'ground-survey', 0], [22, 'wrist-detail', 0], [23, 'overhead', 0],
    ])
  })

  it('checks the trusted pass independently of the matching command and sensor', () => {
    const raw = capture(10)
    function read(sensorId: 21 | 22 | 23, pass: Pass) {
      const observation = { ...raw.observation, sensorId }
      return measuredMobileOnly({ ...raw, observation }, { ...survey, sensorId }, pass)
    }
    expect(read(21, 'ground').sensorId).toBe(21)
    expect(read(22, 'ground').sensorId).toBe(22)
    expect(read(23, 'overhead').sensorId).toBe(23)
    expect(() => read(23, 'ground')).toThrow()
    expect(() => read(21, 'overhead')).toThrow()
    expect(() => read(22, 'overhead')).toThrow()
  })

  it('rejects missing or unknown pass metadata instead of assuming combined access', () => {
    const raw = { ...capture(10), pass: 'ground' }
    // @ts-expect-error A JS caller can omit the required trusted pass.
    expect(() => measuredMobileOnly(raw, survey)).toThrow()
    expect(() => measuredMobileOnly(raw, survey, 'all' as Pass)).toThrow()
  })

  it('copies only visible points, estimated pose and uncertainty, including nested fields', () => {
    const raw: MobileCapture = capture(10)
    const reading = measuredMobileOnly(raw, survey, 'ground')
    raw.observation.estimatedPose.position[0] = 100
    raw.observation.estimatedPose.quaternion[2] = 1
    raw.observation.xyzLocal[0] = 200
    expect(reading).toStrictEqual({
      sensorId: 21, positionSigmaM: 0.01, rotationSigmaRad: 0.002,
      estimatedPose: { position: [1, 2, 3], quaternion: [0, 0, 0.6, 0.8] },
      xyzLocal: new Float32Array([2, 3, 4]),
    })
    expect(reading.xyzLocal.buffer.byteLength).toBe(12)
  })

  it('keeps commands invariant under hidden changes but sensitive to acquired readings', () => {
    // An intentionally curious consumer makes leaked identity observable in the commands.
    function commands(history: MobileObservation[]): MobileCommand[] {
      return history.map(o => ({
        kind: 'capture', sensorId: 22,
        durationS: 'objectId' in o ? Number(o.objectId) : o.xyzLocal[0],
      }))
    }
    const a = [capture(10), capture(11, 5)]
    const b = [capture(30), capture(31, 5)]
    expect(commands(a.map(c => c.observation))).not.toEqual(commands(b.map(c => c.observation)))
    const projectedA = a.map(c => measuredMobileOnly(c, survey, 'ground'))
    const projectedB = b.map(c => measuredMobileOnly(c, survey, 'ground'))
    expect(projectedA).toStrictEqual(projectedB)
    expect(commands(projectedA)).toStrictEqual(commands(projectedB))
    expect(commands(projectedA).map(c => c.kind === 'capture' && c.durationS)).toEqual([2, 5])
  })

  it('rejects a different or unknown device, even if the unknown ID matches the request', () => {
    const raw = capture(10)
    expect(() => measuredMobileOnly(raw, { ...survey, sensorId: 22 }, 'ground')).toThrow()
    const unknown = 42 as MobileObservation['sensorId']
    const observation = { ...raw.observation, sensorId: unknown }
    expect(() => measuredMobileOnly({ ...raw, observation }, { ...survey, sensorId: unknown }, 'combined')).toThrow()
  })

  it('rejects malformed or non-finite XYZ, pose and uncertainty data', () => {
    const raw = capture(10)
    const { position, quaternion } = raw.observation.estimatedPose
    const invalid: Partial<MobileObservation>[] = [
      { xyzLocal: new Float32Array([1, 2]) },
      { xyzLocal: new Float32Array([1, Infinity, 3]) },
      { xyzLocal: [1, 2, 3] as unknown as Float32Array },
      { estimatedPose: { position: [NaN, 0, 0], quaternion } },
      { estimatedPose: { position, quaternion: [0, 0, 0, 2] } },
      { positionSigmaM: -1 }, { rotationSigmaRad: NaN },
    ]
    for (const patch of invalid) {
      const observation = { ...raw.observation, ...patch }
      expect(() => measuredMobileOnly({ ...raw, observation }, survey, 'ground')).toThrow()
    }
  })
})

describe('mobile replay and audit contracts', () => {
  it('supports a timestamped overhead track with or without the ground unit', () => {
    const high: MobileReplay = {
      pass: 'overhead', events: [],
      overhead: [{ timeS: 2, panRad: 0.5, tiltRad: -1, activeFields: [23] }],
    }
    const both: MobileReplay = {
      pass: 'combined', overhead: high.overhead, events: [],
      motion: [{
        timeS: 2, basePose: capture(10).exactPose, jointsRad: [0, 0, 0, 0, 0, 0],
        energy: { batteryWh: 500, charging: false }, activeFields: [],
      }],
    }
    type HighOnly = Extract<MobileReplay, { pass: 'overhead' }>
    expectTypeOf<HighOnly['motion']>().toEqualTypeOf<undefined>()
    expectTypeOf(both.overhead).toEqualTypeOf<HighOnly['overhead']>()
    expectTypeOf<{ pass: 'combined'; motion: typeof both.motion; events: [] }>()
      .not.toExtend<MobileReplay>()
  })

  it('projects a logged mobile capture without exposing audit data or requiring raster settings', () => {
    const raw = capture(10)
    const reading = measuredMobileOnly(raw, survey, 'ground')
    const result: MobileRunResult = {
      ply: new Uint8Array(), pointCount: 1,
      replay: { pass: 'ground', motion: [], events: [] },
      log: {
        planned: [{ commandId: 7, timeS: 9, command: survey }],
        captures: [{
          captureId: 1, commandId: 7, request: survey, startS: 10, endS: 11,
          actualPose: raw.exactPose, observation: reading, returns: 1, accepted: 1,
          firstPlyIndex: 0, acceptedReturnIndices: new Uint32Array([0]),
          registration: { pose: reading.estimatedPose, nearM: 0, farM: 0 }, collisions: [],
        }],
        simulatedS: 11, computeS: 0, postprocessS: 0, pointCount: 1, collisions: [],
      },
    }
    const entry = result.log.captures[0]
    expect(measuredMobileOnly(entry, entry.request, result.replay.pass)).toStrictEqual(reading)
  })
})

import { expect, test } from 'vitest'
import { Matrix4, Quaternion, Vector3 } from 'three'
import rig from '../config/mobile-rig.json'
import { MOBILE_ROLE, MOBILE_SENSOR } from '../src/shared/mobile'

type Hardware = typeof rig
const rad = (degrees: number) => degrees * Math.PI / 180

function frame(p: { position: number[]; quaternion: number[] }) {
  expect(p.position).toHaveLength(3)
  expect(p.quaternion).toHaveLength(4)
  expect(Math.hypot(...p.quaternion)).toBeCloseTo(1, 10)
  return new Matrix4().makeRotationFromQuaternion(new Quaternion(...p.quaternion))
    .setPosition(new Vector3(...p.position))
}

function checkFrames(r: Hardware) {
  const { arm, ground, wrist } = r.assumptions
  const point = (m: Matrix4, xyz = [0, 0, 0]) => new Vector3(...xyz).applyMatrix4(m).toArray()
  const axis = (m: Matrix4, xyz: number[]) => new Vector3(...xyz).transformDirection(m).toArray()
  const xyz = (v: number[]) => v.map(x => expect.closeTo(x, 10))
  const scout = frame(ground.baseFromMount).multiply(frame(ground.mountFromOptic))
  expect(point(scout), 'scout centre').toEqual(xyz([0.3, 0, 0.85]))
  expect(axis(scout, [0, 0, 1]), 'scout inversion').toEqual(xyz([0, 0, -1]))
  expect(axis(scout, [1, 0, 0]), 'scout heading').toEqual(xyz([1, 0, 0]))
  const deck = frame(arm.baseFromArm)
  expect(axis(deck, [1, 0, 0]), 'physical deck yaw').toEqual(xyz([1, 0, 0]))
  const controller = deck.multiply(frame(r.arm.rosFromController))
  expect(point(controller)).toEqual(xyz([0, 0, 0.68862]))
  expect(axis(controller, [1, 0, 0]), 'controller yaw').toEqual(xyz([-1, 0, 0]))
  expect(axis(controller, [0, 1, 0])).toEqual(xyz([0, -1, 0]))
  const baseline = frame(wrist.flangeFromBaseline)
  expect(axis(baseline, [1, 0, 0]), 'wrist aim').toEqual(xyz([0, 0, 1]))
  expect(point(baseline, wrist.cameraM), 'camera centre').toEqual(xyz([0, 0.175, 0.1]))
  expect(point(baseline, wrist.projectorM), 'projector centre').toEqual(xyz([0, -0.175, 0.1]))
}

// Test-only evidence guard. This does not validate runtime commands or certify a rig.
function checkHardware(r: Hardware) {
  const { base, arm, ground, wrist, overhead, ptu, assumptions: a } = r
  expect(r.units, 'units').toEqual({ length: 'm', time: 's', angle: 'rad', mass: 'kg',
    power: 'W', energy: 'J', charge: 'C', quaternion: 'xyzw', forward: '+X', up: '+Z' })
  expect(base.model).toBe('Robotnik RB-KAIROS+ UR5e Safety')
  expect(base.dimensionsM, 'base dimensions').toEqual([0.978, 0.776, 1.01])
  expect(base.battery.voltageV).toBe(48)
  expect(base.battery.chargeC, 'battery').toBe(58 * 3600)
  expect(base.battery.energyJ).toBe(base.battery.chargeC * base.battery.voltageV)
  expect(base.safetyScannerCount, 'integral detectors').toBe(2)
  expect(base.safetyPlc).toBe(true)
  expect(base.rgbdCount).toBe(1)
  expect(base.imuCount).toBe(1)
  expect([ground?.sensorId, wrist?.sensorId, overhead?.sensorId], 'detector IDs').toEqual([21, 22, 23])
  expect(MOBILE_SENSOR).toEqual({ mid360: ground.sensorId, phoxiM: wrist.sensorId, avia: overhead.sensorId })
  expect(MOBILE_ROLE).toEqual({ 21: ground.role, 22: wrist.role, 23: overhead.role })
  expect([ground.model, wrist.model, overhead.model], 'detector models').toEqual(
    ['Livox Mid-360', 'Photoneo PhoXi M Gen2', 'Livox Avia'])
  expect(wrist.dimensionsM, 'M envelope').toEqual([0.428, 0.068, 0.086])
  expect(wrist.distanceM).toEqual([0.458, 0.655, 1.118])
  expect(wrist.depthPixels).toEqual([2064, 1544])
  expect(wrist.baselineM).toBe(0.35)
  const { cameraM, projectorM } = a.wrist
  expect(Math.hypot(...cameraM.map((x, i) => x - projectorM[i])), 'baseline').toBeCloseTo(wrist.baselineM, 9)
  expect(arm.model).toBe('UR5e')
  expect(arm.payloadKg).toBe(5)
  expect(arm.dh.map(row => [row.aM, row.dM])).toEqual([
    [0, 0.1625], [-0.425, 0], [-0.3922, 0], [0, 0.1333], [0, 0.0997], [0, 0.0996],
  ])
  arm.dh.forEach((row, i) => {
    expect(row.alphaRad).toBeCloseTo(rad([90, 0, 0, 90, -90, 0][i]), 9)
    expect(row.limitAbsRad).toBeCloseTo(rad(i === 2 ? 160 : 360), 9)
  })
  const tool = wrist.massKg + a.wrist.mountKg + a.wrist.cableKg
  const top = overhead.massKg + a.overhead.mountKg + a.overhead.cableKg
  for (const kg of [a.wrist.mountKg, a.wrist.cableKg, a.overhead.mountKg, a.overhead.cableKg,
    a.ground.mountKg, a.ground.cableKg, a.baseOtherKg]) expect(kg).toBeGreaterThan(0)
  expect([wrist.massKg, overhead.massKg, ground.massKg]).toEqual([0.95, 0.498, 0.265])
  expect(tool, 'arm payload').toBeLessThanOrEqual(arm.payloadKg)
  expect(base.standardWheelPayloadKg).toBe(100)
  expect(base.armPackageKg + tool + ground.massKg + a.ground.mountKg + a.ground.cableKg +
    a.baseOtherKg, 'base payload').toBeLessThanOrEqual(base.standardWheelPayloadKg)
  expect(ptu.model).toBe('FLIR PTU-D48E')
  expect(ptu.topPayloadKg).toBe(4.5)
  expect(top, 'tilt payload').toBeLessThanOrEqual(ptu.topPayloadKg)
  expect(ptu.continuousPan).toBe(false)
  expect(ptu.panRad).toHaveLength(2)
  expect(ptu.tiltRad).toHaveLength(2)
  for (const i of [0, 1]) {
    expect(ptu.panRad[i], 'pan').toBeCloseTo(rad([-175, 175][i]), 9)
    expect(ptu.tiltRad[i], 'tilt').toBeCloseTo(rad([-90, 30][i]), 9)
  }
  expect(ground.firstReturnsPerS).toBe(200000)
  expect(overhead.firstReturnsPerS).toBe(240000)
  expect(wrist.acquisitionMinS).toBe(0.19)
  expect(wrist.scanMinS).toBe(0.25)
  expect(a.wrist.cycleS).toBeGreaterThanOrEqual(wrist.scanMinS)
  expect(a.wrist.warmupS, 'passive wrist warmup').toBe(45 * 60)
  expect(wrist.manual).toBe('https://docs.photoneo.com/docs/3d_sensors/1.18/hardware/devices/Device_manual/3DSensorsUserManual.html#operation')
  expect(a.base.speedMps).toBeLessThanOrEqual(base.maxSpeedMps)
  expect(a.arm.speedRadPerS).toBeLessThanOrEqual(arm.maxJointSpeedRadPerS)
  expect(r.constraints.maxActiveScanHeads).toBe(1)
  expect(r.constraints.stationaryWristCapture, 'stationary wrist').toBe(true)
  expect(r.constraints.stationaryOverheadCapture, 'stationary overhead').toBe(true)
  expect(r.constraints.bridgeParked).toBe(true)
  expect(r.constraints.verifiedGeometry).toBe(false)
  expect(r.constraints.verifiedOpticalCompatibility).toBe(false)
  expect(r.constraints.verifiedLoadedMotion).toBe(false)
  expect(r.constraints.acceptedMeshes).toEqual([])
  expect(r.constraints.requireBothWristPaths).toBe(true)
  expect(r.constraints.verifiedTiltClearance).toBe(false)
  expect(a.ground.selfMaskVerified).toBe(false)
  expect(a.ground.baseFromMount.quaternion).toEqual([1, 0, 0, 0])
  expect(a.ground.baseFromMount.position[2]).toBeGreaterThanOrEqual(0.5)
  checkFrames(r)
  const opticalZ = frame(a.ground.baseFromMount).multiply(frame(a.ground.mountFromOptic)).elements[14]
  expect(opticalZ).toBeCloseTo(0.85, 9)
  expect(opticalZ / Math.tan(ground.elevationRad[1])).toBeCloseTo(0.664, 3)
  expect(ground.elevationRad[0]).toBeCloseTo(rad(-7), 9)
  expect(a.arm.baseFromArm.position[2]).toBeCloseTo(0.127 + 0.56162, 9)
  expect(overhead.fovSpanRad[0]).toBeCloseTo(rad(70.4), 9)
  expect(overhead.fovSpanRad[1]).toBeCloseTo(rad(77.2), 9)
  for (const head of [a.ground, a.wrist, a.overhead]) {
    expect(head.positionSigmaM).toBeGreaterThan(0)
    expect(head.rotationSigmaRad).toBeGreaterThan(0)
  }
  expect([ground.costId, wrist.costId, overhead.costId, ptu.costId, base.costId, arm.costId])
    .toEqual(['ground', 'wrist', 'avia', 'tilt', 'mobile', 'mobile'])
  for (const part of [ground, wrist, overhead, arm, base, ptu]) {
    expect(part.datasheet).toMatch(/^https:\/\//)
    expect(r.costs.lines.filter(line => line.id === part.costId), 'priced detector or assembly').toHaveLength(1)
  }
  expect(new Set([ground.costId, wrist.costId, overhead.costId, ptu.costId, base.costId]).size).toBe(5)
  expect(r.costs.lines.find(line => line.id === 'xy')?.qty, 'axis detectors').toBe(2)
  for (const line of r.costs.lines) {
    expect(line.unitUsd).toBeGreaterThan(0)
    expect(line.notes.length).toBeGreaterThan(0)
    expect(line.source).toMatch(/^(https:\/\/|estimate)/)
  }
  const cents = r.costs.lines.reduce((sum, line) => sum + line.qty * Math.round(100 * line.unitUsd), 0)
  expect(cents).toBe(20778088)
  expect(r.costs.totalUsd).toBe(cents / 100)
}

test('selected equipment, units, mounting allowances and price trail agree', () => checkHardware(rig))

test('PhoXi common field is a bounded linear approximation between three measured planes', () => {
  const { distanceM, commonField } = rig.wrist
  expect(commonField).toEqual({
    widthM: [0.345, 0.625, 0.831], heightM: [0.314, 0.422, 0.704],
    approximation: 'piecewise-linear', extrapolate: false,
  })
  function sizeAt(depth: number) {
    if (!Number.isFinite(depth) || depth < distanceM[0] || depth > distanceM[2]) return undefined
    const i = depth <= distanceM[1] ? 0 : 1
    const f = (depth - distanceM[i]) / (distanceM[i + 1] - distanceM[i])
    return [commonField.widthM, commonField.heightM].map(v => v[i] + f * (v[i + 1] - v[i]))
  }
  expect(sizeAt(0.655)).toEqual(rig.wrist.sweetAreaM.map(v => expect.closeTo(v, 10)))
  expect(sizeAt(0.5565)).toEqual([expect.closeTo(0.485, 10), expect.closeTo(0.368, 10)])
  expect(sizeAt(0.8865)).toEqual([expect.closeTo(0.728, 10), expect.closeTo(0.563, 10)])
  for (const z of [0.45799, 1.11801, NaN]) expect(sizeAt(z)).toBeUndefined()
})

test('test splitter and unverified field harness have separate cost coverage', () => {
  const line = (id: string) => rig.costs.lines.find(l => l.id === id)
  expect(line('breakout')).toMatchObject({ unitUsd: 88.88, use: 'testing/debugging only' })
  expect(line('distribution')?.notes).toContain('unverified Mid-360 field harness')
})

const corruptions: [string, (r: Hardware) => void][] = [
  ['detector IDs', r => { Reflect.deleteProperty(r, 'ground') }],
  ['integral detectors', r => { r.base.safetyScannerCount-- }],
  ['axis detectors', r => { r.costs.lines = r.costs.lines.filter(l => l.id !== 'xy') }],
  ['detector models', r => { r.wrist.model = 'Photoneo PhoXi L Gen2' }],
  ['M envelope', r => { r.wrist.dimensionsM[0] = 0.628 }],
  ['baseline', r => { r.assumptions.wrist.projectorM = r.assumptions.wrist.cameraM }],
  ['scout inversion', r => { r.assumptions.ground.mountFromOptic.quaternion = [1, 0, 0, 0] }],
  ['scout centre', r => { r.assumptions.ground.mountFromOptic.position[0] = 0.01 }],
  ['physical deck yaw', r => { r.assumptions.arm.baseFromArm.quaternion = [0, 0, 1, 0] }],
  ['controller yaw', r => { r.arm.rosFromController.quaternion = [0, 0, 0, 1] }],
  ['camera centre', r => {
    const w = r.assumptions.wrist
    ;[w.cameraM, w.projectorM] = [w.projectorM, w.cameraM]
  }],
  ['stationary wrist', r => { r.constraints.stationaryWristCapture = false }],
  ['passive wrist warmup', r => { r.assumptions.wrist.warmupS = 1800 }],
  ['stationary overhead', r => { r.constraints.stationaryOverheadCapture = false }],
  ['arm payload', r => { r.assumptions.wrist.cableKg = 4 }],
  ['base payload', r => { r.assumptions.baseOtherKg = 100 }],
  ['tilt payload', r => { r.assumptions.overhead.mountKg = 4.2 }],
  ['tilt', r => { r.ptu.tiltRad[1] = rad(45) }],
  ['pan', r => { r.ptu.panRad[0] = -Math.PI }],
  ['battery', r => { r.base.battery.chargeC = 30 * 3600 }],
  ['units', r => { r.units.angle = 'deg' }],
  ['base dimensions', r => { r.base.dimensionsM[0] = 978 }],
]
test.each(corruptions)('rejects wrong %s', (reason, change) => {
  const copy = structuredClone(rig)
  change(copy)
  expect(() => checkHardware(copy)).toThrow(reason)
})

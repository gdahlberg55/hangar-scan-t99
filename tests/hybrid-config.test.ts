import { readFileSync } from 'node:fs'
import { DoubleSide, Quaternion, Ray, Vector3 } from 'three'
import { expect, test } from 'vitest'
import { ROOF_IDS, RESERVED_ROVER_IDS, stationById, type Stack, type Profile } from '../src/shared/hybrid'
import { runHybridChunks } from '../src/core/hybrid-session'
import { measuredFocus } from '../src/core/access'
import { createFocusScene } from '../src/sim/focus'
import { HybridCloud } from '../src/planner/cloud'
import { controlWindows } from '../src/planner/control'
import { seatFocus } from '../src/sim/focus-seat'
import { loadSurface, prepareRig } from '../src/sim/scene'
import { makeRig, makePlannerRig, makeSurveyReference, cBill, roof4Bill, surveyInstrument } from '../config/hybrid'
import { focusS70, focusEvidence, focusRaster } from '../config/focus-s70'

test('Stack C has the eight stable scanner IDs in PLY order', () => {
  expect(makeRig('C', 'newer').stations.map(s => s.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
})

test('rejects unreleased stacks and unknown timing profiles', () => {
  for (const stack of ['A6', 'A-rovers', 'A', 'A-select', 'B-no-wrist', 'B', 'other'])
    expect(() => makeRig(stack as Stack, 'newer')).toThrow(/stack/i)
  expect(() => makeRig('C', 'other' as Profile)).toThrow(/profile/i)
})

test('optical centres retain inverted roofs and upright inward-facing low stations', () => {
  const { stations } = makeRig('C', 'newer')
  expect(stations.map(s => s.pose.position)).toEqual([
    [-16, -10, 27], [-16, 10, 27], [16, -10, 27], [16, 10, 27],
    [-39.6, 0, 1.2], [39.6, 0, 1.2], [0, -35.6, 1.2], [0, 35.6, 1.2],
  ])
  for (const station of stations) {
    const q = new Quaternion(...station.pose.quaternion)
    const [x, y] = station.pose.position
    expect(q.length()).toBeCloseTo(1, 12)
    expect(new Vector3(0, 0, 1).applyQuaternion(q).z).toBeCloseTo(station.id < 4 ? -1 : 1, 12)
    expect(new Vector3(1, 0, 0).applyQuaternion(q).dot(new Vector3(-x, -y, 0).normalize())).toBeCloseTo(1, 12)
    expect(station.positionSigmaM).toBeGreaterThan(0)
    expect(station.rotationSigmaRad).toBeGreaterThan(0)
  }
})

test.each([
  ['newer', [878, 229, 75]],
  ['earlier', [919, 275, 114]],
] as const)('binds %s net exposure times and S70 limits independently of setup', (profile, times) => {
  const sensor = focusS70(profile)
  for (const station of makeRig('C', profile).stations) expect(station.sensor).toStrictEqual(sensor)
  expect([sensor.netScanS[1], sensor.netScanS[2], sensor.netScanS[4]]).toEqual(times)
  expect(sensor.setupS).toBe(10)
  expect([sensor.minRangeM, sensor.maxRangeM, sensor.maxRangeAt2PercentM]).toEqual([0.6, 70, 50])
  expect([sensor.azMinRad, sensor.azMaxRad]).toEqual([-Math.PI, Math.PI])
  expect([sensor.elMinRad, sensor.elMaxRad]).toEqual([-Math.PI / 3, Math.PI / 2])
  expect(2 * Math.PI / sensor.minStepRad).toBeCloseTo(40_960)
  expect(sensor.angleSigmaRad).toBeCloseTo(19 * Math.PI / 648_000, 12)
  expect([sensor.beamDiameterM, sensor.beamDivergenceRad]).toEqual([0.00212, 0.0003])
  expect(sensor.datasheet).toBe(focusEvidence.datasheet)
})

test('48 distinct 100 mm targets clear the actual wall mesh, with eight held back', () => {
  const rig = makeRig('C', 'newer')
  expect(rig.fiducials).toHaveLength(40)
  const { controls, checks } = makeSurveyReference()
  expect(controls).toStrictEqual(rig.fiducials)
  expect(checks).toHaveLength(8)
  const targets = [...controls, ...checks]
  expect(new Set(targets.map(t => t.id)).size).toBe(48)
  expect(new Set(targets.map(t => t.position.join(','))).size).toBe(48)
  const bytes = readFileSync('public/maps/Hangar_model.stl')
  const { bvh } = loadSurface(new Uint8Array(bytes).buffer)
  for (const t of targets) {
    expect(t.diameterM).toBe(0.1)
    const centre = new Vector3(...t.position)
    expect(bvh.closestPointToPoint(centre)?.distance).toBeCloseTo(0.2, 5)
    expect(Math.min(40 - Math.abs(centre.x), 36 - Math.abs(centre.y))).toBeCloseTo(0.2, 5)
  }
  // Coarse empty-map geometry only. Measured fits still have to pass independently.
  const seen = new Set<string>()
  for (const { pose } of rig.stations) {
    const origin = new Vector3(...pose.position)
    const up = new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...pose.quaternion))
    const visible = ({ position }: typeof targets[number]) => {
      const delta = new Vector3(...position).sub(origin)
      const range = delta.length()
      const direction = delta.normalize()
      const hit = bvh.raycastFirst(new Ray(origin, direction), DoubleSide)
      return range < 70 && direction.dot(up) >= -Math.sqrt(3) / 2 && hit && hit.distance > range
    }
    expect(controls.filter(visible).length).toBeGreaterThanOrEqual(4)
    expect(checks.some(visible)).toBe(true)
    for (const target of targets.filter(visible)) seen.add(target.id)
  }
  expect(seen.size).toBe(48)
})

test('projects measured control only, even with private fields and oversized coordinate buffers', () => {
  const { controls, checks } = makeSurveyReference()
  const expected = makeRig('C', 'earlier')
  expected.fiducials[0].position[1] += 0.001
  const storage = new Float64Array([...checks[0].position, ...expected.fiducials[0].position])
  const survey = [
    { ...controls[0], position: storage.subarray(3), checks, residual: 1 },
    ...controls.slice(1), ...checks,
  ]
  const rig = makePlannerRig('C', 'earlier', survey.reverse())
  expect(rig).toStrictEqual(expected)
  const packet = JSON.stringify(rig)
  for (const check of checks) {
    expect(packet).not.toContain(check.id)
    expect(packet).not.toContain(JSON.stringify(check.position))
  }
  storage.fill(0)
  controls[1].position[2] = 999
  expect(rig).toStrictEqual(expected)
  rig.fiducials[1].position[0] = 999
  rig.stations[0].pose.quaternion[0] = 999
  rig.stations[0].sensor.maxRangeM = 999
  expect(rig.stations[1].sensor.maxRangeM).toBe(70)
  expect(makeSurveyReference().controls[1]).toStrictEqual(expected.fiducials[1])
  expect(makeRig('C', 'earlier').stations).toStrictEqual(expected.stations)
})

test('refuses missing, duplicate, malformed or non-finite measured control', () => {
  const { controls, checks } = makeSurveyReference()
  for (const survey of [
    [...controls.slice(1), checks[0]], [...controls, controls[0]],
    [{ ...controls[0], position: [1, 2, 3, 4] }, ...controls.slice(1)],
    [{ ...controls[0], position: [1, 2, NaN] }, ...controls.slice(1)],
  ]) expect(() => makePlannerRig('C', 'newer', survey)).toThrow(/control/i)
})

test('the sourced C bill binds each head, survey target and support to distinct inventory', () => {
  const { stations } = makeRig('C', 'newer')
  const { controls, checks } = makeSurveyReference()
  expect(stations.map(s => s.asset)).toEqual(cBill.scanner.assets)
  expect(stations.every(s => s.sensor.model === cBill.scanner.model)).toBe(true)
  expect([...controls, ...checks].map(t => t.id)).toEqual(cBill.target.assets)
  expect(cBill.seat.assets).toHaveLength(48)
  expect(cBill.bracket.assets).toHaveLength(4)
  expect(cBill.extension.assets).toHaveLength(4)
  const lines = Object.values(cBill)
  const assets = lines.flatMap(line => line.assets)
  expect(new Set(assets).size).toBe(assets.length)
  expect(lines.filter(line => line.device).flatMap(line => line.assets)).toEqual([
    ...cBill.scanner.assets, ...cBill.survey.assets,
  ])
  expect(cBill.survey.assets).toEqual([surveyInstrument.asset])
  for (const line of lines) {
    expect(line.specFile).toMatch(/^config\/(focus-s70|hybrid)\.ts$/)
    expect(line.sources.length).toBeGreaterThan(0)
    expect(line.sources.every(url => new URL(url).protocol === 'https:')).toBe(true)
    expect(line.unitUsd[0]).toBeGreaterThan(0)
    expect(line.unitUsd[1]).toBeGreaterThanOrEqual(line.unitUsd[0])
  }
  const subtotal = (i: number) => lines.reduce((sum, row) => sum + row.assets.length * row.unitUsd[i], 0)
  expect(subtotal(0)).toBeCloseTo(188_251.40, 2)
  expect(subtotal(1)).toBeCloseTo(225_962.56, 2)
})

test.each(['earlier', 'newer'] as const)('isolates the four roof stations before survey and planning (%s)', profile => {
  const rig = makeRig('roof4', profile)
  expect(ROOF_IDS).toEqual([0, 1, 2, 3])
  expect(RESERVED_ROVER_IDS).toEqual([6, 7])
  expect(rig.stations.map(s => s.id)).toEqual(ROOF_IDS)
  expect(rig.stations).toStrictEqual(makeRig('C', profile).stations.slice(0, 4))
  const { controls, checks } = makeSurveyReference()
  expect(rig.fiducials).toStrictEqual(controls)
  expect(controls).toHaveLength(40)
  expect(checks).toHaveLength(8)
  const measured = structuredClone(controls)
  measured[0].position[0] += 0.003
  expect(makePlannerRig('roof4', profile, [...checks, ...measured])).toStrictEqual({
    stations: rig.stations, fiducials: measured,
  })
  for (const id of [4, 5, 6, 7]) expect(() => stationById(rig, id)).toThrow(/station/i)
  expect(makeRig('roof4-rovers2', profile).stations.slice(0,4)).toEqual(rig.stations)
  expect(() => makeRig('roof4', 'other' as Profile)).toThrow(/profile/i)
})

test('looks up physical IDs in a sparse reordered rig and rejects missing or ambiguous sources', () => {
  const { stations } = makeRig('C', 'newer')
  const sparse = { stations: [stations[7], stations[0], stations[6]] }
  for (const s of sparse.stations) expect(stationById(sparse, s.id)).toBe(s)
  for (const id of [1, 2, 4, 5, -1, 256, 0.5, NaN]) expect(() => stationById(sparse, id)).toThrow(/station/i)
  expect(() => stationById({ stations: [...sparse.stations, stations[6]] }, 6)).toThrow(/duplicate/i)
})

test('refuses a missing active scanner asset instead of using a wall head or an unpriced scanner', () => {
  const assets = roof4Bill.scanner.assets
  const original = assets[3]
  try {
    assets[3] = 'scanner-4'
    expect(() => makeRig('roof4', 'newer')).toThrow(/asset/i)
    assets[3] = ''
    expect(() => makeRig('roof4', 'newer')).toThrow(/asset/i)
  } finally { assets[3] = original }
})

test('keeps layouts without an engine release out of survey and acquisition', async () => {
  for (const stack of ['A6','A-rovers','A','A-select','B-no-wrist','B'] as const) {
    const events: string[] = []
    const result = runHybridChunks({ mapStl: new ArrayBuffer(0), objectStl: null },
      stack, 'newer', 257103, event => events.push(event.type))
    await expect(result).rejects.toThrow(/stack/i)
    expect(events).toEqual([])
  }
})

test('releases roof4 through engine preflight while keeping C the default', async () => {
  const { hybridDefaults, runHybrid } = await import('../src/core/hybrid-session')
  expect(hybridDefaults.stack).toBe('C')
  const input={mapStl:new ArrayBuffer(128),objectStl:new ArrayBuffer(128)}
  await expect(runHybridChunks(input,'roof4','newer',257103)).rejects.toThrow(/map mismatch/i)
  await expect(runHybridChunks(input,'roof4-rovers2','newer',257103)).rejects.toThrow(/map mismatch/i)
  await expect(runHybrid(input,'roof4','earlier',257104)).rejects.toThrow(/map mismatch/i)
})

test('the former wall heads and supports cast no roof-only shadows', () => {
  const map = loadSurface(new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer).bvh
  const { controls, checks } = makeSurveyReference()
  const hardware = (stack: Stack) => {
    const units = makeRig(stack, 'newer').stations.map(s => seatFocus(s, 257103))
    return prepareRig(units, map, undefined, [...controls, ...checks]).occluders(0)
  }
  const legacy = hardware('C'), roof = hardware('roof4')
  try {
    for (const s of makeRig('C', 'newer').stations.slice(4)) {
      const origin = new Vector3(0, 0, 1.2)
      const ray = new Ray(origin, new Vector3(...s.pose.position).sub(origin).normalize())
      expect(legacy.raycastFirst(ray, DoubleSide)).not.toBeNull()
      expect(roof.raycastFirst(ray, DoubleSide)).toBeNull()
    }
  } finally {
    legacy.geometry.dispose()
    roof.geometry.dispose()
    map.geometry.dispose()
  }
})

// A bounded configuration witness. Compare native
// control commands and 16 measured rays written in the nominal frame.
test('unreadable legacy inventory cannot affect roof commands, poses, timing or binary sensor records', () => {
  const mapStl = new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
  function probe() {
    const rig = makeRig('roof4', 'newer')
    const { controls, checks } = makeSurveyReference()
    const planner = makePlannerRig('roof4', 'newer', controls)
    const scene = createFocusScene({ mapStl, rig, seed: 257103, phase: 'occupied', targets: [...controls, ...checks] })
    const cloud = new HybridCloud()
    try {
      for (const id of [4, 5, 6, 7]) expect(() => scene.head(id)).toThrow(/unknown/i)
      const heads = planner.stations.map(station => {
        const head = scene.head(station.id)
        const request = focusRaster(station.id, 2, { col: 10240, row: 8530, cols: 2, rows: 2 })
        for (const raw of head.captureTiles(request)) {
          const { estimatedPose, sensorId, xyzLocal } = measuredFocus(raw, request, station)
          const q = new Quaternion(...estimatedPose.quaternion), origin = new Vector3(...estimatedPose.position)
          for (let i = 0; i < xyzLocal.length; i += 3) {
            const p = new Vector3().fromArray(xyzLocal, i).applyQuaternion(q).add(origin)
            cloud.add(p.x, p.y, p.z, sensorId)
          }
        }
        return { commands: controlWindows(station, planner.fiducials), request, capture: head.lastCapture }
      })
      return { heads, collisions: scene.collisions, ...cloud.finish() }
    } finally { scene.dispose() }
  }
  const baseline = probe()
  expect(baseline.pointCount).toBe(16)
  expect(baseline.heads.map(h => h.capture?.endS)).toEqual([239, 239, 239, 239])
  expect(baseline.collisions).toEqual([])
  const data = baseline.ply.slice(-13 * baseline.pointCount)
  for (let i = 0; i < baseline.pointCount; i++) expect(data[13 * i + 12]).toBe(Math.floor(i / 4))
  const inventory = Object.values(cBill).map(row => ({ row, original: row.assets }))
  try {
    for (const { row, original } of inventory)
      row.assets = new Proxy(original, { get() { throw new Error('Legacy inventory read') } })
    expect(probe()).toStrictEqual(baseline)
  } finally {
    for (const { row, original } of inventory) row.assets = original
  }
})

test('prices only the four active heads and corrected suspensions, retaining shared survey and utilities', () => {
  const bill = roof4Bill
  expect(bill).not.toHaveProperty('bracket')
  expect(bill).not.toHaveProperty('extension')
  expect(bill.scanner.assets).toEqual(makeRig('roof4', 'newer').stations.map(s => s.asset))
  for (const row of [bill.scanner, bill.supply, bill.adapter, bill.ceilingPlate, bill.suspension])
    expect(row.assets).toHaveLength(4)
  expect(bill.suspension.unitUsd).toEqual([400, 1050])
  expect(bill.suspension.sources.join(' ')).toContain('C1M-costs.json')
  const { controls, checks } = makeSurveyReference()
  expect(bill.target.assets).toEqual([...controls, ...checks].map(t => t.id))
  expect(bill.seat.assets).toHaveLength(48)
  expect(bill.survey.assets).toEqual([surveyInstrument.asset])
  const lines = Object.values(bill)
  for (const row of lines) expect(row.sources.length).toBeGreaterThan(0)
  const assets = lines.flatMap(r => r.assets)
  expect(new Set(assets).size).toBe(assets.length)
  expect(lines.filter(r => r.device).flatMap(r => r.assets)).toEqual([...bill.scanner.assets, surveyInstrument.asset])
  const total = (i: number) => lines.reduce((sum, r) => sum + r.assets.length * Math.round(100 * r.unitUsd[i]), 0)
  expect([total(0), total(1)]).toEqual([11_969_156, 14_618_996])
})

// After preparing the official map: node --import tsx --test tests/integration/scan.e2e.ts
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { BoxGeometry, Quaternion, Vector3 } from 'three'
import { rig } from '../../config/rig'
import { runScan } from '../../src/core/index'

// An off-centre, two-sided 2 m square. This numeric fixture exists only in
// the integration test. No truth or expected position enters planning.
function target(x = 12) {
  const data = new ArrayBuffer(184)
  const view = new DataView(data)
  view.setUint32(80, 2, true)
  const a = [x, -11, 1], b = [x, -9, 1], c = [x, -9, 3], d = [x, -11, 3]
  for (const [i, face] of [[a, b, c], [a, c, d]].entries()) {
    face.flat().forEach((v, j) => view.setFloat32(96 + i * 50 + j * 4, v, true))
  }
  return data
}

test('autonomously discovers and measures an off-centre surface through the public API', async () => {
  const mapStl = new Uint8Array(await readFile('public/maps/Hangar_model.stl')).buffer
  let events = 0
  const { ply, log, pointCount } = await runScan({ mapStl, objectStl: target() }, event => {
    if (event.type === 'ready') assert.equal(event.objectTriangles?.length, 18)
    if (event.type === 'capture') events++
  })
  assert.equal(log.captures.length, events)
  assert.equal(log.collisions.length, 0)
  assert.equal(log.pointCount, pointCount)
  const surveys = log.captures.filter(c => c.request.stage === 'discovery')
  assert.equal(new Set(surveys.map(c => c.request.sensorId)).size, rig.stations.length)
  const barrier = Math.max(...surveys.map(c => c.endS))
  assert.ok(surveys.some((c, i) => i > 0 && c.startS < surveys[0].endS), 'Expected overlapping discovery')
  const available = new Map<number, number>()
  for (const c of log.captures) {
    assert.ok(c.startS >= (available.get(c.request.sensorId) ?? 0))
    assert.ok(c.endS > c.startS)
    if (c.request.stage === 'precision') assert.ok(c.startS >= barrier)
    available.set(c.request.sensorId, c.endS)
  }
  assert.equal(log.simulatedS, Math.max(...available.values()))
  assert.ok(log.captures.some(c => c.request.stage === 'precision' && c.accepted > 0))
  assert.ok(pointCount > 0)
  assert.ok(log.simulatedS > 0 && log.computeS >= log.postprocessS)
  const start = ply.length - 13 * pointCount
  const header = new TextDecoder().decode(ply.subarray(0, start))
  assert.ok(header.includes('element vertex ' + pointCount + '\n'))
  assert.ok(header.endsWith('property uchar sensor\nend_header\n'))
  const data = new DataView(ply.buffer, ply.byteOffset + start)
  const sensors = new Set(rig.stations.map(s => s.id))
  let firstIndex = 0
  for (const c of log.captures) {
    const applied = c.registration
    assert.ok(applied, 'The current planner should report its applied pose')
    if (!c.accepted) {
      assert.equal(applied.example, undefined)
      continue
    }
    const sample = applied.example
    assert.ok(sample)
    assert.equal(sample.plyIndex, firstIndex)
    const local = new Vector3(...sample.local)
    const range = local.length()
    const correction = range <= 50 ? applied.nearM : applied.farM
    const replay = local.multiplyScalar((range + correction) / range)
      .applyQuaternion(new Quaternion(...applied.pose.quaternion)).add(new Vector3(...applied.pose.position))
    assert.ok(replay.distanceTo(new Vector3(...sample.world)) < 1e-5)
    const offset = sample.plyIndex * 13
    assert.equal(data.getUint8(offset + 12), c.request.sensorId)
    assert.deepEqual(sample.world, [0, 4, 8].map(i => data.getFloat32(offset + i, true)))
    firstIndex += c.accepted
  }
  assert.equal(firstIndex, pointCount)
  let near = 0
  for (let i = 0; i < data.byteLength; i += 13) {
    const x = data.getFloat32(i, true), y = data.getFloat32(i + 4, true), z = data.getFloat32(i + 8, true)
    assert.ok(sensors.has(data.getUint8(i + 12)))
    assert.ok(Number.isFinite(x + y + z))
    if (Math.abs(x - 12) < 0.03 && Math.abs(y + 10) < 1.03 && Math.abs(z - 2) < 1.03) near++
  }
  assert.ok(near > pointCount * 0.95, near + ' of ' + pointCount + ' points near the target')
})

test('does not fabricate a target from hangar and rig returns alone', async () => {
  const mapStl = new Uint8Array(await readFile('public/maps/Hangar_model.stl')).buffer
  // Keep a syntactically valid STL beyond every station's physical range.
  const { log, ply } = await runScan({ mapStl, objectStl: target(500) })
  assert.equal(log.pointCount, 0)
  const passes = new Set(log.captures.map(c => c.request.searchPass ?? 0))
  assert.ok(passes.size > 1, 'A completely empty scan must exercise the search fallback')
  let previousEnd = 0
  for (const [n, pass] of [...passes].entries()) {
    assert.equal(pass, n)
    const batch = log.captures.filter(c => (c.request.searchPass ?? 0) === pass)
    assert.ok(batch.every(c => c.startS >= previousEnd))
    previousEnd = Math.max(...batch.map(c => c.endS))
  }
  assert.equal(log.simulatedS, previousEnd)
  assert.ok(log.captures.every(c => c.returns > 0 && c.accepted === 0 && c.request.stage === 'discovery'))
  assert.ok(new TextDecoder().decode(ply).endsWith('property uchar sensor\nend_header\n'))
})

test('locates a small floor target and waits for the final search batch before precision', async () => {
  const mapStl = new Uint8Array(await readFile('public/maps/Hangar_model.stl')).buffer
  const cube = new BoxGeometry(0.05, 0.05, 0.05).translate(2, 4, 0.025).toNonIndexed()
  const vertices = cube.getAttribute('position').array
  const objectStl = new ArrayBuffer(84 + vertices.length / 9 * 50)
  const view = new DataView(objectStl)
  view.setUint32(80, vertices.length / 9, true)
  for (let i = 0; i < vertices.length; i++) {
    view.setFloat32(96 + 50 * Math.floor(i / 9) + 4 * (i % 9), vertices[i], true)
  }
  const { log, ply, pointCount } = await runScan({ mapStl, objectStl })
  const search = log.captures.filter(c => c.request.stage === 'discovery')
  const initial = search.filter(c => !c.request.searchPass)
  const retry = search.filter(c => c.request.searchPass)
  const precision = log.captures.filter(c => c.request.stage === 'precision')
  const firstEndS = Math.max(...initial.map(c => c.endS))
  const barrier = Math.max(...search.map(c => c.endS))
  if (initial.every(c => c.accepted === 0)) {
    assert.ok(retry.some(c => c.accepted > 0), 'Expected the repeat search to locate the cube')
    assert.ok(retry.every(c => c.startS >= firstEndS))
  } else {
    assert.equal(retry.length, 0, 'A productive initial search needs no fallback')
  }
  assert.ok(precision.some(c => c.accepted > 0))
  assert.ok(precision.every(c => c.startS >= barrier && c.request.searchPass === undefined))
  const data = new DataView(ply.buffer, ply.byteOffset + ply.byteLength - pointCount * 13)
  let near = 0
  for (let i = 0; i < data.byteLength; i += 13) {
    if (Math.abs(data.getFloat32(i, true) - 2) < 0.055 && Math.abs(data.getFloat32(i + 4, true) - 4) < 0.055 &&
        Math.abs(data.getFloat32(i + 8, true) - 0.025) < 0.055) near++
  }
  assert.ok(near > 0.95 * pointCount)
})

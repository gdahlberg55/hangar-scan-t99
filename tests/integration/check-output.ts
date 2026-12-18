// Read-only check for a saved CLI or worker run. Does not read the object.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { rig } from '../../config/rig'
import type { RunLog } from '../../src/shared/contracts'

const [output, logFile = output + '.json'] = process.argv.slice(2)
if (!output) throw new Error('Provide scan.ply and optionally run.json.')
const ply = await readFile(output)
const log: RunLog = JSON.parse(await readFile(logFile, 'utf8'))
const stations = new Map(rig.stations.map(s => [s.id, s]))
const discovery = log.captures.filter(c => c.request.stage === 'discovery')
const barrier = Math.max(...discovery.map(c => c.endS))
const first = discovery.filter(c => (c.request.searchPass ?? 0) === 0)
assert.deepEqual(new Set(first.map(c => c.request.sensorId)), new Set(stations.keys()))
const passes = new Set(discovery.map(c => c.request.searchPass ?? 0))
let previousEnd = 0
for (const [n, pass] of [...passes].entries()) {
  assert.equal(pass, n)
  const batch = discovery.filter(c => (c.request.searchPass ?? 0) === pass)
  assert.ok(batch.every(c => c.startS >= previousEnd))
  previousEnd = Math.max(...batch.map(c => c.endS))
}
if (stations.size > 1) assert.ok(discovery.some(c => c.request.sensorId !== discovery[0].request.sensorId &&
  c.startS < discovery[0].endS && c.endS > discovery[0].startS), 'Expected independent stations to overlap')
const free = new Map<number, number>()
let accepted = 0
for (const c of log.captures) {
  const { sensorId, stage, rows, cols } = c.request
  assert.ok(stations.has(sensorId))
  assert.ok(c.startS >= (free.get(sensorId) ?? 0) && c.endS > c.startS)
  assert.ok(stage === 'discovery' || (stage === 'precision' && c.startS >= barrier))
  assert.ok(c.returns <= rows * cols && c.accepted >= 0 && c.accepted <= c.returns)
  assert.notDeepEqual(c.estimatedPose, stations.get(sensorId)!.pose)
  assert.ok(c.motion?.every(s => s.timeS >= c.startS && s.timeS <= c.endS))
  free.set(sensorId, c.endS)
  accepted += c.accepted
}
assert.equal(log.simulatedS, Math.max(...free.values()))
assert.ok(log.computeS >= log.postprocessS && log.postprocessS >= 0)
assert.deepEqual(log.collisions, log.captures.flatMap(c => c.collisions).sort((a, b) => a.timeS - b.timeS))
for (const c of log.collisions) {
  assert.ok(c.partA && c.partB && c.partA !== c.partB && c.position.every(Number.isFinite))
  assert.ok(c.timeS >= 0 && c.timeS <= log.simulatedS)
}
assert.equal(log.pointCount, accepted)
const header = [
  'ply', 'format binary_little_endian 1.0', 'element vertex ' + accepted, 'property float x',
  'property float y', 'property float z', 'property uchar sensor', 'end_header', '',
].join('\n')
assert.equal(ply.subarray(0, header.length).toString(), header)
assert.equal(ply.length, header.length + 13 * accepted)
for (let i = header.length; i < ply.length; i += 13) {
  assert.ok(Number.isFinite(ply.readFloatLE(i) + ply.readFloatLE(i + 4) + ply.readFloatLE(i + 8)))
  assert.ok(stations.has(ply[i + 12]))
}
console.log(JSON.stringify({
  stations: stations.size, captures: log.captures.length, searchPasses: passes.size,
  discoveryEndS: barrier, simulatedS: log.simulatedS,
  pointCount: accepted, collisions: log.collisions.length, sha256: createHash('sha256').update(ply).digest('hex'),
}))

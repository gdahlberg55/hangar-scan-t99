// After preparing the official map: node --import tsx --test tests/integration/mobile.e2e.ts
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { BoxGeometry, Quaternion, Vector3 } from 'three'
import rig from '../../config/mobile-rig.json'
import { runGroundSession } from '../../src/core/mobile-session'
import { groundFiles } from '../../src/core/mobile-files'
import { verifiedInput } from '../../src/core/access'
import { createGroundSimulator } from '../../src/sim/mobile'
import { detailJoints, stowJoints } from '../../src/shared/ground-kinematics'
import type { MobileCaptureLog, MobileCommand } from '../../src/shared/mobile'

const map = 'public/maps/Hangar_model.stl'
const fresh = () => mkdtempSync(join(tmpdir(), 'ground-test-'))
function cli(out: string, ...args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/mobile-cli.ts', '--map', map, '--out', out, ...args],
    {encoding:'utf8', windowsHide:true})
}

test('CLI rejects a wrapped seed, ambiguous inputs and scripted commands before creating output', () => {
  const out = join(fresh(), 'run')
  for (const args of [
    ['--empty', '--seed', '4294967338'], ['--empty', '--seed', '0.7'], ['--empty', '--seed', '1e3'],
    ['--empty', '--input', map], [], ['--empty', '--commands', 'drive'],
  ]) {
    const result = cli(out, ...args)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /uint32|usage/i)
    assert.ok(!existsSync(out))
  }
})

const mapStl = new Uint8Array(readFileSync(map)).buffer
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
function box(x: number, y: number, z: number, w: number, d: number, h: number) {
  const vertices = new BoxGeometry(w, d, h).translate(x, y, z).toNonIndexed().getAttribute('position').array
  const bytes = new ArrayBuffer(84 + 50 * vertices.length / 9)
  const data = new DataView(bytes)
  data.setUint32(80, vertices.length / 9, true)
  vertices.forEach((v,i) => data.setFloat32(96 + 50*Math.floor(i/9) + 4*(i%9), v, true))
  return bytes
}

test('both modes verify the map, reject aliases and preserve the original upload API', async () => {
  for (const seed of [4294967338, -1, 1.5, NaN, Infinity, '42' as unknown as number])
    await assert.rejects(runGroundSession({mapStl, seed}), /uint32/i)
  const wrong = mapStl.slice(0)
  new Uint8Array(wrong)[5] ^= 1
  const objectStl = box(0, -29, 1, 1, 0.1, 1)
  for (const object of [undefined, objectStl])
    await assert.rejects(runGroundSession({mapStl:wrong, objectStl:object}), /hangar map/i)
  await assert.rejects(runGroundSession({mapStl, objectStl:new ArrayBuffer(0)}), /empty object/i)
  await assert.rejects(verifiedInput({mapStl:wrong, objectStl}), /hangar map/i)
  await assert.rejects(verifiedInput({mapStl:wrong, objectStl:new ArrayBuffer(0)}), /empty object/i)
  const verified = await verifiedInput({mapStl, objectStl})
  assert.equal(verified.objectStl, objectStl)
  assert.notEqual(verified.mapStl, mapStl)
})

test('a startup contact halts without issuing a loaded command even if the caller changes both uploads', async () => {
  const objectStl = box(0.19, -30.42, 1.01, 0.01, 0.01, 0.01)
  const upload = mapStl.slice(0)
  const pending = runGroundSession({mapStl:upload, objectStl, seed:42})
  new Uint8Array(objectStl).fill(0)
  new Uint8Array(upload).fill(0)
  const {log, replay, pointCount, ply} = await pending
  assert.equal(log.mode, 'occupied')
  assert.equal(log.status, 'halted')
  assert.equal(log.phases.loaded.durationS, 0)
  assert.equal(log.phases.calibration.status, 'complete')
  assert.equal(log.phases.loaded.status, 'halted')
  assert.equal(log.captures.length, 2)
  assert.equal(log.planned.length, 2)
  assert.ok(log.collisions.length > 0)
  for (const hit of log.collisions) {
    assert.equal(hit.kind, 'contact')
    assert.equal(hit.phase, 'loaded')
    assert.equal(hit.timeS, log.phases.calibration.endS)
    assert.equal(hit.commandId, null)
  }
  assert.deepEqual(replay.events, log.collisions)
  // A consumer editing its log must not rewrite the independently replayed hit.
  const original = structuredClone(replay.events)
  log.collisions[0].position[0] += 1
  assert.deepEqual(replay.events, original)
  assert.equal(pointCount, 0)
  verifyCloud(ply, log.captures, 0)
})

function verifyCloud(ply: Uint8Array, captures: MobileCaptureLog[], count: number) {
  const offset = ply.length - count * 13
  const header = new TextDecoder().decode(ply.subarray(0, offset))
  assert.ok(header.startsWith('ply\nformat binary_little_endian 1.0\nelement vertex ' + count + '\n'))
  assert.ok(header.endsWith('property float x\nproperty float y\nproperty float z\nproperty uchar sensor\nend_header\n'))
  const data = new DataView(ply.buffer, ply.byteOffset + offset)
  let vertex = 0
  for (const c of captures) {
    assert.equal(c.returns, c.observation.xyzLocal.length/3)
    assert.equal(c.accepted, c.acceptedReturnIndices.length)
    assert.equal(c.firstPlyIndex, c.accepted ? vertex : null)
    assert.equal(c.request.sensorId, c.observation.sensorId)
    assert.ok([21,22].includes(c.request.sensorId))
    const used = new Set<number>()
    for (const i of c.acceptedReturnIndices) {
      assert.ok(i < c.returns && !used.has(i))
      used.add(i)
      const r = c.registration
      assert.ok(r)
      const p = new Vector3().fromArray(c.observation.xyzLocal, 3*i)
      const range = p.length()
      p.multiplyScalar(1 + (range <= 50 ? r.nearM : r.farM)/range)
        .applyQuaternion(new Quaternion(...r.pose.quaternion)).add(new Vector3(...r.pose.position))
      assert.deepEqual([0,4,8].map(j => data.getFloat32(vertex*13 + j,true)), p.toArray().map(Math.fround))
      assert.equal(data.getUint8(vertex*13+12), c.request.sensorId)
      vertex++
    }
  }
  assert.equal(vertex, count)
}

test('empty room refuses unknown travel, keeps cold energy and uses independent effective seeds', async () => {
  // The simulator xors a per-head/capture salt. Zero subsequently aliases 0x426af03d.
  const salt = (Math.imul(21, 0x7f4a7c15) ^ 0x9e3779b9) >>> 0
  const state = (seed: number) => ((seed ^ salt) >>> 0) || 0x426af03d
  assert.equal(state(4012594176), state(2906760253))
  for (const seed of [42, 4012594176, 2906760253]) {
    // Untrusted fields at an untyped call site may never select extra instrumentation or a path.
    const incoming = {mapStl, seed, get commands() { throw Error('Unexpected scripted path access') },
      get overhead() { throw Error('Unexpected overhead access') }}
    const {log, replay, predictions, pointCount, ply} = await runGroundSession(incoming)
    const {calibration, loaded} = log.phases
    assert.equal(log.mode, 'empty')
    assert.equal(log.seeds.loaded, seed)
    assert.ok(log.seeds.installation > 0)
    assert.notEqual(state(log.seeds.calibration), state(log.seeds.loaded))
    assert.equal(log.status, 'refused')
    assert.equal(loaded.status, 'refused')
    assert.equal(loaded.driveM, 0)
    assert.deepEqual(log.collisions, [])
    const preparedS = rig.assumptions.wrist.warmupS + rig.assumptions.wrist.cycleS
    assert.equal(calibration.durationS, preparedS)
    assert.equal(loaded.startS, preparedS)
    assert.equal(loaded.durationS, 2)
    assert.equal(log.simulatedS, preparedS + 2)
    assert.ok(log.computeS >= log.postprocessS && log.postprocessS > 0)
    assert.equal(replay.pass, 'ground')
    assert.ok(!('overhead' in replay))
    assert.ok(replay.motion.every(m => m.activeFields.every(id => [21,22].includes(id)) && m.activeFields.length <= 1))
    assert.notDeepEqual(replay.motion[0].basePose.position, [0,-31,0])
    const transition = replay.motion.findIndex(m => m.phase === 'loaded')
    assert.ok(transition > 0)
    const before = replay.motion[transition-1], after = replay.motion[transition]
    assert.deepEqual(before.basePose, after.basePose)
    assert.equal(before.energy.batteryWh, after.energy.batteryWh)
    assert.equal(before.timeS, after.timeS)
    assert.equal(log.intervals.filter(i => i.phase === 'warmup').length, 1)
    let timeS = 0, wh = rig.base.battery.energyJ / 3600
    for (const interval of log.intervals) {
      assert.equal(interval.startS, timeS)
      wh -= (interval.endS - timeS) * interval.watts / 3600
      timeS = interval.endS
    }
    assert.equal(timeS, log.simulatedS)
    assert.ok(Math.abs(replay.motion.at(-1)!.energy.batteryWh - wh) < 1e-8)
    assert.equal(log.captures.length, 4)
    assert.equal(calibration.captureCount, 2)
    assert.equal(loaded.captureCount, 2)
    assert.equal(calibration.accepted, 0)
    assert.equal(calibration.returns, log.captures[0].returns + log.captures[1].returns)
    assert.equal(loaded.returns, log.captures[2].returns + log.captures[3].returns)
    for (let i = 0; i < 2; i++) {
      const cold = log.captures[i], warm = log.captures[i+2]
      assert.equal(cold.phase, 'calibration')
      assert.equal(warm.phase, 'loaded')
      assert.deepEqual(cold.actualPose, warm.actualPose)
      assert.notDeepEqual(cold.observation.estimatedPose, warm.observation.estimatedPose)
      assert.ok(cold.returns && warm.returns)
      assert.notEqual(digest(new Uint8Array(cold.observation.xyzLocal.buffer)),
        digest(new Uint8Array(warm.observation.xyzLocal.buffer)))
      assert.equal(cold.accepted, 0)
      assert.equal(warm.startS, preparedS+i)
      assert.equal(warm.endS, warm.startS+1)
      assert.ok(Object.isFrozen(warm) && Object.isFrozen(warm.request))
    }
    assert.equal(new Set(log.captures.map(c => c.captureId)).size, 4)
    assert.ok(predictions.unobservedCells.length > 0)
    const refused = replay.events.filter(e => e.kind === 'refused')
    assert.ok(refused.every(e => e.source === 'planner' && e.phase === 'loaded'))
    assert.equal(loaded.refusalCount, refused.length)
    assert.ok(refused.some(e => e.command.kind === 'drive' && /unknown/i.test(e.reason)))
    assert.deepEqual(refused.map(e => [e.command, e.reason]), predictions.refusals.map(r => [r.command, r.reason]))
    assert.equal(new Set([...refused, ...log.planned].map(c => c.commandId)).size, refused.length + log.planned.length)
    assert.ok(log.planned.every(p => p.command.kind === 'capture'))
    assert.equal(pointCount, 0)
    verifyCloud(ply, log.captures, 0)
  }
})

test('unscored commanded fixture only, drive, deploy, see the panel, stow and return', t => {
  const objectStl = box(0.1, -29, 1.1, 0.35, 0.02, 0.27)
  const sim = createGroundSimulator({mapStl, objectStl, seed:42})
  const joints = detailJoints()[0]
  const commands: MobileCommand[] = [
    {kind:'drive', xM:0, yM:-30.5, yawRad:Math.PI/2}, {kind:'arm', jointsRad:joints},
    {kind:'capture', sensorId:22, durationS:1}, {kind:'arm', jointsRad:stowJoints()},
    {kind:'drive', xM:0, yM:-31, yawRad:Math.PI/2},
  ]
  try {
    for (const [i, command] of commands.entries()) {
      const result = sim.execute(command, i+1)
      if (command.kind !== 'capture') { assert.equal(result.kind, 'complete'); continue }
      assert.equal(result.kind, 'capture')
      assert.ok(sim.motion.at(-1)!.jointsRad.every((v,i) => Math.abs(v-joints[i]) < 1e-12))
      const {xyzLocal} = result.capture.observation
      const q = new Quaternion(...result.actualPose.quaternion), o = new Vector3(...result.actualPose.position)
      let hits = 0
      for (let j = 0; j < xyzLocal.length; j += 3) {
        const p = new Vector3().fromArray(xyzLocal,j).applyQuaternion(q).add(o)
        if (Math.abs(p.y+29.01) < 0.003 && Math.abs(p.x-0.1) < 0.175 && Math.abs(p.z-1.1) < 0.135) hits++
      }
      assert.ok(hits > 1000)
      t.diagnostic(`Unscored panel fixture, ${hits} wrist readings within 3 mm of the face`)
    }
    assert.deepEqual(sim.events, [])
    const last = sim.motion.at(-1)!
    assert.ok(last.jointsRad.every((v,i) => Math.abs(v-stowJoints()[i]) < 1e-12))
    assert.deepEqual(last.basePose, sim.motion[0].basePose)
    let travel = 0
    for (let i = 1; i < sim.motion.length; i++)
      travel += new Vector3(...sim.motion[i-1].basePose.position).distanceTo(new Vector3(...sim.motion[i].basePose.position))
    assert.ok(Math.abs(travel-1) < 1e-8)
  } finally { sim.dispose() }
})

test('CLI saves every measured vertex, both sensors, ground predictions and audit, never overwriting', async t => {
  const dir = fresh(), input = join(dir, 'fixture.stl'), out = join(dir, 'run')
  const plate = box(0, -30.28, 0.006, 0.26, 0.20, 0.012)
  const panel = box(0, -29, 1, 0.35, 0.02, 0.27)
  const objectStl = new ArrayBuffer(84 + 24 * 50)
  new DataView(objectStl).setUint32(80,24,true)
  new Uint8Array(objectStl,84).set(new Uint8Array(plate,84))
  new Uint8Array(objectStl,84+12*50).set(new Uint8Array(panel,84))
  writeFileSync(input, new Uint8Array(objectStl), {flag:'wx'})
  const result = cli(out, '--input', input, '--seed', '1214')
  assert.equal(result.status, 0, result.stderr)
  assert.ok(existsSync(join(out, 'run.json')), 'Missing saved ground-run manifest')
  const saved = JSON.parse(readFileSync(join(out, 'run.json'),'utf8'))
  assert.equal(saved.schema, 'ground-v1')
  const ply = readFileSync(join(out, 'scan.ply'))
  const raw = readFileSync(join(out, 'measurements.bin'))
  assert.deepEqual(saved.ply, {file:'scan.ply', byteLength:ply.byteLength, sha256:digest(ply)})
  assert.deepEqual(saved.measurements, {file:'measurements.bin', byteLength:raw.byteLength, sha256:digest(raw)})
  const api = await runGroundSession({mapStl, objectStl})
  assert.ok(ply.equals(api.ply))
  assert.equal(saved.pointCount, api.pointCount)
  assert.equal(saved.log.pointCount, api.pointCount)
  assert.equal(saved.log.mode, 'occupied')
  assert.equal(saved.log.status, 'refused')
  assert.equal(saved.log.phases.loaded.driveM, 0)
  assert.deepEqual(saved.log.collisions, [])
  assert.ok(saved.predictions.estimate.length > 0)
  assert.deepEqual(saved.predictions, JSON.parse(JSON.stringify(api.predictions)))
  assert.deepEqual(saved.replay, JSON.parse(JSON.stringify(api.replay)))
  assert.deepEqual(saved.log.planned, api.log.planned)
  assert.deepEqual(saved.log.intervals, api.log.intervals)
  assert.equal(saved.log.captures.length, 4)
  let offsetBytes = 0
  const restored: MobileCaptureLog[] = []
  for (const [i, c] of saved.log.captures.entries()) {
    assert.equal(c.phase, i < 2 ? 'calibration' : 'loaded')
    assert.equal(c.commandId, saved.log.planned[i].commandId)
    assert.equal(c.captureId, api.log.captures[i].captureId)
    if (i < 2) assert.equal(c.accepted, 0)
    else assert.ok(c.accepted > 0)
    function reopen(ref: unknown, count: number, format: string, width: number) {
      const byteLength = count * width
      const bytes = raw.subarray(offsetBytes, offsetBytes + byteLength)
      assert.deepEqual(ref, {offsetBytes, byteLength, count, format, sha256:digest(bytes)})
      offsetBytes += byteLength
      return new Uint8Array(bytes).buffer
    }
    c.observation.xyzLocal = new Float32Array(reopen(c.observation.xyzLocal,c.returns,'float32x3-le',12))
    c.acceptedReturnIndices = new Uint32Array(reopen(c.acceptedReturnIndices,c.accepted,'uint32-le',4))
    assert.deepEqual(c, api.log.captures[i])
    restored.push(c)
  }
  assert.equal(offsetBytes, raw.byteLength)
  verifyCloud(ply, restored, saved.pointCount)
  const pending = groundFiles(api)
  api.ply.fill(0)
  api.log.captures[0].observation.xyzLocal.fill(0)
  api.log.captures[2].acceptedReturnIndices.fill(0)
  api.predictions.estimate.length = 0
  const snapshot = await pending
  assert.ok(ply.equals(snapshot.ply) && raw.equals(snapshot.measurements))
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot.run.predictions)), saved.predictions)
  assert.equal(cli(out, '--empty').status, 1)
  assert.ok(readFileSync(join(out, 'scan.ply')).equals(ply))
  assert.ok(readFileSync(input).equals(new Uint8Array(objectStl)))
  const empty = join(dir,'empty')
  const control = cli(empty, '--empty')
  assert.equal(control.status, 0, control.stderr)
  const emptyRun = JSON.parse(readFileSync(join(empty,'run.json'), 'utf8'))
  assert.equal(emptyRun.log.mode, 'empty')
  assert.equal(emptyRun.pointCount, 0)
  assert.deepEqual(emptyRun.log.captures.slice(0,2), JSON.parse(readFileSync(join(out,'run.json'),'utf8')).log.captures.slice(0,2))
  t.diagnostic(`Synthetic fixture and empty control in ${dir}`)
  t.diagnostic(result.stdout.trim())
  t.diagnostic(control.stdout.trim())
})

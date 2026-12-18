/** Private C3 development run. Pass a challenge input root, a fresh evidence
 * directory, and an installation seed. No source geometry enters the planner. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BoxGeometry, Quaternion, Vector3 } from 'three'
import { makePlannerRig, makeRig, makeSurveyReference } from '../../config/hybrid'
import { measuredFocus, verifyMap } from '../../src/core/access'
import { createHybridPlanner, type Sweep, type SweepReport } from '../../src/planner/hybrid'
import { TargetReadings } from '../../src/planner/control'
import type { Observation, Registration, Vec3 } from '../../src/shared/contracts'
import { commissionSurvey } from '../../src/sim/control-survey'
import { createFocusScene, type FocusCapture, type FocusInput } from '../../src/sim/focus'

function box(size: Vec3, position: Vec3) {
  const xyz = new BoxGeometry(...size).translate(...position).toNonIndexed().getAttribute('position')
  const bytes = new ArrayBuffer(84+50*xyz.count/3)
  const data = new DataView(bytes)
  data.setUint32(80,xyz.count/3,true)
  for (let i=0; i<xyz.array.length; i++)
    data.setFloat32(96+Math.floor(i/9)*50+(i%9)*4,xyz.array[i],true)
  return bytes
}

const read = (path: string) => new Uint8Array(readFileSync(path)).buffer
const hash = (data: ArrayBuffer) => createHash('sha256').update(new Uint8Array(data)).digest('hex')
const save = (path: string, value: unknown) => writeFileSync(path,JSON.stringify(value,null,2),{flag:'wx'})
type Signed = Parameters<NonNullable<FocusInput['onTile']>>[0]
type Cache = { sweep: Sweep; packets: Observation[]; capture: FocusCapture; digest: string }
type RunRecord = { sweep: Sweep; capture: FocusCapture; digest: string; report: SweepReport; reused: boolean; elapsedS:number }

const [root,out,seedArg,...filter] = process.argv.slice(2)
assert(root && out && seedArg,'Supply private challenge directory, new output directory and seed')
const seed = Number(seedArg)
const mapStl = await verifyMap(read(join(root,'01 Official/Hangar_model.stl')))
const ref = makeSurveyReference(), rig = makeRig('C','newer')
const base = { seed,mapStl,rig,targets: [...ref.controls,...ref.checks],tileRays: 65536 }
const survey = commissionSurvey(mapStl,ref,seed)
const fixtures = join(root,'03 Independent QA/Design fixtures')
const cases: Record<string,() => ArrayBuffer | undefined> = {
  empty: () => undefined,
  plate: () => box([3,2,0.012],[5,-4,0.006]),
  wall: () => box([0.30,0.24,0.30],[4,35.8,0.15]),
  recess: () => read(join(fixtures,'recess.stl')),
  overhang: () => read(join(fixtures,'overhang.stl')),
  aircraft: () => read(join(root,'01 Official/b787_10.stl')),
}
mkdirSync(out)
save(join(out,'survey.json'),survey)
const cache = new Map<string,Cache>()
let signed: Signed | undefined
const onTile = (packet: Signed) => { signed = packet }
const commissioning = createFocusScene({ ...base,phase:'commissioning',onTile })
const failures: string[] = []

function transform(local: Vector3, reg: Registration) {
  const d = local.length()
  return local.multiplyScalar(1+(d > 50 ? reg.farM : reg.nearM)/d)
    .applyQuaternion(new Quaternion(...reg.pose.quaternion)).add(new Vector3(...reg.pose.position))
}

function checks(records: RunRecord[]) {
  // This function is only called on a closed run, outside the planner.
  return records.flatMap(({ sweep,report }) => {
    const reg = report.registration
    if (sweep.stage !== 'control' || !reg) return []
    const sensorId = report.sensorId
    const readings = new TargetReadings(reg.pose,survey.checks)
    for (const packet of cache.get('control/'+sensorId)!.packets) readings.collect(packet.xyzLocal)
    return readings.fit().map(({ id,position,candidates,fit }) => ({
      sensorId,id,candidates,hits:fit?.hits,status:fit ? 'observed' : 'unobserved',
      residualM: fit && transform(fit.centre.clone(),reg).distanceTo(new Vector3(...position)),
    }))
  })
}

function run(name: string, objectStl?: ArrayBuffer) {
  const dir = join(out,name)
  mkdirSync(dir)
  if (objectStl && ['plate','wall'].includes(name)) writeFileSync(join(dir,'fixture.stl'),new Uint8Array(objectStl),{flag:'wx'})
  const start = performance.now()
  const sensor = createFocusScene({ ...base,phase:'occupied',objectStl,onTile })
  const planner = createHybridPlanner({ mapStl,rig:makePlannerRig('C','newer',survey.controls),seed:174 })
  const records: RunRecord[] = []
  const provenance: { captureId: string; tile: number; firstVertex: number; accepted: number }[] = []
  const source = openSync(join(dir,'accepted.bin'),'wx')
  let first = 0
  const acceptedDigest = createHash('sha256')
  try {
    for (let sweep; (sweep=planner.nextSweep());) {
      const captureStart = performance.now()
      const { phase,stage,request,windows } = sweep
      const id = request.sensorId, key = stage+'/'+id
      const old = cache.get(key)
      if (old) assert.deepEqual(old.sweep,sweep)
      const scene = phase === 'commissioning' ? commissioning : sensor
      const head = scene.head(id), packets: Observation[] = []
      const tiles = old?.packets ?? (windows.length === 1 ? head.captureTiles(windows[0]) : head.captureWindows(windows))
      const digest = createHash('sha256')
      if (stage === 'precision') console.log(name,id,'requested',windows.reduce((n,w)=>n+w.cols*w.rows,0))
      for (const raw of tiles) {
        const proof = signed
        if (!old) {
          assert(proof && proof.xyzLocal !== raw.xyzLocal)
          digest.update(proof.rayIds).update(proof.xyzLocal)
          if (phase === 'commissioning') packets.push(raw)
        }
        const packet = measuredFocus(raw,request,rig.stations[id])
        const update = planner.pushTile(packet)
        assert.equal(update.firstVertex,first)
        if (update.accepted) {
          assert(stage === 'precision' && proof)
          provenance.push({captureId:proof.captureId,tile:update.tile,firstVertex:first,accepted:update.accepted})
          // Per retained point, uint16 compact offset, uint32 physical ray,
          // then three local float32 components from the pre-dispatch copy.
          const bytes = Buffer.allocUnsafe(update.accepted*18)
          for (const [k,index] of update.offsets.entries()) {
            bytes.writeUInt16LE(index,18*k)
            bytes.writeUInt32LE(proof.rayIds[index],18*k+2)
            for (let j=0; j<3; j++) bytes.writeFloatLE(proof.xyzLocal[3*index+j],18*k+6+4*j)
          }
          acceptedDigest.update(bytes)
          writeFileSync(source,bytes)
          first += update.accepted
        }
      }
      const capture = old?.capture ?? head.lastCapture!
      assert(capture.complete)
      const report = planner.endSweep()
      const h = old?.digest ?? digest.digest('hex')
      if (!old && phase === 'commissioning') cache.set(key,{ sweep,capture,packets,digest:h })
      const elapsedS = (performance.now()-captureStart)/1000
      records.push({ sweep,capture,report,digest:h,reused:!!old,elapsedS })
      assert.equal(report.decoded,capture.shots)
      assert.equal(report.returned,capture.returns)
      assert.equal(report.returned,report.retained+report.background+report.quality+report.duplicate+report.technicallyOmitted)
      if (stage === 'control' && !old) console.log(name,id,'fit',report.fit?.accepted,report.fit?.afterM)
      if (stage === 'discovery') console.log(name,id,'candidates/seeds',report.candidates,report.seeds)
    }
    const closeStart = performance.now()
    const closed = planner.close()
    const file = openSync(join(dir,'scan.ply'),'wx')
    const sha = createHash('sha256')
    try {
      for (const block of closed.chunks) { writeFileSync(file,block); sha.update(block) }
    } finally { closeSync(file) }
    const elapsedS = (performance.now()-start)/1000
    const pointCount = closed.pointCount
    assert.equal(pointCount,first)
    const failed = name === 'empty' ? pointCount > 0 : !pointCount
    const log = {
      seed, plannerSeed:174, map:hash(mapStl), object:objectStl && hash(objectStl), profile:'newer',
      pointCount, bytes:closed.byteLength, plySha256:sha.digest('hex'), closure:true, elapsedS,
      packAndWriteS:(performance.now()-closeStart)/1000, acceptedSha256:acceptedDigest.digest('hex'),
      retention:'All independent accepted returns. Per-head precision budget applies to grid cells before acquisition. Fail on allocation error.',
      archive:'18 bytes LE per retained source in PLY order. Offset u16, ray ID u32, local xyz f32. Capture and tile as indexed by provenance.',
      fitAttempts:records.filter(r=>r.report.fit).length, failures:records.filter(r=>r.report.fit && !r.report.fit.accepted).length,
      withheldUnsurveyed:ref.checks.filter(t=>!survey.checks.some(s=>s.id===t.id)).map(t=>t.id),
      processMaxRssKiB:process.resourceUsage().maxRSS, sceneLoads:{ survey:1,commissioning:1,occupied:1 },
      falseNegative: name !== 'empty' && !pointCount, falsePositiveEmpty:name === 'empty' && pointCount>0,
      hardwareClock:'Ready, serial to avoid interference. Excludes transfer, power, cold readiness and any parallel schedule.',
      initialContacts:[...commissioning.collisions,...sensor.collisions],
      surveyS:survey.clock.totalS,
      commissioningS:records.filter(r=>r.sweep.phase==='commissioning').reduce((s,r)=>s+r.capture.endS-r.capture.startS,0),
      occupiedS:records.filter(r=>r.sweep.phase==='occupied').reduce((s,r)=>s+r.capture.endS-r.capture.startS,0),
      checks:checks(records), records, provenance,
    }
    save(join(dir,'log.json'),log)
    if (failed) failures.push(name)
    console.log('CLOSED',name,pointCount,log.plySha256,elapsedS)
  } finally {
    closeSync(source)
    sensor.dispose()
    planner.dispose?.()
  }
}

try {
  for (const name of filter.length ? filter : Object.keys(cases)) run(name,cases[name]())
} finally { commissioning.dispose() }
assert.deepEqual(failures,[],'Empty false positive or object not detected. Preserve all logs.')

import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Quaternion, Vector3 } from 'three'
import { focusRaster } from '../../config/focus-s70'
import { makePlannerRig, makeRig, makeSurveyReference } from '../../config/hybrid'
import * as access from '../core/access'
import { createFocusScene } from '../sim/focus'
import { commissionSurvey } from '../sim/control-survey'
import { Background, DockedHardware, MeasuredBackground } from './background'
import { selectReadout } from './hybrid'
import * as cloud from './cloud'

const mapStl = new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer

it('observes two faces, rejects occluded sights and resolves a measured datum before issuing control', async () => {
  const ref = makeSurveyReference()
  const run = commissionSurvey(mapStl, ref, 257103)
  expect(run.controls).toHaveLength(40)
  expect(run.checks).toHaveLength(8)
  expect(run.controls.map(c => c.id)).toEqual(ref.controls.map(c => c.id))
  expect(run.controls[0].position).not.toEqual(ref.controls[0].position)
  const error = Math.hypot(...run.controls[0].position.map((x,i) => x - ref.controls[0].position[i]))
  expect(error).toBeLessThan(0.005)
  expect(run.sites.map(s => s.sights.length)).toHaveLength(4)
  const shots = run.sites.flatMap(s => s.sights)
  expect(shots.length).toBeGreaterThan(175)
  expect(shots.length).toBeLessThan(192)
  expect(run.clock.observationsS).toBeCloseTo(shots.length * 8 + 11.6)
  expect(run.clock.totalS).toBeGreaterThan(run.clock.observationsS)
  expect(run.clock.movesS).toBeGreaterThan(0)
  for (const site of run.sites) {
    expect(site.datum.length).toBeGreaterThanOrEqual(4)
    expect(site.sights.every(s => s.faces.length === 2)).toBe(true)
    expect(site.endS).toBeGreaterThan(site.startS)
  }
  expect(commissionSurvey(mapStl,{...ref,checks:[]},257103).controls).toEqual(run.controls)
  ref.checks[0].position[1] += 0.06
  expect(commissionSurvey(mapStl, ref, 257103).controls).toEqual(run.controls)
})

const { stations, fiducials } = makeRig('C','newer')
const nominal = stations[0].pose
const actual = new Quaternion(...nominal.quaternion)
  .premultiply(new Quaternion().setFromAxisAngle(new Vector3(0,0,1),0.0008))
const origin = new Vector3(...nominal.position).add(new Vector3(0.004,0.003,-0.002))
const correspondences = fiducials.map(t => ({
  id: t.id, position: t.position, local: new Vector3(...t.position).sub(origin).applyQuaternion(actual.clone().invert()),
}))

it('rejects repeated positions with distinct IDs and insufficient visible targets', async () => {
  const { solveControls } = await import('./control')
  expect(solveControls(nominal,correspondences.slice(0,3)).accepted).toBe(false)
  expect(solveControls(nominal,correspondences.map(c => ({ ...c,position: fiducials[0].position }))).accepted).toBe(false)
})

it('refuses exactly aligned collinear controls for weak geometry before rejecting any residual', async () => {
  const { solveControls } = await import('./control')
  const line = fiducials.slice(0,5).map(({ id },i) => {
    const local = new Vector3(15,5*i-10,8)
    const position = local.clone().applyQuaternion(new Quaternion(...nominal.quaternion))
      .add(new Vector3(...nominal.position)).toArray()
    return { id, local, position }
  })
  expect(solveControls(nominal,line)).toEqual({ accepted:false, reason:'Weak control geometry', rejected:[] })
})

describe.each([32,16] as const)('measured discovery at 1/%i raster boundaries', divisor => {
  const g = focusRaster(0,divisor)
  const last = g.cols-1, top = g.rows-1
  const station = { ...stations[0], pose: { position:[0,0,12], quaternion:[0,0,0,1] } } satisfies typeof stations[number]
  const centre = new Vector3(...station.pose.position)
  let map: Background
  beforeAll(() => { map = new Background(mapStl) })
  afterAll(() => map.dispose())

  function ray(col: number, row: number, d: number) {
    const az = g.azStartRad+col*g.azStepRad, el = g.elStartRad+row*g.elStepRad
    return new Vector3(Math.cos(az)*Math.cos(el),Math.sin(az)*Math.cos(el),Math.sin(el)).multiplyScalar(d)
  }

  // A 20 mm change clears both gates for two 1 mm slopes, but neither
  // gate for a 0.5 m step. The cross-column elevation is unrelated.
  it.each([
    { edge:'first column', col:0, row:104, near:[[last,104],[0,105]], step:[1,104], pass:true },
    { edge:'last column', col:last, row:104, near:[[0,104],[last,105]], step:[last-1,104], pass:true },
    { edge:'first row', col:580, row:0, near:[[579,0],[579,top]], step:[580,1], pass:false },
    { edge:'last row', col:580, row:top, near:[[579,top],[581,0]], step:[580,top-1], pass:false },
    { edge:'interior', col:580, row:259, near:[[579,259],[580,260]], step:[581,259], pass:true },
  ])('uses only angular neighbours at the $edge', ({ col,row,near,step,pass }) => {
    const background = new MeasuredBackground(station,[station],map,undefined,divisor)
    background.baseline(ray(col,row,10),10)
    for (const [x,y] of near) background.baseline(ray(x,y,10.001),10.001)
    background.baseline(ray(step[0],step[1],10.5),10.5)
    const local = ray(col,row,9.98), world = local.clone().add(centre)
    expect(map.foreground(world,0.055)).toBe(true)
    background.change(local,local.length(),world)
    expect(background.candidates).toBe(Number(pass))
  })

  it('counts partially visible seam cells once and excludes an isolated return', () => {
    const background = new MeasuredBackground(station,[station],map,undefined,divisor)
    const patch = [[last,0],[last,1],[0,0],[0,1]]
    for (const [x,y] of patch) background.baseline(ray(x,y,10),10)
    const isolated = ray(3,0,9.98)
    const changes = [...patch.map(([x,y]) => ray(x,y,9.98)),isolated].map(local=>
      background.change(local,local.length(),local.clone().add(centre)))
    const supported:number[]=[]
    const windows = background.windows(cell=>supported.push(changes.indexOf(cell)))
    expect(supported.sort()).toEqual([0,1,2,3])
    expect(background.candidates).toBe(5)
    expect(background.seeds).toBe(4)
    expect(background.firstRowSeeds).toBe(2)
    const dense = focusRaster(0,2), ratio = dense.cols/g.cols
    const span = divisor===16 ? {row:0,rows:13} : {row:5,rows:32}
    expect(windows).toEqual([
      focusRaster(0,2,{ col:0,cols:ratio/2,...span }),
      focusRaster(0,2,{ col:dense.cols-ratio/2,cols:ratio/2,...span }),
      focusRaster(0,2,{ col:dense.cols-3*ratio/2,cols:ratio,...span }),
    ])
    for (const [x,y] of patch) {
      const local = ray(x,y,9.98)
      expect(background.accepts(local,local.length(),local.clone().add(centre))).toBe(true)
    }
    expect(background.accepts(isolated,isolated.length(),isolated.clone().add(centre))).toBe(false)
    const eligible = 2*ratio*span.rows
    const selected = selectReadout(windows,eligible/2)
    expect(selected).toMatchObject({eligible,decoded:eligible/2,omitted:eligible/2})
    expect(new Set(selected.windows.map(w=>w.azStartRad)).size).toBe(ratio)
  })

  it('ends at zenith and keeps a missing discovery cell out of the precision run', () => {
    const background = new MeasuredBackground(station,[station],map,undefined,divisor)
    const x = 580, dense = focusRaster(0,2), ratio = dense.cols/g.cols
    for (const col of [x-1,x,x+1]) for (const row of [top-2,top-1,top]) {
      const baseline = ray(col,row,10)
      background.baseline(baseline,10)
      if (col===x && row===top-1) continue
      const local = ray(col,row,9)
      background.change(local,9,local.clone().add(centre))
    }
    const windows = background.windows()
    const col = x*ratio-ratio/2
    const upper = (c:number,height:number) => focusRaster(0,2,{
      col:c,cols:ratio,row:dense.rows-height*ratio,rows:height*ratio,
    })
    expect(windows).toEqual([
      upper(col-ratio,3),
      focusRaster(0,2,{col,cols:ratio,row:dense.rows-3*ratio,rows:ratio}),
      upper(col,1),upper(col+ratio,3),
    ])
    const missing = ray(x,top-1,9)
    expect(background.accepts(missing,9,missing.clone().add(centre))).toBe(false)
  })

  it('freezes the measured Float32 depth at the precision gate', () => {
    const background = new MeasuredBackground(station,[station],map,undefined,divisor)
    const depth = 9.98, edge = Math.fround(depth)/(1-0.018)
    for (const x of [579,580,581]) {
      const local = ray(x,259,depth)
      background.change(local,depth,local.clone().add(centre))
    }
    expect(background.windows()).toHaveLength(1)
    const accepts = (d:number) => {
      const local = ray(580,259,d)
      return background.accepts(local,d,local.clone().add(centre))
    }
    expect(accepts(edge-1e-8)).toBe(true)
    expect(accepts(edge+1e-8)).toBe(false)
    const late = ray(580,259,8)
    expect(() => background.change(late,8,late.clone().add(centre))).toThrow(/closed/)
    expect(accepts(edge-1e-8)).toBe(true)
  })
})

it('recovers the applied translation and yaw with one missing and one perturbed control', async () => {
  const { solveControls } = await import('./control')
  const pairs = correspondences.slice(1)
  pairs[0] = { ...pairs[0],local: pairs[0].local.clone().addScalar(0.08) }
  const result = solveControls(nominal,pairs)
  expect(result.accepted).toBe(true)
  if (!result.accepted) return
  expect(result.rejected).toContain(pairs[0].id)
  expect(result.beforeM).toBeGreaterThan(0.01)
  expect(result.afterM).toBeLessThan(1e-6)
  expect(result.frame.origin.distanceTo(origin)).toBeLessThan(1e-6)
  expect(result.frame.rotation.angleTo(actual)).toBeLessThan(1e-6)
})

it('fits broad partial sphere returns but refuses a nearly flat patch or a small polar cap', async () => {
  const { fitSphere } = await import('./control')
  const centre = new Vector3(25,0,0)
  function cap(span: number, flat = false) {
    const points: Vector3[] = []
    for (let i = -6; i <= 6; i++) for (let j = -5; j <= 6; j++) {
      const y = i*span, z = j*span
      if (y*y + z*z < 0.0022) points.push(centre.clone().add(new Vector3(flat ? -0.05 : -Math.sqrt(0.0025-y*y-z*z),y,z)))
    }
    return points
  }
  expect(fitSphere(cap(0.0065),0.05)?.centre.distanceTo(centre)).toBeLessThan(1e-5)
  expect(fitSphere(cap(0.0002),0.05)).toBeUndefined()
  expect(fitSphere(cap(0.0065,true),0.05)).toBeUndefined()
})

it('scrubs private labels and backing storage, and refuses a substituted exact pose', () => {
  const request = focusRaster(0,32)
  const raw = {
    sensorId: 0, estimatedPose: { ...nominal, truePose: origin }, objectName: 'private',
    truth: true, xyzLocal: new Float32Array([1111,2,3,4,2222]).subarray(1,4),
  }
  expect(access.measuredFocus).toBeTypeOf('function')
  const safe = access.measuredFocus(raw,request,stations[0])
  expect(safe).toEqual({ sensorId: 0, estimatedPose: nominal, xyzLocal: new Float32Array([2,3,4]) })
  expect(safe.xyzLocal.buffer.byteLength).toBe(12)
  expect(() => access.measuredFocus({ ...raw, estimatedPose: {
    position: origin.toArray(), quaternion: actual.toArray(),
  } },request,stations[0])).toThrow(/nominal/)
})

it('preserves measured binary vertex order and addresses on either side of both legacy limits', () => {
  expect(cloud.vertexOffset).toBeTypeOf('function')
  for (const [index,bytes] of [[9499999,123499987],[9500000,123500000],
    [16777215,218103795],[16777216,218103808],[4294967296,55834574848]]) {
    expect(cloud.vertexOffset(index)).toBe(bytes)
  }
  const writer = new cloud.HybridCloud()
  writer.add(0.001,2,3,1)
  for (let i=1; i<65536; i++) writer.add(i,0,0,2)
  writer.add(-0.123,4,5,7)
  const { ply, pointCount } = writer.finish()
  expect(pointCount).toBe(65537)
  const bytes = new DataView(ply.buffer,ply.byteLength-13*pointCount)
  expect(bytes.getFloat32(0,true)).toBe(Math.fround(0.001))
  expect(bytes.getFloat32(65536*13,true)).toBe(Math.fround(-0.123))
  expect(bytes.getUint8(65536*13+12)).toBe(7)
})

it.each([undefined,16] as const)('refuses blocked control fits with discovery divisor %s',async divisor=>{
  const {createHybridPlanner}=await import('./hybrid')
  const rig=makeRig('roof4','newer')
  const planner=createHybridPlanner({mapStl,rig,seed:174},undefined,false,divisor)
  const refused:number[]=[]
  try {
    for (let sweep; (sweep=planner.nextSweep());) {
      const sensorId=sweep.request.sensorId
      const estimatedPose=rig.stations.find(s=>s.id===sensorId)!.pose
      expect(sweep.phase).toBe('commissioning')
      if (sweep.stage==='background')
        expect(sweep.request).toMatchObject(divisor===16 ? {cols:2560,rows:1067} : {cols:1280,rows:533})
      else expect(sweep.request).toEqual(focusRaster(sensorId,2))
      planner.pushTile({sensorId,estimatedPose,xyzLocal:new Float32Array()})
      const report=planner.endSweep()
      expect(report.returned).toBe(0)
      expect(report.registration).toBeUndefined()
      if (sweep.stage==='control') {
        expect(report.fit?.accepted).toBe(false)
        refused.push(sensorId)
      }
    }
    expect(refused).toEqual([0,1,2,3])
    expect(planner.finish().pointCount).toBe(0)
  } finally { planner.dispose?.() }
})

it('ignores known dock surfaces without hiding nearby points in the same reserved footprint',()=>{
  const fixture=new DockedHardware()
  try {
    expect(fixture.contains(new Vector3(-11.6,-30,.72),49)).toBe(true)
    expect(fixture.contains(new Vector3(-11.95,-30.33,.72),49)).toBe(false)
    expect(fixture.contains(new Vector3(11.6,30,.345),36)).toBe(true)
    expect(fixture.contains(new Vector3(11.6,30,.85),36)).toBe(false)
  } finally {fixture.dispose()}
})

it.each([
  ['C',257103,0,false,32],['roof4',257103,0,false,32],
  ['roof4',257104,1,true,32],['roof4',257103,1,true,32],['roof4',257103,1,true,16],
] as const)('keeps noisy repeated-empty %s seed %i S%i rover=%s 1/%i scans out of PLY', async (stack,seed,id,mobile,divisor) => {
  const { createHybridPlanner } = await import('./hybrid')
  const ref = makeSurveyReference()
  const survey = commissionSurvey(mapStl,ref,seed)
  const rig = makePlannerRig(stack,'newer',survey.controls)
  rig.stations = [rig.stations[id]]
  const sim=mobile ? (await import('../sim/ranger')).createRangerSim({mapStl,seed}) : undefined
  const bases=sim ? {6:sim.base(6),7:sim.base(7)} : undefined
  let rays=0
  const rover=mobile ? {roofRay(){rays++}} : undefined
  const planner = createHybridPlanner({ mapStl,rig,seed: 174 },rover,divisor===16,divisor)
  const scenes = new Map<string,ReturnType<typeof createFocusScene>>()
  const stages: string[] = []
  try {
    for (let sweep; (sweep = planner.nextSweep());) {
      stages.push(sweep.stage)
      const { request,windows,phase } = sweep
      const coarse = sweep.stage==='discovery' || sweep.stage==='background'
      expect(request).toEqual(focusRaster(id,coarse ? divisor : 2))
      if (coarse) expect(windows).toEqual([request])
      if (!scenes.has(phase)) scenes.set(phase,createFocusScene({
        seed,mapStl,bases,rig: makeRig(stack,'newer'),phase,discoveryDivisor:divisor,
        targets: [...ref.controls,...ref.checks],
      }))
      const head = scenes.get(phase)!.head(request.sensorId)
      const tiles = windows.length === 1 ? head.captureTiles(windows[0]) : head.captureWindows(windows)
      for (const raw of tiles) planner.pushTile(access.measuredFocus(raw,request,rig.stations[0]))
      const report = planner.endSweep()
      expect(head.lastCapture!.shots).toBe(report.decoded)
      expect(report.returned).toBe(head.lastCapture!.returns)
      if (mobile && sweep.stage==='discovery') expect(rays).toBe(report.returned)
      if (sweep.stage === 'control') {
        expect(report.fit?.accepted).toBe(true)
        expect(report.fit?.afterM).toBeLessThan(report.fit!.beforeM!)
      }
    }
    expect(stages.slice(0,3)).toEqual(['background','control','discovery'])
    expect(planner.finish().pointCount).toBe(0)
  } finally {
    for (const scene of scenes.values()) scene.dispose()
    sim?.dispose()
    planner.dispose?.()
  }
},30000)

it('recovers a 0.02 degree roll with a 5 mm target shift and rejects unsupported rim data', async () => {
  const { fitSphere, solveControls } = await import('./control')
  const tilted = new Quaternion(...nominal.quaternion)
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(1,0,0),Math.PI/9000))
  const pairs = fiducials.map(t => ({
    id: t.id,position: [...t.position] as typeof t.position,
    local: new Vector3(...t.position).sub(origin).applyQuaternion(tilted.clone().invert()),
  }))
  pairs[0].position[1] += 0.005
  const fit = solveControls(nominal,pairs)
  expect(fit.accepted).toBe(true)
  if (fit.accepted) expect(fit.frame.rotation.angleTo(tilted)).toBeLessThan(0.00001)
  const arc = Array.from({ length: 72 },(_,i) => {
    const theta = Math.PI*i/180
    return new Vector3(25-0.01,0.049*Math.cos(theta),0.049*Math.sin(theta))
  })
  expect(fitSphere(arc,0.05)).toBeUndefined()
})

it('predeclares a disjoint building survey across opposing faces independent of held-out coordinates', async () => {
  const { controlWindows } = await import('./control')
  const windows = controlWindows(stations[0],fiducials)
  const pose = stations[0].pose
  for (const p of [new Vector3(39.8,0,3),new Vector3(0,35.8,3)]) {
    const local = p.sub(new Vector3(...pose.position)).applyQuaternion(new Quaternion(...pose.quaternion).invert())
    const az = Math.atan2(local.y,local.x), el = Math.asin(local.z/local.length())
    expect(windows.filter(w => az >= w.azStartRad && az < w.azStartRad+w.cols*w.azStepRad &&
      el >= w.elStartRad && el < w.elStartRad+w.rows*w.elStepRad)).toHaveLength(1)
  }
})

it('samples both catwalk mid-heights across the two side faces from a low end station', async () => {
  const { controlWindows } = await import('./control')
  const site = stations[4]
  const windows = controlWindows(site,fiducials)
  for (const height of [3,9]) for (const sign of [-1,1]) {
    const az = Math.atan2(sign*35.8,39.6)
    const el = Math.atan2(height-1.2,Math.hypot(35.8,39.6))
    expect(windows.filter(w => az >= w.azStartRad && az < w.azStartRad+w.cols*w.azStepRad &&
      el >= w.elStartRad && el < w.elStartRad+w.rows*w.elStepRad)).toHaveLength(1)
  }
})

it('spreads a bounded precision decode across sectors and accounts for the omitted grid cells', async () => {
  const hybrid = await import('./hybrid')
  expect(hybrid.selectReadout).toBeTypeOf('function')
  const views = [0,1024].map(col => focusRaster(1,2,{col,row:1800,cols:16,rows:256}))
  const selected = hybrid.selectReadout(views,2048)
  expect(selected.eligible).toBe(8192)
  expect(selected.decoded).toBe(2048)
  expect(selected.omitted).toBe(6144)
  for (const w of views) {
    const chosen = selected.windows.filter(s => s.azStartRad >= w.azStartRad && s.azStartRad < w.azStartRad+w.cols*w.azStepRad)
    expect(chosen.reduce((n,s) => n+s.cols*s.rows,0)).toBe(1024)
  }
  expect(hybrid.selectReadout(views,8192).windows).toEqual(views)
})

it('rejects direct unsanitized labels, oversized arrays and early closure', async () => {
  const { createHybridPlanner } = await import('./hybrid')
  const planner = createHybridPlanner({ mapStl,rig:{ stations:[stations[0]],fiducials },seed:1 })
  try {
    expect(planner.nextSweep()?.stage).toBe('background')
    const raw = { sensorId:0, estimatedPose:nominal, xyzLocal:new Float32Array(3),objectBounds:[1,2,3] }
    expect(() => planner.pushTile(raw)).toThrow()
    expect(() => planner.pushTile({sensorId:0,estimatedPose:nominal,xyzLocal:new Float32Array(4).subarray(1)})).toThrow()
    expect(() => planner.finish()).toThrow()
  } finally { planner.dispose?.() }
})

it('changes withheld coordinates without changing accepted poses, decisions or measured output', async () => {
  const { createHybridPlanner } = await import('./hybrid')
  const { BoxGeometry } = await import('three')
  const seed = 257103, ref = makeSurveyReference()
  const survey = commissionSurvey(mapStl,ref,seed)
  const changed = structuredClone(survey.checks)
  for (const check of changed) check.position[2] += 30
  const planners = [survey.checks,changed].map(checks => {
    const rig = makePlannerRig('C','newer',[...survey.controls,...checks])
    rig.stations = [rig.stations[2]]
    return createHybridPlanner({mapStl,rig,seed:174})
  })
  const p = new BoxGeometry(1.5,1.5,2).translate(9,-6,1).toNonIndexed().getAttribute('position')
  const objectStl = new ArrayBuffer(84+50*p.count/3)
  const view = new DataView(objectStl)
  view.setUint32(80,p.count/3,true)
  for (let i=0; i<p.array.length; i++)
    view.setFloat32(96+Math.floor(i/9)*50+(i%9)*4,p.array[i],true)
  const base = { seed,mapStl,rig:makeRig('C','newer'),targets:[...ref.controls,...ref.checks] }
  const scenes = {
    commissioning:createFocusScene({ ...base,phase:'commissioning' }),
    occupied:createFocusScene({ ...base,phase:'occupied',objectStl }),
  }
  try {
    while (true) {
      const [a,b] = planners.map(p => p.nextSweep())
      expect(a).toEqual(b)
      if (!a) break
      const head = scenes[a.phase].head(a.request.sensorId)
      for (const raw of head.captureWindows(a.windows)) {
        const [first,second] = planners.map(p => p.pushTile(access.measuredFocus(raw,a.request,stations[2])))
        expect(first.accepted).toBe(second.accepted)
        expect(first.registration).toEqual(second.registration)
      }
      expect(planners[0].endSweep()).toEqual(planners[1].endSweep())
    }
    const [a,b] = planners.map(p => p.finish())
    expect(a.pointCount).toBeGreaterThan(0)
    expect(Buffer.compare(a.ply,b.ply)).toBe(0)
  } finally {
    for (const scene of Object.values(scenes)) scene.dispose()
    for (const p of planners) p.dispose?.()
  }
},30000)

it('keeps the Planner adapter phase explicit and sends the same bounded calibration windows', async () => {
  const { createHybridPlanner } = await import('./hybrid')
  const planner = createHybridPlanner({mapStl,rig:{stations:[stations[0]],fiducials},seed:3})
  const packet = {sensorId:0,estimatedPose:nominal,xyzLocal:new Float32Array(0)}
  try {
    const coarse = planner.next()
    expect(coarse?.phase).toBe('commissioning')
    expect(coarse?.stage).toBe('discovery')
    planner.observe(packet)
    const control = planner.next()
    expect(control?.phase).toBe('commissioning')
    expect(control!.windows.length).toBeGreaterThan(1)
    expect(control!.windows.reduce((n,w) => n+w.rows*w.cols,0)).toBeLessThan(1000000)
    planner.observe(packet)
    expect(planner.next()).toBeNull()
    expect(planner.finish().pointCount).toBe(0)
  } finally { planner.dispose?.() }
})

import { Vector3 } from 'three'
import { focusRaster, type DiscoveryDivisor } from '../../config/focus-s70'
import type { Observation, Planner, PlannerInput, ScanRequest, Station, Update } from '../shared/contracts'
import type { RoverPlanner } from '../shared/rover'
import { Background, DockedHardware, MeasuredBackground } from './background'
import { HybridCloud } from './cloud'
import { calibrate, controlWindows, registration, TargetReadings } from './control'
import { project, type Alignment } from './registration'
import { roofPatch } from './rover-evidence'

type Stage = 'background' | 'control' | 'discovery' | 'precision'

export interface Sweep {
  stage: Stage
  phase: 'commissioning' | 'occupied'
  request: ScanRequest
  windows: ScanRequest[]
  readout?: Readout
}

interface Readout {
  eligible: number
  decoded: number
  omitted: number
  budget: number
  reason: string | null
}

/** Fixed per-station processing budget. Preserve every sector by selecting
 * evenly spaced native columns throughout each run before the first ray.
 * Budget omissions are unmeasured cells, never dropped successful returns. */
export function selectReadout(requests: ScanRequest[], budget = 12*1024*1024) {
  const eligible = requests.reduce((n,w) => n+w.cols*w.rows,0)
  if (eligible <= budget)
    return { windows:requests, eligible, decoded:eligible, omitted:0, budget, reason:null }
  const windows: ScanRequest[] = []
  let decoded = 0
  for (const w of requests) {
    const full = focusRaster(w.sensorId,2)
    const start = Math.round((w.azStartRad-full.azStartRad)/full.azStepRad)
    const bottom = Math.round((w.elStartRad-full.elStartRad)/full.elStepRad)
    const cols = Math.max(1,Math.floor(w.cols*budget/eligible))
    const rows = Math.min(w.rows,Math.floor(w.rows*w.cols*budget/(eligible*cols)))
    if (rows === 0) throw new Error('Insufficient budget for the measured sectors')
    for (let i=0; i<cols; i++) {
      const col = start + Math.floor((i+0.5)*w.cols/cols)
      const row = bottom + Math.floor((w.rows-rows)/2)
      windows.push(focusRaster(w.sensorId,2,{col,row,cols:1,rows}))
      decoded += rows
    }
  }
  return { windows, eligible, decoded, omitted:eligible-decoded, budget, reason:'station readout budget' }
}

export interface TileUpdate extends Update {
  tile: number
  firstVertex: number
  /** Ordinals in the compact successful-return packet, never ray IDs. */
  offsets: Uint16Array
}

type ControlFit = ReturnType<typeof calibrate>
export interface SweepReport {
  peerExport?:import('../shared/rover').PeerExport
  stage: Stage
  sensorId: number
  grid: number
  decoded: number
  returned: number
  tiles: number
  background: number
  quality: number
  duplicate: number
  technicallyOmitted: number
  retained: number
  fit?: Omit<ControlFit,'frame'> & { beforeM?: number; afterM?: number }
  candidates?: number
  seeds?: number
  firstRowSeeds?: number
  registration?: ReturnType<typeof registration>
}

export interface HybridPlanner extends Planner {
  next(): (ScanRequest & Pick<Sweep,'phase'|'windows'>) | null
  resources(): {map:Background; cloud:HybridCloud}
  queuedStage(): readonly Sweep[]
  nextSweep(): Sweep | null
  pushTile(packet: Observation): TileUpdate
  endSweep(): SweepReport
  close(): ReturnType<HybridCloud['close']>
}

interface View {
  station: Station
  background: MeasuredBackground
  samples: number[]
  frame?: Alignment
}

type RoofObserver = Pick<RoverPlanner,'roofRay'> & {confirmRoofPatch?(key:number):void}

/** Use nextSweep / pushTile / endSweep for C2 delivery. The single-request
 * Planner adapter carries the same phase and frozen window list. Its base
 * ScanRequest describes the parent grid for measurement validation only.
 * Never pass a simulator, callbacks, private capture indices or check sites. */
export function createHybridPlanner({ mapStl, rig }: PlannerInput, rover?:RoofObserver,
  discoveryOnly=false, discoveryDivisor:DiscoveryDivisor=32): HybridPlanner {
  function schedule(view: View, stage: Stage, windows?: ScanRequest[]): Sweep {
    const divisor = stage === 'control' || stage === 'precision' ? 2 : discoveryDivisor
    const request = focusRaster(view.station.id,divisor)
    const phase = stage === 'control' || stage === 'background' ? 'commissioning' : 'occupied'
    return { stage,phase,request,windows: windows ?? [request] }
  }

  const map = new Background(mapStl), cloud = new HybridCloud()
  const docks=rover ? new DockedHardware() : undefined
  const views = new Map<number,View>()
  const queue: Sweep[] = []
  const measuredOrigin = new Vector3(), measuredPoint = new Vector3()
  for (const station of rig.stations) {
    const background = new MeasuredBackground(station,rig.stations,map,docks,discoveryDivisor)
    const view = { station,background,samples: [] }
    views.set(station.id,view)
    queue.push(schedule(view,'background'))
  }
  for (const view of views.values()) queue.push(schedule(view,'control',controlWindows(view.station,rig.fiducials)))
  let pending: { view: View; report: SweepReport; readings?: TargetReadings; patchByCell?: Int32Array } | undefined
  let closed = false
  const ready = () => {
    if (closed || pending) throw new Error('Closed planner or outstanding sweep')
  }

  function nextSweep() {
    ready()
    const sweep = queue.shift()
    if (!sweep) return null
    const { request,stage } = sweep
    const sensorId = request.sensorId, view = views.get(sensorId)!
    const report: SweepReport = {
      stage, sensorId, grid: request.cols*request.rows,
      decoded: sweep.windows.reduce((n,r) => n+r.cols*r.rows,0),
      tiles: 0, returned: 0, background: 0, quality: 0, duplicate: 0, technicallyOmitted: 0, retained: 0,
    }
    // Keep only this head's measured angular cell -> half-metre patch.
    // The last valid observation owns the cell, just like its stored depth.
    const patchByCell = stage==='discovery' && discoveryOnly && rover?.confirmRoofPatch
      ? new Int32Array(report.grid) : undefined
    pending = { view,report,patchByCell,readings: stage === 'control' ? new TargetReadings(view.station.pose,rig.fiducials) : undefined }
    return sweep
  }

  function pushTile(packet: Observation): TileUpdate {
    if (!pending || closed) throw new Error('No active sweep')
    const { view,report,readings } = pending
    const { station,frame,background,samples } = view
    const { xyzLocal: xyz, estimatedPose: pose } = packet
    const count = xyz.length/3
    if (Reflect.ownKeys(packet).length !== 3 || Reflect.ownKeys(pose).length !== 2 ||
        !Array.isArray(pose.position) || !Array.isArray(pose.quaternion) ||
        Reflect.ownKeys(pose.position).length !== 4 || Reflect.ownKeys(pose.quaternion).length !== 5 ||
        packet.sensorId !== station.id || !(xyz instanceof Float32Array) || xyz.buffer.byteLength !== xyz.byteLength ||
        !Number.isInteger(count) || count > 65536 || report.returned+count > report.decoded ||
        pose.position.length !== 3 || pose.quaternion.length !== 4 ||
        pose.position.some((v,i) => v !== station.pose.position[i]) ||
        pose.quaternion.some((v,i) => v !== station.pose.quaternion[i])) throw new Error('Invalid fixed scan packet')
    const firstVertex = cloud.size, tile = report.tiles++
    const offsets = new Uint16Array(report.stage === 'precision' ? count : 0)
    const local = new Vector3(), world = new Vector3()
    let accepted = 0
    if (readings) {
      readings.collect(xyz)
      report.quality += count
    } else for (let i=0; i<count; i++) {
      local.fromArray(xyz,i*3)
      const d = local.length()
      if (!(d >= station.sensor.minRangeM && d <= station.sensor.maxRangeM)) {
        report.quality++
        continue
      }
      if (report.stage === 'background') {
        background.baseline(local,d)
        if ((report.returned+i)%61 === 0) samples.push(local.x,local.y,local.z)
        report.background++
        continue
      }
      if (!frame) throw new Error('Unregistered station')
      project(world.copy(local),d,frame)
      if (report.stage === 'discovery') {
        const cell=background.change(local,d,world)
        if(cell!==undefined && pending.patchByCell) pending.patchByCell[cell]=roofPatch(world)
        // Only a measured change after the empty-room and mount tests can
        // vote for the coarse footprint. Preserve all negative evidence.
        rover?.roofRay(measuredOrigin.copy(frame.origin),measuredPoint.copy(world),
          discoveryOnly && cell!==undefined)
        report.quality++ // coarse measurements never enter PLY
      } else if (background.accepts(local,d,world)) {
        cloud.add(world.x,world.y,world.z,station.id)
        if (!discoveryOnly && accepted%32===0) rover?.roofRay(measuredOrigin.copy(frame.origin),measuredPoint.copy(world),true)
        offsets[accepted++] = i
      } else report.background++
    }
    report.retained += accepted
    report.returned += count
    return { tile, firstVertex, accepted, offsets: offsets.slice(0,accepted),
      registration: frame && registration(frame) }
  }

  function endSweep() {
    if (!pending || closed || !pending.report.tiles) throw new Error('No delivered sweep')
    const { view,report,readings } = pending
    if (readings) {
      const fit = calibrate(view.station,readings,new Float32Array(view.samples),map)
      view.samples.length = 0
      if (fit.accepted) {
        const { frame,...summary } = fit
        view.frame = frame
        report.fit = summary
        queue.push(schedule(view,'discovery'))
      } else report.fit = fit
    }
    if (report.stage === 'discovery') {
      const {patchByCell}=pending
      const windows = view.background.windows(patchByCell
        ? cell=>rover?.confirmRoofPatch?.(patchByCell[cell]) : undefined)
      report.candidates = view.background.candidates
      report.seeds = view.background.seeds
      if (discoveryDivisor===16) report.firstRowSeeds = view.background.firstRowSeeds
      if (windows.length) {
        const { windows: selected,...readout } = selectReadout(windows)
        queue.push({ ...schedule(view,'precision',selected),readout })
      }
    }
    if (view.frame) report.registration = registration(view.frame)
    pending = undefined
    return report
  }

  function seal() {
    ready()
    if (queue.length) throw new Error('Unfinished acquisition')
    closed = true
    views.clear()
    docks?.dispose()
    map.dispose()
  }
  return {
    resources() {
      ready()
      if (queue.length && (!discoveryOnly || queue.some(s=>s.stage!=='precision')))
        throw new Error('Roof acquisition incomplete')
      return {map,cloud}
    },
    // Snapshot membership before any file arrives. Delivery still uses
    // nextSweep/endSweep in original order with one outstanding report.
    queuedStage() {
      ready()
      return queue.filter(s=>s.stage===queue[0].stage)
    },
    nextSweep, pushTile, endSweep,
    next() {
      const sweep = nextSweep()
      return sweep && { ...sweep.request,phase:sweep.phase,windows:sweep.windows }
    },
    observe(packet) {
      let accepted = 0
      for (let i=0; i<packet.xyzLocal.length || i===0; i+=65536*3) {
        const part = pushTile({ ...packet,xyzLocal: packet.xyzLocal.slice(i,i+65536*3) })
        accepted += part.accepted
      }
      return { accepted, registration: endSweep().registration }
    },
    finish() { seal(); return cloud.finish() },
    close() { seal(); return cloud.close() },
    dispose() { if (!closed) {map.dispose(); docks?.dispose()} views.clear(); closed = true },
  }
}

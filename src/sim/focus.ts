import { DoubleSide, Ray } from 'three'
import type { MeshBVH } from 'three-mesh-bvh'
import { discoveryScanS, focusRaster, focusS70, isDiscoveryDivisor,
  type DiscoveryDivisor, type Divisor } from '../../config/focus-s70'
import type { Collision, Fiducial, MotionSample, Observation, Rig, ScanRequest, Station } from '../shared/contracts'
import { rangerOptic } from '../../config/ranger'
import { parkedLimit, type BasePose, type ParkedMode, type RoverId, type RoverRecord } from '../shared/rover'
import { ROOF_IDS, type Profile } from '../shared/hybrid'
import { loadSurface, prepareRig } from './scene'
import { createTraffic, nativeSamplePhase } from './traffic'
import { seatFocus } from './focus-seat'
import { gaussian, type Installation } from './survey'

export function scanSeconds(profile: Profile, divisor: Divisor): number {
  const sensor = focusS70(profile)
  const seconds = isDiscoveryDivisor(divisor) ? discoveryScanS[divisor][profile] : sensor.netScanS[divisor]
  if (!Number.isFinite(seconds)) throw new Error('Unsupported Focus resolution')
  return seconds
}

/** Private orchestration only. Pass physical sites (including checks), never
 * planner estimates. Reuse the installation seed across both phases. */
export interface FocusInput {
  mapStl: ArrayBuffer
  objectStl?: ArrayBuffer
  rig: Rig
  targets: Fiducial[]
  seed: number
  phase: 'commissioning' | 'occupied'
  /** One native grid for the empty background and occupied discovery. Defaults to 1/32. */
  discoveryDivisor?: DiscoveryDivisor
  /** When present the fixed rig contains only roof stations. */
  bases?:Record<RoverId,BasePose>
  steering?:Record<RoverId,number>
  objectReflectance?: 0.02 | 0.1 | 0.9
  warmupS?: number // caller-supplied cold allowance. Omit for an already ready head.
  tileRays?: number
  /** Independent pre-dispatch copy. Only the returned Observation goes to a planner. */
  onTile?: (tile: { captureId: string; rayIds: Uint32Array; xyzLocal: Float32Array }) => void
}

export interface FocusCapture {
  captureId: string
  phase: FocusInput['phase']
  profile: Profile
  divisor: Divisor
  quality: 1 | 4
  startS: number
  warmupS: number
  setupS: number
  netS: number
  endS: number
  motion: MotionSample[]
  collisions: Collision[]
  shots: number
  returns: number
  complete: boolean
}

function windowFor(request: ScanRequest, sensorId: number, discoveryDivisor: DiscoveryDivisor) {
  if (sensorId !== request.sensorId || request.targetPose !== undefined)
    throw new Error('Invalid fixed scanner command')
  const { cols, rows, azStepRad, elStepRad, azStartRad, elStartRad } = request
  const divisor = Math.round(azStepRad * 40960 / (2*Math.PI)) as Divisor
  const full = focusRaster(sensorId, divisor)
  if (request.stage !== full.stage || (full.stage === 'discovery' && divisor !== discoveryDivisor))
    throw new Error('Focus command does not match the configured discovery or precision grid')
  const col = Math.round((azStartRad - full.azStartRad) / full.azStepRad)
  const row = Math.round((elStartRad - full.elStartRad) / full.elStepRad)
  const crop = focusRaster(sensorId,divisor,{ col, row, cols, rows })
  if (!(Math.abs(azStepRad - crop.azStepRad) < 1e-14 && Math.abs(elStepRad - crop.elStepRad) < 1e-14 &&
      Math.abs(azStartRad - crop.azStartRad) < 1e-12 && Math.abs(elStartRad - crop.elStartRad) < 1e-12))
    throw new Error('Focus requires the native angular grid')
  return { divisor, full, col, row, cols, rows }
}

// Avalanche adjacent raster IDs before using the existing xorshift/normal stream.
function mix(x: number) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return x ^ (x >>> 16)
}

// Exact sphere intersections, including partial occlusions. Seats are in the
// hardware BVH. No centre coordinates or membership travel with a return.
function sphereRange(ray: Ray, sites: Fiducial[], nearest: number) {
  const { origin, direction } = ray
  for (const site of sites) {
    const x = site.position[0]-origin.x, y = site.position[1]-origin.y, z = site.position[2]-origin.z
    const t = x*direction.x + y*direction.y + z*direction.z
    const r = site.diameterM/2
    if (t < -r || t > nearest + r) continue
    const h2 = r*r - (x*x + y*y + z*z - t*t)
    if (h2 >= 0) nearest = Math.min(nearest, Math.max(0, t - Math.sqrt(h2)))
  }
  return nearest
}

type Sensor = ReturnType<typeof focusS70>
type Scene = { map: MeshBVH; object?: MeshBVH; rig: ReturnType<typeof prepareRig>; traffic?: ReturnType<typeof createTraffic> }

function sampler(unit: Installation, s: Sensor, scene: Scene, hardware: MeshBVH, input: FocusInput, traffic?: Scene['traffic']) {
  const { origin, rotation } = unit
  const bias = unit.bias * s.systematicRangeM
  const wallLimit = s.maxRangeM
  const objectLimit = input.objectReflectance === 0.02 ? s.maxRangeAt2PercentM : wallLimit
  // Full Gaussian 1/e widths span 2√2 sigmas. Independent transverse
  // offsets at exit and angular spread give sqrt(D² + (distance*divergence)²).
  const exitSigma = s.beamDiameterM / Math.sqrt(8), spread = s.beamDivergenceRad / Math.sqrt(8)
  const ray = new Ray()
  return (az: number, el: number, seed: number, out: Float32Array, k: number, timeS: number) => {
    const random = gaussian(seed)
    const ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el)
    const u = random()*exitSigma, v = random()*exitSigma
    const du = random()*spread, dv = random()*spread
    ray.origin.set(-sa*u-ca*se*v, ca*u-sa*se*v, ce*v).applyQuaternion(rotation).add(origin)
    ray.direction.set(ca*(ce-se*dv)-sa*du, sa*(ce-se*dv)+ca*du, se+ce*dv)
      .normalize().applyQuaternion(rotation)
    // Intersect everything before applying the near and material gates.
    // A dark surface at 51 m still hides a bright wall behind it.
    const front = scene.object?.raycastFirst(ray,DoubleSide,0,wallLimit)?.distance ?? Infinity
    let d = scene.map.raycastFirst(ray,DoubleSide,0,Math.min(front,wallLimit))?.distance ?? front
    d = hardware.raycastFirst(ray,DoubleSide,0,Math.min(d,wallLimit))?.distance ?? d
    d = sphereRange(ray,input.targets,d)
    if (traffic?.blocked(unit.station.id,ray,Math.min(d,wallLimit),timeS)) return false
    const limit = d === front ? objectLimit : wallLimit
    if (d < s.minRangeM || d > limit) return false
    // Assumed fast-mode scatter also retained for 4×. No unverified quality gain.
    const range = d + bias + random()*s.rangeSigmaM
    if (range < s.minRangeM || range > limit) return false
    const a = az + random()*s.angleSigmaRad, e = el + random()*s.angleSigmaRad
    const horizontal = range * Math.cos(e)
    out[k] = horizontal * Math.cos(a)
    out[k+1] = horizontal * Math.sin(a)
    out[k+2] = range * Math.sin(e)
    return true
  }
}

type Window = ReturnType<typeof windowFor>

/** One clockwise half-turn. Each mirror sweep runs low to high in front
 * and high to low behind. Merge the predeclared row intervals of only
 * the current column. No full-grid buffer or scene-dependent selection. */
function *spans(windows: Window[], flipped: boolean) {
  const half = windows[0].full.cols/2
  const ranges: { lo: number; hi: number }[] = []
  for (let step = 0; step < half; step++) {
    const forward = (flipped ? 2*half - step : half - step) % (2*half)
    for (const col of [forward, (forward + half) % (2*half)]) {
      ranges.length = 0
      for (const w of windows) {
        if (col < w.col || col >= w.col+w.cols) continue
        const tail = ranges.at(-1)
        if (tail && tail.hi >= w.row) tail.hi = Math.max(tail.hi, w.row+w.rows)
        else ranges.push({ lo: w.row, hi: w.row+w.rows })
      }
      const reverse = col !== forward
      if (reverse) ranges.reverse()
      for (const { lo, hi } of ranges) yield { col, reverse, lo, hi }
    }
  }
}

function createHead(unit: Installation, scene: Scene, input: FocusInput & { tileRays: number; discoveryDivisor: DiscoveryDivisor },
  checkLive: () => void, initialSequence=0) {
  const { station } = unit, sensorId = station.id
  const { profile } = station.sensor as Sensor
  const s = focusS70(profile)
  if (station.sensor.model !== s.model) throw new Error('Expected Focus S70 station')
  const stream = mix(input.seed ^ Math.imul(sensorId + 1,0x9e3779b9) ^
    (input.phase === 'commissioning' ? 0x62174c39 : 0xbb38936d))
  let hardware: MeshBVH | undefined
  let fixedHardware: MeshBVH | undefined
  let last: FocusCapture | undefined
  let sequence = initialSequence, active = false

  /** Snapshot all readout rectangles before a lazy sweep can begin.
   * Only retained rays are computed. Motion and net time are always full. */
  function captureWindows(requests: readonly ScanRequest[]): Iterable<Observation> {
    checkLive()
    if (!requests.length) throw new Error('A sweep requires at least one readout window')
    const windows = requests.map(request => windowFor(request,sensorId,input.discoveryDivisor))
    if (windows.some(w => w.divisor !== windows[0].divisor))
      throw new Error('All readout windows must use one resolution')
    return sweep(windows.sort((a,b) => a.row-b.row))
  }

  function captureTiles(request: ScanRequest): Iterable<Observation> {
    return captureWindows([request])
  }

  function *sweep(windows: Window[]): Iterable<Observation> {
    checkLive()
    if (active) throw new Error('Head is already scanning')
    const { divisor, full } = windows[0]
    // Discovery keeps the docked bodies. Only the concurrent precision
    // pass replaces them with time-dependent intersections.
    const pass = sequence
    const traffic = pass === 1 && full.stage === 'precision' ? scene.traffic : undefined
    const staticTree = traffic ? (fixedHardware ??= scene.rig.occluders(sensorId))
      : (hardware ??= scene.rig.occluders(sensorId,input.bases,input.seed,input.steering))
    const sample = sampler(unit,s,scene,staticTree,input,traffic)
    const startS = last?.endS ?? 0, warmupS = last ? 0 : input.warmupS ?? 0
    const setupS = s.setupS, netS = scanSeconds(profile,divisor)
    const scanStart = startS + warmupS + setupS, endS = scanStart + netS
    const pose = structuredClone(unit.estimated)
    const motion = [
      { timeS: startS, pose, joints: { head: unit.head } },
      { timeS: scanStart, pose, joints: { head: unit.head } },
      { timeS: endS, pose, joints: { head: unit.head - Math.PI } },
    ]
    const collisions = scene.rig.during(sensorId,motion)
    unit.head -= Math.PI
    const captureId = [input.phase, sensorId, sequence, divisor].join('/')
    const flipped = sequence % 2 === 1
    const seed = mix(stream ^ sequence++)
    const capture: FocusCapture = {
      captureId, phase: input.phase, profile, divisor, quality: full.stage === 'discovery' ? 4 : 1,
      startS, warmupS, setupS, netS, endS, motion, collisions, shots: 0, returns: 0, complete: false,
    }
    last = capture
    active = true
    try {
      const capacity = Math.min(input.tileRays,windows.reduce((n,w) => n+w.cols*w.rows,0))
      const xyz = new Float32Array(capacity*3), ids = new Uint32Array(capacity)
      let n = 0
      function packet(): Observation {
        capture.returns += n
        input.onTile?.({ captureId, rayIds: ids.slice(0,n), xyzLocal: xyz.slice(0,3*n) })
        const xyzLocal = xyz.slice(0,3*n)
        n = 0
        return { sensorId, xyzLocal, estimatedPose: structuredClone(unit.estimated) }
      }
      for (const { col, reverse, lo, hi } of spans(windows,flipped)) {
        const az = full.azStartRad + col * full.azStepRad
        for (let j=0; j<hi-lo; j++) {
          const i = reverse ? hi-1-j : lo+j
          const id = col*full.rows + i
          const timeS = traffic ? traffic.precisionAcquisitionStartS + nativeSamplePhase(full,pass,col,i)*netS : 0
          if (sample(az,full.elStartRad + i*full.elStepRad,mix(seed ^ id),xyz,n*3,timeS)) ids[n++] = id
          capture.shots++
          if (capture.shots % capacity === 0) {
            yield packet()
            checkLive()
          }
        }
      }
      if (capture.shots % capacity) yield packet()
      checkLive()
      capture.complete = true
    } finally {
      active = false
    }
  }

  return {
    captureTiles, captureWindows,
    get lastCapture() { return last && structuredClone(last) },
    dispose() { hardware?.geometry.dispose(); fixedHardware?.geometry.dispose() },
  }
}

export function createFocusScene(options: FocusInput) {
  if (options.phase !== 'commissioning' && options.phase !== 'occupied')
    throw new Error('Unknown Focus acquisition phase')
  if (!Number.isSafeInteger(options.seed)) throw new Error('Invalid Focus seed')
  if (options.objectReflectance !== undefined && ![0.02,0.1,0.9].includes(options.objectReflectance))
    throw new Error('Unsupported Focus material')
  const ids = options.rig.stations.map(s => s.id)
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate Focus station ID')
  if (options.phase === 'commissioning' && options.objectStl) throw new Error('Commission the empty room')
  const { tileRays = 16384, warmupS = 0, discoveryDivisor = 32 } = options
  if (!isDiscoveryDivisor(discoveryDivisor)) throw new Error('Invalid Focus discovery resolution')
  if (!Number.isInteger(tileRays) || tileRays < 1 || tileRays > 65536 ||
      !Number.isFinite(warmupS) || warmupS < 0) throw new Error('Invalid tile size or warm-up allowance')
  const input = { ...options, tileRays, discoveryDivisor, targets: structuredClone(options.targets) }
  const map = loadSurface(input.mapStl).bvh
  const object = input.objectStl && loadSurface(input.objectStl).bvh
  const units = structuredClone(input.rig.stations).map(station => seatFocus(station,input.seed))
  const rig = prepareRig(units,map,object,input.targets)
  let disposed = false
  function checkLive() { if (disposed) throw new Error('Focus scene disposed') }
  const scene: Scene = { map,object,rig }
  const heads = new Map(units.map(unit => [unit.station.id, createHead(unit,scene,input,checkLive)]))
  return {
    collisions: rig.collisions,
    /** Private replay of both physical tracks after occupied discovery.
     * Ground heads below have their own stationary scene and packet path. */
    setTraffic(records: readonly RoverRecord[], precisionAcquisitionStartS: number) {
      checkLive()
      if (!input.bases || input.phase !== 'occupied' || scene.traffic || !heads.size ||
          ids.some(id => {
            const capture = heads.get(id)!.lastCapture
            return !ROOF_IDS.some(roof => roof === id) || !capture?.complete ||
              capture.captureId !== 'occupied/'+id+'/0/'+discoveryDivisor
          })) throw new Error('Traffic requires completed occupied roof discovery')
      scene.traffic = createTraffic(records,precisionAcquisitionStartS,input.seed)
    },
    trafficReport() { return scene.traffic?.report() },
    /** The mobile installation is physically seated on the actual stationary
     * base. Its odometry estimate is the only pose exposed with the packet. */
    parked(station:Station,bases:Record<RoverId,BasePose>,sequence:number,steering?:Record<RoverId,number>,
      mode:ParkedMode='traverse') {
      checkLive()
      const id=station.id
      if (!input.bases || input.phase!=='occupied' || (id!==6 && id!==7) || heads.has(id) ||
          !Number.isInteger(sequence) || sequence<0 || sequence>=parkedLimit(mode))
        throw new Error('Invalid parked station')
      const unit=seatFocus({...station,pose:rangerOptic(bases[id])},input.seed)
      unit.estimated=structuredClone(station.pose)
      unit.head=-sequence*Math.PI
      return createHead(unit,{map,object,rig},{...input,bases,steering},checkLive,sequence)
    },
    head(sensorId: number) {
      checkLive()
      const head = heads.get(sensorId)
      if (!head) throw new Error('Unknown Focus station')
      return head
    },
    dispose() {
      disposed = true
      map.geometry.dispose()
      object?.geometry.dispose()
      scene.traffic?.dispose()
      for (const head of heads.values()) head.dispose()
      heads.clear()
    },
  }
}

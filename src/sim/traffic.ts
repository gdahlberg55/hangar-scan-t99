import { Box3, DoubleSide, Ray, Vector3 } from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { rangerParts, rangerWheels } from '../../assets/products/ranger'
import { rangerSpec as spec } from '../../config/ranger'
import type { RoverId, RoverRecord } from '../shared/rover'
import { baseMatrix, rangerSurface } from './ranger-contact'
import { sin, cos } from './survey-math'

/** Same full mirror period as the exposure audit. Cropping and packet
 * boundaries never compress time. The last 60 degrees have no returns. */
export function nativeSamplePhase(q: { cols: number; rows: number }, sequence: number, col: number, row: number) {
  const half = q.cols/2
  const u = ((sequence%2 ? 0 : half) - col + q.cols) % q.cols
  const index = u < half ? row : 2*q.rows - 1 - row
  return (u%half + (index+.5)/q.cols)/half
}

interface Frame {
  timeS: number
  x: number
  y: number
  steer: number
  curve: number
}

function motionTrack(records: readonly RoverRecord[], id: RoverId, startS: number) {
  const frames: Frame[] = []
  let heading: number | undefined, speed = 0
  for (const record of records) for (const m of record.motion) {
    if (m.id !== id) continue
    const { timeS, base: { xM: x, yM: y, yawRad }, steerRad: steer = 0 } = m
    heading ??= yawRad
    const prev = frames.at(-1)
    if (![x,y,yawRad,steer,timeS].every(Number.isFinite) || yawRad !== heading || Math.abs(steer) > Math.PI/2+1e-9 ||
        (prev && prev.timeS > timeS)) throw new Error('Invalid Ranger motion or changing crab heading')
    if (prev) {
      const dt = timeS-prev.timeS, distance = Math.hypot(x-prev.x,y-prev.y)
      if (!dt) {
        if (distance > 1e-9 || Math.abs(steer-prev.steer) > 1e-9)
          throw new Error('Conflicting Ranger positions at one instant')
        continue
      }
      // Crab records the exact ramp, braking and stop boundaries and at
      // most 100 ms between moving frames. Recover the signed acceleration
      // from the mean velocity on each interval, snapping to the existing
      // drive law. A constant-speed chord needs no correction. Boundaries
      // coincident with the 100 ms lattice may differ by a few ulps.
      if (dt > 1e-8 && !distance) speed = 0
      else if (dt > 1e-8) {
        const mean = distance/dt
        const accel = dt > .100001 ? 0 : [spec.accelerationMps2,-spec.brakingMps2].find(a =>
          Math.abs(mean-speed-a*dt/2) < 1e-8) ?? 0
        // Clamping only matters for roundoff at a zero-speed endpoint.
        prev.curve = Math.max(-1,Math.min(1,accel*dt/(2*mean)))
        speed = mean + accel*dt/2
      }
    }
    frames.push({ timeS, x, y, steer, curve: 0 })
  }
  if (heading === undefined || frames[0].timeS > startS) throw new Error('Missing initial Ranger motion')
  return { heading, frames }
}

function vehicle(id: RoverId, { heading, frames }: ReturnType<typeof motionTrack>, seed: number) {
  // Heading stays fixed during crab drives. Translate the ray instead of
  // rebuilding the seated scanner, payload and chassis for each sample.
  const base = { xM: 0, yM: 0, yawRad: heading }
  const body = rangerSurface(id,base,0,seed,undefined,true)
  const inverse = baseMatrix(base).invert()
  const parts = rangerParts()
  const tyres = rangerWheels.map(({ name,x,y }) => {
    const { geometry } = parts.find(p => p.label === name)!
    return { x, y, tree: new MeshBVH(geometry.translate(-x,-y,0)) }
  })
  const r = spec.radiusM
  const bounds = new Box3(new Vector3(-r,-r,-1e-5),new Vector3(r,r,spec.heightM))
    .union(body.geometry.boundingBox!)
  const ray = new Ray(), wheel = new Ray()
  let cursor = 0

  function blocks(world: Ray, far: number, timeS: number) {
    if (world.origin.z > bounds.max.z && world.origin.z + far*world.direction.z > bounds.max.z) return false
    // Native samples are chronological within a sweep. A concurrent head
    // may restart earlier. Beyond the last record hold the actual stop.
    if (timeS < frames[cursor].timeS) cursor = 0
    while (cursor+1 < frames.length && frames[cursor+1].timeS <= timeS) cursor++
    const a = frames[cursor], b = frames[cursor+1] ?? a
    const u = b === a ? 0 : (timeS-a.timeS)/(b.timeS-a.timeS)
    const f = u + a.curve*u*(u-1)
    ray.copy(world)
    ray.origin.x -= a.x + (b.x-a.x)*f
    ray.origin.y -= a.y + (b.y-a.y)*f
    if (!ray.intersectsBox(bounds)) return false
    if (body.raycastFirst(ray,DoubleSide,0,far)) return true
    // Steering is linear between its logged endpoints, about each
    // module's own pivot. Match the circumscribed contact-model treads.
    ray.applyMatrix4(inverse)
    const steer = a.steer + (b.steer-a.steer)*u
    const c = cos(steer), s = sin(steer), d = ray.direction
    wheel.direction.set(c*d.x+s*d.y,c*d.y-s*d.x,d.z)
    for (const tyre of tyres) {
      const x = ray.origin.x-tyre.x, y = ray.origin.y-tyre.y
      wheel.origin.set(c*x+s*y,c*y-s*x,ray.origin.z)
      if (tyre.tree.raycastFirst(wheel,DoubleSide,0,far)) return true
    }
    return false
  }
  function dispose() {
    body.geometry.dispose()
    for (const tyre of tyres) tyre.tree.geometry.dispose()
  }
  return { blocks, dispose }
}

/** Simulator-private. Intercepted rays produce no observation or label. */
export function createTraffic(records: readonly RoverRecord[], precisionAcquisitionStartS: number, seed: number) {
  if (!Number.isFinite(precisionAcquisitionStartS) || precisionAcquisitionStartS < 0)
    throw new Error('Invalid precision acquisition time')
  const a = motionTrack(records,6,precisionAcquisitionStartS)
  const b = motionTrack(records,7,precisionAcquisitionStartS)
  const left = vehicle(6,a,seed), right = vehicle(7,b,seed)
  const bySensor: Record<number,{ shots: number; blocked: number }> = {}
  const stats = { precisionAcquisitionStartS, method: 'Native sample centres, recorded crab motion, seeded Ranger and steered tyre BVHs, first-hit dropout',
    shots: 0, blocked: 0, bySensor }
  function blocked(id: number, ray: Ray, far: number, timeS: number) {
    const row = bySensor[id] ??= { shots: 0, blocked: 0 }
    stats.shots++
    row.shots++
    if (!left.blocks(ray,far,timeS) && !right.blocks(ray,far,timeS)) return false
    stats.blocked++
    row.blocked++
    return true
  }
  return { precisionAcquisitionStartS, blocked, report: () => structuredClone(stats),
    dispose() { left.dispose(); right.dispose() } }
}

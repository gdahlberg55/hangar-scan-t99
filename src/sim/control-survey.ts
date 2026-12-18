import { DoubleSide, Quaternion, Ray, Vector3 } from 'three'
import { surveyInstrument } from '../../config/hybrid'
import type { Fiducial, Vec3 } from '../shared/contracts'
import type { SurveyReference } from '../shared/hybrid'
import { loadSurface, prepareRig } from './scene'
import { gaussian } from './survey'
import { asin, atan2, cos, log, sin } from './survey-math'

const seats: Vec3[] = [[-12,-12,1.5], [-12,12,1.5], [12,12,1.5], [12,-12,1.5]]
const up = new Vector3(0,0,1)
const assumptions = {
  datum: 'Temporary GPH1P centres tied to marked slab and identified building faces, west end identified by parked crane. Assume map ties already established. No measured physical monument accuracy.',
  centre: 'Leica zero convention. Zero mean Omni prism to optical centre offset, unverified. One shared eccentricity per target over all sites and faces.',
  setupSigmaM: 0.002, headingSigmaRad: 0.0005, tieSigmaM: 0.0005, centreSigmaM: 0.0007,
  targetRangeSigmaM: 0.0005, axisSigmaRad: 0.000004, indexSigmaRad: 0.000008,
  rangeZeroSigmaM: 0.00025, faceReversalS: 2.9, combinedShotS: 4, setupS: 120,
  moveS: 90, relocateReferencePrismS: 60,
  clock: 'One instrument, faces I then II. 4 s combined pointing and measurement is optimistic. 2.4 s is typical prism EDM only. Moves, setups and temporary prism placement are estimates.',
}

interface Sight { id: string; faces: Vec3[] }
interface Tie extends Sight { mark: Vec3 }

function mean(points: Vector3[]) {
  return points.reduce((p,v) => p.add(v),new Vector3()).divideScalar(points.length)
}

function local(s: Sight) {
  return mean(s.faces.map(([a,e,r]) =>
    new Vector3(cos(a)*cos(e),sin(a)*cos(e),sin(e)).multiplyScalar(r)))
}

// Levelled resection. The first wall tie supplies the backsight, with the
// remaining map ties providing redundancy. No installed pose enters this solve.
function resect(ties: Tie[]) {
  if (ties.length < 4) throw new Error('Insufficient visible datum ties')
  const points = ties.map(local), marks = ties.map(t => new Vector3(...t.mark))
  const a = mean(points), b = mean(marks)
  let cross = 0, dot = 0
  for (const [i, point] of points.entries()) {
    const p = point.clone().sub(a), q = marks[i].clone().sub(b)
    cross += p.x*q.y - p.y*q.x
    dot += p.x*q.x + p.y*q.y
  }
  if (Math.hypot(cross,dot) < 100) throw new Error('Weak backsight geometry')
  const yaw = atan2(cross,dot)
  // Same axis-angle rotation, with the half-angle evaluated here so
  // Three's setFromAxisAngle does not reintroduce platform sin/cos.
  const s = sin(yaw/2)
  const rotation = new Quaternion(up.x*s,up.y*s,up.z*s,cos(yaw/2))
  const centre = b.sub(a.applyQuaternion(rotation))
  const world = (v: Vector3) => v.applyQuaternion(rotation).add(centre)
  const residualsM = points.map((p,i) => world(p).distanceTo(marks[i]))
  if (Math.max(...residualsM) > 0.005) throw new Error('Datum mismatch')
  return { world, estimate: { position: centre.toArray(), yaw, residualsM } }
}

/** Before installing the heads. Ray tests include the empty building, other
 * targets and stems. The survey instrument is removed before S70 scanning.
 * Only the returned controls may be used to construct the measured planner rig. */
export function commissionSurvey(mapStl: ArrayBuffer, reference: SurveyReference, seed: number) {
  if (!Number.isSafeInteger(seed)) throw new Error('Invalid survey seed')
  const targets = [...reference.controls,...reference.checks]
  const map = loadSurface(mapStl).bvh
  const seatsTree = prepareRig([],map,undefined,targets).occluders(-999)
  const cfg = assumptions, instrument = surveyInstrument
  const random = gaussian(seed ^ 0x3198fdd7, log)
  const noise = (sigma: number) => new Vector3(random(),random(),random()).multiplyScalar(sigma)
  const bias = random()*cfg.rangeZeroSigmaM
  // Separate the target and setup streams, so a missing check has no
  // numerical influence on any station's measurement of controls.
  const eccentricity = gaussian(seed ^ 0x618c531b, log)
  const prisms = targets.map(t => new Vector3(...t.position).addScaledVector(
    new Vector3(eccentricity(),eccentricity(),eccentricity()), cfg.centreSigmaM))
  const solutions = new Map(targets.map(t => [t.id, [] as Vector3[]]))
  const clock = { observationsS: 0, setupS: 0, backsightAndTiesS: 0, movesS: 0, retriesS: 0, totalS: 0 }

  try {
    const sites = seats.map((seat,index) => {
      const startS = clock.totalS
      const nominal = new Vector3(...seat)
      const origin = nominal.clone().add(noise(cfg.setupSigmaM))
      const heading = random()*cfg.headingSigmaRad
      const tilt = random()*cfg.axisSigmaRad, axis = random()*cfg.axisSigmaRad
      const collimation = random()*cfg.indexSigmaRad, vertical = random()*cfg.indexSigmaRad
      const direction = (p: Vector3) => p.clone().sub(origin).normalize()
      function visible(p: Vector3, self = -1) {
        const ray = new Ray(origin,direction(p))
        const far = origin.distanceTo(p)
        if (map.raycastFirst(ray,DoubleSide,0,far) || seatsTree.raycastFirst(ray,DoubleSide,0,far)) return false
        return !targets.some((t,j) => j !== self &&
          ray.distanceSqToPoint(new Vector3(...t.position)) < (t.diameterM/2)**2 &&
          origin.distanceTo(new Vector3(...t.position)) < far)
      }
      function observe(id: string, p: Vector3, target: boolean): Sight {
        // Each target has an independent stream. Missing checks cannot change
        // later control readings or the next station's setup.
        const stream = gaussian(seed ^ Math.imul(index+1,0xa320981b) ^
          Array.from(id).reduce((v,c) => Math.imul(v,31) + c.charCodeAt(0),0), log)
        const range = origin.distanceTo(p)
        const sigma = instrument.prismSigmaM + range * instrument.prismPpm * 1e-6
        const u = direction(p)
        const az = atan2(u.y,u.x) - heading
        const el = asin(u.z)
        // Face II reported after circle reduction to face I convention.
        return { id, faces: [1,-1].map((face): Vec3 => [
          az + axis + face*collimation + stream()*instrument.angleSigmaRad,
          el + tilt*cos(az) + face*vertical + stream()*instrument.angleSigmaRad,
          range + bias + stream()*sigma + (target ? stream()*cfg.targetRangeSigmaM : 0),
        ]) }
      }

      const datum: Tie[] = []
      const ties = [[-1,0,0],[1,0,0],[0,-1,0],[0,1,0],[-1,1,-1],[1,-1,-1]]
      for (const [j,d] of ties.entries()) {
        const u = new Vector3(...d).normalize()
        const face = map.raycastFirst(new Ray(nominal,u),DoubleSide)
        if (!face) continue
        const mark = face.point.clone().addScaledVector(u,-0.15)
        const prism = mark.clone().add(noise(cfg.tieSigmaM))
        if (visible(prism)) datum.push({ mark: mark.toArray(), ...observe('tie-'+j,prism,false) })
      }
      const { estimate, world } = resect(datum)
      const sights: Sight[] = [], blocked: string[] = []
      for (const [j,t] of targets.entries()) {
        if (!visible(prisms[j],j)) { blocked.push(t.id); continue }
        const sight = observe(t.id,prisms[j],true)
        sights.push(sight)
        solutions.get(t.id)!.push(world(local(sight)))
      }
      // Move the one reference prism for both sets of datum readings.
      const moveS = index ? cfg.moveS : 0
      const tiesS = 2 * datum.length * (cfg.relocateReferencePrismS + cfg.combinedShotS)
      const shotsS = 2 * sights.length * cfg.combinedShotS + cfg.faceReversalS
      clock.observationsS += shotsS
      clock.backsightAndTiesS += tiesS
      clock.movesS += moveS
      clock.setupS += cfg.setupS
      clock.totalS += moveS + cfg.setupS + tiesS + shotsS
      return { startS, moveS, seat, estimate, datum, blocked, sights, endS: clock.totalS }
    })
    const measured = (t: Fiducial): Fiducial[] => {
      const points = solutions.get(t.id)!
      return points.length < 2 ? [] : [{ id: t.id, position: mean(points).toArray(), diameterM: t.diameterM }]
    }
    const controls = reference.controls.flatMap(measured)
    if (controls.length !== 40 || new Set(controls.map(t => t.id)).size !== 40)
      throw new Error('Insufficient measured survey control')
    return { controls, checks: reference.checks.flatMap(measured), sites, clock, assumptions: cfg, instrument }
  } finally {
    map.geometry.dispose()
    seatsTree.geometry.dispose()
  }
}

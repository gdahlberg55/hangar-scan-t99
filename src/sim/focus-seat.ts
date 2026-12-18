import { Euler, Quaternion, Vector3 } from 'three'
import type { Pose, Station } from '../shared/contracts'
import { gaussian, type Installation } from './survey'

// Same physical seat scatter as the previous fixed rig (2 mm, 0.02° per
// axis). The only initial estimate is the nominal mounting specification.
// No synthetic survey solve. Actual target readings must drive refinement.
export function seatFocus(station: Station, seed: number): Installation {
  const random = gaussian(seed ^ Math.imul(station.id + 1,0x9e3779b9))
  const jitter = (sigma: number) => new Vector3(random(),random(),random()).multiplyScalar(sigma)
  const { position: p, quaternion: q } = station.pose
  const estimated: Pose = { position: [p[0],p[1],p[2]], quaternion: [q[0],q[1],q[2],q[3]] }
  const origin = new Vector3(...estimated.position).add(jitter(station.positionSigmaM ? 0.002 : 0))
  const offset = new Euler().setFromVector3(jitter(station.rotationSigmaRad ? Math.PI/9000 : 0))
  const rotation = new Quaternion(...estimated.quaternion).multiply(new Quaternion().setFromEuler(offset))
  return { station, origin, rotation, random, estimated, bias: random(), head: 0 }
}

// Detached display values only. Recompute the same placement from this
// station's independent stream without touching the live acquisition.
export function displayFocusPose(station:Station,seed:number):Pose {
  const {origin,rotation}=seatFocus(station,seed)
  return {position:origin.toArray(),quaternion:rotation.toArray()}
}

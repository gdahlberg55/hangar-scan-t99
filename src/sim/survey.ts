import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Pose, Station } from '../shared/contracts'

// Per-station xorshift32 stream. Marsaglia polar transform, two normals per accepted pair.
export function gaussian(seed: number, logarithm = Math.log) {
  let state = seed | 0 || 0x426af03d
  let spare: number | undefined
  function uniform() {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return state / 0x80000000
  }
  return () => {
    if (spare !== undefined) {
      const value = spare
      spare = undefined
      return value
    }
    let x, y, r2
    do {
      x = uniform()
      y = uniform()
      r2 = x*x + y*y
    } while (r2 === 0 || r2 >= 1)
    const scale = Math.sqrt(-2 * logarithm(r2) / r2)
    spare = y * scale
    return x * scale
  }
}

function axes(forward: Vector3, left: Vector3) {
  const x = forward.normalize()
  const z = new Vector3().crossVectors(x, left).normalize()
  return new Quaternion().setFromRotationMatrix(
    new Matrix4().makeBasis(x, new Vector3().crossVectors(z, x), z))
}

// Reconstruct orientation solely from surveyed control and measured local target
// centres. Differencing opposite sides cancels the unknown station translation.
function solveOrientation(p: Vector3[]) {
  return axes(
    p[1].clone().sub(p[0]).add(p[3]).sub(p[2]),
    p[2].clone().sub(p[0]).add(p[3]).sub(p[1]),
  )
}

export function install(station: Station, seed: number) {
  const random = gaussian(seed ^ Math.imul(station.id + 1, 0x9e3779b9))
  const jitter = (sigma: number) => new Vector3(random(), random(), random()).multiplyScalar(sigma)
  const nominal = new Quaternion(...station.pose.quaternion)
  const anchor = new Vector3(...station.pose.position)
  // Seated instrument tolerance (assumed 2 mm and 0.02 degrees per axis).
  // The steel mount stays at the nominal bolted interface.
  const origin = anchor.clone().add(jitter(station.positionSigmaM ? 0.002 : 0))
  const rotation = nominal.clone().multiply(new Quaternion().setFromEuler(
    new Euler().setFromVector3(jitter(station.rotationSigmaRad ? Math.PI / 9000 : 0))))

  // Empty-site commissioning before the object arrives. Four temporary surveyed
  // target centres on a 20 m square. These effective coordinate uncertainties
  // represent repeated survey observations, not single-shot laser precision.
  // Each differenced direction has length 40 m and component noise 2*sigma.
  const control = [[3,-10],[23,-10],[3,10],[23,10]].map(([x,y]) =>
    new Vector3(x,y,0).applyQuaternion(nominal).add(anchor))
  const inverse = rotation.clone().invert()
  const observed = control.map(point => point.clone().sub(origin).applyQuaternion(inverse)
    .add(jitter(20 * station.rotationSigmaRad)))
  // Separate site-survey coordinate fix of the instrument centre.
  const centreFix = origin.clone().add(jitter(station.positionSigmaM))
  const estimated: Pose = {
    position: centreFix.toArray(),
    quaternion: solveOrientation(control).multiply(solveOrientation(observed).invert()).normalize().toArray(),
  }
  return { station, origin, rotation, estimated, bias: random(), random, head: 0 }
}

export type Installation = ReturnType<typeof install>

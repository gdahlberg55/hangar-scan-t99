import type { Observation, RunInput, ScanRequest } from '../shared/contracts'

// Same official Environment download as scripts/prepare-map.mjs. Check in both
// runtimes so a swapped --map or browser upload cannot become planner input.
const HANGAR_SHA256 = 'cb89b50e0e96f290c0e971c1e5ae00c18b4b4fd3ed5c4d58014fffac062ab006'

export async function verifiedInput({ objectStl, mapStl }: RunInput): Promise<RunInput> {
  if (!(objectStl instanceof ArrayBuffer) || !objectStl.byteLength) {
    throw new Error('Empty object upload. Supply an STL file.')
  }
  return { objectStl, mapStl: await verifyMap(mapStl) }
}

export async function verifyMap(mapStl: ArrayBuffer): Promise<ArrayBuffer> {
  if (!(mapStl instanceof ArrayBuffer) || !mapStl.byteLength) throw new Error('Missing hangar map.')
  if (!globalThis.crypto?.subtle) throw new Error('Use HTTPS or localhost to verify the hangar map.')
  // Hash a private copy. Do not read the caller's mutable buffer after the await.
  const map = mapStl.slice(0)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', map))
  const hex = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')
  if (hex !== HANGAR_SHA256) throw new Error('Hangar map mismatch. Supply the original Environment download.')
  return map
}

/** The only runtime path from simulator to planner. Whitelist fields and copy
 * exactly the visible records, even if the sensor used a larger backing store. */
export function measuredOnly(raw: Observation, request: ScanRequest): Observation {
  const { sensorId, estimatedPose, xyzLocal } = raw
  const { position: p, quaternion: q } = estimatedPose
  if (sensorId !== request.sensorId || !(xyzLocal instanceof Float32Array) ||
      xyzLocal.length % 3 !== 0 || xyzLocal.length > 3 * request.cols * request.rows) {
    throw new Error('Measurement packet does not match the requested sensor or raster.')
  }
  if (p.length !== 3 || q.length !== 4 || ![...p, ...q].every(Number.isFinite) ||
      Math.abs(Math.hypot(...q) - 1) > 1e-5) throw new Error('Invalid estimated sensor pose.')
  const points = new Float32Array(xyzLocal)
  for (let i = 0; i < points.length; i++) {
    if (!Number.isFinite(points[i])) throw new Error('Non-finite measurement.')
  }
  return {
    sensorId, xyzLocal: points,
    estimatedPose: { position: [p[0], p[1], p[2]], quaternion: [q[0], q[1], q[2], q[3]] },
  }
}

/** Fixed S70 packets may carry only the nominal estimate. Refuse even a
 * plausible replacement for it before any planner call. */
export function measuredFocus(raw: Observation, request: ScanRequest,
  station: Pick<import('../shared/contracts').Station,'id' | 'pose'>) {
  const packet = measuredOnly(raw,request)
  if (packet.sensorId !== station.id ||
      packet.estimatedPose.position.some((v,i) => v !== station.pose.position[i]) ||
      packet.estimatedPose.quaternion.some((v,i) => v !== station.pose.quaternion[i]))
    throw new Error('Expected nominal Focus installation')
  return packet
}

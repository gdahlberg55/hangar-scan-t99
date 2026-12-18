import type { GroundSessionResult } from './mobile-session'

async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')
}

/** Portable archive of a closed ground run. Offsets are bytes in measurements.bin,
 * counts are triples or indices. No native-endian or filesystem dependencies. */
export async function groundFiles(result: GroundSessionResult) {
  // Snapshot before hashing, including the caller's writable typed arrays.
  const {log, ply:source, ...summary} = structuredClone(result)
  const ply = new Uint8Array(source)
  const size = log.captures.reduce((n,c) =>
    n + c.observation.xyzLocal.byteLength + c.acceptedReturnIndices.byteLength, 0)
  const measurements = new Uint8Array(size)
  const view = new DataView(measurements.buffer)
  let offset = 0
  async function pack(data: Float32Array | Uint32Array) {
    const offsetBytes = offset
    const xyz = data instanceof Float32Array
    for (const value of data) {
      if (xyz) view.setFloat32(offset, value, true)
      else view.setUint32(offset, value, true)
      offset += 4
    }
    return {
      offsetBytes, byteLength:data.byteLength, count:xyz ? data.length/3 : data.length,
      format:xyz ? 'float32x3-le' : 'uint32-le',
      sha256:await sha256(measurements.subarray(offsetBytes, offset)),
    }
  }
  const captures = []
  for (const {observation, acceptedReturnIndices, ...capture} of log.captures) {
    const xyzLocal = await pack(observation.xyzLocal)
    captures.push({...capture, observation:{...observation, xyzLocal},
      acceptedReturnIndices:await pack(acceptedReturnIndices)})
  }
  const run = {
    schema:'ground-v1', ...summary, log:{...log,captures},
    ply:{file:'scan.ply', byteLength:ply.byteLength, sha256:await sha256(ply)},
    measurements:{file:'measurements.bin', byteLength:measurements.byteLength, sha256:await sha256(measurements)},
  }
  return {ply, measurements, run}
}

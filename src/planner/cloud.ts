import type { Cloud } from '../shared/contracts'

const stride = 13
const blockPoints = 65536

// 24 bits hold the one-based vertex index. The top byte is a hash
// fingerprint. Verify collisions against the actual float32 measurements.
export const pointLimit = 9_500_000
const indexMask = 0xffffff
function hash(a: number, b: number, c: number) {
  let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b) ^ Math.imul(c, 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
  return h ^ (h >>> 15)
}

/** 1.25 mm voxels. At most 64 MiB of live hash entries.
 * Store the first measurement, never an interpolated or snapped point. */
export class MeasuredCloud {
  private keys = new Uint32Array(1 << 14)
  private blocks: DataView[] = []
  count = 0

  private grow() {
    this.keys = new Uint32Array(this.keys.length * 2)
    const mask = this.keys.length - 1
    for (let j = 0; j < this.count; j++) {
      const block = this.blocks[j >>> 16], pos = (j % blockPoints) * stride
      const h = hash(Math.floor(block.getFloat32(pos, true) * 800),
        Math.floor(block.getFloat32(pos + 4, true) * 800), Math.floor(block.getFloat32(pos + 8, true) * 800))
      let i = h & mask
      while (this.keys[i]) i = (i + 1) & mask
      this.keys[i] = (h & ~indexMask) | (j + 1)
    }
  }

  add(x: number, y: number, z: number, id: number) {
    if (this.count >= pointLimit || !Number.isFinite(x + y + z)) return false
    const a = Math.floor(x * 800), b = Math.floor(y * 800), c = Math.floor(z * 800)
    if (this.count >= this.keys.length * 0.72) this.grow()
    const h = hash(a,b,c), mask = this.keys.length - 1
    let i = h & mask
    while (this.keys[i]) {
      if (((this.keys[i] ^ h) & ~indexMask) === 0) {
        const j = (this.keys[i] & indexMask) - 1
        const block = this.blocks[j >>> 16], pos = (j % blockPoints) * stride
        if (Math.floor(block.getFloat32(pos, true) * 800) === a &&
            Math.floor(block.getFloat32(pos + 4, true) * 800) === b &&
            Math.floor(block.getFloat32(pos + 8, true) * 800) === c) return false
      }
      i = (i + 1) & mask
    }
    this.keys[i] = (h & ~indexMask) | (this.count + 1)
    const pos = (this.count % blockPoints) * stride
    if (pos === 0) this.blocks.push(new DataView(new ArrayBuffer(blockPoints * stride)))
    const block = this.blocks[this.blocks.length - 1]
    block.setFloat32(pos, x, true)
    block.setFloat32(pos + 4, y, true)
    block.setFloat32(pos + 8, z, true)
    block.setUint8(pos + 12, id)
    this.count++
    return true
  }

  finish(): Cloud {
    this.keys = new Uint32Array(0)
    const header = new TextEncoder().encode([
      'ply', 'format binary_little_endian 1.0', 'element vertex ' + this.count,
      'property float x', 'property float y', 'property float z', 'property uchar sensor',
      'end_header', '',
    ].join('\n'))
    const ply = new Uint8Array(header.length + stride * this.count)
    ply.set(header)
    let offset = header.length
    for (const block of this.blocks) {
      const bytes = Math.min(block.byteLength, ply.length - offset)
      ply.set(new Uint8Array(block.buffer, 0, bytes), offset)
      offset += bytes
    }
    this.blocks = []
    return { ply, pointCount: this.count }
  }

  clear() {
    this.blocks = []
    this.keys = new Uint32Array(0)
  }
}

/** Hybrid indices are zero-based JS safe integers. Never pack an index
 * together with a fingerprint, a sensor ID, or a local tile offset. */
export function vertexOffset(index: number) {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(index*stride))
    throw new Error('Unrepresentable binary vertex address')
  return index*stride
}

/** Disjoint readout windows identify each shot exactly once. Keep independent
 * hits, including coincident ones, in acquisition order without voxel fusion.
 * Allocation failure aborts the run. There is no successful truncated export. */
export class HybridCloud {
  private blocks: DataView[] = []
  private count = 0
  private closed = false
  get size() { return this.count }

  add(x: number, y: number, z: number, sensorId: number) {
    if (this.closed || !Number.isFinite(x+y+z) || !Number.isInteger(sensorId) || sensorId < 0 || sensorId > 255)
      throw new Error('Invalid hybrid vertex or closed writer')
    const offset = vertexOffset(this.count % blockPoints)
    if (!offset) this.blocks.push(new DataView(new ArrayBuffer(vertexOffset(blockPoints))))
    const block = this.blocks[this.blocks.length-1]
    block.setFloat32(offset,x,true)
    block.setFloat32(offset+4,y,true)
    block.setFloat32(offset+8,z,true)
    block.setUint8(offset+12,sensorId)
    return this.count++
  }

  close() {
    if (this.closed) throw new Error('Writer already closed')
    this.closed = true
    const pointCount = this.count
    const header = new TextEncoder().encode([
      'ply', 'format binary_little_endian 1.0', 'element vertex ' + pointCount,
      'property float x', 'property float y', 'property float z', 'property uchar sensor', 'end_header', '',
    ].join('\n'))
    const blocks = this.blocks
    this.blocks = []
    function *chunks() {
      yield header
      for (let i=0; i<blocks.length; i++) {
        const used = Math.min(blockPoints,pointCount-i*blockPoints)
        yield new Uint8Array(blocks[i].buffer,0,vertexOffset(used))
      }
    }
    return { pointCount, byteLength: header.length + vertexOffset(pointCount), chunks: chunks() }
  }

  finish(): Cloud {
    const { pointCount,byteLength,chunks } = this.close()
    const ply = new Uint8Array(byteLength)
    let offset = 0
    for (const block of chunks) {
      ply.set(block,offset)
      offset += block.length
    }
    return { pointCount, ply }
  }
}

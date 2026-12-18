/** C3 evidence check. Reopen an already completed acquisition and independently
 * reproduce every saved float32 position from the compact local source. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { Quaternion, Vector3 } from 'three'
import type { Sweep, SweepReport } from '../../src/planner/hybrid'

interface Log {
  closure: boolean
  bytes: number
  plySha256: string
  acceptedSha256: string
  pointCount: number
  records: { capture: { captureId: string; complete: boolean }; sweep: Sweep; report: SweepReport }[]
  provenance: { captureId: string; tile: number; firstVertex: number; accepted: number }[]
}

function verify(dir: string) {
  const log: Log = JSON.parse(readFileSync(join(dir,'log.json'),'utf8'))
  assert(log.closure)
  const header = Buffer.from(['ply','format binary_little_endian 1.0','element vertex '+log.pointCount,
    'property float x','property float y','property float z','property uchar sensor','end_header',''].join('\n'))
  assert.equal(header.length+13*log.pointCount,log.bytes)
  const input = openSync(join(dir,'accepted.bin'),'r')
  const output = openSync(join(dir,'scan.ply'),'r')
  const sourceHash = createHash('sha256'), plyHash = createHash('sha256')
  const packed = Buffer.alloc(65536*18), vertices = Buffer.alloc(65536*13)
  const v = new Vector3()
  let checked = 0, block = 0
  try {
    assert.equal(fstatSync(input).size,log.pointCount*18)
    assert.equal(fstatSync(output).size,log.bytes)
    assert.equal(readSync(output,vertices,0,header.length,null),header.length)
    assert(vertices.subarray(0,header.length).equals(header))
    plyHash.update(header)
    for (const { capture,report,sweep } of log.records) {
      assert(capture.complete)
      if (report.stage !== 'precision') { assert.equal(report.retained,0); continue }
      assert(report.registration)
      const { pose, nearM, farM } = report.registration
      const rotation = new Quaternion(...pose.quaternion), origin = new Vector3(...pose.position)
      // One bit per physical half-resolution ray. Set each selected ray
      // once, then consume it exactly once for each credited measurement.
      const available = new Uint8Array(Math.ceil(20480*8533/8))
      const step = Math.PI/10240
      let charged = 0, retained = 0, previous = -1
      for (const w of sweep.windows) {
        const col = Math.round((w.azStartRad+Math.PI)/step)
        const row = Math.round((w.elStartRad-Math.PI/2)/step+8532.5)
        for (let x=col; x<col+w.cols; x++) for (let y=row; y<row+w.rows; y++) {
          const id = x*8533+y, mask = 1<<(id%8)
          if (available[id>>>3]&mask) throw new Error('Overlapping physical windows')
          available[id>>>3] |= mask
          charged++
        }
      }
      assert.equal(charged,report.decoded)
      while (log.provenance[block]?.captureId === capture.captureId) {
        const p = log.provenance[block++]
        assert(p.tile > previous && p.tile < report.tiles)
        previous = p.tile
        assert.equal(p.firstVertex,checked)
        const n = p.accepted
        assert(n > 0 && n <= 65536)
        assert.equal(readSync(input,packed,0,n*18,null),n*18)
        assert.equal(readSync(output,vertices,0,n*13,null),n*13)
        sourceHash.update(packed.subarray(0,n*18))
        plyHash.update(vertices.subarray(0,n*13))
        let last = -1
        for (let i=0; i<n; i++) {
          const start = i*18, offset = packed.readUInt16LE(start), id = packed.readUInt32LE(start+2)
          const mask = 1<<(id%8)
          if (offset <= last || !(available[id>>>3]&mask)) throw new Error('Duplicate or unavailable measurement')
          available[id>>>3] &= ~mask
          last = offset
          v.set(packed.readFloatLE(start+6),packed.readFloatLE(start+10),packed.readFloatLE(start+14))
          const d = v.length(), correction = d > 50 ? farM : nearM
          v.multiplyScalar(1+correction/d).applyQuaternion(rotation).add(origin)
          if (Math.fround(v.x) !== vertices.readFloatLE(13*i) ||
              Math.fround(v.y) !== vertices.readFloatLE(13*i+4) ||
              Math.fround(v.z) !== vertices.readFloatLE(13*i+8) ||
              report.sensorId !== vertices[13*i+12]) throw new Error('Replay mismatch at vertex '+(checked+i))
        }
        checked += n
        retained += n
      }
      assert.equal(retained,report.retained)
    }
    assert.equal(block,log.provenance.length)
    assert.equal(checked,log.pointCount)
    assert.equal(plyHash.digest('hex'),log.plySha256)
    assert.equal(sourceHash.digest('hex'),log.acceptedSha256)
    console.log(JSON.stringify({dir,checked,tiles:block,plySha256:log.plySha256}))
  } finally { closeSync(input); closeSync(output) }
}

const directories = process.argv.slice(2)
assert(directories.length,'Supply one or more completed case directories')
for (const dir of directories) verify(dir)

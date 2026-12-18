import type { Original } from './hybrid-audit'

// Display only. The engine limits concurrent sweeps and the number of
// captures. Keep at most 1 MiB per sweep, independent of tile boundaries.
const capacity=65_536

class SweepSamples {
  private rayIds=new Uint32Array(capacity)
  private xyzLocal=new Float32Array(3*capacity)
  private seen=0
  private count=0
  private stride=1

  add({rayIds,xyzLocal}:Original) {
    const first=(this.stride-this.seen%this.stride)%this.stride
    for (let i=first;i<rayIds.length;i+=this.stride) {
      if (this.count===capacity) {
        // Keep every other sample. Capacity is even, so the incoming
        // return is also aligned with the new stride.
        this.count/=2
        this.stride*=2
        for (let j=0;j<this.count;j++) {
          this.rayIds[j]=this.rayIds[2*j]
          for (let k=0;k<3;k++) this.xyzLocal[3*j+k]=this.xyzLocal[6*j+k]
        }
      }
      this.rayIds[this.count]=rayIds[i]
      for (let k=0;k<3;k++) this.xyzLocal[3*this.count+k]=xyzLocal[3*i+k]
      this.count++
    }
    this.seen+=rayIds.length
  }

  finish(captureId:string):Original {
    return {captureId,rayIds:this.rayIds.slice(0,this.count),xyzLocal:this.xyzLocal.slice(0,3*this.count)}
  }
}

/** A concurrent roof group primes each file before delivery. Do not
 * assume adjacent packets always belong to the same instrument. */
export class FocusSamples {
  private pending=new Map<string,SweepSamples>()

  add(tile:Original) {
    if (!tile.rayIds.length) return
    let samples=this.pending.get(tile.captureId)
    if (!samples) this.pending.set(tile.captureId,samples=new SweepSamples())
    samples.add(tile)
  }

  take(captureId:string) {
    const samples=this.pending.get(captureId)
    this.pending.delete(captureId)
    return samples?.finish(captureId)
  }
}

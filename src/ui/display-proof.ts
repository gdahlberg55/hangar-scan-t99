import type { LineSegments, Points, Vector3 } from 'three'

class DrawCounts {
  readonly frame=new Uint16Array(8)
  readonly totals=new Float64Array(8)
  private readonly zero=this.frame.join(',')

  constructor(private data:DOMStringMap,private countsKey:string,private totalsKey:string) {}

  reset() {
    this.frame.fill(0)
    this.totals.fill(0)
    if (this.data[this.countsKey]!==this.zero) this.data[this.countsKey]=this.zero
    if (this.data[this.totalsKey]!==this.zero) this.data[this.totalsKey]=this.zero
  }

  finish() {
    let drawn=false
    for (let id=0;id<this.frame.length;id++) if (this.frame[id]) {
      this.totals[id]+=this.frame[id]
      drawn=true
    }
    const counts=drawn ? this.frame.join(',') : this.zero
    if (this.data[this.countsKey]!==counts) this.data[this.countsKey]=counts
    if (drawn) this.data[this.totalsKey]=this.totals.join(',')
    this.frame.fill(0)
  }
}

/** Presentation only. Count each station's measured segments and hit markers
 * independently, once per frame. Redraws count again, so these totals cannot
 * measure unique returns or coverage. */
export class DisplayProof {
  private readonly beams:DrawCounts
  private readonly samples:DrawCounts
  private playback?:WeakRef<object>

  constructor(private readonly data:DOMStringMap) {
    this.beams=new DrawCounts(data,'beamCounts','beamTotals')
    this.samples=new DrawCounts(data,'sampleCounts','sampleTotals')
    this.reset()
  }

  observe(id:number, object:LineSegments|Points) {
    const after=object.onAfterRender
    const points='isPoints' in object
    const frame=points ? this.samples.frame : this.beams.frame
    object.onAfterRender=function(...args){
      after.apply(this,args)
      const count=this.geometry.drawRange.count/(points ? 1 : 2)
      if (Number.isInteger(count) && count>0) frame[id]=count
    }
  }

  reset() {
    this.playback=undefined
    this.beams.reset()
    this.samples.reset()
  }

  begin(playback:object) {
    if (this.playback?.deref()===playback) return
    this.reset()
    this.playback=new WeakRef(playback)
  }

  finish(eye:Vector3,indexed:boolean,fallback:boolean) {
    const position=eye.toArray().join(',')
    if (this.data.eye!==position) this.data.eye=position
    if (this.data.indexed!==String(indexed)) this.data.indexed=String(indexed)
    if (this.data.fallback!==String(fallback)) this.data.fallback=String(fallback)
    this.beams.finish()
    this.samples.finish()
  }
}

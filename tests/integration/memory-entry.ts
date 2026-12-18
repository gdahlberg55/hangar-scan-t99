const MiB=1024*1024

// The fake stores only synthetic test bytes. Operations are deliberately
// shorter than requested, so each caller must use explicit byte offsets.
export class Entry {
  data=new Uint8Array(0)
  open=false
  flushed=false
  maxRead=0
  maxWrite=0
  fault=''
  constructor(readonly name:string) {}
  async isSameEntry(other:unknown) {return this===other}
  async getFile() {
    if (this.open || !this.flushed) throw Error('Snapshot before close')
    const data=this.data.slice()
    if (this.fault==='snapshot') data[0]^=1
    return new File([data],this.name)
  }
  async createSyncAccessHandle() {
    if (this.open || this.fault==='lock') throw Error('Locked')
    this.open=true
    return {
      close:()=>{this.open=false},
      getSize:()=>this.data.length,
      flush:()=>{
        this.flushed=true
        if (this.fault==='flush') throw Error('Flush failed')
        if (this.fault==='size') this.data=this.data.slice(1)
        if (this.fault==='corrupt') this.data[0]^=1
      },
      write:(bytes:Uint8Array,{at}:{at:number})=>{
        if (this.fault==='quota' && at) throw new DOMException('full','QuotaExceededError')
        if (this.fault==='write') return 0
        this.maxWrite=Math.max(this.maxWrite,bytes.length)
        const n=Math.min(bytes.length,at===0?2:MiB)
        const data=new Uint8Array(at+n)
        data.set(this.data)
        data.set(bytes.subarray(0,n),at)
        this.data=data
        return n
      },
      read:(bytes:Uint8Array,{at}:{at:number})=>{
        if (!this.flushed) throw Error('Read before flush')
        if (this.fault==='read') return 0
        this.maxRead=Math.max(this.maxRead,bytes.length)
        const part=this.data.subarray(at,at+Math.min(bytes.length,at===0?3:MiB))
        bytes.set(part)
        return part.length
      }
    }
  }
}

import { Sha256 } from '../core/sha256'
import type { HybridLog } from '../core/hybrid-session'

export function createStoragePanel() {
  const storagePanel=document.createElement('section')
  const storageNote=document.createElement('small')
  const discard=document.createElement('button')
  discard.textContent='Discard temporary copies'
  storagePanel.className='exports'
  // Inherit the download styling, but keep only the four downloads sticky.
  storagePanel.style.position='static'
  storagePanel.hidden=true
  storagePanel.append(storageNote,discard)
  return {storagePanel,storageNote,discard}
}

export function describeOutcome(status:HybridLog['status']) {
  return {
    detected:{label:'Detected',hint:'Verified PLY ready. View points to inspect the measured sample.'},
    unsafe:{label:'Unsafe',hint:'Contact recorded. Inspect collisions in the log before using these files.'},
    missed:{label:'Missed',hint:'No measured object points retained. The PLY is empty.'},
    refused:{label:'Refused',hint:'Station registration failed. Check the control sweeps in the log.'},
    empty:{label:'Empty room',hint:'The empty-room control retained no object points.'},
    'false-positive':{label:'False positive',hint:'Object points were retained in the empty-room control.'}
  }[status]
}

export type Sample = { data:Float32Array; ends:{time:number; count:number}[] }

/** The first HybridCloud chunk is the header. Subsequent chunks contain
 * whole 13-byte vertices. Read the original bits without touching the cloud. */
export function thumbnail(chunks:Uint8Array[],captures:{endS:number;transferStartS?:number;transferEndS?:number;accepted:number}[],
  count:number,capacity=160_000):Sample {
  const stride=Math.max(1,Math.ceil(count/capacity))
  const data=new Float32Array(3*Math.ceil(count/stride))
  let first=0, next=0, out=0
  for (let k=1;k<chunks.length;k++) {
    const part=chunks[k]
    const view=new DataView(part.buffer,part.byteOffset,part.byteLength)
    const end=first+part.length/13
    for (;next<end;next+=stride) {
      const p=13*(next-first)
      for (let axis=0;axis<12;axis+=4) data[out++]=view.getFloat32(p+axis,true)
    }
    first=end
  }
  let seen=0
  // Retained vertices follow producer order. Only the bounded display
  // spans are reordered, after their source indices have been computed.
  const slices=captures.map(c=>{
    const start=Math.ceil(seen/stride)
    seen+=c.accepted
    const time=c.transferStartS===undefined?c.endS:c.transferEndS
    if (time===undefined || !Number.isFinite(time) || time<c.endS) throw Error('Invalid preview delivery time')
    return {time,start,end:Math.ceil(seen/stride)}
  })
  if (first!==count || seen!==count || out!==data.length) throw Error('Incomplete preview source')
  const ordered=new Float32Array(data.length)
  let offset=0
  const ends=slices.sort((a,b)=>a.time-b.time).map(({time,start,end})=>{
    ordered.set(data.subarray(3*start,3*end),offset*3)
    offset+=end-start
    return {time,count:offset}
  })
  return {data:ordered,ends}
}

/** The sealed archive iterator returns a fresh copy per block. Flush views
 * in bounded batches instead of retaining all of those copies in an array. */
export function evidenceBlob(chunks:Iterable<Uint8Array>) {
  const limit=4*1024*1024
  const parts:Blob[]=[]
  let batch:BlobPart[]=[], bytes=0
  for (const block of chunks) {
    if (!(block.buffer instanceof ArrayBuffer)) throw Error('Invalid evidence storage')
    for (let i=0;i<block.length;) {
      const amount=Math.min(block.length-i,limit-bytes)
      batch.push(new Uint8Array(block.buffer,block.byteOffset+i,amount))
      i+=amount
      bytes+=amount
      if (bytes===limit) {
        parts.push(new Blob(batch))
        batch=[]
        bytes=0
      }
    }
  }
  if (bytes) parts.push(new Blob(batch))
  const file=new Blob(parts,{type:'application/octet-stream'})
  return {file,parts:Object.freeze(parts)}
}

/** Chrome can retain new backing storage for each composite Blob slice.
 * Replay these same immutable constituents directly in the dedicated worker. */
export function *readParts(parts:readonly Blob[],
  reader:Pick<FileReaderSync,'readAsArrayBuffer'>=new FileReaderSync()) {
  for (const part of parts) {
    const bytes=new Uint8Array(reader.readAsArrayBuffer(part))
    if (bytes.length!==part.size) throw Error('Incomplete evidence block')
    yield bytes
  }
}

/** Independently bind the actual downloadable composite to the digest that
 * the engine sealed, with a bounded stream and no Blob.slice allocations. */
export async function verifyComposite(file:Blob,size:number,expected:string) {
  if (file.size!==size) throw Error('Incorrect download size')
  const hash=new Sha256()
  const reader=file.stream().getReader()
  let bytes=0
  try {
    while (true) {
      const {done,value}=await reader.read()
      if (done) break
      bytes+=value.byteLength
      hash.update(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (bytes!==size || hash.hex()!==expected) throw Error('Download digest mismatch')
}

export function scanError(error:unknown) {
  if (error instanceof DOMException &&
      ['SecurityError','NotAllowedError','NoModificationAllowedError','NotSupportedError'].includes(error.name))
    return 'Browser file access is unavailable. Use the local CLI with --hybrid to keep the full result.'
  if (error instanceof RangeError || (error instanceof Error &&
    (['NotReadableError','QuotaExceededError'].includes(error.name) ||
     /resource|memory|allocation|quota/i.test(error.message)))) {
    return 'Browser resource limit. Use the local CLI with --hybrid to keep the full result.'
  }
  return error instanceof Error ? error.message : 'Could not complete the scan.'
}

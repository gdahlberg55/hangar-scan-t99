import { evidenceBlob, readParts, verifyComposite } from './delivery'
import type { ChunkedRun } from '../core/hybrid-session'

const blockSize=4*1024*1024
type Blocks=Iterable<Uint8Array>
type Evidence=Pick<ChunkedRun,'chunks'|'archive'|'archiveBytes'|'archiveSha256'> & {
  log:Pick<ChunkedRun['log'],'bytes'|'plySha256'>
}
export type Scratch={ply:FileSystemFileHandle;hsc:FileSystemFileHandle}

function missing(error:unknown) {
  return error instanceof DOMException && error.name==='NotFoundError'
}

// terminate() can return before Chrome releases the worker's sync locks.
// Allow 4.575 s of backoff for an unclaimed run, then retain manual retry.
const workerCloseDelays=[25,50,100,200,400,800,1000,1000,1000] as const

// Only exact, individually allocated OPFS entries from this page session.
// Never enumerate a directory, follow a user path or reclaim previous sessions.
async function release(root:FileSystemDirectoryHandle,file:FileSystemFileHandle,delays:readonly number[]) {
  if (!/^hangar-export-[0-9a-f-]{36}\.(ply|hsc)$/.test(file.name)) throw Error('Unknown temporary file')
  for (let attempt=0;;attempt++) {
    try {
      const current=await root.getFileHandle(file.name)
      if (await current.isSameEntry(file)) await root.removeEntry(file.name)
      return
    } catch (error) {
      if (missing(error)) return
      if (!(error instanceof DOMException) || error.name!=='NoModificationAllowedError' ||
          attempt>=delays.length) throw error
      await new Promise(resolve=>setTimeout(resolve,delays[attempt]))
    }
  }
}

// A just-terminated worker may still hold a lock. Finish every independent
// removal before reporting the failure so the page can retry safely.
async function finishCleanup(operations:Promise<void>[]) {
  for (const result of await Promise.allSettled(operations)) {
    if (result.status==='rejected') throw result.reason
  }
}

export function needsScratch(bytes:number,archiveBytes:number) {
  const total=bytes+archiveBytes
  if (![bytes,archiveBytes,total].every(n=>Number.isSafeInteger(n) && n>0)) throw Error('Invalid export size')
  // Small scans never touch private storage. On browsers without sync OPFS
  // keep the old route below the tested large-Blob failure range only.
  if (total<=512*1024*1024) return false
  if (!globalThis.isSecureContext || typeof DedicatedWorkerGlobalScope==='undefined' ||
      !(globalThis instanceof DedicatedWorkerGlobalScope) || !navigator.storage?.getDirectory ||
      typeof FileSystemFileHandle==='undefined' || !FileSystemFileHandle.prototype.createSyncAccessHandle) {
    if (total<=2_000_000_000) return false
    throw Error('Large exports need private file storage in a secure worker. Use the local CLI with --hybrid.')
  }
  return true
}

async function freshBase(root:FileSystemDirectoryHandle) {
  const base='hangar-export-'+crypto.randomUUID()
  for (const name of [base+'.ply',base+'.hsc']) {
    try {
      await root.getFileHandle(name)
      throw Error('Existing temporary export refused')
    } catch (error) {
      if (!missing(error)) throw error
    }
  }
  return base
}

function progress(count:number,requested:number) {
  if (!Number.isSafeInteger(count) || count<=0 || count>requested) throw Error('Incomplete private file operation')
  return count
}

function write(handle:FileSystemSyncAccessHandle,blocks:Blocks,size:number) {
  if (handle.getSize()!==0) throw Error('Nonempty temporary file refused')
  let at=0
  for (const bytes of blocks) {
    if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || at+bytes.length>size)
      throw Error('Invalid export block')
    for (let i=0;i<bytes.length;) {
      const part=bytes.subarray(i,i+blockSize)
      const n=progress(handle.write(part,{at}),part.length)
      at+=n
      i+=n
    }
  }
  handle.flush()
  if (at!==size || handle.getSize()!==size) throw Error('Incomplete private file')
}

// verifyChunks consumes each view before advancing that iterator. Its two
// independent cursors may alternate at arbitrary vertex and tile boundaries.
function *read(handle:FileSystemSyncAccessHandle,size:number) {
  const buffer=new Uint8Array(Math.min(size,blockSize))
  let at=0
  while (at<size) {
    const part=buffer.subarray(0,size-at)
    for (let i=0;i<part.length;) {
      const n=progress(handle.read(part.subarray(i),{at}),part.length-i)
      at+=n
      i+=n
    }
    yield part
  }
}

export async function replayFiles(run:Evidence,scratch:Scratch|undefined,
  replay:(vertices:Blocks,measurements:Blocks)=>string) {
  const {log:{bytes,plySha256},archiveBytes,archiveSha256}=run
  let ply:Blob,hsc:Blob
  if (scratch) {
    const vertices=await scratch.ply.createSyncAccessHandle()
    try {
      const measurements=await scratch.hsc.createSyncAccessHandle()
      try {
        write(vertices,run.chunks,bytes)
        write(measurements,run.archive,archiveBytes)
        if (replay(read(vertices,bytes),read(measurements,archiveBytes))!==archiveSha256)
          throw Error('Archive receipt mismatch')
      } finally { measurements.close() }
    } finally { vertices.close() }
    ply=await scratch.ply.getFile()
    hsc=await scratch.hsc.getFile()
  } else {
    const vertices=evidenceBlob(run.chunks),measurements=evidenceBlob(run.archive)
    ply=vertices.file
    hsc=measurements.file
    if (ply.size!==bytes || hsc.size!==archiveBytes) throw Error('Incomplete export')
    if (replay(readParts(vertices.parts),readParts(measurements.parts))!==archiveSha256)
      throw Error('Archive receipt mismatch')
  }
  await verifyComposite(ply,bytes,plySha256)
  await verifyComposite(hsc,archiveBytes,archiveSha256)
  return {ply,hsc}
}

/** A download click does not signal completion. Keep those exact handles
 * and URLs until explicit discard, even after starting a subsequent scan. */
export class TemporaryCopies {
  private runs=new Map<Partial<Scratch>,Map<Blob,string>>()
  private active?:Partial<Scratch>
  get current() { return !!this.active }
  get count() { return this.runs.size }
  // Allocation belongs to the page. Terminating the worker cannot interrupt
  // this cleanup, even if Cancel lands during either asynchronous create.
  async reserve(current:()=>boolean):Promise<Scratch|undefined> {
    if (this.active) throw Error('Temporary export already in use')
    const root=await navigator.storage.getDirectory()
    const base=await freshBase(root)
    if (!current()) return
    const ply=await root.getFileHandle(base+'.ply',{create:true})
    const files:Partial<Scratch>={ply}
    this.runs.set(files,new Map())
    try {
      if (current()) {
        const hsc=await root.getFileHandle(base+'.hsc',{create:true})
        files.hsc=hsc
        if (current()) {
          if (this.active) throw Error('Temporary export already in use')
          this.active=files
          return {ply,hsc}
        }
      }
    } catch (error) {
      // Preserve the original allocation error. If cleanup fails the exact
      // handles stay in runs for the page's explicit retry.
      try { await this.clear(files) } catch { /* retained for retry */ }
      throw error
    }
    await this.clear(files)
  }
  url(file:Blob) {
    if (!this.active) throw Error('Missing temporary copy')
    const urls=this.runs.get(this.active)!
    const url=urls.get(file)??URL.createObjectURL(file)
    urls.set(file,url)
    return url
  }
  private async clear(files:Partial<Scratch>,delays:readonly number[]=[]) {
    const urls=this.runs.get(files)!
    for (const url of urls.values()) URL.revokeObjectURL(url)
    urls.clear()
    const root=await navigator.storage.getDirectory()
    await finishCleanup(Object.values(files).map(file=>release(root,file,delays)))
    this.runs.delete(files)
  }
  async retire() {
    const files=this.active
    this.active=undefined
    if (files && !this.runs.get(files)!.size) await this.clear(files,workerCloseDelays)
  }
  async discard() {
    this.active=undefined
    await finishCleanup([...this.runs.keys()].map(files=>this.clear(files)))
  }
}

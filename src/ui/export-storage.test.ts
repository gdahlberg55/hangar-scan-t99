import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { createStoragePanel, scanError } from './delivery'
import { needsScratch, replayFiles, TemporaryCopies } from './export-storage'
import { Entry } from '../../tests/integration/memory-entry'

const MiB=1024*1024
async function prepareScratch(bytes:number,archiveBytes:number,copies=new TemporaryCopies()) {
  if (needsScratch(bytes,archiveBytes)) return copies.reserve(()=>true)
}
const hash=(...parts:Uint8Array[])=>{
  const h=createHash('sha256')
  for (const part of parts) h.update(part)
  return h.digest('hex')
}
const fixture=(size=59)=>{
  const a=new Uint8Array(size+7).fill(5).subarray(7)
  a[0]=23
  const b=Uint8Array.of(71,8,42)
  const chunks=[a,b],archive=[b,a]
  return {chunks,archive,log:{bytes:size+3,plySha256:hash(a,b)},archiveBytes:size+3,archiveSha256:hash(b,a)}
}

function origin(onCreate?:(file:Entry)=>Promise<void>) {
  const entries=new Map<string,Entry>()
  const root={
    async getFileHandle(name:string,{create=false}={}) {
      if (!entries.has(name)) {
        if (!create) throw new DOMException('absent','NotFoundError')
        const entry=new Entry(name)
        entries.set(name,entry)
        await onCreate?.(entry)
      }
      return entries.get(name)!
    },
    async removeEntry(name:string) {
      if (entries.get(name)?.open) throw new DOMException('busy','NoModificationAllowedError')
      entries.delete(name)
    }
  }
  vi.stubGlobal('isSecureContext',true)
  vi.stubGlobal('DedicatedWorkerGlobalScope',class {static [Symbol.hasInstance]() {return true}})
  vi.stubGlobal('FileSystemFileHandle',Entry)
  vi.stubGlobal('navigator',{storage:{getDirectory:async()=>root}})
  return entries
}
afterEach(()=>{
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('places Discard in normal flow after the download bar, hidden until a copy exists',()=>{
  const children:unknown[]=[]
  vi.stubGlobal('document',{createElement:(tag:string)=>({
    tag,style:{},append:(...items:unknown[])=>children.push(...items),
  })})
  const {storagePanel,storageNote,discard}=createStoragePanel()
  expect(storagePanel.hidden).toBe(true)
  // The shared desktop .exports rule pins to the bottom of the sidebar.
  // Only the download bar should stick. Mobile uses normal flow for both.
  expect(storagePanel.style.position).toBe('static')
  expect(children).toEqual([storageNote,discard])
  expect(discard.textContent).toMatch(/discard/i)
})

it.each(['ply','hsc'])('cancel during %s allocation reclaims just that run even after a restart',async ext=>{
  let release!:()=>void,started!:()=>void
  const pending=new Promise<void>(resolve=>{release=resolve})
  const allocating=new Promise<void>(resolve=>{started=resolve})
  let interrupt=true
  const entries=origin(async file=>{
    if (interrupt && file.name.endsWith('.'+ext)) {
      interrupt=false
      started()
      await pending
    }
  })
  const copies=new TemporaryCopies()
  const foreign=new Entry('another-app')
  entries.set(foreign.name,foreign)
  let active=true
  const previous=copies.reserve(()=>active)
  await allocating
  active=false
  await copies.retire()
  const next=(await copies.reserve(()=>true))!
  release()
  expect(await previous).toBeUndefined()
  expect(copies.count).toBe(1)
  expect(copies.current).toBe(true)
  expect([...entries.keys()].sort()).toEqual([foreign.name,next.ply.name,next.hsc.name].sort())
  await copies.retire()
  expect([...entries.values()]).toEqual([foreign])
})

it('retains the first handle for retry if second allocation and cleanup both fail',async()=>{
  const entries=origin()
  const root=await navigator.storage.getDirectory()
  const open=root.getFileHandle.bind(root)
  vi.spyOn(root,'getFileHandle').mockImplementation(async(name,options)=>{
    if (options?.create && name.endsWith('.hsc')) throw new DOMException('full','QuotaExceededError')
    const file=await open(name,options)
    if (options?.create) entries.get(file.name)!.open=true
    return file
  })
  const copies=new TemporaryCopies()
  await expect(copies.reserve(()=>true)).rejects.toThrow(/full/)
  expect(copies.count).toBe(1)
  expect(copies.current).toBe(false)
  for (const entry of entries.values()) entry.open=false
  await copies.discard()
  expect(entries.size).toBe(0)
})

it('keeps small scans in memory and fails closed for oversized exports without secure worker support',async()=>{
  const entries=origin()
  expect(await prepareScratch(111,200)).toBeUndefined()
  vi.stubGlobal('isSecureContext',false)
  expect(await prepareScratch(300*MiB,410*MiB)).toBeUndefined()
  await expect(prepareScratch(1011395700,1400394024)).rejects.toThrow(/CLI/)
  expect(entries.size).toBe(0)
})

it('guides a blocked private storage user to the full local export without reattempting large Blobs',async()=>{
  origin()
  vi.stubGlobal('navigator',{storage:{getDirectory:async()=>{throw new DOMException('blocked','SecurityError')}}})
  const reserve=prepareScratch(1011395700,1400394024)
  await expect(reserve).rejects.toThrow()
  expect(await reserve.catch(scanError)).toMatch(/CLI.*--hybrid/)
})

it('replays the exact bounded streams with non-zero source offsets, split operations and a tail',async()=>{
  const entries=origin()
  const scratch=(await prepareScratch(1011395700,1400394024))!
  const run=fixture(4*MiB+7)
  const files=await replayFiles(run,scratch,(ply,hsc)=>{
    const left=ply[Symbol.iterator](),right=hsc[Symbol.iterator]()
    const a=createHash('sha256'),b=createHash('sha256')
    for (;;) {
      const p=left.next(),h=right.next()
      if (p.done || h.done) break
      a.update(p.value)
      b.update(h.value)
    }
    expect(a.digest('hex')).toEqual(run.log.plySha256)
    return b.digest('hex')
  })
  expect(files.ply).toBeInstanceOf(File)
  expect(files.hsc).toBeInstanceOf(File)
  expect(hash(new Uint8Array(await files.ply.arrayBuffer()))).toEqual(run.log.plySha256)
  expect(hash(new Uint8Array(await files.hsc.arrayBuffer()))).toEqual(run.archiveSha256)
  for (const e of entries.values()) {
    expect(e.open).toBe(false)
    expect(e.maxRead).toBeGreaterThan(0)
    expect(e.maxWrite).toBeGreaterThan(0)
    expect(Math.max(e.maxRead,e.maxWrite)).toBeLessThanOrEqual(4*MiB)
  }
})

it.each([
  ['lock',/locked/i],['quota',/full/i],['write',/incomplete/i],['read',/incomplete/i],
  ['size',/incomplete/i],['flush',/flush/i],['corrupt',/receipt/i],['snapshot',/digest/i],
  ['replay',/ledger/i],['length',/block/i],['receipt',/receipt/i],
] as const)('closes both handles and withholds the result on %s failure',async (fault,error)=>{
    const entries=origin()
    const scratch=(await prepareScratch(1200*MiB,1600*MiB))!
    entries.get(scratch.hsc.name)!.fault=fault
    const run=fixture()
    if (fault==='length') run.log.bytes--
    if (fault==='receipt') run.archiveSha256=hash()
    const result=replayFiles(run,scratch,(ply,hsc)=>{
      if (fault==='replay') throw Error('Ledger mismatch')
      expect(hash(...ply)).toBe(run.log.plySha256)
      return hash(...hsc)
    })
    await expect(result).rejects.toThrow(error)
    if (fault==='quota') expect(await result.catch(scanError)).toMatch(/CLI/)
    expect([...entries.values()].every(e=>!e.open)).toBe(true)
  })

it('keeps previous downloads available until explicit discard and releases unclaimed copies on reset',async()=>{
  const entries=origin()
  const copies=new TemporaryCopies()
  const reserve=async()=> (await prepareScratch(1200*MiB,1600*MiB,copies))!
  const first=await reserve()
  const blob=new Blob(['active'])
  const url=copies.url(blob)
  expect(copies.url(blob)).toBe(url)
  await copies.retire()
  await reserve()
  await copies.retire()
  expect([...entries.keys()].sort()).toEqual([first.hsc.name,first.ply.name].sort())
  expect(await (await fetch(url)).text()).toBe('active')
  await copies.discard()
  expect(entries.size).toBe(0)
  await expect(fetch(url)).rejects.toThrow()
})

it('refuses a reused namespace and never reclaims a replacement entry or another run',async()=>{
  const entries=origin()
  const id=crypto.randomUUID()
  vi.stubGlobal('crypto',{randomUUID:()=>id})
  const copies=new TemporaryCopies()
  const owned=(await prepareScratch(900*MiB,1400*MiB,copies))!
  await expect(prepareScratch(900*MiB,1400*MiB)).rejects.toThrow()
  const replacement=new Entry(owned.ply.name)
  entries.set(replacement.name,replacement)
  entries.set('another-app',new Entry('another-app'))
  await copies.retire()
  expect(entries.get(owned.ply.name)).toBe(replacement)
  expect(entries.has('another-app')).toBe(true)
  expect(entries.has(owned.hsc.name)).toBe(false)
})

it('cleans both delayed worker locks automatically while keeping a later download alive',async()=>{
  vi.useFakeTimers()
  const entries=origin()
  const copies=new TemporaryCopies()
  const old=(await copies.reserve(()=>true))!
  const ply=await old.ply.createSyncAccessHandle()
  const hsc=await old.hsc.createSyncAccessHandle()
  const cleanup=copies.retire().catch(error=>error)
  await vi.advanceTimersByTimeAsync(100)
  // Chrome can still be finishing its writes after the page calls terminate.
  entries.get(old.ply.name)!.data=Uint8Array.of(1,2)
  entries.get(old.hsc.name)!.data=Uint8Array.of(3,4)
  const current=(await copies.reserve(()=>true))!
  const url=copies.url(new Blob(['new scan']))
  ply.close()
  await vi.advanceTimersByTimeAsync(500)
  expect(entries.has(old.ply.name)).toBe(false)
  expect(entries.has(old.hsc.name)).toBe(true)
  hsc.close()
  await vi.advanceTimersByTimeAsync(5000)
  expect(await cleanup).toBeUndefined()
  expect([...entries.keys()].sort()).toEqual([current.ply.name,current.hsc.name].sort())
  expect(copies.current).toBe(true)
  expect(copies.count).toBe(1)
  vi.useRealTimers()
  expect(await (await fetch(url)).text()).toBe('new scan')
  await copies.discard()
})

it('checks ownership again before retrying a cancelled file with a reused name',async()=>{
  vi.useFakeTimers()
  const entries=origin()
  const copies=new TemporaryCopies()
  const old=(await copies.reserve(()=>true))!
  const lock=await old.hsc.createSyncAccessHandle()
  const cleanup=copies.retire().catch(error=>error)
  await vi.advanceTimersByTimeAsync(0)
  lock.close()
  const foreign=new Entry(old.hsc.name)
  entries.set(foreign.name,foreign)
  await vi.advanceTimersByTimeAsync(5000)
  expect(await cleanup).toBeUndefined()
  expect([...entries.values()]).toEqual([foreign])
  expect(copies.count).toBe(0)
})

it('leaves a permanent permission denial available for manual retry without polling',async()=>{
  vi.useFakeTimers()
  const entries=origin()
  const copies=new TemporaryCopies()
  const old=(await copies.reserve(()=>true))!
  const root=await navigator.storage.getDirectory()
  const remove=root.removeEntry.bind(root)
  vi.spyOn(root,'removeEntry').mockImplementation(async name=>{
    if (name===old.ply.name) throw new DOMException('denied','NotAllowedError')
    return remove(name)
  })
  const cleanup=copies.retire().catch(error=>error)
  await vi.advanceTimersByTimeAsync(0)
  expect(vi.getTimerCount()).toBe(0)
  expect(await cleanup).toMatchObject({name:'NotAllowedError'})
  expect([...entries.keys()]).toEqual([old.ply.name])
  expect(copies.count).toBe(1)
  vi.mocked(root.removeEntry).mockRestore()
  await copies.discard()
  expect(entries.size).toBe(0)
})

it('stops retrying a persistent lock, keeping it available for explicit discard',async()=>{
  vi.useFakeTimers()
  const entries=origin()
  const copies=new TemporaryCopies()
  const prior=(await prepareScratch(900*MiB,1400*MiB,copies))!
  const locked=await prior.ply.createSyncAccessHandle()
  const cleanup=copies.retire().catch(error=>error)
  await vi.advanceTimersByTimeAsync(5000)
  expect(vi.getTimerCount()).toBe(0)
  expect(await cleanup).toMatchObject({name:'NoModificationAllowedError'})
  expect(entries.has(prior.hsc.name)).toBe(false)
  await prepareScratch(900*MiB,1400*MiB,copies)
  await expect(copies.reserve(()=>true)).rejects.toThrow()
  await expect(copies.discard()).rejects.toThrow()
  expect([...entries.keys()]).toEqual([prior.ply.name])
  expect(copies.count).toBe(1)
  locked.close()
  await copies.discard()
  expect(entries.size).toBe(0)
  expect(copies.count).toBe(0)
})

it('never writes to a nonempty file, even after a successful reservation',async()=>{
  const entries=origin()
  const files=(await prepareScratch(900*MiB,1400*MiB))!
  const existing=entries.get(files.ply.name)!
  existing.data=Uint8Array.of(21,99)
  await expect(replayFiles(fixture(),files,()=>hash())).rejects.toThrow(/nonempty/i)
  expect([...existing.data]).toEqual([21,99])
})

it('rejects unsafe lengths before selecting a storage route',async()=>{
  const entries=origin()
  for (const size of [0,-1,0.5,NaN,Number.MAX_SAFE_INTEGER]) {
    await expect(prepareScratch(50,size)).rejects.toThrow(/size/i)
  }
  expect(entries.size).toBe(0)
})

it('after quota exhaustion, starts with new files and can independently replay the next run',async()=>{
  const entries=origin()
  const copies=new TemporaryCopies()
  const files=(await prepareScratch(900*MiB,1400*MiB,copies))!
  entries.get(files.hsc.name)!.fault='quota'
  const run=fixture()
  await expect(replayFiles(run,files,()=>hash())).rejects.toThrow(/full/)
  await copies.retire()
  const fresh=(await prepareScratch(900*MiB,1400*MiB,copies))!
  expect(fresh.ply.name).not.toBe(files.ply.name)
  expect(fresh.hsc.name).not.toBe(files.hsc.name)
  const saved=await replayFiles(run,fresh,(ply,hsc)=>{
    expect(hash(...ply)).toBe(run.log.plySha256)
    return hash(...hsc)
  })
  expect(hash(new Uint8Array(await saved.hsc.arrayBuffer()))).toBe(run.archiveSha256)
  await copies.discard()
  expect(entries.size).toBe(0)
})

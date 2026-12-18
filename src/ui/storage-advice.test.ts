import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { showStorageAdvice } from './storage-advice'

const GiB=1024**3
const empty=()=>({hidden:true,textContent:''})
const directory=async()=>{throw Error('Ready must not open files')}

beforeEach(()=>{
  vi.useFakeTimers()
  vi.stubGlobal('isSecureContext',true)
})
afterEach(()=>{
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function ready(storage:unknown) {
  vi.stubGlobal('navigator',{storage})
  const note=empty()
  const leave=showStorageAdvice(note)
  await vi.advanceTimersByTimeAsync(0)
  return {note,leave}
}

it('warns below 3 GiB remaining after usage and clears the warning when leaving Ready',async()=>{
  const {note,leave}=await ready({getDirectory:directory,estimate:async()=>({quota:5*GiB,usage:2*GiB+1})})
  expect(note.hidden).toBe(false)
  expect(note.textContent).toMatch(/estimate/i)
  expect(note.textContent).toContain('3 GiB')
  expect(note.textContent).toMatch(/large/i)
  leave()
  expect(note.hidden).toBe(true)
})

it('stays quiet at 3 GiB remaining on a page without worker-only APIs',async()=>{
  const {note}=await ready({getDirectory:directory,estimate:async()=>({quota:5*GiB,usage:2*GiB})})
  await vi.runAllTimersAsync()
  expect(note).toEqual(empty())
})

it.each([
  ['missing storage',undefined],
  ['missing directory',{estimate:async()=>({quota:5*GiB,usage:0})}],
  ['missing estimate',{getDirectory:directory}],
  ['incomplete estimate',{getDirectory:directory,estimate:async()=>({quota:4*GiB})}],
  ['invalid usage',{getDirectory:directory,estimate:async()=>({quota:0,usage:NaN})}],
  ['rejection',{getDirectory:directory,estimate:async()=>{throw new DOMException('denied')}}],
  ['synchronous failure',{getDirectory:directory,estimate:()=>{throw Error('blocked')}}],
] as const)('offers an alternative for large runs on %s',async(_,storage)=>{
  const {note}=await ready(storage)
  expect(note.hidden).toBe(false)
  expect(note.textContent).toMatch(/large/i)
  expect(note.textContent).toMatch(/local/i)
})

it('warns about unavailable private storage on insecure pages despite ample quota',async()=>{
  vi.stubGlobal('isSecureContext',false)
  const {note}=await ready({getDirectory:directory,estimate:async()=>({quota:8*GiB,usage:0})})
  expect(note.hidden).toBe(false)
})

it('gives advice if the estimate stalls',async()=>{
  const {note}=await ready({getDirectory:directory,estimate:()=>new Promise(()=>{})})
  expect(note.hidden).toBe(true)
  await vi.advanceTimersByTimeAsync(3000)
  expect(note.hidden).toBe(false)
  expect(note.textContent).toMatch(/local/i)
})

it('ignores the timeout and a late low estimate once a run or error replaces Ready',async()=>{
  let resolve!:(value:StorageEstimate)=>void
  const pending=new Promise<StorageEstimate>(done=>{resolve=done})
  const {note,leave}=await ready({getDirectory:directory,estimate:()=>pending})
  leave()
  await vi.advanceTimersByTimeAsync(3000)
  resolve({quota:GiB,usage:0})
  await vi.advanceTimersByTimeAsync(0)
  expect(note).toEqual(empty())
})

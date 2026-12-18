import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { Matrix4, Mesh, Vector3 } from 'three'
import { MeshBVH } from 'three-mesh-bvh'
import { makeRig } from '../../config/hybrid'
import { install } from '../sim/survey'
import { sha256 } from '../core/sha256'
import type { HybridLog } from '../core/hybrid-session'
import { evidenceBlob, readParts, verifyComposite, scanError } from './delivery'
import { FocusField, focusModel, setFocusSeed } from './focus-field'
import { SurveyPlayback, headYaw } from './playback'

it('keeps admitted contacts live, time gated and unique through sealing',()=>{
  const p=new SurveyPlayback()
  const hit={timeS:33,partA:'target',partB:'object',position:[0,0,0] as [number,number,number]}
  const hits=[hit,{...hit,partA:'seat'}]
  p.admit('occupied',hits)
  p.admit('occupied',hits)
  expect(p.visibleContacts(32.999)).toEqual([])
  expect(p.visibleContacts(33)).toEqual(hits)
  p.close({collisions:hits,simulatedS:100})
  expect(p.visibleContacts(34)).toEqual(hits)
})

it('applies the seated transform to the product and field while leaving every wall and roof anchor fixed',()=>{
  const rig=makeRig('C','newer')
  const before=structuredClone(rig)
  for(const station of rig.stations) {
    const field=new FocusField(station)
    const root=focusModel(station,field.group)
    const product=root.getObjectByName('FARO Focus S70')!
    const anchorName=station.id<4 ? 'roof plate' : 'wall plate'
    const positions=(name:string)=>{
      const part=root.getObjectByName(name) as Mesh
      return part.geometry.getAttribute('position').array.slice()
    }
    const anchor=positions(anchorName)
    for(const seed of [257103,257104,257103]) {
      const expected=install(station,seed)
      setFocusSeed(root,station,seed)
      root.updateMatrixWorld(true)
      const absolute=new Matrix4().makeRotationFromQuaternion(expected.rotation).setPosition(expected.origin)
      for(const part of [product,field.group,product.getObjectByName('spindle')!,product.getObjectByName('head')!]) {
        for(const [i,x] of part.matrixWorld.elements.entries()) expect(x).toBeCloseTo(absolute.elements[i],11)
      }
      expect(root.position.toArray()).toEqual(station.pose.position)
      expect(positions(anchorName)).toEqual(anchor)
      const lock=root.getObjectByName('spindle lock') as Mesh
      lock.geometry.computeBoundingBox()
      const centre=lock.geometry.boundingBox!.getCenter(new Vector3()).applyMatrix4(lock.matrixWorld)
      expect(centre.distanceTo(new Vector3(0,0,-.14525).applyMatrix4(absolute))).toBeLessThan(1e-7)
    }
  }
  expect(rig).toEqual(before)
})

for(const seed of [257103,257104]) {
  const path=process.env['C4B_CONTACT_'+seed]
  it.runIf(path)('places the recorded moving witness on the rendered housing, seed '+seed,()=>{
    const log:HybridLog=JSON.parse(readFileSync(path!,'utf8'))
    expect(log.seed).toBe(seed)
    const capture=log.captures.find(c=>c.collisions.length)!
    const hit=capture.collisions[0]
    const station=makeRig('C',log.profile).stations[capture.request.sensorId]
    const root=focusModel(station)
    setFocusSeed(root,station,seed)
    const head=root.getObjectByName('head') as Mesh
    head.rotation.z=headYaw(capture,hit.timeS)
    root.updateMatrixWorld(true)
    const local=new Vector3(...hit.position).applyMatrix4(head.matrixWorld.clone().invert())
    const distance=new MeshBVH(head.geometry.clone()).closestPointToPoint(local)!.distance
    expect(distance).toBeLessThan(1e-7)
    expect(capture.motion.every(m=>JSON.stringify(m.pose)===JSON.stringify(station.pose))).toBe(true)
    console.log({seed,timeS:hit.timeS,distanceM:distance})
  })
}

it('reopens immutable 4 MiB constituents by identity and hashes the complete download without re-slicing',async()=>{
  const size=4*1024*1024
  const original=new Uint8Array(size*2+37)
  original.fill(3,0,size)
  original.fill(9,size,size*2)
  original[original.length-1]=51
  const expected=sha256(original)
  const {parts,file}=evidenceBlob([original.subarray(0,133),original.subarray(133)])
  original.fill(0)
  expect(parts.map(b=>b.size)).toEqual([size,size,37])
  const bytes=await Promise.all(parts.map(p=>p.arrayBuffer()))
  const seen:Blob[]=[]
  const reader={readAsArrayBuffer:(part:Blob)=>{seen.push(part);return bytes[parts.indexOf(part)]}}
  expect(sha256(...readParts(parts,reader))).toBe(expected)
  expect(seen.every((p,i)=>p===parts[i])).toBe(true)
  await verifyComposite(file,original.length,expected)
  await expect(verifyComposite(new Blob([...parts].reverse()),file.size,expected)).rejects.toThrow(/digest/i)
  await expect(verifyComposite(file,file.size+1,expected)).rejects.toThrow(/size/i)
  for(const name of ['NotReadableError','QuotaExceededError']) {
    expect(scanError(new DOMException('failed',name))).toMatch(/resource.*CLI/i)
  }
})

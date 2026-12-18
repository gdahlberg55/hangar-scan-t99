import { expect, it, vi } from 'vitest'
import * as T from 'three'
import { uploadSurface, Viewer } from './viewer'
import { DisplayOcclusion } from './display-occlusion'

it('renders successive STL uploads in matte light grey without changing their geometry',()=>{
  const mesh=uploadSurface()
  const occlusion=new DisplayOcclusion(new T.BufferGeometry())
  const context={mesh,stations:[],occlusion,proof:{reset:vi.fn()}}
  const covered=(x:number)=>occlusion.overlaps(new T.Vector3(x+.1,.1,0),.1,true)
  for(const x of [2,-5]) {
    expect(covered(x)).toBe(false)
    const triangle=new Float32Array([x,0,0,x+1,0,0,x,1,0])
    const xyz=triangle.slice()
    Viewer.prototype.setObject.call(context,triangle)
    expect(mesh.material.color.getHexString()).toBe('c4c4c4')
    expect(mesh.material.vertexColors).toBe(false)
    expect(mesh.material.side).toBe(T.DoubleSide)
    expect(mesh.material.metalness).toBe(0)
    expect(mesh.geometry.getAttribute('position').array).toEqual(xyz)
    expect(triangle).toEqual(xyz)
    expect(covered(x)).toBe(true)
  }
  expect(covered(2)).toBe(false)
  expect(context.proof.reset).not.toHaveBeenCalled()
  Viewer.prototype.setObject.call(context)
  expect(context.proof.reset).toHaveBeenCalledTimes(1)
  expect(covered(-5)).toBe(false)
})

it('returns to the light grey material after a contact inspection',()=>{
  const mesh=uploadSurface()
  const context={mesh}
  Viewer.prototype.inspectContact.call(context,true)
  expect(mesh.material.opacity).toBe(.16)
  Viewer.prototype.inspectContact.call(context,false)
  expect(mesh.material.opacity).toBe(1)
  expect(mesh.material.color.getHexString()).toBe('c4c4c4')
  expect(uploadSurface().material).not.toBe(mesh.material)
})

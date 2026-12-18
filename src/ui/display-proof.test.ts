import { expect, it } from 'vitest'
import { BufferGeometry, LineSegments, Scene, Vector3, Camera } from 'three'
import { DisplayProof } from './display-proof'

it('attributes rendered line pairs to their station, tracks drawing separately from distinct readings and clears old frames',()=>{
  const data:DOMStringMap={}
  const log=new DisplayProof(data)
  const rays=new LineSegments(new BufferGeometry())
  log.observe(7,rays)
  const camera=new Camera()
  camera.position.set(2,-3,1.6)
  const end=()=>log.finish(camera.position,true,false)
  const rendered=()=>rays.onAfterRender(null!,new Scene(),camera,rays.geometry,null!,null!)
  rays.geometry.setDrawRange(0,10)
  end()
  expect(data.beamTotals).toBe('0,0,0,0,0,0,0,0')
  rendered()
  rendered()
  end()
  expect(data.eye).toBe('2,-3,1.6')
  expect(data.beamCounts).toBe('0,0,0,0,0,0,0,5')
  expect(data.beamTotals).toBe(data.beamCounts)
  rays.geometry.setDrawRange(0,4)
  rendered()
  end()
  expect(data.beamTotals).toBe('0,0,0,0,0,0,0,7')
  log.finish(new Vector3(),false,true)
  expect(data).toMatchObject({fallback:'true',indexed:'false',eye:'0,0,0',beamCounts:'0,0,0,0,0,0,0,0'})
  expect(data.beamTotals).toBe('0,0,0,0,0,0,0,7')
  log.begin({} as object)
  end()
  expect(data.beamTotals).toBe('0,0,0,0,0,0,0,0')
  expect(data).toMatchObject({fallback:'false',indexed:'true'})
})

it('holds counters during a delayed model install and clears them for a fresh run',()=>{
  const data:DOMStringMap={}
  const log=new DisplayProof(data)
  const rays=new LineSegments(new BufferGeometry())
  log.observe(0,rays)
  const playback={}
  log.begin(playback)
  rays.geometry.setDrawRange(0,6)
  rays.onAfterRender(null!,new Scene(),new Camera(),rays.geometry,null!,null!)
  log.finish(new Vector3(),true,false)
  log.begin(playback)
  log.finish(new Vector3(),true,false)
  expect(data.beamTotals).toBe('3,0,0,0,0,0,0,0')
  log.begin({})
  log.finish(new Vector3(),true,false)
  expect(data.beamTotals).toBe('0,0,0,0,0,0,0,0')
})

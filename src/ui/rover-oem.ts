import * as T from 'three'
import type { RoverId } from '../shared/rover'

const route='/local-study/rover.glb'
const bytes=8166700
const checksum='6c64766a9c8caed1abefbb3c83c0c23dc0369c606f16f9e52204cda5765a957a'

function part(root:T.Object3D,name:string) {
  const node=root.getObjectByName(name)
  if (!node) throw Error('Missing rover joint '+name)
  return node
}

async function readStudy(url:string) {
  const response=await fetch(url,{
    mode:'same-origin',redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'
  })
  if (!response.ok || response.redirected || response.url && response.url!==url)
    throw Error('Rover study unavailable')
  const data=await response.arrayBuffer()
  if (data.byteLength!==bytes) throw Error('Unexpected rover size')
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',data))
  if (Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('')!==checksum)
    throw Error('Unexpected rover revision')

  const [{GLTFLoader},{MeshoptDecoder}]=await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js')
  ])
  const manager=new T.LoadingManager()
  manager.setURLModifier(()=>{throw Error('Unexpected rover resource')})
  const loader=new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
  loader.register(parser=>({
    name:'EmbeddedRoverStudy',
    async beforeRoot() {
      const {images,buffers,skins,animations,cameras}=parser.json
      if (images || skins || animations || cameras || buffers.some((buffer:{uri?:string})=>buffer.uri!==undefined))
        throw Error('Expected a self-contained rigid rover')
    }
  }))
  const gltf=await loader.parseAsync(data,'')
  // Both glTF scenes have Y-up wrappers. Their children are already Z-up.
  return {base:part(gltf.scene,'RoverBase'),badge:part(gltf.scenes[1],'Badge_S7')}
}

type Source=Awaited<ReturnType<typeof readStudy>>
let shared:Promise<Source>|undefined

/** One explicit, local-only load per page, including concurrent S6/S7 mounts. */
export function loadStudy(url?:string) {
  if (!url || typeof location==='undefined' ||
      !['http:','https:'].includes(location.protocol) ||
      !['127.0.0.1','localhost','[::1]'].includes(location.hostname)) return
  const local=location.origin+route
  if (url!==route && url!==local) return
  return shared??=readStudy(local)
}

/** Clone only the object hierarchy. The installed displays keep independent
 * joints and inventory IDs while sharing decoded materials and geometry. */
export function mountStudy(source:Source,id:RoverId,chassis:T.Group,optical:T.Group,sensors:T.Group[]) {
  const root=source.base.clone(true)
  root.visible=false
  const badge=part(root,'Badge_S6')
  if (id===7) {
    badge.removeFromParent()
    root.add(source.badge.clone(true))
  }
  const seat=part(root,'S70_Seat'),yaw=part(seat,'S70_Azimuth'),mirror=part(yaw,'S70_Mirror')
  const head=part(optical,'head'),face=part(head,'Mirror')
  const wheels=['FL','FR','RL','RR'].map(k=>{
    const steer=part(root,'Steer_'+k)
    return {steer,roll:part(steer,'Roll_'+k)}
  })
  root.userData.assetId=chassis.userData.assetId
  seat.userData.assetId=optical.userData.assetId
  for (const [i,name] of ['MID_Origin','Safety_Front','Safety_Rear'].entries())
    Object.assign(part(root,name).userData,sensors[i].userData)

  const local=new T.Matrix4()
  chassis.add(root)
  function sync(steerRad:number,rollRad:number) {
    // Chassis and seeded optical frame are siblings. The detailed seat
    // lives under the chassis, so convert their current poses exactly once.
    chassis.updateMatrix()
    optical.updateMatrix()
    local.copy(chassis.matrix).invert().multiply(optical.matrix)
    local.decompose(seat.position,seat.quaternion,seat.scale)
    for (const {steer,roll} of wheels) {
      steer.rotation.z=steerRad
      roll.rotation.y=rollRad
    }
    yaw.rotation.z=head.rotation.z
    mirror.rotation.y=face.rotation.y
  }
  return {root,sync}
}

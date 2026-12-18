import type { MeshBVH } from 'three-mesh-bvh'
import type { Vector3 } from 'three'
import { shellIds } from './containment'

export interface Witness {point:Vector3; face:number; contained?:boolean}

// loadSurface and rangerSurface feed unindexed triangle soup into MeshBVH.
// The tree permutes triplets of indices, leaving source vertices untouched.
export function originalFace(surface:MeshBVH,face:number) {
  return Math.floor(surface.geometry.index!.getX(3*face)/3)
}
export function stlId(name:string,surface:MeshBVH,face:number) {
  return name+' / STL face '+originalFace(surface,face)
}

/** Report one representative per connected surface, avoiding extra events
 * at seams. Connectivity is only needed for multi-triangle contacts. */
export function distinctSurfaces(surface:MeshBVH,points:Witness[]) {
  if(points.length<2) return points
  const ids=shellIds(surface)
  const seen=new Set<number>()
  return points.filter(({face})=>{
    const id=ids[face]
    if(seen.has(id)) return false
    seen.add(id)
    return true
  })
}

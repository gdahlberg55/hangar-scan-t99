import { DoubleSide, Ray, Vector3 } from 'three'
import type { MeshBVH } from 'three-mesh-bvh'

// Binary STL repeats the three vertices of every facet. Weld equal coordinates
// for connectivity only, leaving the measured surfaces and their indices intact.
// Face indices here follow the post-build BVH index, as do raycast hits.
const shells=new WeakMap<MeshBVH,Int32Array>()
export function shellIds(surface: MeshBVH) {
  const cached=shells.get(surface)
  if(cached) return cached
  const positions = surface.geometry.getAttribute('position')
  const indices = surface.geometry.index!
  const parent = Int32Array.from({ length: indices.count / 3 }, (_, i) => i)
  function root(i: number) {
    while (i !== parent[i]) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const vertices = new Map<string, number>()
  function vertex(index: number) {
    const i = indices.getX(index)
    const key = positions.getX(i) + ',' + positions.getY(i) + ',' + positions.getZ(i)
    const existing = vertices.get(key)
    if (existing !== undefined) return existing
    const id = vertices.size
    vertices.set(key, id)
    return id
  }
  const edges = new Map<number, number>()
  function join(a: number, b: number, face: number) {
    if (a === b) return
    const key = Math.min(a,b) * positions.count + Math.max(a,b)
    const neighbor = edges.get(key)
    if (neighbor === undefined) edges.set(key, face)
    else parent[root(face)] = root(neighbor)
  }
  for (let f = 0; f < parent.length; f++) {
    const a = vertex(3*f), b = vertex(3*f+1), c = vertex(3*f+2)
    join(a,b,f)
    join(b,c,f)
    join(c,a,f)
  }
  for (let i = 0; i < parent.length; i++) parent[i] = root(i)
  shells.set(surface,parent)
  return parent
}

// A centre must be enclosed by the same shell along all six rays. Combining
// parity across the whole file would turn two overlapping solids into a void.
export function containmentTest(object: MeshBVH) {
  const probe=containmentWitnesses(object)
  return (centre:Vector3)=>probe(centre)[0]?.point
}

export function containmentWitnesses(object: MeshBVH) {
  let ids: Int32Array | undefined
  return (centre: Vector3) => {
    if (!object.geometry.boundingBox!.containsPoint(centre)) return []
    let candidates: Set<number> | undefined
    let faces:number[]=[]
    for (const direction of [[1,0.31,0.13],[-0.21,1,0.38],[0.35,-0.29,1]]) {
      for (const sign of [1,-1]) {
        const ray = new Ray(centre, new Vector3(...direction).normalize().multiplyScalar(sign))
        const hits = object.raycast(ray, DoubleSide).sort((a,b) => a.distance - b.distance)
        if (!hits.length) return []
        // Build connectivity at most once, only for potential enclosures.
        ids ??= shellIds(object)
        const previous = new Map<number, number>()
        const first = new Map<number,number>()
        const odd = new Set<number>()
        for (const hit of hits) {
          const id = ids[hit.faceIndex!]
          if (candidates && !candidates.has(id)) continue
          if (hit.distance - (previous.get(id) ?? -Infinity) <= 1e-7) continue
          if(!previous.has(id)) first.set(id,hit.faceIndex!)
          previous.set(id, hit.distance)
          if (!odd.delete(id)) odd.add(id)
        }
        if (!odd.size) return []
        candidates = odd
        // Keep the nearest face of each surviving shell on the last
        // ray. The first face and the original centre stay unchanged.
        faces=[...first].filter(([id])=>odd.has(id)).map(([,face])=>face)
      }
    }
    return faces.map(face=>({point:centre,face,contained:true}))
  }
}

import { Box3, Line3, Matrix4, Mesh, Vector3 } from 'three'
import { MeshBVH, SAH } from 'three-mesh-bvh'
import { createFocusS70 } from '../../assets/products/focus-s70'
import { createVZ600i } from '../../assets/products/vz600i'
import type { Collision, MotionSample } from '../shared/contracts'
import { containmentTest, shellIds } from './containment'
import type { Installation } from './survey'
import { stlId, type Witness } from './contact-witness'
import { contactEvent, type ContactHit } from '../core/contact-record'

// Only build the product mesh if a swept-envelope screen finds a candidate.
function product(model: string) {
  const head = (model === 'FARO Focus S70' ? createFocusS70() : createVZ600i()).getObjectByName('head')
  if (!(head instanceof Mesh)) throw new Error('Missing scanner head geometry')
  const surface = new MeshBVH(head.geometry, { strategy: SAH, targetLeafSize: 5 })
  return { surface, inside: containmentTest(surface) }
}

function placement(unit: Installation) {
  return new Matrix4().makeRotationFromQuaternion(unit.rotation).setPosition(unit.origin)
}

// With no surface crossing, a connected target wholly inside the housing can
// be detected from one vertex. Only consider components within the sweep.
function witnesses(surface: MeshBVH, bounds: Box3) {
  const near = new Map<number, Witness>()
  surface.shapecast({
    intersectsBounds: box => box.intersectsBox(bounds),
    intersectsTriangle: (tri,i) => {
      if (bounds.containsPoint(tri.a)) near.set(i, {point:tri.a.clone(),face:i,contained:true})
    },
  })
  if (near.size < 2) return [...near.values()]
  const ids = shellIds(surface)
  const byShell = new Map<number, Witness>()
  for (const [i,p] of near) byShell.set(ids[i], p)
  return [...byShell.values()]
}

// MeshBVH transforms the second mesh into the first mesh's coordinates.
// The intersection segment supplies a point on the contacting surfaces.
function crossing(obstacle: MeshBVH, head: MeshBVH, transform: Matrix4, accepts?:(face:number)=>boolean) {
  const line = new Line3()
  let hit: Witness | undefined
  obstacle.bvhcast(head, transform, {
    intersectsTriangles(a,b,face) {
      if ((accepts && !accepts(face)) || !a.intersectsTriangle(b)) return false
      if (Math.abs(a.getNormal(new Vector3()).dot(b.getNormal(new Vector3()))) > 1 - 1e-12) {
        // Coplanar overlap has no unique intersection line.
        hit = {point:a.closestPointToPoint(b.a, new Vector3()),face}
      } else {
        a.intersectsTriangle(b, line)
        hit = {point:line.getCenter(new Vector3()),face}
      }
      return true
    },
  })
  return hit
}

type Probe = (id: number, yaw: number) => ContactHit | undefined
interface Pair {
  partA: string
  partB: string
  owners: number[]
  probes: Probe[]
  held: boolean
}

function test(pair: Pair, id: number, yaw: number) {
  for (const probe of pair.probes) {
    const hit = probe(id,yaw)
    if (hit) return hit
  }
}

function follow(pair: Pair, id: number, motion: MotionSample[], events: Collision[]) {
  for (let i = 1; i < motion.length; i++) {
    const a = motion[i-1], b = motion[i]
    const start = a.joints!.head, span = b.joints!.head - start
    // Same piecewise-linear yaw as playback. At most 0.220 mm of tip travel
    // between probes. Refine each observed onset by ten bisections.
    const steps = Math.ceil(Math.abs(span) * 1800 / Math.PI)
    for (let k = 1; k <= steps; k++) {
      let hi = k / steps
      let hit = test(pair,id,start + span*hi)
      if (hit && !pair.held) {
        let lo = (k-1) / steps
        for (let j = 0; j < 10; j++) {
          const mid = (lo+hi)/2
          const p = test(pair,id,start + span*mid)
          if (p) {
            hit = p
            hi = mid
          } else lo = mid
        }
        events.push(contactEvent(hit,a.timeS + (b.timeS-a.timeS)*hi))
      }
      pair.held = !!hit
    }
  }
}

export function headContacts() {
  const models = new Map<string, ReturnType<typeof product>>()
  function resolve(unit: Installation) {
    const key = unit.station.sensor.model
    if (!models.has(key)) models.set(key, product(key))
    return models.get(key)!
  }
  const pairs: Pair[] = []

  function watch(partA: string, partB: string, owners: number[], probe: Probe) {
    let pair = pairs.find(p => p.partA === partA && p.partB === partB)
    if (!pair) {
      pair = { partA, partB, owners, probes: [], held: false }
      pairs.push(pair)
    }
    pair.probes.push(probe)
  }

  function fixed(unit: Installation, name: string, other: string, surface: MeshBVH, bounds: Box3,
    counterpart:string|number[]) {
    const head = resolve(unit)
    const base = placement(unit)
    const points = witnesses(surface, bounds)
    const rotation = new Matrix4(), transform = new Matrix4()
    // A named link can span several convex pieces. In an STL every
    // disconnected shell needs its own held state and onset refinement.
    for(const key of typeof counterpart==='string'?[counterpart]:counterpart) {
      const ids=typeof key==='number'?shellIds(surface):undefined
      const accepts=(face:number)=>!ids || ids[face]===key
      const candidates=points.filter(p=>accepts(p.face))
      const pairKey=typeof key==='string'?key:other+' / shell '+key
      watch(name, pairKey, [unit.station.id], (_,yaw) => {
        transform.multiplyMatrices(base, rotation.makeRotationZ(yaw))
        let hit = crossing(surface, head.surface, transform,accepts)
        if (!hit && candidates.length) {
          transform.invert()
          hit=candidates.find(p => head.inside(p.point.clone().applyMatrix4(transform)))
        }
        if(hit) return {partA:name,partB:other,partAId:name,
          partBId:typeof key==='string'?key:stlId(other,surface,hit.face),
          position:hit.point.toArray(),witness:hit.contained?'containment':'surface'}
      })
    }
  }

  // Only reachable on alternative layouts with overlapping station sweeps.
  function peers(a: Installation, b: Installation, nameA: string, nameB: string) {
    const headA = resolve(a), headB = resolve(b)
    const baseA = placement(a), baseB = placement(b)
    watch(nameA, nameB, [a.station.id,b.station.id], (id,yaw) => {
      const poseA = baseA.clone().multiply(new Matrix4().makeRotationZ(id === a.station.id ? yaw : a.head))
      const poseB = baseB.clone().multiply(new Matrix4().makeRotationZ(id === b.station.id ? yaw : b.head))
      const relative = poseB.clone().invert().multiply(poseA)
      const hit=crossing(headB.surface, headA.surface, relative)
      if(hit) return {partA:nameA,partB:nameB,partAId:nameA,partBId:nameB,
        position:hit.point.applyMatrix4(poseB).toArray(),witness:'surface'}
    })
  }

  function startup(events: Collision[]) {
    for (const pair of pairs) {
      const hit = test(pair,pair.owners[0],0)
      pair.held = !!hit
      if (hit) events.push(contactEvent(hit,0))
    }
  }

  function during(id: number, motion: MotionSample[]) {
    const events: Collision[] = []
    for (const pair of pairs) {
      if (pair.owners.includes(id)) follow(pair,id,motion,events)
    }
    return events.sort((a,b) => a.timeS - b.timeS)
  }
  return { fixed, peers, startup, during }
}

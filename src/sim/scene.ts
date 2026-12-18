import {
  Box3, BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry,
  Matrix4, Plane, Quaternion, Triangle, Vector3,
} from 'three'
import { focusSpindle, focusSupport } from '../../assets/products/focus-s70'
import { rangerTriangles } from './ranger-contact'
import { RESERVED_ROVER_IDS } from '../shared/hybrid'
import type { BasePose, RoverId } from '../shared/rover'
import { readVertices } from './stl'
import { containmentWitnesses, shellIds } from './containment'
import { distinctSurfaces, stlId, type Witness } from './contact-witness'
import { contactEvent } from '../core/contact-record'
import { headContacts } from './head'
import { MeshBVH, SAH } from 'three-mesh-bvh'
import type { Collision, Fiducial } from '../shared/contracts'
import type { Installation } from './survey'

function tree(vertices: Float32Array) {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(vertices, 3))
  return new MeshBVH(geometry, { strategy: SAH, targetLeafSize: 5 })
}

export function loadSurface(bytes: ArrayBuffer) {
  const xyz = readVertices(bytes)
  // Drop imported groups and normals. Winding and shading never gate sensing.
  return { xyz, bvh: tree(xyz) }
}

interface Part {
  name: string
  owner: number
  scanner: boolean
  head?: Installation
  triangles: Float32Array
  bounds: Box3
  planes: Plane[]
  wall?: Plane
}

// The same local planes are used for scanner parts and target backs.
function convex(geometry: BufferGeometry, transform: Matrix4) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  const vertices = g.getAttribute('position')
  const tri = new Triangle()
  const planes: Plane[] = []
  // Form clip planes before float32 world rounding perturbs small details.
  for (let i = 0; i < vertices.count; i += 3) {
    tri.setFromAttributeAndIndices(vertices, i, i+1, i+2)
    const plane = tri.getPlane(new Plane())
    if (plane.normal.lengthSq() > 0 && !planes.some(p => p.normal.dot(plane.normal) > 1 - 1e-9))
      planes.push(plane)
  }
  for (const plane of planes) plane.applyMatrix4(transform)
  g.applyMatrix4(transform)
  g.computeBoundingBox()
  return { triangles: vertices.array as Float32Array, bounds: g.boundingBox!, planes }
}

// Nominal 0.20 m sphere seats in the C survey. A 24 mm stem is a provisional
// obstruction allowance. Free-standing calibration fixtures have no wall seat.
function targetSeats(targets: Fiducial[]) {
  const seats: Part[] = []
  for (const [i, target] of targets.entries()) {
    const [x,y,z] = target.position
    const axis = Math.abs(40 - Math.abs(x) - 0.2) < 1e-6 ? new Vector3(Math.sign(x),0,0)
      : Math.abs(36 - Math.abs(y) - 0.2) < 1e-6 ? new Vector3(0,Math.sign(y),0) : undefined
    if (!axis) continue
    const stem = new CylinderGeometry(0.012,0.012,0.152,16).translate(0,0.124,0)
      .applyQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0,1,0),axis))
    const transform = new Matrix4().makeTranslation(x,y,z)
    const wall = new Plane(axis,-0.2).applyMatrix4(transform)
    seats.push({ name: target.id + ' seat', owner: -1-i, wall, scanner: false, ...convex(stem,transform) })
  }
  return seats
}

// Clearance allowances are not physical walls. Only the head sweeps a full circle.
function installedParts(unit: Installation) {
  const { station, origin, rotation } = unit
  const parts: Part[] = []
  const q = new Quaternion(...station.pose.quaternion)
  const anchor = new Vector3(...station.pose.position)
  const mount = new Matrix4().makeRotationFromQuaternion(q).setPosition(anchor)
  const model = station.sensor.model
  const instrument = new Matrix4().makeRotationFromQuaternion(rotation).setPosition(origin)
  const focus = model === 'FARO Focus S70'
    ? focusSupport(station.pose,mount.clone().invert().multiply(instrument)) : undefined
  const wall = (focus?.attachment ?? new Plane(new Vector3(1,0,0), 1)).applyMatrix4(mount)
  function add(label: string, geometry: BufferGeometry, scanner = false) {
    parts.push({
      name: station.name + ' #' + station.id + ' ' + label, owner: station.id, scanner,
      ...convex(geometry,scanner ? instrument : mount),
      wall: scanner ? undefined : wall,
    })
  }
  // Circumscribe each circular section to avoid cutting into the modeled
  // product. The largest RIEGL head radius is under 124.209 mm.
  function disc(radius: number, length: number, segments = 32) {
    const r = radius / Math.cos(Math.PI / segments)
    return new CylinderGeometry(r,r,length,segments)
  }
  if (focus) {
    // Circumscribe the 102.4 × 229.4 mm housing through a full yaw.
    add(model,disc(0.12561,0.1777,64).rotateX(Math.PI/2).translate(0,0,-0.04165),true)
    parts[0].head = unit
    add(model + ' spindle',focusSpindle(),true)
    for (const { label, geometry } of focus.pieces) add(label,geometry)
    return parts
  }
  add(model, disc(0.12425,0.281,64).rotateX(Math.PI/2).translate(0,0,-0.0505), true)
  parts[0].head = unit
  for (const [radius,length,z] of [[0.059,0.004,-0.213],[0.064,0.018,-0.202],[0.062,0.002,-0.192]]) {
    add(model + ' quick mount', disc(radius,length).rotateX(Math.PI/2).translate(0,0,z), true)
  }
  for (const y of [-0.012,0.012]) {
    const label = model + (y > 0 ? ' left connector' : ' right connector')
    for (const [radius,length,x] of [[0.008,0.009,0.064],[0.006,0.003,0.069],[0.004,0.002,0.071]]) {
      add(label, disc(radius,length).rotateZ(Math.PI/2).translate(x,y,-0.202), true)
    }
  }
  add('deck', new BoxGeometry(1.1,0.21,0.02).translate(-0.45,0,-0.225))
  add('wall plate', new BoxGeometry(0.025,0.21,0.5).translate(-0.9875,0,-0.4))
  for (const y of [-0.075,0.075]) {
    const side = y > 0 ? 'left' : 'right'
    add(side + ' stay', new BoxGeometry(Math.hypot(0.895,0.375),0.04,0.04)
      .rotateY(-Math.atan2(0.375,0.895)).translate(-0.5275,y,-0.4225))
    for (const z of [-0.185,-0.565]) {
      add(side + (z > -0.2 ? ' upper bolt' : ' lower bolt'),
        new CylinderGeometry(0.011,0.011,0.008,24).rotateZ(Math.PI/2).translate(-0.971,y,z))
    }
  }
  return parts
}

// Clip each broad-phase triangle against the convex part. This also detects
// crossing sheets with no nearby vertices, tangencies and enclosed triangles.
function contacts(part: Part, surface: MeshBVH, mode:'first'|'Hangar'|'Object'='first') {
  const points:Witness[]=[]
  const tolerance = 0.000005 // float32 world coordinates, metres
  const bounds = part.bounds.clone().expandByScalar(tolerance)
  surface.shapecast({
    intersectsBounds: box => bounds.intersectsBox(box),
    intersectsTriangle: (triangle,face) => {
      if (!bounds.intersectsTriangle(triangle)) return false
      let polygon = [triangle.a, triangle.b, triangle.c]
      for (const plane of part.planes) {
        const clipped: Vector3[] = []
        let prev = polygon[polygon.length - 1]
        let d0 = plane.distanceToPoint(prev) - tolerance
        for (const next of polygon) {
          const d1 = plane.distanceToPoint(next) - tolerance
          if ((d0 > 0) !== (d1 > 0)) clipped.push(prev.clone().lerp(next, d0 / (d0 - d1)))
          if (d1 <= 0) clipped.push(next)
          prev = next
          d0 = d1
        }
        if (!clipped.length) return false
        polygon = clipped
      }
      // Only the mounting face against the wall is intentional.
      const hit = polygon.find(p => mode!=='Hangar' || !part.wall || Math.abs(part.wall.distanceToPoint(p)) > 2*tolerance)
      if (!hit) return false
      points.push({point:hit.clone(),face})
      return mode==='first'
    },
  })
  return distinctSurfaces(surface,points)
}

function contact(part:Part,surface:MeshBVH) {
  return contacts(part,surface)[0]
}

function sphereContacts(surface:MeshBVH,centre:Vector3,limit:number):Witness[] {
  // Preserve the original threshold and nearest witness. On a hit, keep
  // the nearest triangle of each additional shell inside the same sphere.
  const close=surface.closestPointToPoint(centre,undefined,0,limit)
  if(!close || close.distance>limit) return []
  const points=[{point:close.point,face:close.faceIndex}]
  surface.shapecast({
    intersectsBounds:box=>box.distanceToPoint(centre)<=limit,
    intersectsTriangle:(tri,face)=>{
      const point=tri.closestPointToPoint(centre,new Vector3())
      if(face!==close.faceIndex && point.distanceTo(centre)<=limit) points.push({point,face})
      return false
    },
  })
  return points.sort((a,b)=>a.point.distanceToSquared(centre)-b.point.distanceToSquared(centre))
}

export function prepareRig(units: Installation[], map: MeshBVH, object?: MeshBVH, targets: Fiducial[] = []) {
  const parts = units.flatMap(installedParts).concat(targetSeats(targets))
  const collisions: Collision[] = []
  const enclosed = object ? containmentWitnesses(object) : () => []
  const ordinals=new Map<string,number>()
  const ids=new Map(parts.map(part=>{
    const n=(ordinals.get(part.name)??0)+1
    ordinals.set(part.name,n)
    // The stepped scanner connectors and quick mount each use several
    // convex pieces for one link. Repeated supports are separate parts.
    return [part,part.scanner?part.name:part.name+' ['+n+']']
  }))
  for (const target of targets) {
    const centre = new Vector3(...target.position), radius = target.diameterM/2
    for (const [name, surface] of [['Hangar',map],['Object',object]] as const) {
      if (!surface) continue
      const points=sphereContacts(surface,centre,radius+1e-6)
      if(surface===object) points.push(...enclosed(centre))
      for(const hit of distinctSurfaces(surface,points))
        collisions.push(contactEvent({partA:target.id,partB:name,position:hit.point.toArray(),
          partAId:target.id,partBId:stlId(name,surface,hit.face),witness:hit.contained?'containment':'surface'},0))
    }
  }
  const heads = headContacts()
  const recorded=new Set<string>()
  function record(part: Part, other: 'Object'|'Hangar'|Part, hit?: Witness) {
    if(!hit) return
    const partB=typeof other==='string'?other:other.name
    const surface=other==='Object'?object!:map
    const partBId=typeof other==='string'?stlId(other,surface,hit.face):ids.get(other)!
    const key=JSON.stringify([ids.get(part),typeof other==='string'?[other,shellIds(surface)[hit.face]]:partBId])
    if(recorded.has(key)) return
    recorded.add(key)
    collisions.push(contactEvent({partA:part.name,partB,position:hit.point.toArray(),
      partAId:ids.get(part)!,partBId,witness:hit.contained?'containment':'surface'},0))
  }
  for (const [i,part] of parts.entries()) {
    if (part.head) {
      // The solid central housing contains the optical origin for all yaw
      // angles. Complete enclosure therefore persists throughout the run.
      const inside=enclosed(part.head.origin)
      for(const hit of inside) record(part,'Object',hit)
      for(const [name,surface] of [['Object',object],['Hangar',map]] as const) {
        if(!surface) continue
        const candidates=contacts(part,surface,name)
        if(!candidates.length) continue
        const shells=shellIds(surface)
        const held=new Set(name==='Object'?inside.map(h=>shells[h.face]):[])
        const moving=candidates.map(h=>shells[h.face]).filter(id=>!held.has(id))
        if(moving.length) heads.fixed(part.head,part.name,name,surface,part.bounds,moving)
      }
    } else {
      for(const hit of contacts(part,map,'Hangar')) record(part,'Hangar',hit)
      if (object) {
        for(const hit of contacts(part,object,'Object')) record(part,'Object',hit)
        for(const hit of enclosed(part.bounds.getCenter(new Vector3()))) record(part,'Object',hit)
      }
    }
    for (const other of parts.slice(0,i)) {
      if (part.owner === other.owner || !part.bounds.intersectsBox(other.bounds)) continue
      if (part.head && other.head) {
        heads.peers(part.head,other.head,part.name,other.name)
      } else if (part.head || other.head) {
        const [moving, fixed] = part.head ? [part,other] : [other,part]
        const surface = tree(fixed.triangles)
        if (contact(moving,surface) || contact(fixed,tree(moving.triangles)))
          heads.fixed(moving.head!,moving.name,fixed.name,surface,moving.bounds,ids.get(fixed)!)
      } else {
        record(part, other, contact(part, tree(other.triangles)) ?? contact(other, tree(part.triangles)))
      }
    }
  }

  // Exempt the firing unit's own housing and base (below its elevation
  // range). The shelf, fasteners and other stations still intercept rays.
  function occluders(id:number,bases?:Record<RoverId,BasePose>,seed?:number,steering?:Record<RoverId,number>) {
    const visible = parts.filter(p => !p.scanner || p.owner !== id).map(p=>p.triangles)
    // Share the seeded body, steering and scanner envelope with the
    // swept-contact model. Only the emitting sensor omits its own housing.
    if (bases) for (const owner of RESERVED_ROVER_IDS)
      visible.push(rangerTriangles(owner,bases[owner],steering?.[owner]??0,seed!,owner===id?'S70':undefined))
    const xyz = new Float32Array(visible.reduce((n,p) => n + p.length, 0))
    let offset = 0
    for (const p of visible) {
      xyz.set(p, offset)
      offset += p.length
    }
    return tree(xyz)
  }
  heads.startup(collisions)
  return { collisions, occluders, during: heads.during }
}

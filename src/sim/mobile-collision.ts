import { Box3, Line3, Triangle, Vector3 } from 'three'
import type { MeshBVH } from 'three-mesh-bvh'
import type { GroundCapsule } from '../shared/ground-kinematics'
import type { MobileContact } from '../shared/mobile'
import { containmentTest } from './containment'

type Hit = Omit<MobileContact, 'kind' | 'timeS'>
const epsilon = 5e-6 // float32 STL roundoff on the hangar scale
const wheel = (name: string) => name.endsWith(' wheel')
const floor = (tri: Triangle) => Math.max(Math.abs(tri.a.z), Math.abs(tri.b.z), Math.abs(tri.c.z)) < epsilon

/** Require a supported disc under the ENTIRE wheel contact line and its
 * swept allowance. Interior coplanar seams with triangles on both sides
 * are safe to cross. Unresolved seams and free edges bound support. */
export function floorSupport(vertices: Float32Array) {
  const triangles: { tri: Triangle, perimeter: Line3[] }[] = []
  const edges = new Map<string, { line: Line3, sides: number }>()
  for (let i = 0; i < vertices.length; i += 9) {
    const pts = [0, 3, 6].map(offset => new Vector3().fromArray(vertices, i + offset))
    const tri = new Triangle(pts[0], pts[1], pts[2])
    if (!floor(tri) || !tri.getArea()) continue
    for (const p of pts) p.z = 0
    const perimeter = pts.map((p, j) => new Line3(p, pts[(j + 1) % 3]))
    triangles.push({ tri, perimeter })
    for (let j = 0; j < 3; j++) {
      const a = pts[j], b = pts[(j + 1) % 3], c = pts[(j + 2) % 3]
      const key = [a.toArray().join(','), b.toArray().join(',')].sort().join('/')
      const item = edges.get(key) ?? { line: new Line3(a, b), sides: 0 }
      const { start, end } = item.line
      const area = (end.x - start.x) * (c.y - start.y) - (end.y - start.y) * (c.x - start.x)
      item.sides |= area > 0 ? 1 : 2
      edges.set(key, item)
    }
  }
  const boundary = [...edges.values()].filter(e => e.sides !== 3)
  const point = new Vector3()
  return (parts: GroundCapsule[], movementM: number) => {
    const wheels = parts.filter(p => wheel(p.name))
    return wheels.length === 4 && wheels.every(p => {
      const axis = new Line3(new Vector3(...p.a), new Vector3(...p.b))
      const center = axis.getCenter(new Vector3()).setZ(0)
      const clearance = axis.distance() / 2 + epsilon + movementM
      const outside = (line: Line3) => line.closestPointToPoint(center, true, point).distanceTo(center) > clearance
      let covered = false
      for (const { tri, perimeter } of triangles) {
        if (!tri.containsPoint(center)) continue
        covered = true
        // A wall's overlapping horizontal bottom face cannot punch a hole
        // through an uninterrupted floor triangle that covers this disc.
        if (perimeter.every(outside)) return true
      }
      return covered && boundary.every(({ line }) => outside(line))
    })
  }
}

export function contactOnsets() {
  let previous = new Set<string>()
  return (timeS: number, hits: Hit[]): MobileContact[] => {
    const active = new Set<string>()
    const events: MobileContact[] = []
    for (const hit of hits) {
      const key = [hit.partA, hit.partB].sort().join('/')
      if (!previous.has(key) && !active.has(key)) events.push({ ...hit, kind: 'contact', timeS })
      active.add(key)
    }
    previous = active
    return events
  }
}

// Rigid chassis assembly and intentional overlaps at adjacent pivots. The
// outer wrist axes always have at least 99.7 mm axial separation. Their
// enlarged end caps overlap near wrist 2. All nonadjacent links and the
// moving tool vs arm and drive are still checked independently.
const rigid = new Set(['chassis', 'scout post', 'scout bracket', 'scout cable', 'Mid-360', 'pedestal'])
const fixed = (name: string) => rigid.has(name) || wheel(name)
const joints = [
  ['pedestal', 'shoulder'], ['shoulder', 'upper arm'], ['upper arm', 'elbow'],
  ['elbow', 'forearm'], ['forearm', 'wrist 1'], ['wrist 1', 'wrist 2', 'wrist 3'],
  ['wrist 3', 'tool adapter', 'tool cable', 'PhoXi M'],
]
function attached(a: string, b: string) {
  return a === b || (fixed(a) && fixed(b)) || joints.some(group => group.includes(a) && group.includes(b))
}

// Two finite segments, including skew, parallel and degenerate cases.
function overlap(a: Line3, b: Line3, ra: number, rb: number) {
  const u = a.delta(new Vector3()), v = b.delta(new Vector3())
  const w = a.start.clone().sub(b.start)
  const aa = u.dot(u), ab = u.dot(v), bb = v.dot(v), aw = u.dot(w), bw = v.dot(w)
  const det = aa * bb - ab * ab
  const clamp = (x: number) => Math.max(0, Math.min(1, x))
  let s = det > 0 ? clamp((ab * bw - bb * aw) / det) : 0
  const t = bb ? clamp((ab * s + bw) / bb) : 0
  s = aa ? clamp((ab * t - aw) / aa) : 0
  const p = a.at(s, u), q = b.at(t, v)
  if (p.distanceTo(q) <= ra + rb + epsilon) return p.lerp(q, ra / (ra + rb))
}

function surfaceContact(tree: MeshBVH, axis: Line3, radius: number, bounds: Box3, supportedWheel: boolean) {
  const point = new Vector3()
  const hit = tree.shapecast({
    intersectsBounds: box => bounds.intersectsBox(box),
    intersectsTriangle: tri => {
      if (supportedWheel && floor(tri)) return false
      return tri.closestPointToSegment(axis, point) <= radius
    },
  })
  if (hit) return point
}

/** Inflation is a bound on displacement from the tested midpoint throughout
 * one interval. During a drive the whole rig is rigid. During joint motion
 * the drive and scout are stationary. Enclosure is needed only at startup,
 * since subsequent entry must cross a face. */
export function collisionWorld(map: MeshBVH, object?: MeshBVH) {
  const enclosed = object && containmentTest(object)
  return (parts: GroundCapsule[], mode: 'initial' | 'drive' | 'arm' = 'initial', inflation = 0): Hit[] => {
    const hits: Hit[] = []
    const shapes = parts.map(part => {
      const axis = new Line3(new Vector3(...part.a), new Vector3(...part.b))
      const stationary = mode === 'arm' && fixed(part.name)
      const radius = part.radiusM + epsilon + (stationary ? 0 : inflation)
      const bounds = new Box3().setFromPoints([axis.start, axis.end]).expandByScalar(radius)
      return { ...part, axis, radius, bounds, stationary }
    })
    for (let i = 0; i < shapes.length; i++) {
      const p = shapes[i]
      if (p.stationary) continue
      const record = (partB: string, point?: Vector3) => {
        if (point) hits.push({ partA: p.name, partB, position: point.toArray() })
      }
      record('Hangar', surfaceContact(map, p.axis, p.radius, p.bounds, wheel(p.name)))
      if (object && object.geometry.boundingBox!.intersectsBox(p.bounds)) {
        record('Object', surfaceContact(object, p.axis, p.radius, p.bounds, false) ??
          (mode === 'initial' ? enclosed!(p.axis.getCenter(new Vector3())) : undefined))
      }
      if (mode === 'drive') continue
      for (let j = 0; j < shapes.length; j++) {
        const q = shapes[j]
        if ((j >= i && !q.stationary) || !p.bounds.intersectsBox(q.bounds) || attached(p.name, q.name)) continue
        record(q.name, overlap(p.axis, q.axis, p.radius, q.radius))
      }
    }
    return hits
  }
}

/**
 * Original simulation equivalent, local +X forward, +Z spindle, metres.
 * Focus S manual (2018) figs. 10-1/2, pp. 148–149. Use the 135.5 mm
 * reference as optical height. Housing details and supports are estimates.
 * The 3/8–16 centre is fixed. The four off-axis M5 sites rotate with the body.
 */
import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute,
  Group, Matrix4, Mesh, MeshStandardMaterial, Plane, Quaternion, Vector3,
} from 'three'
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Pose } from '../../src/shared/contracts'

const charcoal = 0x34393e, rubber = 0x1e2225, silver = 0xb6bec2, blue = 0x235474
export function focusSpindle() {
  return new CylinderGeometry(0.03355,0.03355,0.005,40).rotateX(Math.PI/2).translate(0,0,-0.133)
}

export function createFocusS70() {
  const rig = new Group()
  rig.name = 'FARO Focus S70'
  const base = new Mesh(focusSpindle(), new MeshStandardMaterial({ color: silver }))
  base.name = 'spindle'
  const pieces: BufferGeometry[] = []
  function add(g: BufferGeometry, tint: number, x: number, y: number, z: number) {
    const geom = g.index ? g.toNonIndexed() : g
    const colors = new Float32Array(3 * geom.getAttribute('position').count)
    const color = new Color(tint)
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i)
    geom.setAttribute('color', new Float32BufferAttribute(colors, 3))
    pieces.push(geom.translate(x,y,z))
  }
  function panel(x: number, y: number, z: number, dx: number, dy: number, dz: number,
    color: number, radius = 0) {
    add(radius ? new RoundedBoxGeometry(dx,dy,dz,2,radius) : new BoxGeometry(dx,dy,dz), color, x,y,z)
  }
  // Dimensions below in mm. U-shaped rotating housing with recessed mirror.
  panel(0,0,-114.5,90,103,32,charcoal,5)
  add(new CylinderGeometry(29,29,72,48), rubber, 0,0,0)
  add(new CylinderGeometry(26,26,3,48).rotateZ(Math.PI/2).rotateY(-Math.PI/4),
    0x889fae,18,0,18)
  for (const side of [-1,1]) {
    const y = side * 74.1
    // Recess the dark case under the 102.4 mm fascia and side screen.
    panel(0,y,-41.65,101.6,80.4,177.7,charcoal,5.5)
    for (const face of [-1,1]) {
      panel(face*50.8,y,-45,0.8,74,49,blue)
      for (const z of [-100,21])
        add(new CylinderGeometry(3,3,1,12).rotateZ(Math.PI/2),silver,face*50.7,side*40,z)
    }
    for (let i=-4; i<=4; i++) panel(i*7,side*114.45,-84,3,0.5,19,rubber)
    for (const x of [-25,25]) add(new CylinderGeometry(6.5,6.5,1,20)
      .rotateX(Math.PI/2),rubber,x,side*37.5,-130)
    add(new CylinderGeometry(29.5,29.5,3,36),silver,0,side*32,0)
  }
  panel(0,-114.1,-16,74,1,108,rubber)
  panel(0,-114.6,-16,65,0.2,92,0x182c3e)
  panel(0,114.1,-20,77,1,123,rubber)
  panel(0,114.5,-20,73,0.4,118,charcoal)
  const head = new Mesh(mergeGeometries(pieces).scale(0.001,0.001,0.001),
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.53, metalness: 0.13 }))
  head.name = 'head'
  rig.add(base, head)
  return rig
}

/** Same convex pieces for display, contact and beam interception. The
 * installation uses the nominal anchor with a seated instrument tolerance.
 * No attachment, structural load or fan clearance certification is implied. */
export function focusSupport(pose: Pose, seat = new Matrix4()) {
  const pieces: { label: string; geometry: BufferGeometry }[] = []
  function add(label: string, geometry: BufferGeometry) { pieces.push({ label, geometry }) }
  function post(label: string, radius: number, from: number, to: number, x = 0) {
    add(label, new CylinderGeometry(radius,radius,to-from,24).rotateX(Math.PI/2).translate(x,0,-(to+from)/2))
  }
  const rotation = new Quaternion(...pose.quaternion)
  const up = new Vector3(0,0,1)
  const inverted = up.clone().applyQuaternion(rotation).z < 0
  let attachment: Plane
  // Seat the lock rigidly against the stationary spindle. The transition
  // bridges its shifted, tilted end to the fixed shelf or suspension tube.
  // Seat maps the actual instrument frame into the nominal support frame.
  add('spindle lock',new CylinderGeometry(0.030,0.030,0.0195,24)
    .rotateX(Math.PI/2).translate(0,0,-0.14525).applyMatrix4(seat))
  const rings: Vector3[] = []
  for (let i=0; i<24; i++) {
    const a = i*Math.PI/12, x = 0.049*Math.sin(a), y = 0.049*Math.cos(a)
    rings.push(new Vector3(x,y,-0.155).applyMatrix4(seat), new Vector3(x,y,-0.183))
  }
  add('transition',new ConvexGeometry(rings))
  if (inverted) {
    // Supplied gable rises from 24 m at ±36 m to 31 m at the ridge.
    const [,y,z] = pose.position
    const reach = 31 - Math.abs(y)*7/36 - z
    const normal = new Vector3(0,-Math.sign(y)*7/36,-1).normalize().applyQuaternion(rotation.invert())
    const anchor = new Vector3(0,0,-reach)
    attachment = new Plane().setFromNormalAndCoplanarPoint(normal, anchor)
    const plate = new BoxGeometry(0.2,0.2,0.02).translate(0,0,0.01)
      .applyQuaternion(new Quaternion().setFromUnitVectors(up,normal))
    add('roof plate',plate.translate(0,0,-reach))
    post('upper coupling',0.045,reach-0.105,reach-0.010)
    post('suspension tube',0.028,0.183,reach-0.105)
    post('cable',0.006,0.177,reach-0.096,0.036)
    post('restraint',0.004,0.177,reach-0.096,-0.036)
  } else {
    attachment = new Plane(new Vector3(1,0,0),0.4)
    add('wall plate',new BoxGeometry(0.020,0.2,0.4).translate(-0.390,0,-0.32))
    add('shelf',new BoxGeometry(0.46,0.2,0.018).translate(-0.15,0,-0.192))
    for (const y of [-0.070,0.070]) {
      add(y > 0 ? 'left brace' : 'right brace', new BoxGeometry(Math.hypot(0.33,0.26),0.032,0.032)
        .rotateY(-Math.atan2(0.26,0.33)).translate(-0.215,y,-0.331))
      for (const z of [-0.151,-0.489]) add('anchor',new CylinderGeometry(0.009,0.009,0.01,16)
        .rotateZ(Math.PI/2).translate(-0.375,y,z))
    }
    add('cable',new CylinderGeometry(0.006,0.006,0.34,12)
      .rotateZ(Math.PI/2).translate(-0.21,0,-0.174))
  }
  return { pieces, attachment }
}

export function createFocusMount(pose: Pose, seat = new Matrix4()) {
  const mount = new Group()
  const material = new MeshStandardMaterial({ color: 0x718293, metalness: 0.35 })
  for (const { label, geometry } of focusSupport(pose,seat).pieces) {
    const part = new Mesh(geometry, material)
    part.name = label
    mount.add(part)
  }
  return mount
}

/** Original viewer meshes. Local +X forward, +Z up. Millimetres here,
 * metres in the scene. Detail profiles and finishes are illustrative.
 * Never use these for ray casting, clearance or mechanical fit. */
import { BoxGeometry, BufferGeometry, CylinderGeometry, Group, LatheGeometry, Mesh, Vector2 } from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { rangerSpec as s } from '../../config/ranger'

type Paint=(name:string,geometry:BufferGeometry,color:number)=>Mesh
const charcoal=0x292f35, black=0x13191f, silver=0xb7c4cc, yellow=0xf6c311
const halfPi=Math.PI/2
const box=(x:number,y:number,z:number,r=0)=>r ? new RoundedBoxGeometry(x,y,z,2,r) : new BoxGeometry(x,y,z)
const disc=(r:number,h:number)=>new CylinderGeometry(r,r,h,40).rotateX(halfPi)
const turn=(profile:number[][])=>new LatheGeometry(profile.map(([r,z])=>new Vector2(r,z)),64).rotateX(halfPi)
const repeat=(n:number,make:(i:number)=>BufferGeometry)=>mergeGeometries(Array.from({length:n},(_,i)=>make(i)))

function assembly(name:string,paint:Paint) {
  const group=new Group()
  group.name=name
  function add(label:string,g:BufferGeometry,color:number,x=0,y=0,z=0) {
    group.add(paint(label,g.translate(x,y,z).scale(.001,.001,.001),color))
  }
  return {group,add}
}

// Livox MID datum is -47..+13 mm. Translate the original authored detail
// once in the local frame. Its optical parent and field stay at the origin.
function mid360(paint:Paint) {
  const {group:body,add}=assembly('MID-360 housing',paint)
  add('seat',box(65,65,3.3,1.6),silver,0,0,-36.15)
  add('casting',box(55,55,24,4),0x77848c,3,0,-23.5)
  add('end cover',box(5,60,25,2.4),silver,30,0,-23)
  for(const sign of [-1,1]) {
    add('socket shoulder',box(12,19,25,3),silver,-26.5,sign*20,-23)
    add('cooling ribs',repeat(9,i=>box(4.5,11,24-Math.abs(i-4),2)
      .translate((i-4)*6,sign*27,-22.7-Math.abs(i-4)/2)),silver)
  }
  add('M12 flange',box(2,21,20,1),charcoal,-24.5,0,-23.7)
  add('MID-360 connector',turn([[4.7,-40.3],[6,-40.3],[6,-25]]).rotateY(halfPi),silver,0,0,-23.75)
  add('socket',disc(5,.5).rotateY(halfPi),black,-40,0,-23.75)
  // Recess marks on the underside at the 48 x 36 M3 pattern.
  add('fixing seats',repeat(4,i=>disc(1.5,.2).translate(i<2?-24:24,i%2?-18:18,0)),black,0,0,-37.9)
  add('locating hole',disc(1.5,.2),black,0,-16,-37.9)
  add('locating slot',box(3,5,.2),black,0,23,-37.9)
  add('collar',turn([[0,-12],[24,-12],[25,-10],[25,-5],[22,-4.5],[0,-4.5]]),charcoal)
  add('collar ribs',repeat(44,i=>box(1.3,1.7,4).translate(25,0,-7.5).rotateZ(i*Math.PI/22)),0x697880)
  const {group:window,add:glass}=assembly('MID-360 window',paint)
  glass('dome',turn([[22,-5],[22,-2],[21.9,1],[21.4,5],[20.7,7],[20,9],[18,13],[15,17],[11,20],[8,21.5],[0,21.5]]),0x1d2835)
  glass('crown',disc(8,.5),charcoal,0,0,21.75)
  for(const part of [body,window]) {
    for(const child of part.children) (child as Mesh).geometry.translate(0,0,-.009)
    part.position.fromArray(s.midOriginM)
    part.rotation.y=s.midPitchRad
  }
  return [body,window]
}

// SICK 1075843, MICS3-AAAZ55AZ1P01 data sheet p. 5. Keep the existing
// provisional beam height and centred footprint. The display and unlit
// indicators are static. The rear plug is a flush detail with no lead.
function microScan3(paint:Paint,sign:number) {
  const name=sign>0?'front microScan3 ':'rear microScan3 '
  const {group:body,add}=assembly(name+'body',paint)
  add('lower casting',box(105,111.4,75.6,10),yellow,0,0,-60.3)
  add('shoulder',box(107,111,10,4),yellow,0,0,-24.5)
  add('gasket',box(104,109,3,1.4),charcoal,0,0,-19.5)
  add('face',box(6,88,59,3),charcoal,51.2,0,-59)
  add('bezel',mergeGeometries([-1,1].flatMap(side=>[
    box(1.8,41,2.5,.5).translate(0,0,side*14.75),
    box(1.8,2.5,27,.5).translate(0,side*19.25,0),
  ])),black,54.65,16,-61)
  add(name+'display',box(1,36,27,.4),0x456174,54.25,16,-61)
  add(name+'indicators',repeat(4,i=>box(1.5,6,3,.7).translate(54.75,2+i*9,-39)),0x91a4ae)
  for(const y of [-32,-17]) for(const z of [-53,-68]) {
    add('control button',box(2.5,12,12,1.2),0x88959b,54.3,y,z)
  }
  add(name+'system plug',box(7,58,51,3),charcoal,-51,0,-59)
  add('cable entry',disc(10,3).rotateY(halfPi),black,-54.05,0,-62)
  // Batch the fixed seat patterns per instrument, keeping each face at
  // its original coordinates and the display within its draw budget.
  for(const side of [-1,1])
    add('rear fixing boss',box(7.5,13,60,3),yellow,-51.25,42.5*side,-60)
  add('M5 seat',repeat(4,i=>disc(2.5,1).rotateY(halfPi)
    .translate(-55.05,i<2?-42.5:42.5,i%2?-80:-40)),black)
  add('side seat',repeat(4,i=>new CylinderGeometry(3,3,1,16)
    .translate(-24,i<2?-55.5:55.5,i%2?-80:-40)),charcoal)
  const {group:window,add:glass}=assembly(name+'window',paint)
  glass('optical hood',turn([[0,-18],[49.75,-18],[49.75,-14],[49,-11],[47.5,20],[47.5,24],[49,27],[0,27]]),0x1b2631)
  const {group:cap,add:top}=assembly(name+'cap',paint)
  top('rim',turn([[0,27],[49,27],[49.75,28],[49.75,31],[47,34],[44,35],[0,35]]),charcoal)
  top('lid',turn([[43,35],[43,36.7],[22,36.7],[20,37],[0,37]]),0x56616a)
  top('radial detail',repeat(24,i=>box(10,1.6,1).translate(36,0,36.5).rotateZ(i*Math.PI/12)),black)
  const [x,y,z]=s.sickOriginM
  for(const part of [body,window,cap]) {
    part.position.set(sign*x,sign*y,z)
    part.rotation.z=sign>0?Math.PI/4:-3*Math.PI/4
  }
  return [body,window,cap]
}

export function rangerSensors(paint:Paint) {
  return [...mid360(paint),...microScan3(paint,1),...microScan3(paint,-1)]
}

// Ranger Mini 3.0 manual fig. 2.1, AgileX V3 xacro 49e93b4. Show only
// the inboard relief inside the moving wheel proxy. Leave the 1 mm gap
// between its 200 mm crown and the fixed steering hub at 201 mm open.
export function steeringSupport(paint:Paint,side:number) {
  const {group,add}=assembly('steering support',paint)
  const y=-side*38.4
  add('axle seat',new CylinderGeometry(23,23,2.8,32),0x77878f,0,y,0)
  add('upright',box(32,2.5,98,1),silver,0,y,49)
  add('rib',box(14,.7,74,.3),0x758894,0,-side*39.55,59)
  return group
}

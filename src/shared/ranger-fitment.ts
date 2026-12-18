/** B9 nominal closed installation in base-local millimetres. These are
 * simulation volumes. Every piece, including a conservative reservation,
 * participates in both contact and masks. Only the display may substitute
 * an illustration for a reserved volume. No installation rating is implied. */
import { BoxGeometry, BufferGeometry, CylinderGeometry, Quaternion, Vector3 } from 'three'
import { rangerSpec as s } from '../../config/ranger'
import type { Vec3 } from './contracts'

const pi=Math.PI, yAxis=new Vector3(0,1,0)
const origin=new Vector3(...s.midOriginM).multiplyScalar(1000)
const fromMid=(u:number,v:number,w:number)=>new Vector3(u,v,w).applyAxisAngle(yAxis,s.midPitchRad).add(origin)
const vertical=(r:number,h:number)=>new CylinderGeometry(r,r,h,24).rotateX(pi/2)

function bearing() {
  // A horizontal foot and a top cut on the actual underside of the carrier.
  const g=vertical(13,1).translate(400,0,0)
  const p=g.getAttribute('position')
  for(let i=0;i<p.count;i++){
    const top=origin.z+(origin.x-p.getX(i))*Math.tan(s.midPitchRad)-59.7/Math.cos(s.midPitchRad)
    p.setZ(i,p.getZ(i)>0?top:357)
  }
  g.computeVertexNormals()
  return g
}

// 7.5 degree chords approximate R40/R49 bends to <=0.105 mm. The 16
// cosine intervals have <=11*pi^2/(8*16^2) mm interpolation error.
function arc(path:Vector3[],quarters:number,at:(a:number)=>Vector3) {
  for(let i=1;i<=quarters*12;i++) path.push(at(i*pi/24))
}

function navigationPath() {
  const path=[fromMid(-90.3,0,-32.75)]
  arc(path,1,a=>fromMid(-90.3-40*Math.sin(a),40-40*Math.cos(a),-32.75))
  path.push(fromMid(-130.3,134,-32.75))
  arc(path,1,a=>fromMid(-130.3,134+40*Math.sin(a),-72.75+40*Math.cos(a)))
  arc(path,1,a=>fromMid(-130.3,214-40*Math.cos(a),-72.75-40*Math.sin(a)))
  const {x,z}=fromMid(-130.3,233,-112.75)
  path.push(new Vector3(x,233,z))
  arc(path,1,a=>new Vector3(x-40+40*Math.cos(a),233+40*Math.sin(a),z))
  path.push(new Vector3(-204.65,273,z))
  return path
}

function supplyPath() {
  const path=[new Vector3(348,196.5,368),new Vector3(366,196.5,368)]
  arc(path,2,a=>new Vector3(366+49*Math.sin(a),245.5-49*Math.cos(a),368))
  for(let i=0;i<=16;i++) path.push(new Vector3(220-200*i/16,294.5,379-11*Math.cos(pi*i/16)))
  path.push(new Vector3(-203.65,294.5,390))
  return path
}

// Separate closed convex hulls. Circumscribe each cross-section and extend
// through the joint bisector so the outside of a bend cannot leak rays.
// At the MID plug the first chord deviates from the tangent by 3.75
// degrees. Overlap its flat face by the full bevel, not a half-angle.
function cable(path:Vector3[],radius:number,startBend=false) {
  const r=(radius+.13)/Math.cos(pi/16)
  const dirs=path.slice(1).map((b,i)=>b.clone().sub(path[i]).normalize())
  const overlap=(i:number)=>i>0 && i<dirs.length?r*Math.tan(dirs[i-1].angleTo(dirs[i])/2):0
  return dirs.map((dir,i)=>{
    const a=path[i],b=path[i+1],start=!i && startBend?r*Math.tan(pi/48):overlap(i),end=overlap(i+1)
    const mid=a.clone().lerp(b,.5).addScaledVector(dir,(end-start)/2)
    return new CylinderGeometry(r,r,a.distanceTo(b)+start+end,16)
      .applyQuaternion(new Quaternion().setFromUnitVectors(yAxis,dir)).translate(mid.x,mid.y,mid.z)
  })
}

export function installedPayload({gray,black,steel}:{gray:number;black:number;steel:number}) {
  const parts:{label:string;geometry:BufferGeometry;color:number;reservation:boolean}[]=[]
  const add=(label:string,geometry:BufferGeometry,color:number,reservation=false)=>{
    parts.push({label,geometry:geometry.scale(.001,.001,.001),color,reservation})
  }
  const block=(label:string,[x,y,z]:Vec3,[a,b,c]:Vec3,color:number,reservation=false)=>
    add(label,new BoxGeometry(a-x,b-y,c-z).translate((a+x)/2,(b+y)/2,(c+z)/2),color,reservation)
  const reserve=(name:string,low:Vec3,high:Vec3)=>block('reserve '+name,low,high,black,true)
  block('P06',[-470,165,345],[-209.65,327.052,656.15],gray)
  block('rear shelf',[-510,-330,338.65],[-360,220,345],steel)
  for(const [side,sign] of [['left',1],['right',-1]] as const) {
    const y=(lo:number,hi:number)=>sign>0?[lo,hi]:[-hi,-lo]
    const [railL,railH]=y(145,165),[gstL,gstH]=y(149,244)
    block('splice '+side,[-470,railL,345],[-170,railH,365],steel)
    block('GST '+side,[128,gstL,345],[348,gstH,391],black)
    const [acL,acH]=y(165,228),[dcL,dcH]=y(175,318)
    reserve('IEC exit '+side,[48,acL,346],[128,acH,399])
    reserve('DC turn '+side,[348,dcL,350],[423,dcH,398])
  }
  for(const [end,x] of [['rear',-428.725],['front',-250.925]] as const) {
    block('upright '+end,[x-10,145,365],[x+10,165,645],steel)
    // Two provisional 30 x 20 x 30 angle and fastener envelopes per post,
    // over the rail, never in the 10 mm battery gap. Not a vendor fit.
    for(const dx of [-40,10]) reserve('angle and screws',[x+dx,145,365],[x+dx+30,165,395])
  }
  reserve('FARO supply',[-492,-95,345],[-382,87,410])
  reserve('FARO tail A',[-492,-143,345],[-382,-95,410])
  reserve('FARO tail B',[-492,87,345],[-382,140,410])
  reserve('bridge and antennas',[-490,-325,345],[-366,-180,635])
  reserve('panel entry',[-209.65,196,370],[-129.65,312,480])
  reserve('AC crossover',[52,-221,484],[100,221,514])

  block('navigation toe',[324.5,-32,345],[425,32,357],gray)
  add('navigation bearing',bearing(),steel)
  const mid=(g:BufferGeometry,w:number,u=0,v=0)=>g.translate(u,v,w)
    .rotateY(s.midPitchRad).translate(origin.x,origin.y,origin.z)
  add('navigation seat',mid(new BoxGeometry(130,130,12.7),-53.35),steel)
  // Allow 12 mm across and 8 mm below the carrier at each M3 fixing.
  for(const u of [-24,24]) for(const v of [-18,18])
    add('reserve seat fixing',mid(vertical(6,8),-63.7,u,v),black,true)
  add('MID-360 housing',mid(new BoxGeometry(65,65,30),-32),gray)
  add('MID-360 window',mid(vertical(32.5,30.1),-1.95),black)
  add('MID-360 connector',mid(vertical(6,7.8).rotateY(pi/2),-32.75,-36.4),steel)
  const plugRadius=10/Math.cos(pi/24)
  const plug=new CylinderGeometry(plugRadius,plugRadius,50,24,1,false,pi/24).rotateZ(pi/2)
  add('navigation plug',mid(plug,-32.75,-65.3),black)
  for(const segment of cable(navigationPath(),4,true)) add('navigation lead',segment,black)
  for(const segment of cable(supplyPath(),5)) add('DC lead',segment,black)
  return parts
}

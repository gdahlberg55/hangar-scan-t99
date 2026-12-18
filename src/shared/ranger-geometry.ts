/** Original simulation primitives in metres, floor origin and +X forward.
 * Source links in config/ranger.ts. The chassis, wheel centres, sensor,
 * battery and PC envelopes use catalog or OEM robot model dimensions.
 * Bracket shapes, panel details and optical offsets are provisional.
 * Every solid here is convex so the same pieces can cast shadows and
 * participate in contact checks. Add the rotating Focus separately. */
import { BoxGeometry, BufferGeometry, CylinderGeometry } from 'three'
import { rangerSpec as s } from '../../config/ranger'
import { installedPayload } from './ranger-fitment'
import type { RangerPart } from './rover'

const black=0x232a30, gray=0x657680, steel=0xa9b6ba, yellow=0xf4ca23, red=0xd64731
export const rangerColors={black,gray,steel} as const
const wheelR=s.wheelRadiusM, wheelW=s.wheelWidthM
export const rangerWheels=[1,-1].flatMap(i=>[1,-1].map(j=>({
  name:(i>0?'front ':'rear ')+(j>0?'left':'right')+' wheel',
  x:i*s.wheelbaseM/2,y:j*s.trackM/2,z:wheelR,
})))

interface Piece extends RangerPart {color:number; reservation?:boolean}
export function rangerBody() {
  const parts:Piece[]=[]
  function add(label:string,geometry:BufferGeometry,color:number) { parts.push({label,geometry,color}) }
  function panel(name:string,x:number,y:number,z:number,w:number,d:number,h:number,color:number,yaw=0) {
    add(name,new BoxGeometry(w,d,h).rotateZ(yaw).translate(x,y,z),color)
  }
  function post(name:string,x:number,y:number,z:number,r:number,h:number,color:number) {
    add(name,new CylinderGeometry(r,r,h,20).rotateX(Math.PI/2).translate(x,y,z),color)
  }
  panel('chassis',0,0,.16,.714,.164,.11,black)
  panel('centre case',0,0,.16,.268,.484,.11,gray)
  panel('drive cover',0,0,.268,.72,.50,.106,gray)
  panel('equipment deck',0,0,.333,.72,.5,.024,black)
  for(const sign of [1,-1]) {
    panel('side rail',0,sign*.247,.26,.6,.006,.035,black)
    panel('running light',sign*.36,0,.268,.003,.174,.015,sign===1?steel:red)
    post('stop bezel',-.035,sign*.195,.36,.027,.03,yellow)
    post('stop button',-.035,sign*.195,.385,.019,.02,red)
  }
  for(const w of rangerWheels) post('steering hub',w.x,w.y,.208,.035,.014,steel)

  // RIVER enclosure 270×260×226, Nuvo 240×225×110.5, short central mast.
  panel('RIVER 2 Pro',-.22,0,.458,.26,.27,.226,gray)
  panel('power panel',-.22,-.135,.473,.208,.003,.112,black)
  panel('Nuvo-9160GC',.205,0,.40025,.225,.24,.1105,steel)
  parts.push(...installedPayload(rangerColors))
  post('mast foot',0,0,.354,.068,.018,steel)
  post('mast',0,0,.4515,.042,.177,gray)
  post('scanner adapter',0,0,.551,.055,.022,steel)
  post('spindle lock',0,0,.57325,.03,.0225,black)
  post('conduit',-.06,0,.456,.008,.195,black)

  const [sx,sy,sz]=s.sickOriginM
  for(const sign of [1,-1]) {
    const x=sign*sx,y=sign*sy,yaw=sign===1?Math.PI/4:-3*Math.PI/4
    const name=sign===1?'front microScan3':'rear microScan3'
    panel(name+' bracket',sign*.375,sign*.26,.265,.22,.05,.02,steel,yaw)
    post(name+' post',x,y,.223,.016,.072,gray)
    panel(name+' body',x,y,sz-.0593,.1111,.112,.0776,yellow,yaw)
    panel(name+' window',x,y,sz+.0045,.1111,.112,.05,black,yaw)
    panel(name+' cap',x,y,sz+.03325,.1111,.112,.0075,yellow,yaw)
  }
  return parts
}

export function rangerParts(steerRad=0):(RangerPart & {reservation?:boolean})[] {
  // Circumscribe the tread to avoid tiny misses between polygon facets.
  const r=wheelR/Math.cos(Math.PI/32)
  return [...rangerBody(),...rangerWheels.map(({x,y,z,name})=>({
    label:name,geometry:new CylinderGeometry(r,r,wheelW,32,1,false,Math.PI/32).rotateZ(steerRad).translate(x,y,z),
  }))]
}

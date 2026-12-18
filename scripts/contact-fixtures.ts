/** Synthetic only. These records are playback inputs, never a mission archive. */
import { BoxGeometry } from 'three'
import { rangerDock, rangerSpec as s } from '../config/ranger'
import { contactEvent } from '../src/core/contact-record'
import { reserved } from '../src/shared/fleet'
import { loadSurface } from '../src/sim/scene'
import { rangerWorld } from '../src/sim/ranger-contact'
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'
import type { Vec3 } from '../src/shared/contracts'
import type { BasePose, RoverRecord } from '../src/shared/rover'
import { createRangerSim } from '../src/sim/ranger'

export const seed=74
export interface FixtureBox {surface:'Object'|'Hangar'; center:Vec3; size:Vec3; yawRad:number}
export const floor:FixtureBox={surface:'Hangar',center:[0,0,-.1],size:[90,90,.2],yawRad:0}
export function stl(boxes:FixtureBox[]) {
  const bytes=new ArrayBuffer(84+600*boxes.length), data=new DataView(bytes)
  data.setUint32(80,boxes.length*12,true)
  let offset=96
  for(const {size,center,yawRad} of boxes) {
    const geometry=new BoxGeometry(...size).rotateZ(yawRad).translate(...center).toNonIndexed()
    const xyz=geometry.getAttribute('position').array
    for(let i=0;i<xyz.length;i+=9,offset+=50)
      for(let j=0;j<9;j++) data.setFloat32(offset+4*j,xyz[i+j],true)
    geometry.dispose()
  }
  return bytes
}
export function panel(base:BasePose,surface:FixtureBox['surface'],[x,y,z]:Vec3,size:Vec3):FixtureBox {
  const {xM,yM,yawRad}=base,c=Math.cos(yawRad),s=Math.sin(yawRad)
  return {surface,size,yawRad,center:[xM+c*x-s*y,yM+s*x+c*y,z]}
}

export function single(name:'object'|'beam'|'wall'|'steering'|'clear') {
  const empty=createRangerSim({seed,mapStl:stl([floor])})
  const base=empty.base(6)
  empty.dispose()
  const box={
    object:panel(base,'Object',[1.583,0,.71],[.0001,1,.01]),
    beam:panel(base,'Hangar',[1.65,0,.294],[.01,.10,.01]),
    wall:panel(base,'Hangar',[1.80,0,.55],[.01,1.9,.7]),
    steering:panel(base,'Object',[.311,.257,.074],[.002,.002,.004]),
    clear:undefined,
  }[name]
  const boxes=box?[floor,box]:[floor]
  const sim=createRangerSim({seed,mapStl:stl(boxes.filter(b=>b.surface==='Hangar')),
    objectStl:box?.surface==='Object'?stl([box]):undefined})
  try {
    if(sim.initial.length) throw Error('Unexpected startup contact')
    const dock=rangerDock(6)
    const target=name==='steering'?{...dock,xM:dock.xM-2}:{...dock,yM:dock.yM+3}
    const command={kind:'drive',id:6,leg:'outbound',target} as const
    const {durationS:simulatedS,motion,collisions,feedback}=sim.execute(command)
    const rovers:RoverRecord[]=[{...feedback,command,startS:0,endS:simulatedS,motion,collisions}]
    if(collisions.length && sim.execute(command).feedback.refusal!=='Motion interlock')
      throw Error('Missing interlock')
    return {name,simulatedS,collisions,rovers,boxes}
  } finally {sim.dispose()}
}

/** Deliberately impossible in a normal mission. No controller inputs are
 * changed. Resolve equal, opposite, fixed-yaw trajectories in the peer
 * frame, then convert the selected witnesses back to world coordinates. */
export function pair() {
  const mapStl=stl([floor])
  const start={6:{xM:-1.5,yM:0,yawRad:0},7:{xM:1.5,yM:.64,yawRad:Math.PI}}
  const drive=(id:6|7)=>({kind:'drive',id,leg:'outbound',target:{...start[id],xM:-start[id].xM}} as const)
  const ids=[6,7] as const
  if(ids.some(id=>reserved(id,start[id]) || reserved(id,drive(id).target)))
    throw Error('Expected conflict inside fleet exclusion zone')
  let guard=''
  const sim=createRangerSim({seed,mapStl})
  try {sim.executePair(drive(6),drive(7))}
  catch(error) {guard=(error as Error).message}
  finally {sim.dispose()}
  if(guard!=='Invalid fleet reservation or uncertainty') throw Error('Fleet guard failed')

  const world=rangerWorld(loadSurface(mapStl),undefined,seed)
  const at=(id:6|7,d:number)=>({...start[id],xM:start[id].xM+(id===6?d:-d)})
  const touch=(d:number)=>world.first(6,at(6,d),at(6,d),0,0,at(7,d),0,true)
  const crossing=world.first(6,start[6],at(6,6),0,0,start[7],0)
  if(!crossing || touch(0) || touch(3)) throw Error('Expected a transient peer conflict')
  const d=3*crossing.fraction
  if(touch(d-.00003) || !touch(d+.00003)) throw Error('Unbracketed contact')
  const rise=s.speedMps/s.accelerationMps2,ramp=s.speedMps*rise/2
  if(d<=ramp || d>=3-ramp) throw Error('Expected contact in cruise')
  const simulatedS=s.latencyS+rise+(d-ramp)/s.speedMps
  const collisions=crossing.hits.map(h=>contactEvent({...h,
    position:[h.position[0]-d,h.position[1],h.position[2]]},simulatedS))

  // Renderer inputs only. Explicit synthetic poses and pack values, with
  // no claims about odometry, safety-field admission or a fleet ledger.
  const charge=(t:number)=>({batteryWh:s.batteryWh-s.driveW*t/3600,auxBatteryWh:s.auxBatteryWh-s.auxW*t/3600})
  const end=charge(simulatedS)
  const times=new Set([0,s.latencyS,s.latencyS+rise,simulatedS])
  for(let i=1;i*.1<simulatedS;i++) times.add(i*.1)
  const rovers:RoverRecord[]=ids.map(id=>{
    const motion=[...times].sort((a,b)=>a-b).map(timeS=>{
      const t=Math.max(0,timeS-s.latencyS)
      const distance=t<rise?.5*s.accelerationMps2*t*t:ramp+s.speedMps*(t-rise)
      return {id,timeS,base:at(id,distance),steerRad:0,...charge(timeS)}
    })
    return {id,kind:'drive',command:drive(id),startS:0,endS:simulatedS,driveEndS:simulatedS,
      motion,collisions:id===6?collisions:[],refusal:'Fixture-only peer contact',parked:false,
      estimate:at(id,d),positionSigmaM:.005,yawSigmaRad:.0005,
      batteryWh:{6:end.batteryWh,7:end.batteryWh},auxBatteryWh:{6:end.auxBatteryWh,7:end.auxBatteryWh}}
  })
  return {name:'pair',guard,simulatedS,collisions,rovers,boxes:[floor]}
}

// node --import tsx scripts/contact-fixtures.ts <new-private-json-path>
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const cases=[single('object'),single('wall'),single('beam'),single('steering'),pair(),single('clear')]
  const scope='Synthetic playback only. Pair tracks use relative translation with no controller admission or scoring.'
  writeFileSync(process.argv[2],JSON.stringify({kind:'fixture-only',scope,seed,cases})+'\n',{flag:'wx'})
}

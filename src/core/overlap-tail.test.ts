import {expect,it} from 'vitest'
import {rangerDock,rangerSpec as s} from '../../config/ranger'
import type {RoverRecord} from '../shared/rover'
import {checkLastWait} from './overlap-report'

function idle(){
 const a={id:6,kind:'wait',command:{id:6,kind:'wait',durationS:12},
   startS:0,endS:12,parked:true,estimate:rangerDock(6),positionSigmaM:.005,yawSigmaRad:.0005,
   batteryWh:{6:990,7:990},auxBatteryWh:{6:600,7:600},collisions:[],motion:[6,7].map(id=>({
     id,timeS:12,base:rangerDock(id as 6|7),batteryWh:990,auxBatteryWh:600,steerRad:0
   }))} as RoverRecord
 const r=structuredClone(a)
 r.startS=12;r.endS=24
 for(const k of [6,7] as const){
   r.batteryWh[k]-=12*s.idleW/3600;r.auxBatteryWh[k]-=12*s.auxW/3600
   r.motion.push({...a.motion[k-6],timeS:24,batteryWh:r.batteryWh[k],auxBatteryWh:r.auxBatteryWh[k]})
 }
 return {a,r}
}
it('only allows power draw and elapsed time to change during the last transfer',()=>{
 const {a,r}=idle()
 expect(()=>checkLastWait(r,[a],24)).not.toThrow()
 for(const patch of [{estimate:{...r.estimate,xM:800}},{positionSigmaM:-1},{yawSigmaRad:0},{parked:false},
                     {registered:true},{navigation:[]},{retained:-1},{safety:[]},{refusal:'changed'}]){
   expect(()=>checkLastWait({...r,...patch},[a],24)).toThrow()
 }
})

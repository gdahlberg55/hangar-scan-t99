import { rangerDock, rangerSpec as spec } from '../../config/ranger'
import { reserveM, type Corridor, type SurveyLine } from './fleet'
import type { BasePose, RoverFeedback, RoverId } from './rover'

/** A retained, measured local S70 vertex from an earlier parked survey.
 * The verifier checks its address and all three float32 coordinates. */
export type OverheadHit={x:number;y:number;z:number;vertex:number}
export type UnderbodyGoal={pose:BasePose;support:OverheadHit[]}
export type UnderbodyRelease=Record<RoverId,UnderbodyGoal>
export type UnderbodyDecision={
  reason:'no reversible step'|'drift limit'|'leg limit'|'direct approach blocked'|'blocked station'|'peer withdrew'
  alternative?:UnderbodyGoal
}
export type Ends=Record<RoverId,number>
export const underbodyLegs=15
export const arrivalM=.12
// Keep the final footprint's centre within the measured 2.75 m half strip.
export const flankLimitM=2.5

// Even if every drive is serialized and all frozen roof files remain
// ahead of the paired readout, both packs must cover the entire outing.
// This upper bound is separate from actual metered energy in the ledger.
export function underbodyEnergy(f:Pick<RoverFeedback,'batteryWh'|'auxBatteryWh'>) {
  const driveS=spec.latencyS+Math.PI/spec.steeringRadPerS+spec.maxLegM/spec.speedMps+
    spec.speedMps/(2*spec.accelerationMps2)+spec.speedMps/(2*spec.brakingMps2)+spec.senseS
  const exposuresS=Math.ceil(124+4*54.3904+2*13.5992)
  const seconds=2*(2*underbodyLegs*driveS+2*(spec.settleS+spec.senseS))+exposuresS
  // Compare to the required total directly. Subtracting the expenditure
  // first can round an exact reserve up into an apparent surplus.
  return ([6,7] as const).every(id=>f.batteryWh[id]>spec.reserveWh+spec.driveW*seconds/3600 &&
    f.auxBatteryWh[id]>spec.auxReserveWh+(spec.auxW+spec.scanExtraW)*seconds/3600)
}

// Rotate the measured body axis only as far toward the dock baseline
// as necessary. The two endpoint sets must admit a common, static
// separating plane with an extra 25 cm per side for tracking error.
// The actual poses never enter this construction.
export function underbodyCorridor(line:SurveyLine,docks:Record<RoverId,BasePose>,goals:UnderbodyRelease) {
  const dx=docks[7].xM-docks[6].xM,dy=docks[7].yM-docks[6].yM
  const length=Math.sqrt(dx*dx+dy*dy)
  if(!(length>0 && Math.abs(line.axis.x**2+line.axis.y**2-1)<1e-10)) return
  const a=rangerDock(6),b=rangerDock(7)
  for(let step=0;step<=128;step++) {
    const u=(128-step)*line.axis.x+step*dx/length,v=(128-step)*line.axis.y+step*dy/length
    const scale=Math.sqrt(u*u+v*v)
    const x=u/scale,y=v/scale
    const axis=(p:BasePose)=>p.xM*x+p.yM*y
    const left=Math.max(axis(a),axis(docks[6]),axis(goals[6].pose))
    const right=Math.min(axis(b),axis(docks[7]),axis(goals[7].pose))
    if(right-left>2*(reserveM+.25)) {
      const mid=(left+right)/2
      return {normal:{x,y},origin:{xM:mid*x,yM:mid*y}} satisfies Corridor
    }
  }
}

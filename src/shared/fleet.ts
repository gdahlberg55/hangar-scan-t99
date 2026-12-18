import { rangerDock, rangerSpec as s } from '../../config/ranger'
import type { BasePose, RoverCommand, RoverId } from './rover'

export type Drive=Extract<RoverCommand,{kind:'drive'}>
export const fleetRevision='Flight 03 / fleet / roof4-rovers2'
const a=rangerDock(6),b=rangerDock(7)
const dx=b.xM-a.xM,dy=b.yM-a.yM,length=Math.hypot(dx,dy)
export const apertureM=Math.hypot(s.midOriginM[0],s.midOriginM[1])
export const brakeM=s.speedMps*(s.latencyS+s.responseS)+s.speedMps**2/(2*s.brakingMps2)
// Account for four sigma of the maximum admitted position and heading
// uncertainty across a full leg, plus 20 mm of trajectory allowance.
const marginM=4*(.045+.003*s.maxLegM)+.02
export const reserveM=s.midGuardM/2+apertureM+brakeM+marginM
export type SurveyLine={origin:{xM:number;yM:number};axis:{x:number;y:number}}
export type Corridor={origin:{xM:number;yM:number};normal:{x:number;y:number}}
export const dockCorridor:Corridor={
  origin:{xM:(a.xM+b.xM)/2,yM:(a.yM+b.yM)/2},normal:{x:dx/length,y:dy/length},
}
// A separate sortie starts at the original dock. Allow the crossing to
// the other end and the last view, which need not lie on the new exit.
export const reciprocalLegs=24
export const reciprocalToleranceM=2

export function reflect(line:SurveyLine,p:BasePose):BasePose {
  const {axis,origin}=line
  const side=axis.x*(p.yM-origin.yM)-axis.y*(p.xM-origin.xM)
  return {xM:p.xM+2*side*axis.y,yM:p.yM-2*side*axis.x,yawRad:p.yawRad}
}

// Reflect the *whole* reservation, then exchange owners. A single common
// plane remains fixed for the entire second sortie, including both exits.
export function reciprocalCorridor(line:SurveyLine):Corridor {
  const left=reflect(line,b),right=reflect(line,a)
  const x=right.xM-left.xM,y=right.yM-left.yM,n=Math.hypot(x,y)
  return {origin:{xM:(left.xM+right.xM)/2,yM:(left.yM+right.yM)/2},normal:{x:x/n,y:y/n}}
}

/** Projection away from the perpendicular bisector of the measured plan's
 * two fixed docks. Linear on a crab leg, hence endpoint bounds cover ALL
 * progress fractions, including asymmetric delays and independent stops. */
export function depth(id:RoverId,p:BasePose,corridor?:Corridor) {
  if(corridor) {
    const {origin,normal}=corridor
    if(!(Math.abs(Math.hypot(normal.x,normal.y)-1)<1e-12)) return NaN
    return (id===6?-1:1)*((p.xM-origin.xM)*normal.x+(p.yM-origin.yM)*normal.y)
  }
  return (id===6?-1:1)*((p.xM-(a.xM+b.xM)/2)*dx+(p.yM-(a.yM+b.yM)/2)*dy)/length
}

export function reserved(id:RoverId,p:BasePose,corridor?:Corridor) {
  const d=depth(id,p,corridor)
  return [p.xM,p.yM,p.yawRad,d].every(Number.isFinite) && d>reserveM
}

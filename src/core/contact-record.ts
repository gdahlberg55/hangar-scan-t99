import type { Collision } from '../shared/contracts'
import { sha256 } from './sha256'

export type ContactHit=Omit<Collision,'timeS'|'eventId'> &
  Required<Pick<Collision,'partAId'|'partBId'|'witness'>>

// Identity is scoped to one run. Hash the unrounded, ordered payload so
// concurrent events remain distinct and IDs survive a JSON round trip.
function identity(c:Omit<Collision,'eventId'>) {
  const key=JSON.stringify([c.timeS,c.partA,c.partB,c.partAId,c.partBId,c.position,c.witness,c.envelope])
  return 'c-'+sha256(new TextEncoder().encode(key)).slice(0,24)
}

export function contactEvent(hit:ContactHit,timeS:number):Collision {
  const event={...hit,timeS}
  return {...event,eventId:identity(event)}
}

/** Rebind from simulator seconds to the session clock. Preserve legacy rows. */
export function shiftContact(hit:Collision,offsetS:number):Collision {
  validateContactIds([hit])
  const event={...hit,timeS:hit.timeS+offsetS}
  if(hit.eventId!==undefined) event.eventId=identity(event)
  return event
}

export function validateContactIds(events:readonly Collision[]) {
  const ids=new Set<string>()
  for(const c of events) {
    if([c.eventId,c.partAId,c.partBId,c.witness,c.envelope].every(v=>v===undefined)) continue
    if(typeof c.partAId!=='string' || !c.partAId.trim() || typeof c.partBId!=='string' ||
       !c.partBId.trim() || c.partAId===c.partBId || !Number.isFinite(c.timeS) ||
       !Array.isArray(c.position) || c.position.length!==3 || !c.position.every(Number.isFinite) ||
       (c.witness!=='surface' && c.witness!=='containment') ||
       (c.envelope!==undefined && !['A','B','both'].includes(c.envelope)) ||
       c.eventId!==identity(c) || ids.has(c.eventId)) throw Error('Invalid or duplicate contact identity')
    ids.add(c.eventId)
  }
}

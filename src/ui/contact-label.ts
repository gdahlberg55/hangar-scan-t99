import type { Collision } from '../shared/contracts'

// Earlier logs contain only the part names. A display label never infers an
// exact face or a physical contact from a conservative collision envelope.
type Contact = Collision & {
  partAId?:string; partBId?:string; eventId?:string
  witness?:'surface'|'containment'; envelope?:'A'|'B'|'both'
}
function parts(c:Contact) {
  const name=(part:string,side:'A'|'B')=>part+(c.envelope==='both'||c.envelope===side?' (envelope)':'')
  return name(c.partAId??c.partA,'A')+' ↔ '+name(c.partBId??c.partB,'B')
}

export function contactText(c:Contact) {
  return c.timeS.toFixed(4)+' s · '+parts(c)+(c.witness==='containment'?' · Enclosed point':'')
}

export function contactDetails(c:Contact) {
  const kind=c.witness==='containment'?'Enclosed point':c.witness==='surface'?'Surface contact':'Contact'
  // String(number) retains the original binary64 value on JSON round-trip.
  return parts(c)+'\n'+kind+' at '+c.timeS+' s · XYZ '+c.position.join(', ')+' m'+
    (c.eventId?'\n'+c.eventId:'')
}

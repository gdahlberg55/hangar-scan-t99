import { expect,it } from 'vitest'
import type { Collision } from '../shared/contracts'
import { contactDetails,contactText } from './contact-label'

const hit:Collision={timeS:2.444061803817749,partA:'Ranger 6',partB:'Ranger 7',position:[-1.27,3.429811927,-.00001257]}
it('links both components to a full precision event, including simultaneous hits',()=>{
  const first={...hit,eventId:'test-1',partAId:'S70 [1]',partBId:'Arm [4]',envelope:'A' as const,witness:'surface' as const}
  const next={...first,eventId:'test-2',partBId:'Arm [5]'}
  const saved=JSON.stringify(first)
  const summary=contactText(first),full=contactDetails(first)
  expect(summary).toContain('S70 [1]')
  expect(summary).toContain('Arm [4]')
  expect(summary).toContain('envelope')
  for(const value of [hit.timeS,...hit.position,first.eventId])expect(full).toContain(String(value))
  expect(contactText(next)).not.toBe(summary)
  expect(contactDetails(next)).toContain('test-2')
  expect(JSON.stringify(first)).toBe(saved)
})
it('distinguishes enclosed points and renders earlier saved contacts without inventing identifiers',()=>{
  const nested={...hit,witness:'containment' as const}
  expect(contactDetails(nested)).toMatch(/enclosed|containment/i)
  expect(contactText(hit)).toContain('Ranger 6')
  expect(contactText(hit)).toContain('Ranger 7')
  expect(contactDetails(hit)).not.toMatch(/undefined|null|envelope|containment/)
})

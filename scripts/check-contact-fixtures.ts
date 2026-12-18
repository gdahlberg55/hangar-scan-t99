/** Read a saved synthetic file in a separate process, without the simulator
 * or event builder. node --import tsx scripts/check-contact-fixtures.ts <json> */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { SurveyPlayback } from '../src/ui/playback'
import type { Collision } from '../src/shared/contracts'
import type { RoverRecord } from '../src/shared/rover'

interface Fixture {name:string;guard?:string;simulatedS:number;collisions:Collision[];rovers:RoverRecord[]}
const raw=readFileSync(process.argv[2])
const data=JSON.parse(raw.toString())
assert.equal(data.kind,'fixture-only')
assert.equal(data.seed,74)
const cases:Fixture[]=data.cases
assert.deepEqual(cases.map(c=>c.name),['object','wall','beam','steering','pair','clear'])
const ids=new Set<string>()
for(const run of cases) {
  const {name,simulatedS,collisions,rovers}=run
  const pair=name==='pair'
  assert.equal(collisions.length,pair?7:name==='clear'?0:1)
  if(pair) assert.equal(run.guard,'Invalid fleet reservation or uncertainty')
  assert.deepEqual(rovers.flatMap(r=>r.collisions),collisions)
  const playback=new SurveyPlayback([0,1,2,3,6,7],'roof4-rovers2')
  for(const r of rovers) playback.addRover(r)
  assert.deepEqual(playback.collisions,collisions)
  playback.close(run)
  assert.deepEqual(playback.visibleContacts(simulatedS-1e-6),[])
  assert.deepEqual(playback.visibleContacts(simulatedS),collisions)
  assert.deepEqual(playback.visibleContacts(simulatedS+1),collisions)
  for(const id of [6,7] as const) {
    const track=playback.rovers!.tracks[id]
    assert.equal(track[0].timeS,0)
    assert.equal(track.at(-1)!.timeS,simulatedS)
    assert(track.every((m,i)=>!i || m.timeS>track[i-1].timeS))
    const end=playback.rovers!.at(id,simulatedS)!.base
    assert.deepEqual(end,track.at(-1)!.base)
    if(pair) {
      const sign=id===6?1:-1
      assert(Math.abs(end.xM-sign*(-1.5+.36+.6*(simulatedS-1.4)))<1e-12)
      assert.equal(end.yM,id===6?0:.64)
    }
  }
  const components=new Set<string>()
  for(const c of collisions) {
    assert.equal(c.timeS,simulatedS)
    assert(c.position.length===3 && c.position.every(Number.isFinite))
    const payload=JSON.stringify([c.timeS,c.partA,c.partB,c.partAId,c.partBId,c.position,c.witness,c.envelope])
    const digest=createHash('sha256').update(payload).digest('hex')
    assert.equal(c.eventId,'c-'+digest.slice(0,24))
    assert(!ids.has(c.eventId))
    ids.add(c.eventId)
    assert.match(c.partAId!,/^Ranger 6 \/ .+ \[1\]$/)
    if(pair) {
      assert.match(c.partBId!,/^Ranger 7 \/ front microScan3 (body|window|cap) \[1\]$/)
      assert(Math.abs(c.position[0])<.001 && Math.abs(c.position[1]-.32)<.001)
    } else assert.match(c.partBId!,/^(Hangar|Object) \/ STL face [0-9]+$/)
    components.add(c.partAId+'|'+c.partBId)
  }
  assert.equal(components.size,collisions.length)
  console.log(name,simulatedS,collisions.length,'events, tracks 6 and 7 verified')
}
// Combine independent case clocks in deliberately unsorted order to exercise
// playback sorting, tie preservation and time skips with the saved rows.
const timeline=new SurveyPlayback()
const all=cases.flatMap(run=>run.collisions)
timeline.close({collisions:all,simulatedS:7})
const ordered=[3,4,4,4,4,4,4,4,2,1,0].map(i=>cases[i].simulatedS)
assert.deepEqual(timeline.visibleContacts(7).map(c=>c.timeS),ordered)
assert.deepEqual(timeline.visibleContacts(cases[4].simulatedS),[...cases[3].collisions,...cases[4].collisions])
console.log(ids.size,'unique events, SHA-256',createHash('sha256').update(raw).digest('hex'))

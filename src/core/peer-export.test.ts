import { expect, it } from 'vitest'
import { rangerDock } from '../../config/ranger'
import { freezePeer, peerAtExposure, verifyPeer } from './peer-export'

// The last measured heading before the drive is +90 degrees. The NE
// command steers -45 degrees. A subsequent settle does not turn a wheel.
const start={xM:1,yM:2,yawRad:Math.PI/2}
const arrival={xM:4.01,yM:4.99,yawRad:Math.PI/2+.001}
const prior={id:7 as const,endS:1,estimate:start,positionSigmaM:.008,yawSigmaRad:.0005,
  command:{id:7 as const,kind:'sense' as const}}
const drive={...prior,endS:9,estimate:arrival,positionSigmaM:.016,yawSigmaRad:.001,
  command:{id:7 as const,kind:'drive' as const,leg:'outbound' as const,target:{...start,xM:4,yM:5}}}
const settled={...drive,endS:13,command:{id:7 as const,kind:'settle' as const}}
const corrected={...settled,endS:100,estimate:{...arrival,xM:4},positionSigmaM:.005,
  command:{id:7 as const,kind:'scan' as const}}

it('freezes steering and peer uncertainty before either simultaneous fit',()=>{
  const other={...settled,id:6 as const,positionSigmaM:.022,command:{id:6 as const,kind:'settle' as const}}
  const history=[prior,drive,settled,other,corrected]
  const peer=peerAtExposure(6,history,13)
  expect(peer?.positionSigmaM).toBe(.016)
  expect(peer?.yawSigmaRad).toBe(.001)
  expect(peer?.steerRad).toBeCloseTo(-Math.PI/4,12)
  expect(peerAtExposure(6,history,100)?.positionSigmaM).toBe(.005)
  expect(peer?.positionSigmaM).toBe(.016)
})

it('uses signed wheel travel for reverse legs and falls back on unknown or interrupted steering',()=>{
  const reverse={...drive,command:{...drive.command,target:{...start,xM:-2,yM:-1}}}
  expect(peerAtExposure(6,[prior,reverse],9)?.steerRad).toBeCloseTo(-Math.PI/4,12)
  expect(peerAtExposure(6,[prior,drive],8)).toBeUndefined()
  expect(peerAtExposure(6,[prior,{...drive,refusal:'Protective stop'},settled],13)).toBeUndefined()
  expect(peerAtExposure(7,[prior,drive,settled],13)).toBeUndefined()
})

const wait={...prior,id:6 as const,endS:0,command:{id:6 as const,kind:'wait' as const,durationS:0}}
it('requires the last completed peer and excludes simultaneous fits and simulator-only fields',()=>{
  const before=[wait,prior,drive,settled]
  const poison=before.map(r=>Object.defineProperty({...r},'motion',{get(){throw Error('Hidden input')}}))
  const snapshot=freezePeer(6,poison,13,arrival)
  expect(snapshot).toMatchObject({observer:6,peer:7,startS:13,source:3,drive:2,lastCompletedS:13,
    base:arrival,mode:'steered',telemetry:{positionSigmaM:.016,yawSigmaRad:.001}})
  expect(snapshot.base).not.toBe(arrival)
  expect(()=>freezePeer(6,before,13,start)).toThrow(/stale/i)
  expect(()=>freezePeer(6,[...before,corrected],13,arrival)).toThrow(/barrier/i)
  expect(()=>freezePeer(6,[wait,prior,drive,{...settled,positionSigmaM:NaN}],13,arrival)).toThrow(/measurement/i)
  const actual={...snapshot,excluded:2}
  verifyPeer(6,before,13,actual,3,true)
  for(const bad of [undefined,{...actual,observer:7 as const},{...actual,peer:6 as const},
      {...actual,drive:1},{...actual,source:1},{...actual,startS:12},{...actual,lastCompletedS:12},
      {...actual,base:start},{...actual,telemetry:undefined},
      {...actual,telemetry:{...actual.telemetry!,steerRad:0}},
      {...actual,telemetry:{...actual.telemetry!,positionSigmaM:.005}},
      {...actual,excluded:-1},{...actual,excluded:4},{...actual,excluded:.5}])
    expect(()=>verifyPeer(6,before,13,bad,3,true)).toThrow(/peer/i)
  expect(()=>verifyPeer(6,before,13,actual,3,false)).toThrow(/peer/i)
})

it('records a dock with no peer command and never reuses an interrupted turn',()=>{
  const dock=freezePeer(6,[wait],0)
  expect(dock).toMatchObject({peer:7,mode:'no-drive',drive:null,source:null,lastCompletedS:null,base:rangerDock(7)})
  expect(dock.telemetry).toBeUndefined()
  verifyPeer(6,[wait],0,{...dock,excluded:0},1,true)
  expect(()=>verifyPeer(6,[wait],0,{...dock,excluded:1},1,true)).toThrow(/peer/i)
  const history=[wait,prior,drive,{...drive,refusal:'Protective stop',endS:11},settled]
  const interruption=freezePeer(6,history,13)
  expect(interruption).toMatchObject({mode:'interrupted',drive:3,source:4})
  expect(interruption.telemetry).toBeUndefined()
  verifyPeer(6,history,13,{...interruption,excluded:0},0,true)
})

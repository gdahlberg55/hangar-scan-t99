import { describe, expect, it } from 'vitest'
import { measuredRover, type RoverFeedback } from './rover'

const frame = (): RoverFeedback => ({
  id:6, kind:'sense', estimate:{xM:0.01,yM:1,yawRad:0.3}, parked:true,
  positionSigmaM:0.005,yawSigmaRad:0.001,batteryWh:{6:243,7:259},auxBatteryWh:{6:157,7:154},
  observations:[{device:'mid',origin:[0,0,0.41],xyz:new Float32Array([1,-2,3]),shots:5,durationS:0.1}],
  safety:[{device:'front',shots:25,durationS:0.1,blocked:false},{device:'rear',shots:25,durationS:0.1,blocked:false}],
})

describe('rover planner boundary', () => {
  it('rebuilds measured fields only, copying successful MID returns without truth or contact hints', () => {
    const input = frame()
    Object.assign(input, {truePose:[10,5],collisions:[],objectId:94})
    Object.assign(input.estimate,{truth:true})
    Object.assign(input.observations![0],{labels:[2],ranges:[42]})
    Object.assign(input.batteryWh,{other:9})
    const measured=measuredRover(input,{id:6,kind:'sense'})
    input.observations![0].xyz[0]=9
    input.safety![0].blocked=true
    input.estimate.xM=10
    expect(measured).toStrictEqual(frame())
  })
  it('refuses unknown devices, misrouted packets, bad energy, invented returns and invalid estimates', () => {
    const f=frame()
    for (const bad of [
      {...f,id:7}, {...f,kind:'drive'}, {...f,positionSigmaM:0}, {...f,yawSigmaRad:NaN},
      {...f,batteryWh:{6:-1,7:1}}, {...f,auxBatteryWh:{6:1,7:Infinity}},
      {...f,estimate:{...f.estimate,xM:NaN}},
      ...[{device:'front'},{device:'rear'},{shots:0},{durationS:-1},{xyz:new Float32Array([1,2,NaN])}]
        .map(p=>({...f,observations:[{...f.observations![0],...p}]})),
    ]) expect(()=>measuredRover(bad as RoverFeedback,{id:6,kind:'sense'})).toThrow(/rover/i)
  })
})

import { expect, it } from 'vitest'
import { rangerDock, rangerOptic } from '../../config/ranger'
import { depth, dockCorridor, reciprocalCorridor, reserveM } from './fleet'

it('shifts the two homes symmetrically by 400 mm and preserves the straight return margin',()=>{
  const opposite=reciprocalCorridor({origin:{xM:0,yM:0},axis:{x:1,y:0}})
  expect(dockCorridor.origin).toEqual({xM:0,yM:0})
  for(const id of [6,7] as const) {
    const side=id===6?-1:1
    const dock=rangerDock(id)
    expect(dock).toEqual({xM:side*11.6,yM:side*30,yawRad:-side*Math.PI/2})
    expect(depth(id,dock,dockCorridor)).toBeCloseTo(Math.hypot(11.6,30),12)
    expect(depth(id,dock,opposite)-reserveM).toBeGreaterThan(2.59)
    expect(rangerOptic(dock).position).toEqual([dock.xM,dock.yM,.72])
  }
})

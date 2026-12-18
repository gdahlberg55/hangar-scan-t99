import { runHybridChunks, type OnEvent } from './hybrid-session'
import { opticalWidth } from './optics-events'
import type { Profile, Stack } from '../shared/hybrid'

/** Fresh Rank measurement. No replay input or alternate hardware. */
export async function runTrial(input:Parameters<typeof runHybridChunks>[0],stack:Stack,profile:Profile,
  seed:number,onEvent:OnEvent|undefined,width:number) {
  const optics=opticalWidth(width)
  if(stack!=='roof4-rovers2') throw new Error('Optics requires roof4-rovers2')
  return runHybridChunks(input,stack,profile,seed,onEvent,{optics})
}

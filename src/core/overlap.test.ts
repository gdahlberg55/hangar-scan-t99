import {it,expect} from 'vitest'
import {reserveLink,linkOrder,roofSlots,exposureOverlap} from './overlap'
import {focusRaster} from '../../config/focus-s70'
import {transferS} from './hybrid-clock'

const clock=(id:number,readyS:number,div:2|4=4)=>{
 const grid=focusRaster(id,div)
 return {id,readyS,grid:grid.cols*grid.rows}
}
const roof=[0,1,2,3].map(id=>clock(id,278,2))
it('retains full-rate buffered roof times without ground files',()=>{
 const rows=linkOrder(roof)
 expect(rows.map(r=>r.id)).toEqual([0,1,2,3])
 expect(rows[3].transferEndS).toBeCloseTo(278+4*transferS(roof[0].grid),7)
 expect(roofSlots(roof,[])).toEqual(rows)
})
it('reserves a simultaneous pair behind the in-flight file and ahead of pending roof files',()=>{
 const frozen=JSON.stringify(roof)
 const first=reserveLink(roof,[],[6,7],244)
 const again=reserveLink(roof,[],[6,7],244)
 expect(again).toEqual(first)
 expect(first[1].transferStartS).toBe(first[0].transferEndS)
 expect(first[1].transferEndS).toBeLessThan(278)
 expect(JSON.stringify(roof)).toEqual(frozen)
 const second=reserveLink(roof,[],[6,7],279)
 expect(second[0].transferStartS).toBeCloseTo(332.3903721658182,9)
 expect(second[1].transferStartS).toBe(second[0].transferEndS)
 expect(second[1].transferEndS-second[0].transferStartS).toBeCloseTo(27.1983731432727)
 const resumed=roofSlots(roof,[clock(6,279),clock(7,279)])
 expect(resumed[0].transferEndS).toBe(second[0].transferStartS)
 expect(resumed[1].transferStartS).toBe(second[1].transferEndS)
 expect(resumed[3].transferEndS).toBeCloseTo(522.7598618065455,9)
})
it('holds up the roof too when a rover file is already transferring',()=>{
 const ground=[clock(6,270),clock(7,270)]
 const [a,b]=reserveLink(roof,[],[6,7],270)
 expect(a.transferStartS).toBe(270)
 expect(roofSlots(roof,ground)[0].transferStartS).toBe(b.transferEndS)
 expect(reserveLink(roof,[],[6],278)[0].transferStartS).toBe(278)
 expect(()=>reserveLink(roof,[],[6,6],260)).toThrow()
 expect(()=>linkOrder([clock(1,NaN)])).toThrow()
})
it('uses an idle link immediately, then orders each ready class by time and sensor',()=>{
 const rows=linkOrder([clock(6,12),clock(1,11),clock(3,10,2),clock(7,11),clock(2,10.5),clock(0,500)])
 expect(rows.map(r=>r.id)).toEqual([3,7,6,2,1,0])
 expect(rows[0].transferStartS).toBe(10)
 expect(rows[0].transferEndS).toBeCloseTo(64.39037216581818,9)
 for(let i=1;i<5;i++) expect(rows[i].transferStartS).toBe(rows[i-1].transferEndS)
 expect(rows[5].transferStartS).toBe(500)
})
it('admits exact-boundary arrivals in ID order without waiting for a future rover',()=>{
 const boundary=278+54.390372165818185
 const tied=linkOrder([...roof,clock(7,boundary),clock(6,boundary)])
 expect(tied.map(r=>r.id)).toEqual([0,6,7,1,2,3])
 expect(tied[1].transferStartS).toBe(boundary)
 const later=linkOrder([...roof,clock(6,boundary+1e-8)])
 expect(later.map(r=>r.id)).toEqual([0,1,6,2,3])
 expect(later[1].transferStartS).toBe(boundary)
})
it('counts elapsed concurrency once when many heads illuminate at once',()=>{
 const slots=[...[0,1,2,3].map(id=>({id,start:10,end:30})),{id:6,start:12,end:27},{id:7,start:16,end:35}]
 expect(exposureOverlap(slots)).toEqual({peak:6,bothRoversS:11,roofAndRoverS:18,allSixS:11})
})

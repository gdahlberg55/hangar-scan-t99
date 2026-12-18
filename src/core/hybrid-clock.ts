import { focusIntegration } from '../../config/focus-s70'
import type { RoverRecord } from '../shared/rover'
import { C_IDS } from '../shared/hybrid'
import type { Sweep } from '../planner/hybrid'

export interface Command {
  stage: Sweep['stage']
  sensorId: number
  durationS: number
  grid: number
}
const stages = ['background','control','discovery','precision'] as const
// Manual examples in decimal MB/MP. All three are proxies for full native
// files. The conservative serial timeline uses the middle case at 100 Mb/s.
const proxies = [8.53/2.8,171.18/44,2338.2/176]
export const transferS = (grid:number) => grid*proxies[1]*8/100e6

// Index lanes by the installation order. A gap in the physical IDs adds no
// power load, transfer channel or extra parallel group.
function lanesFor(commands:Command[], stage:Command['stage'], ids:readonly number[], field:'grid'|'durationS') {
  const lanes=ids.map(()=>0)
  for (const c of commands) if (stage===c.stage) lanes[ids.indexOf(c.sensorId)]+=c[field]
  return lanes
}

function transport(commands: Command[], ids:readonly number[]) {
  const grid = commands.reduce((sum,c)=>sum+c.grid,0)
  // Batch transfers at stage barriers. Each lane has a 50 Mb/s limit in
  // the 400 Mb/s scenario. An isolated head cannot use another lane.
  let critical = 0
  for (const stage of stages) {
    const lanes = lanesFor(commands,stage,ids,'grid')
    critical += Math.max(...lanes)
  }
  const seconds = (samplesPerMbps:number) => proxies.map(b=>b*samplesPerMbps*8/1e6)
  return { grid, fullNativeMB:proxies.map(b=>b*grid/1e6),
    seconds:{ 50:seconds(grid/50),100:seconds(grid/100),400:seconds(critical/50) } }
}

// Each fixed group runs independently until its slowest head finishes.
// Same-head repeats accumulate in that group. No cross-stage overlap.
function optical(commands: Command[], width: number, ids:readonly number[]) {
  let elapsed = 0
  for (const stage of stages) {
    const lanes = lanesFor(commands,stage,ids,'durationS')
    for (let i=0; i<lanes.length; i+=width) elapsed += Math.max(...lanes.slice(i,i+width))
  }
  return elapsed
}

export function schedules(commands:Command[],surveyS:number,ids:readonly number[]=C_IDS,rovers?:readonly RoverRecord[]) {
  const count=ids.length
  if (!count || count>8 || new Set(ids).size!==count ||
      ids.some(id=>!Number.isInteger(id)||id<0||id>255)) throw new Error('Invalid installed station IDs')
  function sensitivity(work: Command[]) {
    return {1:optical(work,1,ids),2:optical(work,2,ids),4:optical(work,4,ids),8:optical(work,8,ids)}
  }
  let last = -1
  for (const c of commands) {
    const i = stages.indexOf(c.stage)
    if (i < 0 || i < last || !ids.includes(c.sensorId) ||
        !Number.isSafeInteger(c.grid) || c.grid<=0 || !(c.durationS>0 && Number.isFinite(c.durationS)))
      throw new Error('Invalid command order or phase barrier')
    last = i
  }
  const empty = commands.filter(c=>c.stage==='background'||c.stage==='control')
  const occupied = commands.slice(empty.length)
  const adverse = occupied.filter(c=>c.stage==='precision')
  const opticalS=sensitivity(commands), occupiedOpticalS=sensitivity(occupied)
  const transfer = transport(commands,ids), extra = transport(adverse,ids)
  const baselineTransferS = transfer.seconds[100][1]
  const p = focusIntegration.power
  const { idleW, scanningW } = p
  // The wait overlaps the occupied roof optical and transfer ledger. Each
  // completed stop is already charged once as an S70 exposure plus transfer.
  // A joint interval has two owner records, both ending at its barrier.
  // Only the first contributes the elapsed duration to the shared clock.
  const roverS=rovers?.reduce((n,r)=>n+(r.kind==='wait'||r.captureId||
    (r.driveEndS!==undefined && r.id===7)?0:r.endS-r.startS),0)??0
  const totalS = surveyS+opticalS[1]+baselineTransferS+roverS
  return {
    ...(rovers ? {roverS} : {}),
    surveyS, commissioningS:optical(empty,1,ids), occupiedS:optical(occupied,1,ids)+roverS, opticalS,
    commissioningOpticalS:sensitivity(empty),occupiedOpticalS,
    transfer,commissioningTransfer:transport(empty,ids),occupiedTransfer:transport(occupied,ids),
    baselineTransferS,totalS,
    retry:{ assumption:'Reject and retransfer every occupied precision command after optimistic parallel acquisition, repeat serially.',
      occupiedOpticalS:occupiedOpticalS[8]+optical(adverse,1,ids),occupiedTransfer:transport([...occupied,...adverse],ids),
      extraGrid:extra.grid, opticalS:opticalS[8]+optical(adverse,1,ids),transfer:transport([...commands,...adverse],ids) },
    conditions:(rovers?'Both mobile bases and auxiliary packs start full at occupancy. Rooftop heads stay on external power. ':
      'Ready and warm on external power, no recharge. ')+'Cold stabilization time unverified and additional. '+
      'Serial baseline includes setup, full sweep and full file transfer per command. '+
      (count===8 ? 'Group widths 2, 4 and 8 are optimistic.' : 'Optimistic group widths are capped at '+count+' installed heads.')+
      ' Synchronization and mutual interference unverified.',
    transportModel:{ nativeBytesPerSample:proxies,
      assumption:'No overlap with optics. 50 or 100 Mbit/s shared at stated effective rate, or '+count+' independent 50 Mbit/s lanes with stage buffers. '+
        'Protocol latency excluded. Unattended control, raw API access, memory, latency and throughput require validation.' },
    power:{ ...p, headsWh:(opticalS[1]*((count-1)*idleW+scanningW)+(baselineTransferS+roverS)*count*idleW)/3600,
      assumption:'Charge setup as active. Exclude survey, startup, conversion losses and host.'+
        (rovers?' Mobile S70 loads are included in both this head breakdown and the auxiliary battery trace. Do not add them twice.':'') },
  }
}

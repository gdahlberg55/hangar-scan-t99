import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

function cli(...args: string[]) {
  return spawnSync(process.execPath,['--import','tsx','src/cli.ts',...args], { encoding:'utf8' })
}

it('documents the fixed hybrid mode and refuses archive aliases and occupied paths before reading the object', () => {
  expect(cli('--help').stdout).toContain('--hybrid')
  for (const archive of ['./test.ply', 'test.ply.json', 'package.json']) {
    const run = cli('--hybrid','--input','missing.stl','--output','test.ply','--archive',archive)
    expect(run.status).toBe(1)
    expect(run.stderr).toMatch(/distinct|exists/)
  }
  expect(cli('--hybrid','--profile','auto','--input','missing.stl','--output','test.ply').stderr).toMatch(/usage/i)
})

it('preflights explicit roof and empty CLI modes without silently changing layouts', () => {
  const args=['--hybrid','--output','package.json']
  for (const pair of [['--input','missing.stl'],['--empty']]) {
    const run=cli(...args,'--stack','roof4',...pair)
    expect(run.status).toBe(1)
    expect(run.stderr).toMatch(/already exists/i)
  }
  expect(cli(...args,'--stack','roof4-rovers2','--empty').stderr).toMatch(/already exists/i)
  expect(cli(...args,'--stack','roof4','--stack','C','--empty').stderr).toMatch(/usage/i)
  expect(cli(...args,'--empty','--input','missing.stl').stderr).toMatch(/usage/i)
  expect(cli('--output','package.json','--input','missing.stl','--stack','roof4').stderr).toMatch(/usage/i)
},15000)

it('rejects a browser test with conflicting pre-upload layouts before it touches the fixture',()=>{
  const run=spawnSync(process.execPath,['scripts/check-hybrid.mjs','http://127.0.0.1/?stack=C','unused','missing.stl'],
    {encoding:'utf8',env:{...process.env,HYBRID_STACK:'roof4'}})
  expect(run.status).toBe(1)
  expect(run.stderr).toMatch(/conflicting.*stack/i)
})

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

it('matches independent SHA-256 across unaligned views, padding boundaries and multi-tile input', async () => {
  const { Sha256 } = await import('../../src/core/sha256')
  for (const length of [0,1,55,56,63,64,65,1024,1024*1024+99]) {
    const data = Uint8Array.from({length},(_,i)=>i%251)
    const hash = new Sha256()
    for (let i=0; i<length; i+=513) hash.update(data.subarray(i,i+513))
    expect(hash.hex()).toBe(sha(data))
  }
})

it('preserves whole commands, same-head serial order, phase barriers and correlated dense retry charges', async () => {
  const { schedules } = await import('../../src/core/hybrid-clock')
  const commands = (['background','control','discovery','precision'] as const).flatMap(stage =>
    Array.from({length:8},(_,sensorId) => {
      const dense = stage === 'precision' || stage === 'control'
      return { sensorId,stage, durationS:dense?239:38, grid:dense?174755840:682240 }
    }))
  const totals = schedules(commands,5353.6)
  expect(totals.opticalS).toEqual({1:4432,2:2216,4:1108,8:554})
  expect(totals.retry.opticalS).toBe(2466)
  expect(totals.occupiedOpticalS[8]).toBe(277)
  expect(totals.retry.occupiedOpticalS+totals.retry.occupiedTransfer.seconds[100][1]).toBeCloseTo(3060.89,0)
  const one = schedules([commands[24]],0)
  expect(one.transfer.seconds[400][1]).toBeCloseTo(108.7807)
  expect(totals.retry.extraGrid).toBe(1398046720)
  expect(totals.commissioningS).toBe(2216)
  expect(totals.occupiedS).toBe(2216)
  expect(totals.transfer.seconds[100][1]).toBeCloseTo(873.64336)
  expect(totals.retry.transfer.seconds[100][1]).toBeGreaterThan(873.65)
  const again = schedules([commands[0],commands[0],commands[1],commands[24]],0)
  expect(again.opticalS[8]).toBe(315)
  expect(again.opticalS[1]).toBe(353)
  expect(()=>schedules([commands[24],commands[16]],0)).toThrow(/order|barrier/)
})

it('charges installed heads, bounds independent lanes and rejects commands from absent physical IDs',async()=>{
  const {schedules}=await import('../../src/core/hybrid-clock')
  const commands=[0,1,2,3].map(sensorId=>({stage:'discovery' as const,sensorId,durationS:38,grid:682240}))
  const active=[0,1,2,3]
  const clock=schedules(commands,5353.6,active)
  const {idleW,scanningW}=clock.power
  expect(clock.power.headsWh).toBeCloseTo((152*(3*idleW+scanningW)+clock.baselineTransferS*4*idleW)/3600,10)
  expect(clock.opticalS).toEqual({1:152,2:76,4:38,8:38})
  expect(clock.transfer.seconds[400][1]).toBeCloseTo(clock.baselineTransferS/2)
  expect(clock.transportModel.assumption).toContain('4 independent')
  for (const sensorId of [4,5,6,7])
    expect(()=>schedules([{...commands[0],sensorId}],0,active)).toThrow()
  const sparse=[7,0,6]
  const subset=sparse.map((sensorId,i)=>({...commands[0],sensorId,durationS:10*(i+1)}))
  expect(schedules(subset,0,sparse).opticalS[2]).toBe(50)
  for (const ids of [[0,0],[0,256],[],[0,1.5]])
    expect(()=>schedules([commands[0]],0,ids)).toThrow()
  const legacy=schedules([{...commands[0],sensorId:7}],5353.6)
  expect(sha(Buffer.from(JSON.stringify(legacy)))).toBe('407ec6a94e98a4d4f55dc09930c7bbbe2b21d10e7da1870927253cffffe10104')
})

it('blocks a wrong map, invalid allocation policy and empty uploads before entering the survey', async () => {
  const { runHybrid, runHybridChunks } = await import('../../src/core/hybrid-session')
  const small = new ArrayBuffer(128)
  const input = { mapStl:small,objectStl:small }
  await expect(runHybrid(input,'C','newer',257103)).rejects.toThrow(/map mismatch/i)
  await expect(runHybrid({...input,objectStl:new ArrayBuffer(0)},'C','newer',257103)).rejects.toThrow(/empty object/i)
  await expect(runHybridChunks(input,'C','newer',257103,undefined,{ tileRays:65537 })).rejects.toThrow(/tile/i)
})

it('distinguishes undetected uploads, unsafe or unregistered rigs and empty-room controls',async()=>{
  const {outcome} = await import('../../src/core/hybrid-session')
  expect(outcome(true,0,false,0)).toBe('missed')
  expect(outcome(false,0,false,0)).toBe('empty')
  expect(outcome(false,2,false,0)).toBe('false-positive')
  expect(outcome(true,2,false,1)).toBe('unsafe')
  expect(outcome(true,2,true,0)).toBe('refused')
})

// Reuse the independently scored C3 wall fixture when supplied. No private input is shipped.
it.runIf(process.env.C4A_WALL)('reproduces the scored C3 wall cloud with two tile sizes and isolated display callbacks', async () => {
  const { runHybridChunks } = await import('../../src/core/hybrid-session')
  const { verifyChunks } = await import('../../src/core/hybrid-files')
  const read = (p:string)=>new Uint8Array(readFileSync(p)).buffer
  const input = {mapStl:read('public/maps/Hangar_model.stl'),objectStl:read(process.env.C4A_WALL!)}
  for (const tileRays of [65536,32768]) {
    const phases:string[] = []
    const run = await runHybridChunks(input,'C','newer',257103,event=>{
      if (event.type==='phase') phases.push(event.phase)
      if (event.type==='capture') event.capture.request.sensorId = 100
      if (event.type==='ready') event.rig.stations.length = 0
    },{tileRays})
    expect(phases).toEqual(['survey','commissioning','checks','occupied','processing'])
    expect(run.log.status).toBe('detected')
    expect(run.log.checks.filter(c=>c.observations.length)).toHaveLength(2)
    expect(run.log.checks).toHaveLength(8)
    expect(Math.max(...run.log.checks.flatMap(c=>c.observations.map(o=>o.residualM)))).toBeCloseTo(0.01269,5)
    expect(run.log.capacityDroppedReturns).toBe(0)
    let t=run.log.survey.clock.totalS
    for (const c of run.log.captures) {
      expect(c.startS).toBeCloseTo(t)
      expect(c.acquisitionStartS-c.startS).toBeCloseTo(10)
      expect(c.motion.at(-1)?.timeS).toBeCloseTo(c.endS)
      expect(c.transferEndS).toBeGreaterThan(c.endS)
      t=c.transferEndS
    }
    expect(run.log.simulatedS).toBeCloseTo(t)
    expect(run.log.clock.occupiedS).toBe(782)
    expect(run.log.clock.commissioningS).toBe(2216)
    expect(run.pointCount).toBe(54137)
    expect(run.log.plySha256).toBe('de8ab6853d42bd7f6a3931031f1a80eb5b6e760e6eb915d0483bafbe5d455486')
    expect(verifyChunks(run,run.chunks,run.archive,run.archiveSha256)).toBe(run.archiveSha256)
  }
},240000)

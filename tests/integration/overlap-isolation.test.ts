import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { BoxGeometry, Mesh } from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import { expect, it, vi } from 'vitest'
import { verifyChunks } from '../../src/core/hybrid-files'
import { runHybridChunks, type HybridLog } from '../../src/core/hybrid-session'
import * as survey from '../../src/sim/control-survey'

function residuals(log:HybridLog) {
  return log.checks.flatMap(({id,observations})=>observations.map(o=>({id,...o})))
}

// Allow only check positions, their diagnostic residuals and host timing to vary.
// This keeps all windows, fitted poses, signed tiles, navigation, motion and source hashes.
function invariant(log:HybridLog) {
  const {computeS,postprocessS,survey,checks,...rest}=log
  const {checks:positions,...measured}=survey
  return {...rest,measured,checks:checks.map(({observations,...site})=>({
    ...site,observations:observations.map(({residualM,...support})=>support),
  }))}
}

// Slow, two full scans. PowerShell after npm run prepare:map
// $env:R07_OVERLAP='1'
// npm test -- tests/integration/overlap-isolation.test.ts
it.runIf(process.env.R07_OVERLAP==='1')('changes only check residuals when validation coordinates shift during successful overlap',async()=>{
  const mapStl=new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
  const box=new Mesh(new BoxGeometry(4.8,2.3,1.2).translate(0,0,.6))
  const objectStl=new STLExporter().parse(box,{binary:true}).buffer
  async function scan() {
    const run=await runHybridChunks({mapStl,objectStl},'roof4-rovers2','newer',257104,undefined,{optics:4,overlap:true})
    const {log,chunks,archive,archiveSha256}=run
    expect(verifyChunks(run,chunks,archive,archiveSha256)).toBe(archiveSha256)
    expect(log.status).toBe('detected')
    expect(log.flight4?.width).toBe(4)
    expect(log.flight4?.overlap.roofAndRoverS).toBeGreaterThan(0)
    expect(log.flight4?.overlap.bothRoversS).toBeGreaterThan(0)
    expect(log.captures.filter(c=>c.stage==='control' && c.report.fit?.accepted && c.registration)
      .map(c=>c.request.sensorId)).toEqual([0,1,2,3])
    const detail=log.captures.filter(c=>c.stage==='precision' && c.registration && c.accepted>0)
    expect(detail.some(c=>c.request.sensorId<4)).toBe(true)
    for(const id of [6,7]) {
      expect(log.rovers?.some(r=>r.id===id && r.kind==='drive' && r.motion.length>0)).toBe(true)
      expect(log.rovers?.some(r=>r.id===id && r.pairedScan && r.registered &&
        detail.some(c=>c.captureId===r.captureId && c.request.sensorId===id && c.report.fit?.accepted))).toBe(true)
    }
    console.info(JSON.stringify({seed:log.seed,mapSha256:log.mapSha256,objectSha256:log.objectSha256,
      checks:residuals(log),overlap:log.flight4?.overlap,signedTiles:log.captures.reduce((n,c)=>n+c.tiles.length,0),
      invariantSha256:createHash('sha256').update(JSON.stringify(invariant(log))).digest('hex'),
      detail:detail.map(c=>[c.captureId,c.accepted]),pointCount:log.pointCount,
      sourceSha256:log.sourceSha256,plySha256:log.plySha256,replayed:archiveSha256}))
    return {log,ply:Buffer.concat(chunks)}
  }

  const baseline=await scan()
  // Perturb only the result of the real survey before the first planning decision.
  // Physical targets, survey sights, controls and all sensor streams stay untouched.
  const commission=survey.commissionSurvey
  const perturb=vi.spyOn(survey,'commissionSurvey').mockImplementationOnce((...args)=>{
    const result=commission(...args)
    for(const check of result.checks) check.position[2]+=.005
    return result
  })
  const shifted=await scan().finally(()=>perturb.mockRestore())
  const before=residuals(baseline.log),after=residuals(shifted.log)
  expect(before.length).toBeGreaterThan(0)
  expect(after).toHaveLength(before.length)
  expect(after.some((o,i)=>Math.abs(o.residualM-before[i].residualM)>.001)).toBe(true)
  const expected=structuredClone(baseline.log.survey.checks)
  for(const check of expected) check.position[2]+=.005
  expect(shifted.log.survey.checks).toStrictEqual(expected)
  expect(invariant(shifted.log)).toStrictEqual(invariant(baseline.log))
  expect(shifted.ply.equals(baseline.ply)).toBe(true)
},600000)

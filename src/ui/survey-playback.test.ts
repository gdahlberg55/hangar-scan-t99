import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { Box3, Vector3 } from 'three'
import { createTS60 } from '../../assets/products/ts60'
import type { Closed } from './scan.worker'
import { surveyAt, surveyCues, SurveyDisplay } from './survey-playback'

// Deliberately exercise only the display against an already recorded survey.
type Survey=Closed['log']['survey']
const path=process.env.C4BS_RECORDED??process.env.C4B_CONTACT_257103
const survey:Survey=path && JSON.parse(readFileSync(path,'utf8')).survey
const v=(x=0,y=0,z=0)=>new Vector3(x,y,z)
const size=(node:ReturnType<typeof createTS60>['root'])=>new Box3().setFromObject(node,true).getSize(v())

it('keeps the standard TS60, deck, optical pivot and three grounded tripod feet in metres',()=>{
  const {root,instrument,head,telescope,tripod}=createTS60()
  const envelope=size(instrument)
  expect(envelope.distanceTo(v(.248,.248,.360))).toBeLessThan(1e-7)
  expect(new Box3().setFromObject(instrument,true).min.z).toBeCloseTo(1.304,7)
  expect(new Box3().setFromObject(tripod,true).max.z).toBeCloseTo(1.304,7)
  expect(telescope.getWorldPosition(v()).z).toBeCloseTo(1.500,7)
  expect(telescope.getWorldPosition(v()).z-instrument.position.z).toBeCloseTo(.196,7)
  const feet=tripod.getObjectsByProperty('name','Foot')
  expect(feet).toHaveLength(3)
  for (const foot of feet) expect(new Box3().setFromObject(foot,true).min.z).toBeCloseTo(0,7)
  for (const name of ['Handle','Objective','Tilt axis','Display','Tribrach']) expect(root.getObjectByName(name)).toBeTruthy()
  const before=new Box3().setFromObject(tripod,true)
  head.rotation.z=2
  telescope.rotation.y=-1
  expect(new Box3().setFromObject(tripod,true)).toEqual(before)
  expect(telescope.getWorldPosition(v()).distanceTo(v(0,0,1.5))).toBeLessThan(1e-9)
})

it('withholds frames from incomplete runs',()=>{
  expect(surveyAt(undefined,200)).toBeUndefined()
})

it('separates the nominal plan, interpolated aim and actual reading on a simple site',()=>{
  // Reduced face II points up and east just like face I, with the housing
  // reversed. A deliberately displaced mark distinguishes plan from sight.
  const sample={sites:[{
    startS:0,endS:130.9,moveS:0,seat:[0,0,1.5],estimate:{yaw:.5},blocked:['blocked'],sights:[],
    datum:[{id:'tie',mark:[0,1,1.5],faces:[[-.5,.2,3],[-.5,.2,3]]}]
  }],assumptions:{setupS:0,combinedShotS:4,faceReversalS:2.9,relocateReferencePrismS:60}} as unknown as Survey
  const view=new SurveyDisplay()
  view.show(surveyAt(sample,60.8),true,true)
  expect(view.plan.visible && view.line.visible && !view.cone.visible).toBe(true)
  expect(view.plan.localToWorld(v(1)).distanceTo(v(0,1,1.5))).toBeLessThan(1e-8)
  for (const t of [63,130]) {
    view.show(surveyAt(sample,t),true,true)
    expect(!view.plan.visible && view.line.visible && view.cone.visible).toBe(true)
    expect(view.line.localToWorld(v(1)).distanceTo(v(3*Math.cos(.2),0,1.5+3*Math.sin(.2)))).toBeLessThan(1e-8)
  }
  view.show(surveyAt(sample,65),true,true)
  expect(view.root.visible && !view.cone.visible && !view.line.visible && !view.plan.visible).toBe(true)
})

it.runIf(path)('replays the frozen clock without blocked aims, skipped placements or duplicate face readings',()=>{
  const before=JSON.stringify(survey)
  const display=new SurveyDisplay()
  const totals={Move:0,Setup:0,Place:0,Reverse:0,Point:0,Observe:0}
  let readings=0, references=0
  for (const [i,site] of survey.sites.entries()) {
    expect(site.datum).toHaveLength(6)
    const seen:string[]=[]
    for(let time=site.startS;time<site.endS-1e-8;) {
      const frame=surveyAt(survey,time+1e-8)!
      expect(frame.index).toBe(i)
      expect(frame.startS).toBeCloseTo(time,8)
      expect(frame.endS).toBeGreaterThan(time)
      expect(site.blocked).not.toContain(frame.id)
      totals[frame.phase]+=frame.endS-time
      display.show(frame,true,true)
      expect(display.root.visible).toBe(frame.phase!=='Move')
      expect(display.cone.visible).toBe(frame.phase==='Observe')
      expect(display.line.visible).toBe(frame.phase==='Observe' || frame.phase==='Point')
      expect(display.mark.visible).toBe(!!frame.mark)
      if (frame.phase==='Observe') {
        readings++
        const sight=[...site.datum,...site.sights].find(s=>s.id===frame.id)!
        if (frame.mark) references++
        seen.push(frame.face+'/'+frame.id)
        const [a,e,r]=sight.faces[frame.face==='I'?0:1]
        const az=a+site.estimate.yaw
        const unit=v(Math.cos(az)*Math.cos(e),Math.sin(az)*Math.cos(e),Math.sin(e))
        const axis=display.model.telescope
        expect(axis.getWorldPosition(v()).distanceTo(new Vector3(...site.seat))).toBeLessThan(1e-9)
        const ray=axis.localToWorld(v(1)).sub(new Vector3(...site.seat))
        expect(ray.distanceTo(unit)).toBeLessThan(1e-9)
        const endpoint=new Vector3(...site.seat).addScaledVector(unit,r)
        expect(display.line.localToWorld(v(1)).distanceTo(endpoint)).toBeLessThan(1e-8)
        expect(display.cone.scale.y/r).toBeCloseTo(Math.tan(.75*Math.PI/180),10)
        expect(Math.cos(display.model.head.rotation.z-az)).toBeCloseTo(frame.face==='I'?1:-1,9)
        expect(frame.pose!.range).toBe(r)
      }
      time=frame.endS
    }
    expect(seen).toEqual(['I','II'].flatMap(face=>[...site.datum,...site.sights].map(s=>face+'/'+s.id)))
  }
  expect(readings).toBe(428)
  expect(references).toBe(48)
  expect((readings-references)/2).toBe(190)
  expect(totals.Setup).toBeCloseTo(480)
  expect(totals.Move).toBeCloseTo(270)
  expect(totals.Place).toBeCloseTo(48*60)
  expect(totals.Reverse).toBeCloseTo(11.6)
  expect(totals.Point+totals.Observe).toBeCloseTo(428*4)
  expect(Object.values(totals).reduce((a,b)=>a+b)).toBeCloseTo(5353.6)
  expect(JSON.stringify(survey)).toEqual(before)
})

it.runIf(path)('seeks across faces, moves and setup without stale equipment, rays or floor marks',()=>{
  const display=new SurveyDisplay()
  const cues=surveyCues(survey,0)
  const low=surveyAt(survey,cues.floor!)!
  expect(low.phase).toBe('Observe')
  expect(low.mark![2]*1000).toBeCloseTo(86.603,3)
  display.show(low,true,true)
  expect(display.mark.getWorldPosition(v()).distanceTo(new Vector3(...low.mark!))).toBeLessThan(1e-8)
  display.show(low,false,false)
  expect(display.line.visible || display.cone.visible || display.mark.visible).toBe(false)
  expect(surveyAt(survey,cues.first)?.face).toBe('I')
  expect(surveyAt(survey,cues.second)?.face).toBe('II')
  for (const t of [survey.sites[1].startS,0,cues.second,cues.floor!,survey.clock.totalS,-1]) {
    const frame=surveyAt(survey,t)
    display.show(frame,true,true)
    expect(display.root.visible).toBe(!!frame && frame.phase!=='Move')
    expect(display.mark.visible).toBe(!!frame?.mark)
    if (!frame) expect(display.line.visible || display.cone.visible).toBe(false)
  }
  display.show(undefined,true,true)
  expect(display.root.visible).toBe(false)
  expect(surveyAt(survey,0)?.phase).toBe('Setup')
  expect(surveyAt(survey,120)?.phase).toBe('Place')
  expect(surveyAt(survey,180)?.phase).toBe('Point')
  expect(surveyAt(survey,183)?.phase).toBe('Observe')
  expect(surveyAt(survey,survey.sites[1].startS)?.phase).toBe('Move')
  expect(surveyAt(survey,survey.sites[1].startS+90)?.phase).toBe('Setup')
  expect(surveyAt(survey,5353.6)).toBeUndefined()
})

it.runIf(path)('bounds inferred slews and reversal on both axes, including wraps through north',()=>{
  for(const site of survey.sites) {
    let last=surveyAt(survey,site.startS+site.moveS)!
    for(let t=site.startS+site.moveS+.05;t<site.endS;t+=.05) {
      const frame=surveyAt(survey,t)!
      for(const key of ['yaw','elevation'] as const) {
        const delta=frame.pose![key]-last.pose![key]
        if (Math.abs(Math.atan2(Math.sin(delta),Math.cos(delta)))>Math.PI*.05+1e-7)
          throw Error('Exceeded 180 degrees/s on '+key+' at '+t)
      }
      last=frame
    }
  }
})

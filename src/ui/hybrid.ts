import './hybrid.css'
import { makeRig, makeSurveyReference } from '../../config/hybrid'
import { RESERVED_ROVER_IDS, stationById, type Profile } from '../shared/hybrid'
import type { RoverId, RoverRecord } from '../shared/rover'
import { PlaybackGroups } from './playback-groups'
import { refusal, roverAction } from './rover-playback'
import { browserPlan, demoPlayback, reproductionCommand } from './hybrid-layout'
import { checkRunMode } from '../shared/scan-mode'
import type { Collision } from '../shared/contracts'
import { contactDetails, contactText } from './contact-label'
import type { Closed, Job, ScanMessage, ScratchReady } from './scan.worker'
import { clock, commandAt, SurveyPlayback, type ReturnFrame } from './playback'
import { createStoragePanel, scanError } from './delivery'
import { TemporaryCopies } from './export-storage'
import { showStorageAdvice } from './storage-advice'
import { independentChecks, resultLabels } from './registration-summary'
import { Viewer } from './viewer'
import type { Move } from './indoor-camera'
import { surveyAt, surveyCues, type SurveyFrame } from './survey-playback'

const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T
const button=(id:string)=>el<HTMLButtonElement>(id)
const input=(id:string)=>el<HTMLInputElement>(id)
const select=(id:string)=>el<HTMLSelectElement>(id)
const write=(id:string,text:string)=>{if (el(id).textContent!==text) el(id).textContent=text}
const fmt=new Intl.NumberFormat('en-US')
const n=(value:number)=>fmt.format(value)
const seconds=(s:number)=>s.toFixed(2)+' s'
const stageNames={background:'Background',control:'Control',discovery:'Discovery',precision:'Precision'}
const {stack,mode}=browserPlan(location.search)
if (demoPlayback(mode,location.search)) select('speed').value='2'
const overlap=mode==='overlap'
const mobilePair=stack==='roof4-rovers2'
const isRover=(id:number):id is RoverId=>mobilePair && (id===6 || id===7)
const rig=makeRig(stack,'newer')
const installed=rig.stations.map(s=>s.id)
const layout=overlap ? 'B+C · 4 overhead + 2 mobile · Overlap' :
  mobilePair ? 'roof4-rovers2 · 4 overhead + 2 mobile' :
  stack==='roof4' ? 'roof4 · 4 overhead S70s' : 'Stack C · Fixed survey'
const stationHint=mobilePair ? 'Select S6 or S7 to follow an AgileX Ranger Mini 3.0.' : 'Select a station to inspect its mount.'
write('layout',layout)
if (stack==='roof4') write('product','4 × FARO Focus S70')
if (mobilePair) {
  write('product','6 × FARO Focus S70')
  write('roverLayers','Emerald rays show parked rover S70 returns. Amber dashes show plans. Solid paths track the base in cyan, S70 in blue, MID in mint and both microScan3 units in violet. Mint outlines and violet sectors show modeled reach during logged sensing. Navigation hits and continuous protection are unverified.')
  for (const id of ['roverLayers','roverTimeLabel','roverTime']) el(id).hidden=false
}
if (overlap) {
  write('modeSwitch','Open serial 4 + 2')
  write('durationLabel','Warm first use')
  write('occupiedLabel','Repeat elapsed')
  write('roverTimeLabel','Rover window')
  write('transferLabel','Link busy · all phases')
  write('timeNote','Conditional simulation. Warm first use includes survey and empty setup. Repeat runs from occupied discovery through the later of ground completion and final upload. Rover and link times overlap. One shared 100 Mbit/s link prioritizes ready ground files at file boundaries. Interference, synchronization and throughput remain unverified. Browser elapsed includes worker time.')
}
button('modeSwitch').onclick=()=>{
  if (!busy && !result) location.search=overlap?'?stack=roof4-rovers2&mode=serial':'?stack=roof4-rovers2&mode=overlap'
}
const {controls,checks}=makeSurveyReference()
const checkIds=new Set(checks.map(f=>f.id))
rig.fiducials=[...controls,...checks]
const history=el<HTMLDialogElement>('history')
const seek=input('seek')
const rows=new Map<number,HTMLButtonElement>()
const suffixes={ply:'.ply',json:'.ply.json',hsc:'.ply.hsc',receipt:'.receipt.json'}
const urls=new Set<string>()
const copies=new TemporaryCopies()
const {storagePanel,storageNote,discard}=createStoragePanel()
el('saveHint').parentElement!.after(storagePanel)
let cleaning=0,cleanupFailed=false
let map:ArrayBuffer|undefined
let viewer:Viewer|undefined
let worker:Worker|undefined
let id=''
let result:(Omit<Closed,'files'> & {labels:ReturnType<typeof resultLabels>})|undefined
let downloads:Closed['files']|undefined
let p=new SurveyPlayback(installed,stack)
const pending=new PlaybackGroups()
let liveStep:'setup'|'discovery'|'ground'|'closed'='closed'
let departureS:number|undefined
let liveReadout=''
function releaseGroup() {
  for (const {capture,samples} of pending.captures) p.add(capture,samples)
  for (const record of pending.motion) {
    p.addRover(record)
    if (record.kind==='drive' && !refusal(record) && (record.driveEndS??record.endS)>record.startS)
      departureS??=record.startS
  }
  pending.clear()
  if (auto && p.captures.length) {
    current=p.surveyS
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) play(true)
    auto=false
  }
  refresh()
}
let source=false
let review:Collision|undefined
let frozen:ReturnFrame|undefined
let pointsOnly=false
let current=0, last=0, start=0, lastCompute=0, browserElapsed=0
let playing=false, busy=false, dirty=true, auto=true
let clearStorageAdvice:(()=>void)|undefined

function state(label:string,hint:string,alarm=false) {
  clearStorageAdvice?.()
  clearStorageAdvice=undefined
  write('phase',label)
  write('hint',hint)
  el('phase').classList.toggle('alarm',alarm)
}
function notice(message='') {
  write('notice',message)
  el('notice').hidden=!message
}

function layers() {
  const paths=input('paths').checked || !!frozen
  el('viewport').classList.toggle('points-only',pointsOnly)
  if (pointsOnly) viewer?.layers('off',false,true,false,false,false,true)
  else viewer?.layers(select('mapMode').value,input('mesh').checked || !!review,input('cloud').checked,
    input('grid').checked,paths,input('names').checked,false,input('targets').checked)
  const sample=result?.sample.data.length??0
  write('scale',pointsOnly ? n(sample/3)+' preview points' : input('grid').checked ? '5 m grid · Z up' : 'Metres · Z up')
  write('inspect',pointsOnly ? 'Show scene' : 'View points')
  button('inspect').title=pointsOnly ? 'Return to the hangar' : 'Inspect a sample of the measured PLY without the source mesh'
  el('exitReview').hidden=!review
  dirty=true
}
function restore() {
  if (pointsOnly || review || frozen) {
    frozen=undefined
    pointsOnly=false
    review=undefined
    viewer?.inspectContact(false)
    viewer?.home()
    layers()
  }
}
function play(next:boolean) {
  auto=false
  if (next) restore()
  frozen=undefined
  playing=next
  const label=playing ? 'Pause playback' : result && current>=p.duration ? 'Replay' : 'Play'
  button('play').title=label
  button('play').setAttribute('aria-label',label)
  el('symbol').setAttribute('d',playing ? 'M8 4v16M16 4v16' : 'M6 4v16l13-8z')
  last=performance.now()
  dirty=true
}
function jump(time:number) {
  restore()
  current=p.bound(time)
  play(false)
}
button('freezeReturn').onclick=()=>{
  const c=p.captures.find(c=>c.captureId===select('returnCapture').value)
  const reading=c && p.inspectReturn(c)
  if (!viewer || !reading) return
  jump(reading.timeS)
  frozen=reading
  layers()
  window.scrollTo(0,0)
  button('play').focus({preventScroll:true})
}
function viewSurvey(view:'head'|'tripod'|'floor') {
  const frame=surveyAt(result?.log.survey,current)
  if (!frame?.pose) return
  window.scrollTo(0,0)
  viewer?.focusSurvey(frame,view)
}
function inspectReading(cue:'first'|'floor'|'second') {
  if (!result) return
  const time=surveyCues(result.log.survey,Number(select('surveySite').value))[cue]
  if (time===undefined) return
  jump(time)
  viewSurvey(cue==='floor' ? 'floor' : 'head')
}
button('replaySurvey').onclick=()=>{
  if (!result) return
  jump(0)
  viewSurvey('tripod')
  document.querySelector('aside')!.scrollTop=0
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) play(true)
}
button('surveyHead').onclick=()=>viewSurvey('head')
button('surveyTripod').onclick=()=>viewSurvey('tripod')
button('faceI').onclick=select('surveySite').onchange=()=>inspectReading('first')
button('floorTie').onclick=()=>inspectReading('floor')
button('faceII').onclick=()=>inspectReading('second')
button('toScans').onclick=()=>{
  jump(p.surveyS)
  viewer?.home()
  window.scrollTo(0,0)
  button('play').focus({preventScroll:true})
}
button('play').onclick=()=>{
  if (!playing && current>=p.duration && result) current=0
  play(!playing)
}
button('end').onclick=()=>{
  jump(p.duration)
  if (busy) play(true)
}
button('departure').onclick=()=>{
  if (departureS===undefined) return
  jump(departureS)
  chooseView('follow')
  play(true)
  window.scrollTo(0,0)
}
seek.oninput=()=>jump(p.sliderTime(seek.valueAsNumber))
button('exitReview').onclick=restore
button('inspect').onclick=()=>{
  if (pointsOnly) return restore()
  if (!result?.log.pointCount) return
  jump(p.duration)
  pointsOnly=true
  layers()
  viewer?.fit()
}
button('layers').addEventListener('click',restore)
el('settings').onchange=layers
const cameraViews=el('cameraViews')
const compactViews=matchMedia('(max-width:1179px)')
function positionViews() {
  const rect=button('viewMenu').getBoundingClientRect()
  cameraViews.style.left=rect.left+'px'
  cameraViews.style.top=rect.bottom+6+'px'
  cameraViews.style.maxHeight=Math.max(90,innerHeight-rect.bottom-14)+'px'
}
function layoutViews() {
  const narrow=compactViews.matches
  button('viewMenu').hidden=!narrow
  cameraViews.toggleAttribute('popover',narrow)
  if (!narrow) cameraViews.removeAttribute('style')
}
layoutViews()
compactViews.addEventListener('change',layoutViews)
cameraViews.addEventListener('beforetoggle',positionViews)
window.addEventListener('resize',()=>{if (cameraViews.matches(':popover-open')) positionViews()})
const roverChoice=select('followRover')
button('follow').hidden=roverChoice.hidden=!mobilePair
const modes=['home','top','fit','walk','execution','follow','resetView']
function chooseView(mode:string) {
  if (cameraViews.matches(':popover-open')) cameraViews.hidePopover()
  restore()
  if (mode==='fit') {
    if (current<p.entryS) jump(p.entryS)
    viewer?.fit()
  } else if (mode==='walk' || mode==='execution') viewer?.navigate(mode)
  else if (mode==='follow') viewer?.navigate(roverChoice.value==='7' ? 7 : 6)
  else viewer?.home(mode==='top' ? 'top' : 'orbit')
  write('stationHint',stationHint)
}
for (const mode of modes) button(mode).onclick=()=>chooseView(mode)
roverChoice.onchange=()=>chooseView('follow')

const pad=el('walkPad')
for (const key of pad.querySelectorAll('button')) {
  const direction=key.dataset.move as Move
  key.onpointerdown=e=>{
    e.preventDefault()
    key.setPointerCapture(e.pointerId)
    viewer?.view.move(direction,true)
  }
  key.onpointerup=key.onpointercancel=key.onlostpointercapture=()=>viewer?.view.move(direction,false)
  key.onclick=e=>{
    if (e.detail!==0) return
    viewer?.view.move(direction,true)
    viewer?.walkStep(.06)
    viewer?.view.move(direction,false)
  }
}
const scene=el('scene')
button('followWait').onclick=()=>{
  const id=viewer?.view.rover
  if (id && viewer?.view.waiting && current<p.surveyS) focus(id)
}
let lastView=''
function syncCamera() {
  const {view,subject}=scene.dataset
  const blocked=!!viewer?.view.obstructed
  const key=view+' '+subject+' '+viewer?.view.rover+' '+blocked+' '+viewer?.view.waiting
  if (!view || key===lastView) return
  lastView=key
  pad.hidden=view!=='walk'
  if (viewer?.view.rover) roverChoice.value=String(viewer.view.rover)
  const waiting=!!viewer?.view.waiting
  button('followWait').hidden=!waiting
  if (waiting) write('followWait','Waiting for TS60 · Jump to S'+roverChoice.value)
  for (const id of modes) if (id!=='resetView')
    button(id).setAttribute('aria-pressed',String(view===(id==='home' ? 'overview' : id)))
  const description=view==='walk' ? 'Walkaround' : view==='follow' ? 'Follow S'+roverChoice.value :
    view==='execution' ? 'Follow execution'+(subject ? ' · '+subject : '') : view
  button('viewMenu').title='Camera views · '+description+(blocked ? ' · Overview' : '')
  write('viewName',blocked ? 'Overview' : subject ? 'Views · '+subject : view==='walk' ? 'Walkaround' : 'Views')
  write('help',blocked ? 'Overview · Following resumes when the view clears' :
    view==='walk' ? 'WASD or arrows to move · Drag to look · Esc to exit' :
    view==='execution' ? description+' · Drag to orbit' :
    waiting ? 'Overview · Follow starts after the TS60 survey' :
    view==='follow' ? description+' · Drag to orbit · Scroll to zoom' :
    'Drag to orbit · Right-drag to pan · Scroll to zoom')
}
function focus(sensorId:number) {
  window.scrollTo(0,0)
  restore()
  if (current<p.surveyS) jump(p.surveyS)
  viewer?.focus(sensorId)
  const s=stationById(rig,sensorId)
  write('stationHint',isRover(sensorId)
    ? 'S'+sensorId+' · AgileX Ranger Mini 3.0 · Nominal optical height '+s.pose.position[2]+' m'
    : 'S'+sensorId+' · '+s.name+' · Nominal XYZ '+s.pose.position.join(', ')+' m · Simulated installed pose shown')
}
for (const s of rig.stations) {
  const row=document.createElement('button')
  const name=document.createElement('span')
  name.textContent='S'+s.id
  const phase=document.createElement('span')
  phase.className='state'
  row.append(name,s.name,phase,document.createElement('span'))
  row.dataset.sensorId=String(s.id)
  row.onclick=()=>focus(s.id)
  row.setAttribute('aria-label','Inspect S'+s.id+' · '+s.name)
  rows.set(s.id,row)
  el('stations').append(row)
}

for (const f of rig.fiducials) {
  select('target').add(new Option((checkIds.has(f.id)?'Check ':'Control ')+f.id.slice(7),f.id))
}
function targetInfo() {
  const f=rig.fiducials.find(t=>t.id===select('target').value)!
  let description=f.id+' · XYZ '+f.position.join(', ')+' m'
  const check=result?.log.checks.find(t=>t.id===f.id)
  if (check) description+=' · '+(check.surveyed ? 'Surveyed' : 'Unsurveyed')+
    ' · '+(check.observations.length ? check.observations.map(o=>'S'+o.sensorId+' '+(1000*o.residualM).toFixed(2)+' mm').join(', ') : 'Unobserved by fixed scanners during setup')
  write('targetInfo',description)
}
select('target').onchange=targetInfo
button('locate').onclick=()=>{
  window.scrollTo(0,0)
  restore()
  input('targets').checked=true
  layers()
  viewer?.target(select('target').value)
}

const energy=(r:RoverRecord,id:RoverId)=>r.batteryWh[id].toFixed(1)+' Wh drive · '+r.auxBatteryWh[id].toFixed(1)+' Wh auxiliary'
function logRow(text:string,time:number,hit?:Collision,stopped?:RoverId) {
  const row=document.createElement('button')
  row.textContent=text
  row.dataset.time=String(time)
  if (hit) row.className='alarm'
  row.onclick=()=>{
    history.close()
    window.scrollTo(0,0)
    jump(time)
    if (hit) {
      review=hit
      viewer?.contact(hit)
      layers()
    } else if (stopped) focus(stopped)
    else if (time<p.surveyS) viewSurvey('head')
    else viewer?.home()
  }
  el('events').append(row)
  return row
}
function showLog() {
  el('events').replaceChildren()
  const status=result?.labels.partial ? result.labels.label+' · Files verified' : result ? 'Verified' : 'Partial'
  write('logInfo',status+' · '+n(p.captures.length)+' sweeps · '+n(p.returns)+' returns · '+
    n(p.accepted)+' retained · '+n(p.collisions.length)+' recorded collisions')
  for (const c of p.collisions)
    logRow(contactDetails(c),c.timeS,c)
  for (const [i,site] of result?.log.survey.sites.entries()??[]) {
    logRow('TS60 site '+(i+1)+' · '+seconds(site.startS)+' – '+seconds(site.endS)+
      ' · '+site.sights.length+' targets · '+site.datum.length+' ties · '+site.blocked.length+' blocked',
      surveyCues(result!.log.survey,i).first)
  }
  const actions:HTMLButtonElement[]=[]
  for (const r of p.rovers?.records??[]) {
    const reason=refusal(r)
    if (r.kind==='wait' || (r.kind==='scan' && r.captureId && !reason)) continue
    const action=reason && r.command.kind==='drive' ? (r.command.leg==='return'?'Return drive':'Outbound drive')+' · ' :
      r.kind==='refuse' ? '' : roverAction(r)+' · '
    const end=r.driveEndS??r.endS
    const row=logRow('S'+r.id+' '+action+(reason ? 'Refused · '+reason+' · ' : '')+
      seconds(r.startS)+' – '+seconds(end)+
      (r.driveEndS!==undefined && r.driveEndS<r.endS?' · Hold to '+seconds(r.endS):'')+' · '+energy(r,r.id),
      reason ? end : (r.startS+end)/2,undefined,reason ? r.id : undefined)
    row.dataset.rover=String(r.id)
    row.dataset.kind=r.kind
    if (reason) row.className='refused'
    actions.push(row)
  }
  for (const c of p.captures) {
    const fit=c.report.fit
    const reason=fit && !fit.accepted && 'reason' in fit ? ' · Refused · '+fit.reason : ''
    const r=p.rovers?.records.find(r=>r.captureId===c.captureId)
    const row=logRow('S'+c.request.sensorId+' '+(r?'Parked · ':'')+stageNames[c.stage]+' · Setup '+seconds(c.startS)+
      ' · Sweep '+seconds(c.acquisitionStartS)+' – '+seconds(c.endS)+
      (c.transferStartS===undefined?' · Transfer to ':' · Queue '+seconds(c.transferStartS-c.endS)+
        ' · Transfer '+seconds(c.transferStartS)+' – ')+seconds(c.transferEndS)+
      ' · '+n(c.windows.length)+' windows · '+n(c.shots)+' decoded · '+n(c.returns)+' returns · '+
      n(c.accepted)+' retained'+reason+(r?' · '+energy(r,r.id):''),(c.acquisitionStartS+c.endS)/2)
    row.dataset.capture=c.captureId
    actions.push(row)
  }
  // Keep contacts first, then sites, then all vehicle and optical actions in time order.
  if (p.rovers) el('events').append(...actions.sort((a,b)=>Number(a.dataset.time)-Number(b.dataset.time)))
  if (!history.open) history.showModal()
}
button('log').onclick=button('impact').onclick=showLog

function updateStorage() {
  storagePanel.hidden=!copies.count
  discard.disabled=busy || cleaning>0
  storageNote.textContent=(cleanupFailed?'Some copies could not be removed. Retry after the scan stops. ':'')+
    'Private browser copies for '+copies.count+' scan'+(copies.count===1?'':'s')+'. '+
    'A new run clears copies with no download started. After downloads finish, discard before closing or reloading. '+
    'Otherwise, scan data may remain on disk.'
}
async function releaseCopies(explicit:boolean) {
  cleaning++
  try {
    if (explicit) await copies.discard()
    else await copies.retire()
    if (!copies.count) cleanupFailed=false
  } catch { cleanupFailed=true }
  finally { cleaning--; updateStorage() }
}
async function allocateCopies(active:Worker,runId:string) {
  const current=()=>worker===active && id===runId
  cleaning++
  try {
    const scratch=await copies.reserve(current)
    if (scratch && current()) active.postMessage({runId,scratch} satisfies ScratchReady)
  } catch (error) {
    if (current()) fail(scanError(error))
    else cleanupFailed=true
  } finally { cleaning--; updateStorage() }
}
discard.onclick=()=>{
  if (busy || cleaning || !copies.count || !confirm('Discard temporary copies for all scans in this tab? '+
    'Wait for all downloads to finish first. This removes the temporary download links. Saved files stay intact.')) return
  if (copies.current) downloads=undefined
  void releaseCopies(true)
  refresh()
}
function refresh() {
  const log=result?.log
  const hasTime=p.duration>0
  const duration=(s:number)=>hasTime ? seconds(s) : '—'
  const f=log?.flight4
  const partial=result?.labels.partial
  button('modeSwitch').hidden=busy || !!result
  button('departure').hidden=departureS===undefined || !viewer
  write('departure',liveStep==='closed' ? 'Replay from rover departure' : 'Watch rover departure')
  write('duration',overlap ? f?seconds(f.firstUseS):'—' : duration(p.duration))
  write('survey',duration(p.surveyS))
  write('setupTime',overlap ? f?seconds(f.commissioningS):'—' : duration(p.commissioningS))
  write('occupied',overlap ? f?seconds(f.repeatS):'—' : duration(p.occupiedS))
  el('overlapDetails').hidden=!f
  write('overlapDetails',f ? 'Route selection · '+f.split.status+' · Roof complete after '+
    seconds(f.roofEndS-f.occupiedStartS)+(partial?' · Ground activity ended after ':' · Ground complete after ')+
    seconds(f.roverEndS-f.occupiedStartS)+
    ' · Final wait '+seconds(f.tailWaitS)+' · Peak queue '+f.peakFiles+' files, '+f.peakBufferedMB.toFixed(1)+
    (partial?' MB. Refusals recorded. See the run log.':
      ' MB. 616 s minus repeat · '+(616-f.repeatS).toFixed(3)+' s. Timing only. Check stops, refusals and contacts separately.') : '')
  if (p.rovers) {
    write('roverTime',overlap ? f?seconds(f.roverS):'—' : duration(p.rovers.extraS))
    const records=p.rovers.records
    const last=records.at(-1)
    write('roverEnergy',last ? 'Battery remaining · '+RESERVED_ROVER_IDS.map(id=>'S'+id+' '+energy(last,id)).join('. ')+
      '. Navigation and safety readings stay out of the PLY.' : '')
    el('roverResults').hidden=!log
    write('roverResults',log ? 'PLY points · '+RESERVED_ROVER_IDS.map(id=>{
      const retained=(p.tracks.get(id)??[]).reduce((v,c)=>v+c.accepted,0)
      const count=records.filter(r=>r.id===id && refusal(r)).length
      return 'S'+id+' '+n(retained)+(count ? ' ('+n(count)+' refused)' : '')
    }).join(' · ') : '')
  }
  write('transfer',overlap ? f?seconds(f.linkBusyS):'—' : duration(p.transferS))
  write('compute',result ? seconds(browserElapsed) : busy ? seconds((performance.now()-start)/1000) : '—')
  write('workerTime',result ? seconds(result.wallS) : '—')
  button('replaySurvey').hidden=!log
  write('captures',hasTime ? n(p.captures.length) : '—')
  write('points',log ? n(log.pointCount) : '—')
  write('contacts','Collisions '+(hasTime ? n(p.collisions.length)+(busy ? ' so far' : '') : '—'))
  el('contacts').classList.toggle('alarm',!!p.collisions.length)
  button('play').disabled=button('end').disabled=seek.disabled=!hasTime
  button('fit').disabled=!source || !viewer
  button('log').disabled=!p.captures.length && !p.collisions.length
  button('inspect').hidden=!viewer || !log?.pointCount
  const list=select('returnCapture')
  const previous=list.value
  list.replaceChildren(...p.captures.filter(c=>p.inspectReturn(c)).map(c=>
    new Option('S'+c.request.sensorId+' · '+stageNames[c.stage]+' · '+(c.sequence+1),c.captureId)))
  if (previous && p.captures.some(c=>c.captureId===previous)) list.value=previous
  el('returnTools').hidden=!viewer || !list.length
  seek.max=String(p.duration)
  write('interval',!hasTime ? 'No sweeps yet' : (busy ? 'Buffered to ' : 'Total ')+clock(p.duration))
  for (const key of Object.keys(suffixes)) button(key).disabled=!downloads
  updateStorage()
  write('saveHint',result?.labels.save??'Files unlock after verification.')
  write('plyLabel',result?.labels.ply??'Download PLY')
  if (log) {
    const used=new Set(p.captures.flatMap(c=>{
      const fit=c.report.fit
      return fit?.accepted && 'used' in fit && Array.isArray(fit.used) ? fit.used : []
    }))
    write('observed','TS60 surveyed '+log.survey.controls.length+' controls and '+log.survey.checks.length+
      ' checks. S70 registration used '+used.size+' of 40 controls. '+independentChecks(log.checks,mobilePair))
    write('totals',n(p.returns)+' returns · '+n(log.omittedReadoutShots)+' shots omitted by budget · '+
      n(log.capacityDroppedReturns)+' returns lost to capacity.')
  } else {
    write('observed','')
    write('totals','')
  }
  targetInfo()
  if (history.open) showLog()
  dirty=true
}

function updateSurvey(frame?:SurveyFrame) {
  viewer?.showSurvey(frame)
  el('surveyPanel').hidden=!frame
  el('rig').hidden=!!frame
  if (!frame) return
  const {index,site,phase,face,id,pose}=frame
  if (select('surveySite').value!==String(index)) select('surveySite').value=String(index)
  const blocked=site.blocked.length ? 'Blocked '+site.blocked.join(', ') : 'None blocked'
  write('siteInfo',site.seat.join(', ')+' m · '+site.datum.length+' ties · '+site.sights.length+' targets · '+blocked)
  button('surveyHead').disabled=button('surveyTripod').disabled=!viewer || !pose
  button('floorTie').disabled=!site.datum.some(t=>t.mark[2]<.196)
  const action=phase==='Move' ? 'Manual move · no route logged' :
    phase==='Setup' ? 'Set up tripod and instrument' :
    phase==='Reverse' ? 'Reverse to face II' :
    'Face '+face+' · '+(phase==='Place' ? 'Place GPH1P · ' : '')+id
  const reading=phase==='Observe' ? ' · '+pose!.range.toFixed(3)+' m' : ''
  const caution=frame.mark && frame.mark[2]<.196 ? ' · Floor support unresolved' : ''
  write('optics',action+reading+caution)
  const interval=phase==='Move' ? 'Logged move' : phase==='Setup' ? 'Setup allowance' : 'Inferred interval'
  write('surveyReading',interval+' · '+seconds(frame.startS)+' – '+seconds(frame.endS))
}

function updateCommand() {
  const progress=liveReadout ? ' · '+liveReadout : ''
  const message=!busy || !overlap || !viewer || liveStep==='closed' ? '' :
    liveStep==='setup' ? 'Calibrating the empty hangar · Model appears after setup'+progress :
    current<p.entryS ? 'Model ready · Select Fit object to see it' :
    liveStep==='discovery' ? 'Locating the object · Rovers wait for four overhead scans'+progress :
    departureS===undefined ? 'Planning the route · Rovers at rest'+progress :
    current<departureS ? 'Discovery · Select Watch rover departure to skip ahead' :
    !playing ? 'Rover playback paused · Overhead detail pending' :
    current>=p.duration ? 'Waiting for the next capture · Overhead detail pending'+progress :
    'Live rover playback · Overhead detail joins when ready'
  write('liveStep',message)
  el('liveStep').hidden=!message
  const activeHeads=p.activeHeads(current)
  const c=activeHeads[0]
  const visible=p.visibleContacts(current)
  const contact=review??visible.at(-1)
  el('impact').hidden=!contact || pointsOnly
  if (contact) write('impact',contactText(contact)+' · Log ('+visible.length+')')
  const active=c && current<c.transferEndS
  const motion=c && commandAt(c,current)
  const steps=RESERVED_ROVER_IDS.flatMap(id=>{
    const r=p.rovers?.active(current,id)
    return r && r.kind!=='wait' && r.kind!=='scan' ? [r] : []
  })
  const step=steps.find(r=>r.kind==='drive')??steps[0]
  const survey=surveyAt(result?.log.survey,current)
  updateSurvey(survey)
  const concurrent=activeHeads.length+steps.length
  const stage=concurrent>1 ? activeHeads.filter(h=>commandAt(h,current).state==='Sweep').length+' sweeping · '+
    concurrent+' tasks' : active ? 'S'+c.request.sensorId+' · '+(isRover(c.request.sensorId)?'Parked':stageNames[c.stage])+' · '+motion!.state :
    step ? 'S'+step.id+' · '+roverAction(step) :
    survey ? 'TS60 · Site '+(survey.index+1)+' · '+survey.phase :
    current<p.surveyS ? 'TS60 survey' : result ? 'End of run' : busy ? 'Buffering' : 'Ready'
  write('frame',frozen ? 'Frozen S'+frozen.capture.request.sensorId+' return' :
    review ? 'Contact review' : pointsOnly ? 'Measured preview' : stage)
  el('optics').hidden=pointsOnly || !!review || (!survey && !frozen && (!input('paths').checked || (!active && !step)))
  if (!frozen && active && motion) {
    const info=motion.state==='Sweep' ? 'CW '+(180/c.netS).toFixed(2)+'°/s · Mirror '+motion.hz.toFixed(1)+
      ' Hz · '+n(c.windows.length)+' windows · '+(p.focusReturns(c,playing,current) ? 'Sampled returns' : playing ? 'No return preview' : 'Paused') :
      motion.state==='Setup' ? seconds(c.acquisitionStartS-current)+' to sweep' :
      motion.state==='Queued' ? 'Awaiting link · Laser off' : 'Transfer estimate · Laser off'
    write('optics',(concurrent>1?'S'+c.request.sensorId+' · ':'')+info)
  } else if (!frozen && step) {
    const info=step.kind==='sense' ? (step.navigation?.length?'MID sensing':'MID idle') : 'S70 idle'
    write('optics',info+' · '+seconds((step.driveEndS??step.endS)-current)+' remaining')
  }
  for (const child of el('legend').children) {
    const visible=child.className==='dots' ? pointsOnly :
      ['control','check'].includes(child.className) ? !pointsOnly && input('targets').checked :
      (!!active || step?.kind==='drive') && input('paths').checked && !pointsOnly
    const item=child as HTMLElement
    item.hidden=!visible
    if (mobilePair && item.className==='solid') {
      const label=step?.kind==='drive' ? 'Driven' : 'Command'
      if (item.textContent!==label) item.textContent=label
    }
  }
  for (const [i,row] of rows) {
    const rowCapture=activeHeads.find(h=>h.request.sensorId===i)
    const rowMotion=rowCapture && commandAt(rowCapture,current)
    const frame=isRover(i) ? p.rovers?.at(i,current) : undefined
    row.classList.toggle('active',!!rowMotion || steps.some(r=>r.id===i))
    row.classList.toggle('sweeping',rowMotion?.state==='Sweep')
    const state=row.querySelector('.state')!
    const {position,quaternion:[x,y]}=stationById(rig,i).pose
    const inverted=1-2*(x*x+y*y)<0
    const phase=rowMotion ? rowMotion.state : isRover(i) ? frame?.state??'Docked' : inverted ? 'Inverted' : 'Upright'
    if (state.textContent!==phase) state.textContent=phase
    const value=rowMotion ? (rowMotion.yaw*180/Math.PI).toFixed(1)+'°' : frame ? Math.round(frame.batteryWh)+' Wh' : position[2]+' m'
    if (row.lastElementChild!.textContent!==value) row.lastElementChild!.textContent=value
    row.title=rowMotion ? 'Commanded S70 housing yaw in degrees' : frame
      ? 'Base XY '+frame.base.xM.toFixed(2)+', '+frame.base.yM.toFixed(2)+' m · '+
        frame.batteryWh.toFixed(1)+' Wh drive · '+frame.auxBatteryWh.toFixed(1)+' Wh auxiliary'
      : 'Mount height in metres'
  }
}

function tick(now:number) {
  viewer?.walkStep((now-last)/1000)
  if (playing && current<p.duration) {
    current=p.bound(current+Math.max(0,now-last)*Number(select('speed').value)/1000)
    dirty=true
  }
  last=now
  if (playing && result && current>=p.duration) play(false)
  if (busy && now-lastCompute>250) {
    write('compute',seconds((performance.now()-start)/1000))
    lastCompute=now
  }
  if (dirty) {
    seek.value=String(current)
    write('clock',clock(current))
    seek.setAttribute('aria-valuetext',seconds(current)+' of '+seconds(p.duration))
    updateCommand()
  }
  viewer?.draw(p,current,dirty,playing,frozen)
  if (frozen) {
    const status=viewer?.returnHidden ? 'Beam hidden · Path blocked or awaiting geometry' : 'Sampled hit'
    write('optics','S'+frozen.capture.request.sensorId+' · '+status+' · '+frozen.capture.captureId+
      ' · '+frozen.timeS.toFixed(6)+' s · '+frozen.rangeM.toFixed(3)+' m')
  }
  syncCamera()
  dirty=false
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)

function stop() {
  worker?.terminate()
  worker=undefined
  busy=false
  document.body.classList.remove('busy')
  button('cancel').hidden=true
  button('choose').disabled=button('empty').disabled=!map
  select('profile').disabled=select('seed').disabled=false
}
function reset(starting=false) {
  stop()
  if (copies.current) void releaseCopies(false)
  downloads=undefined
  id=''
  for (const url of urls) URL.revokeObjectURL(url)
  urls.clear()
  result=undefined
  source=false
  history.close()
  write('file','')
  el('file').title=''
  el('events').replaceChildren()
  el('configuration').before(el('setup'),el('empty'))
  el('configuration').hidden=true
  write('configuration','')
  el('setup').hidden=el('empty').hidden=false
  pending.clear()
  departureS=undefined
  liveStep='closed'
  liveReadout=''
  el('reproduce').hidden=true
  write('reproduce','')
  p=new SurveyPlayback(installed,stack)
  jump(0)
  viewer?.install(Number(select('seed').value))
  viewer?.setObject()
  viewer?.preview({data:new Float32Array(),ends:[]})
  updateCommand()
  write('impact','')
  write('logInfo','')
  write('clock',clock(0))
  select('surveySite').replaceChildren()
  for (const label of ['siteInfo','surveyReading','optics']) write(label,'')
  if (!starting || !viewer || !['walk','execution','follow'].includes(viewer.view.mode)) viewer?.home()
  write('stationHint',stationHint)
  refresh()
  layers()
  notice(viewer || !map ? '' : 'WebGL 2 unavailable. Scanning and file verification still work.')
}
function fail(message:string) {
  reset()
  const exhausted=/resource|memory|allocation|capacity/i.test(message)
  const cli='--hybrid --stack '+stack+' --mode '+mode+' --profile '+select('profile').value+' --seed '+select('seed').value
  state(exhausted ? 'Resource limit' : 'Stopped',exhausted ?
    'No partial export. Use the local CLI with '+cli+' for this run.' : 'No files saved. Choose another STL to retry.',true)
  notice(message.replace('--hybrid',cli))
}
button('cancel').onclick=()=>{
  reset()
  state('Cancelled','All pending results discarded. Open another STL to begin.')
  button('choose').focus()
}
function handle(event:ScanMessage['event']) {
  switch (event.type) {
    case 'phase':
      if (event.phase==='commissioning') {
        p.surveyS=p.duration=event.timeS
        refresh()
        state('Empty setup','Survey complete. Measuring the empty hangar.')
      } else if (event.phase==='survey') state('Survey','TS60 is measuring the controls and independent checks.')
      else if (event.phase==='checks') {
        if (overlap) releaseGroup()
        state('Checking','Assessing independent check targets.')
      }
      else if (event.phase==='occupied') p.entryS=event.timeS
      break
    case 'phaseContacts':
      p.admit(event.phase,event.collisions)
      refresh()
      break
    case 'ready':
      source=!!event.objectTriangles?.length
      viewer?.setObject(event.objectTriangles)
      liveReadout=''
      if (overlap && source && Number.isFinite(p.entryS)) {
        liveStep='discovery'
        // Advance only automatic playback. The full empty room is still
        // available on the timeline, and a paused inspection stays put.
        p.duration=Math.max(p.duration,p.entryS)
        if (playing && !review && !frozen && current<p.entryS) current=p.entryS
      }
      refresh()
      break
    case 'progress':
      if (overlap && event.total>0) {
        const reading='S'+event.sensorId+' sweep '+Math.floor(100*event.shots/event.total)+'%'
        if (liveReadout!==reading) { liveReadout=reading; dirty=true }
      }
      state(stageNames[event.stage],'S'+event.sensorId+' · '+n(event.shots)+' of '+n(event.total)+' readout shots')
      break
    case 'rover': {
      const r=event.record
      if (overlap) {
        if (source) liveStep='ground'
        if (pending.rover(r)) releaseGroup()
      }
      else p.addRover(r)
      if (r.kind!=='wait') state('Ground survey','S'+r.id+' · '+(refusal(r)??roverAction(r)))
      if (!overlap) refresh()
      break
    }
    case 'capture':
      liveReadout=''
      pending.captures.push(event)
      if (!overlap || (event.capture.stage==='discovery' && pending.captures.length===4)) releaseGroup()
      break
    case 'processing':
      liveStep='closed'
      if (overlap) releaseGroup()
      state('Processing','Closing the measured cloud and sealing the evidence.'); break
    case 'verifying':
      if (event.allocate && worker) void allocateCopies(worker,id)
      updateStorage()
      state('Verifying','Replaying every vertex against the saved measurements.')
      break
    case 'complete': {
      browserElapsed=(performance.now()-start)/1000
      stop()
      if (viewer) notice()
      checkRunMode(event.result.log,stack,mode)
      if (event.result.log.profile!==select('profile').value || event.result.log.seed!==Number(select('seed').value))
        return fail('Worker returned a different timing profile or seed.')
      if (pending.captures.length || pending.motion.length || p.accepted!==event.result.log.pointCount)
        return fail('Incomplete playback ledger.')
      const {files,...closed}=event.result
      result={...closed,labels:resultLabels(closed.log)}
      downloads=files
      p.close(result.log)
      viewer?.preview(result.sample)
      for (const i of result.log.survey.sites.keys())
        select('surveySite').add(new Option('Site '+(i+1),String(i)))
      const {label,hint,alarm}=result.labels
      state(label,!viewer && !alarm && result.log.status==='detected'
        ? 'PLY and evidence verified. Save all four files.' : hint,alarm)
      el('nextSetup').append(el('setup'),el('empty'))
      el('setup').hidden=el('empty').hidden=false
      refresh()
      break
    }
    case 'error': fail(event.message)
  }
}

async function open(file:File|null) {
  reset(true)
  window.scrollTo(0,0)
  const filename=file?.name??'Empty-room control'
  write('file',filename)
  el('file').title=filename
  if (!map) return fail('The map is unavailable. Reload the console.')
  if (file && (!file.size || !/\.stl$/i.test(file.name))) return fail('Choose one nonempty STL file.')
  if (file && file.size>128*1024*1024) return fail('Upload resource limit exceeded. Choose an STL up to 128 MiB.')
  const runId=id=crypto.randomUUID()
  const profile=select('profile').value as Profile, seed=Number(select('seed').value)
  busy=auto=true
  if (overlap && file) liveStep='setup'
  document.body.classList.add('busy')
  button('choose').disabled=button('empty').disabled=true
  button('cancel').hidden=false
  select('profile').disabled=select('seed').disabled=true
  el('setup').hidden=el('empty').hidden=true
  el('configuration').hidden=false
  write('configuration',(stack==='C'?'Stack C':layout)+' · '+profile+' timing · Seed '+seed)
  button('modeSwitch').hidden=true
  el('reproduce').hidden=false
  write('reproduce','Local CLI · '+(file?'Replace the example input path with the path to this STL. ':'')+
    'Create the output folder first. For another run, use a new folder or filename. Save the printed receipt separately. '+
    reproductionCommand({stack,mode,profile,seed},!!file))
  state('Reading','Checking the local input.')
  try {
    start=lastCompute=performance.now()
    write('compute',seconds(0))
    const objectStl=file ? await file.arrayBuffer() : null
    if (runId!==id) return
    const active=worker=new Worker(new URL('./scan.worker.ts',import.meta.url),{type:'module'})
    active.onmessage=({data}:MessageEvent<ScanMessage>)=>{
      if (worker!==active || id!==data.runId) return
      try { handle(data.event) } catch (error) { fail(scanError(error)) }
    }
    active.onerror=active.onmessageerror=()=>{
      if (worker===active) fail('Worker stopped before verification. Retry with the local console.')
    }
    const job:Job={runId,stack,mode,mapStl:map,objectStl,profile,seed}
    active.postMessage(job,objectStl ? [objectStl] : [])
  } catch (error) {
    if (runId===id) fail(scanError(error))
  }
}

select('seed').onchange=()=>{
  if (!busy && !result) viewer?.install(Number(select('seed').value))
}
button('choose').onclick=()=>input('object').click()
button('empty').onclick=()=>void open(null)
input('object').onchange=()=>{
  const file=input('object').files?.[0]
  input('object').value=''
  if (file) void open(file)
}
document.addEventListener('dragover',event=>{
  event.preventDefault()
  if (!busy && event.dataTransfer?.types.includes('Files')) el('dropTarget').hidden=false
})
document.addEventListener('dragleave',event=>{if (!event.relatedTarget) el('dropTarget').hidden=true})
document.addEventListener('drop',event=>{
  event.preventDefault()
  el('dropTarget').hidden=true
  if (busy) return notice('Cancel the active run before dropping another file.')
  if (event.dataTransfer?.files.length!==1) return fail('Drop one STL file at a time.')
  void open(event.dataTransfer.files[0])
})

for (const key of Object.keys(suffixes) as (keyof typeof suffixes)[]) {
  button(key).onclick=()=>{
    if (!downloads || !id || busy) return
    const a=document.createElement('a')
    const temporary=copies.current
    const url=temporary?copies.url(downloads[key]):URL.createObjectURL(downloads[key])
    if (!temporary) urls.add(url)
    a.href=url
    a.download='scan-'+id+suffixes[key]
    a.click()
    if (!temporary) setTimeout(()=>{URL.revokeObjectURL(url);urls.delete(url)},60_000)
  }
}
async function load() {
  const response=await fetch(new URL('maps/Hangar_model.stl',document.baseURI))
  if (!response.ok || response.headers.get('content-type')?.includes('text/html'))
    throw Error('Hangar map unavailable. Prepare the map and reload.')
  map=await response.arrayBuffer()
  try {
    viewer=new Viewer(el('scene'),map,rig,focus,checkIds,stack,(status,fallback)=>{
      if (fallback) select('mapMode').value=fallback
      const message=status==='loading' ? 'Loading detailed hangar…' :
        status==='failed' ? 'Detailed finishes unavailable. Using the enclosed shell.' : ''
      write('roomStatus',message)
      el('roomStatus').hidden=!message
    })
  } catch {
    for (const name of [...modes,'viewMenu','layers','locate']) button(name).disabled=true
    roverChoice.disabled=true
    for (const row of rows.values()) row.disabled=true
  }
  reset()
  state('Ready',overlap?'Conditional 4 + 2 overlap. Open a local STL in hangar metres, Z up.':
    'Open or drop one STL in hangar coordinates. Use metres with Z up.')
  clearStorageAdvice=showStorageAdvice(el('storageAdvice'))
}
load().catch(error=>fail(error.message))

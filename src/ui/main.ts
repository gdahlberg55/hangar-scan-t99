import { rig } from '../../config/rig'
import type { Collision, RunResult } from '../shared/contracts'
import type { ScanMessage } from './legacy.worker'
import { atTime, clock, headYaw, Playback, Preview, stageName, sweepWindow } from './playback'
import { Viewer } from './viewer'

const el = <T extends HTMLElement = HTMLElement>(id:string) => document.getElementById(id) as T
const button = (id:string) => el<HTMLButtonElement>(id)
const input = (id:string) => el<HTMLInputElement>(id)
const select = (id:string) => el<HTMLSelectElement>(id)
const write = (id:string, value:string) => { el(id).textContent = value }
const n = (value:number) => value.toLocaleString('en-US')
const seconds = (value:number) => value.toFixed(2)+' s'
const history = el<HTMLDialogElement>('history')
const seek = input('seek')
const choose = button('choose')
const rows = new Map<number,HTMLButtonElement>()
let viewer: Viewer | undefined
let worker: Worker | undefined
let result: RunResult | undefined
let p = new Playback()
let preview = new Preview()
let current = 0
let playing = false
let autoStart = false
let awaiting = ''
let reviewedHit: Collision | undefined
let pointsOnly = false
let changed = true
let previewDirty = false
let lastPreview = 0
let lastTick = performance.now()

function notice(message = '') {
  write('notice', message)
  el('notice').hidden = !message
}
function phase(label:string, hint:string) {
  el('phase').classList.toggle('alarm',label === 'Stopped')
  write('phase', label)
  write('hint', hint)
}
function leaveContact() {
  if (button('exitReview').hidden) return
  reviewedHit = undefined
  viewer?.inspectContact(false)
  button('exitReview').hidden = true
  layers()
}
button('exitReview').onclick = ()=>{
  leaveContact()
  viewer?.home()
}
function play(next:boolean) {
  autoStart = false
  if (next) { leaveContact(); restoreScene() }
  playing = next
  const action = playing ? 'Pause playback' : current >= p.duration && result ? 'Replay' : 'Play'
  button('play').title = action
  button('play').setAttribute('aria-label',action)
  el('symbol').setAttribute('d',playing ? 'M8 4v16M16 4v16' : 'M6 4v16l13-8z')
  lastTick = performance.now()
  changed = true
}
function jump(t:number) {
  restoreScene()
  leaveContact()
  current = p.bound(t)
  changed = true
  play(false)
}
function restoreScene() {
  if (!pointsOnly) return
  pointsOnly = false
  write('hint','Select View points to hide the STL and inspect the measured cloud.')
  write('inspect','View points')
  button('inspect').title = 'Show the measured point preview without the source mesh'
  layers()
  viewer?.home()
}
button('inspect').onclick = ()=>{
  if (pointsOnly) { restoreScene(); return }
  if (!viewer || !result?.pointCount) return
  jump(p.duration)
  pointsOnly = true
  write('inspect','Show scene')
  button('inspect').title = 'Restore the hangar and previous layers'
  layers()
  viewer.fit()
  write('hint','Showing a sample of the measured points. Download the PLY for the full cloud.')
  write('stationHint','Select a station for a close-up.')
}
button('layers').addEventListener('click',restoreScene)
function layers() {
  el('viewport').classList.toggle('points-only',pointsOnly)
  if (pointsOnly) {
    viewer?.commissioning('off')
    viewer?.layers('off',false,true,false,false,false,true)
    el('commission').hidden = true
    el('legend').hidden = false
    for (const item of el('legend').children) (item as HTMLElement).hidden = item.className !== 'dots'
    write('scale',n(preview.count)+' preview points')
    return
  }
  const grid = input('grid').checked
  const survey = select('survey').value
  viewer?.commissioning(survey)
  el('commission').hidden = survey === 'off'
  viewer?.layers(select('mapMode').value,!!reviewedHit || input('mesh').checked,input('cloud').checked,
    grid,input('paths').checked,input('names').checked)
  write('scale',grid ? '5 m grid · Z up' : 'Metres · Z up')
  el('legend').hidden = !input('paths').checked && !input('cloud').checked
  for (const item of el('legend').children) {
    (item as HTMLElement).hidden = !input(item.className === 'dots' ? 'cloud' : 'paths').checked
  }
}
function revealViewport() {
  if (el('viewport').getBoundingClientRect().top < 0) window.scrollTo(0,0)
}
function focus(id:number) {
  revealViewport()
  restoreScene()
  leaveContact()
  viewer?.focus(id)
  const station = rig.stations.find(s=>s.id===id)!
  write('stationHint',station.name+' · '+station.pose.position.join(', ')+' m · XYZ')
}
for (const station of rig.stations) {
  select('survey').add(new Option('S'+station.id,String(station.id)))
  const b = document.createElement('button')
  const code = document.createElement('span')
  code.textContent = 'S'+station.id
  const value = document.createElement('span')
  value.textContent = station.pose.position[2]+' m'
  const state = document.createElement('span')
  state.className = 'state'
  b.append(code,station.name,state,value)
  b.setAttribute('aria-label','S'+station.id+' · Inspect '+station.name)
  b.title = 'Inspect '+station.name
  b.onclick = ()=>focus(station.id)
  el('stations').append(b)
  rows.set(station.id,b)
}
write('product',rig.stations[0].sensor.model)
el('settings').onchange = layers
for (const mode of ['home','top','fit']) button(mode).onclick = ()=>{
  leaveContact()
  if (mode === 'fit') viewer?.fit()
  else viewer?.home(mode === 'top' ? 'top' : 'orbit')
  write('stationHint','Select a station for a close-up.')
}
button('play').onclick = ()=>{
  if (!playing && current >= p.duration) current = 0
  play(!playing)
}
seek.oninput = ()=>jump(seek.valueAsNumber)
button('end').onclick = ()=>{
  jump(p.bound(Infinity))
  if (worker) play(true)
}

function telemetry() {
  button('inspect').hidden = !(viewer && result?.pointCount && preview.count)
  const started = p.captures.length > 0 || !!result
  write('captures',started ? n(p.captures.length) : '—')
  write('duration',started ? seconds(result?.log.simulatedS ?? p.duration) : '—')
  write('returns',started ? n(p.returns) : '—')
  write('accepted',started ? n(p.accepted) : '—')
  write('points',result ? n(result.pointCount) : '—')
  write('compute',result ? seconds(result.log.computeS) : '—')
  write('post',result ? result.log.postprocessS < .005 ? '<0.01 s' : seconds(result.log.postprocessS) : '—')
  write('contacts','Collisions '+(started ? n(p.collisions.length) : '—'))
  el('contacts').classList.toggle('alarm',p.collisions.length>0)
  button('ply').disabled = button('json').disabled = !result
  button('log').disabled = !started
  button('end').disabled = button('play').disabled = seek.disabled = !p.duration
  const limit = p.bound(Infinity)
  seek.max = String(limit)
  write('interval',limit ? 'Buffered 0–'+seconds(limit)+(worker ? ' · Partial tracks' : '') : 'No captures yet')
  changed = true
}

function logEntry(label:string, t:number, collision?: Collision) {
  const b = document.createElement('button')
  b.textContent = label
  if (collision) b.className = 'alarm'
  b.title = 'Go to this event'
  b.onclick = ()=>{
    history.close()
    revealViewport()
    jump(t)
    if (collision) {
      reviewedHit = collision
      viewer?.contact(collision)
      button('exitReview').hidden = false
      layers()
    } else viewer?.home()
    write('stationHint','Select a station for a close-up.')
  }
  el('events').append(b)
}
// The log contains the actual retained sample, never a vertex read from the object mesh.
function showTrace() {
  const source = p.captures.find(c=>c.registration?.example)
  const reg = source?.registration
  const sample = reg?.example
  el('trace').hidden = !sample
  if (!source || !reg || !sample) return
  const xyz = (vec:number[])=>vec.map(x=>x.toFixed(5)).join(', ')+' m'
  const correction = Math.hypot(...sample.local) <= 50 ? reg.nearM : reg.farM
  const info = document.createElement('dl')
  for (const [k,v] of [
    ['Scanner','S'+source.request.sensorId+' · '+stageName(source.request)],
    ['Local XYZ',xyz(sample.local)],
    ['Range correction',(correction*1000).toFixed(3)+' mm'],
    ['Hangar XYZ',xyz(sample.world)],
    ['PLY index',n(sample.plyIndex)+' (zero-based)']
  ]) {
    const term = document.createElement('dt')
    const val = document.createElement('dd')
    term.textContent = k
    val.textContent = v
    info.append(term,val)
  }
  const note = document.createElement('p')
  note.textContent = 'The scanner measures this point from its own origin. We correct its range, rotate the reading and shift it to the estimated station position. The JSON log contains the applied pose.'
  el('traceData').replaceChildren(info,note)
}
function showLog() {
  showTrace()
  el('events').replaceChildren()
  for (const c of p.collisions) {
    logEntry(seconds(c.timeS)+' · '+c.partA+' ↔ '+c.partB+' · '+c.position.map(x=>x.toFixed(2)).join(', ')+' m',c.timeS,c)
  }
  for (const c of p.captures.slice().sort((a,b)=>a.startS-b.startS)) {
    const [start,end] = sweepWindow(c)
    logEntry(seconds(c.startS)+' – '+seconds(c.endS)+'  ·  S'+c.request.sensorId+' '+stageName(c.request)+
      '  ·  '+n(c.returns)+' returns  ·  '+n(c.accepted)+' accepted',(start+end)/2)
  }
  if (!p.captures.length) write('events','No captures recorded.')
  if (!history.open) { history.showModal(); history.scrollTop = 0 }
}
button('log').onclick = button('impact').onclick = showLog

function tick(now:number) {
  const available = p.bound(Infinity)
  if (playing && current < available) {
    current = p.bound(current+(now-lastTick)*Number(select('speed').value)/1000)
    changed = true
  }
  lastTick = now
  if (playing && result && current >= p.duration) play(false)
  if (previewDirty && (now-lastPreview>300 || !!result)) {
    viewer?.preview(preview)
    previewDirty = false
    lastPreview = now
  }
  const active = viewer?.draw(p,current,changed)
  if (changed || active) {
    seek.value = String(current)
    write('clock',clock(current))
    seek.setAttribute('aria-valuetext',seconds(current)+' of '+seconds(available))
    const stations = active ?? []
    for (const [id,row] of rows) {
      const capture = atTime(p.tracks.get(id) ?? [],current)
      const active = capture && current < capture.endS
      row.classList.toggle('active',!!active)
      const state = row.querySelector('.state')!
      if (active) {
        const [start,end] = sweepWindow(capture)
        const sweeping = current >= start && current < end
        row.classList.toggle('sweeping',sweeping)
        state.textContent = sweeping ? 'Scanning' : 'Aiming'
        row.title = (sweeping ? 'Scanning' : 'Positioning')+' · Head yaw in degrees · Inspect scanner'
        const yaw = headYaw(capture,current)
        row.lastElementChild!.textContent = (Math.atan2(Math.sin(yaw),Math.cos(yaw))*180/Math.PI).toFixed(1)+'°'
      } else {
        row.classList.remove('sweeping')
        state.textContent = ''
        row.title = 'Mount height in metres · Inspect scanner'
        row.lastElementChild!.textContent = rig.stations.find(s=>s.id===id)!.pose.position[2]+' m'
      }
    }
    el('optics').hidden = pointsOnly || !input('paths').checked || !el('stations').querySelector('.sweeping')
    const c = stations.length ? atTime(p.tracks.get(stations[0])!,current) : undefined
    const stage = c ? stageName(c.request) : ''
    const label = stations.length > 1 ? stations.length+' stations' : 'S'+stations[0]
    const waiting = autoStart || (playing && worker && current >= available)
    const status = el('phase').textContent==='Stopped' ? 'Stopped' : pointsOnly ? 'Point preview' : waiting ? 'Awaiting '+awaiting : reviewedHit ? 'Contact review' : c ? label+' / '+stage :
      result && current >= p.duration ? 'End of run' : current ? 'Paused' : 'Ready'
    write('frame',status)
    const contacts = p.visibleContacts(current)
    const hit = reviewedHit ?? contacts.at(-1)
    el('impact').hidden = !hit
    if (hit) write('impact',seconds(hit.timeS)+' · '+hit.partA+' ↔ '+hit.partB+' · View all ('+contacts.length+')')
    changed = false
  }
  requestAnimationFrame(tick)
}
requestAnimationFrame(tick)

function stopWorker() {
  worker?.terminate()
  worker = undefined
  choose.disabled = false
  document.body.classList.remove('busy')
}
function fail(message:string) {
  stopWorker()
  play(false)
  telemetry()
  phase('Stopped','Choose an STL to try again.')
  notice(message)
}

function handle(event:ScanMessage) {
  switch (event.type) {
    case 'ready':
      viewer?.setObject(event.objectTriangles)
      button('fit').disabled = !event.objectTriangles?.length
      phase('Preparing','Preparing first acquisition…')
      break
    case 'planned':
      awaiting = stageName(event.request)
      changed = true
      phase(awaiting,
        'S'+event.request.sensorId+' · '+n(event.request.cols)+' columns × '+n(event.request.rows)+' rows')
      break
    case 'capture':
      p.add(event.capture)
      if (autoStart && p.readyToStart(rig.stations.length)) play(true)
      preview.add(event.capture.endS,event.preview)
      previewDirty = true
      telemetry()
      if (history.open) showLog()
      break
    case 'processing':
      awaiting = 'result'
      if (autoStart) play(true)
      phase('Processing','Merging measured points into the final cloud…')
      break
    case 'complete':
      result = event.result
      if (autoStart) play(true)
      stopWorker()
      telemetry()
      if (viewer) notice()
      const hint = viewer && preview.count ? 'Select View points to hide the STL and inspect the measured cloud.' : 'The PLY and run log are ready to download.'
      phase('Complete', result.pointCount ? hint :
        'No points retained. The PLY contains zero vertices.')
      break
    case 'error': fail(event.message)
  }
}

async function loadMap() {
  const response = await fetch(new URL('maps/Hangar_model.stl',document.baseURI))
  if (!response.ok || response.headers.get('content-type')?.includes('text/html')) {
    throw new Error('Hangar map unavailable. Prepare the official map and reload.')
  }
  return response.arrayBuffer()
}
const map = loadMap()
map.then(data=>{
  try {
    viewer = new Viewer(el('scene'),data,rig,focus)
    layers()
    if (!choose.disabled) phase('Ready','Open or drop an STL in hangar coordinates. Use metres with Z up.')
  } catch {
    notice('3D view unavailable. Enable WebGL 2 and reload. Scans and downloads can still run.')
    if (!choose.disabled) phase('Ready','Open an STL to begin a scan without the viewer.')
  }
}).catch(error=>fail(error.message))

async function open(file?:File) {
  if (!file || choose.disabled) return
  if (!file.name.toLowerCase().endsWith('.stl') || !file.size) {
    notice('Choose a nonempty .stl file.')
    return
  }
  choose.disabled = true
  revealViewport()
  document.body.classList.add('busy')
  if (viewer) notice()
  write('file',file.name)
  el('file').title = file.name
  restoreScene()
  el<HTMLDetailsElement>('trace').open = false
  phase('Loading','Reading local geometry…')
  leaveContact()
  select('survey').value = 'off'
  layers()
  p = new Playback()
  preview = new Preview()
  previewDirty = true
  result = undefined
  viewer?.home()
  write('stationHint','Select a station for a close-up.')
  viewer?.setObject()
  button('fit').disabled = true
  current = 0
  play(false)
  autoStart = true
  awaiting = 'discovery'
  telemetry()
  try {
    const [mapStl,objectStl] = await Promise.all([map,file.arrayBuffer()])
    worker = new Worker(new URL('./legacy.worker.ts',import.meta.url),{type:'module'})
    worker.onmessage = (message:MessageEvent<ScanMessage>)=>handle(message.data)
    worker.onerror = ()=>fail('Scan worker stopped. Reload the app and retry the file.')
    worker.onmessageerror = ()=>fail('Could not read scan data from the worker.')
    worker.postMessage({mapStl,objectStl},[objectStl])
  } catch (error) {
    fail(error instanceof Error ? error.message : 'Could not read STL.')
  }
}
choose.onclick = ()=>input('object').click()
input('object').onchange = ()=>{
  void open(input('object').files?.[0])
  input('object').value = ''
}
document.addEventListener('dragover',e=>{
  e.preventDefault()
  if (!choose.disabled && e.dataTransfer?.types.includes('Files')) el('dropTarget').hidden = false
})
document.addEventListener('dragleave',e=>{
  if (!e.relatedTarget) el('dropTarget').hidden = true
})
document.addEventListener('drop',e=>{
  el('dropTarget').hidden = true
  e.preventDefault()
  if (choose.disabled) { notice('Wait for this scan to finish before opening another file.'); return }
  if (e.dataTransfer?.files.length === 1) void open(e.dataTransfer.files[0])
  else notice('Drop one STL at a time.')
})

function download(blob:Blob, name:string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),60_000)
}
button('ply').onclick = ()=>{
  if (result) download(new Blob([result.ply as Uint8Array<ArrayBuffer>],{type:'application/octet-stream'}),'scan.ply')
}
button('json').onclick = ()=>{
  if (result) download(new Blob([JSON.stringify(result.log,null,2)],{type:'application/json'}),'run-log.json')
}

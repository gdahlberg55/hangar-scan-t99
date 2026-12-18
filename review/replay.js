// A read-only view over a recorded schedule. The live scanner has a separate entry point.
import { Viewer } from '../src/ui/viewer'
import { SurveyPlayback } from '../src/ui/playback'
import { makeRig, makeSurveyReference } from '../config/hybrid'

const el = id => document.getElementById(id)
function fail(error) {
  el('error').textContent = 'The recording could not open. Use desktop Chrome with WebGL 2 enabled.\n' + error.message
}
async function read(path) {
  const response = await fetch(path, {mode:'same-origin', redirect:'error'})
  if (!response.ok) throw Error('Unavailable resource ' + path)
  return response
}
function clock(t) {
  const s = Math.round(t)
  return String(Math.floor(s/60)).padStart(2,'0') + ':' + String(s%60).padStart(2,'0')
}
async function main() {
  const [log,map,buffer] = await Promise.all([
    read('./recorded/schedule.json').then(r=>r.json()),
    read('./maps/Hangar_model.stl').then(r=>r.arrayBuffer()),
    read('./recorded/returns.bin').then(r=>r.arrayBuffer())
  ])
  const {stack,flight4:f} = log
  const data = new Float32Array(buffer)
  const rig = makeRig(stack,'newer')
  const {controls,checks} = makeSurveyReference()
  rig.fiducials = [...controls,...checks]
  const start = f.occupiedStartS, duration = f.repeatS
  const play = new SurveyPlayback(rig.stations.map(s=>s.id),stack)
  play.surveyS = f.surveyS
  play.entryS = start
  for (const c of log.captures) play.add(c)
  for (const r of log.rovers) play.addRover(r)
  play.close(log)
  const stops = log.captures.filter(c=>[6,7].includes(c.request.sensorId)).sort((a,b)=>a.acquisitionStartS-b.acquisitionStartS)
  if (stops.length!==20 || play.accepted!==log.pointCount || log.seed!==257103 ||
      log.previewEnds.at(-1).count*3!==data.length || log.pointCount!==72190828) {
    throw Error('The recording and point sample do not match.')
  }
  const view = new Viewer(el('scene'),map,rig,id=>view.focus(id),new Set(checks.map(c=>c.id)),stack)
  view.install(log.seed)
  // No airplane STL or generated geometry. Playback uses retained points only.
  let camera = 'orbit', playing = true, t = 0, last, dirty = true
  const keys = ['top','orbit','s6','s7','execution']
  function cameraView(key) {
    camera = key
    for (const x of keys) el(x).setAttribute('aria-pressed', String(key===x))
    view.layers(key==='top'?'cut':'detailed',false,true,false,true,true,false,false)
    if (key==='top'||key==='orbit') view.home(key)
    else view.navigate(key==='s6'?6:key==='s7'?7:'execution')
    dirty = true
  }
  function cloud() {
    const final = el('cloud').value==='final'
    view.preview({data, ends:final ? [{time:0,count:data.length/3}] : log.previewEnds})
    el('description').textContent = final
      ? 'Final cloud shown throughout · 497,868 of 72,190,828 measured points · Setup 257103'
      : 'Measured points appear after file transfer. The first transfer takes time. · Setup 257103'
    dirty = true
  }
  for (const key of keys) el(key).onclick = ()=>cameraView(key)
  el('cloud').onchange = cloud
  cameraView(camera)
  cloud()
  function seek(n) {
    t = n >= duration - 1e-8 ? duration : Math.max(0,n)
    last = undefined
    dirty = true
  }
  el('scrub').max = duration
  el('scrub').oninput = e=>seek(+e.target.value)
  el('pause').onclick = ()=>{
    if(t>=duration){seek(0);playing=true}
    else playing=!playing
    last=undefined
  }
  el('replay').onclick = ()=>{seek(0);playing=true}
  el('second').onclick = ()=>{seek(stops[10].acquisitionStartS-start-74);playing=true}
  document.addEventListener('visibilitychange',()=>{last=undefined})
  function frame(now) {
    const dt = last===undefined ? 0 : (now-last)/1000
    last = now
    if (playing && !document.hidden) t = Math.min(duration,t+dt*Number(el('speed').value))
    if (t>=duration) { if(playing) dirty=true; playing=false }
    const time = t+start
    view.draw(play,time,dirty||playing,playing)
    dirty=false
    el('scrub').value=t
    el('pause').textContent=t>=duration?'Replay':playing?'Pause':'Play'
    el('readout').textContent=clock(t)+' / '+clock(duration)
    const done=stops.filter(c=>c.endS<=time).length
    const phase=t>=duration?'Docked':stops.some(c=>time>=c.acquisitionStartS&&time<c.endS)?'Scanning'
      : log.rovers.some(r=>r.kind==='drive'&&r.startS<=time&&r.endS>time)?'Moving'
      : done===20?'Return and transfer':time<stops[0].acquisitionStartS?'Discovery and approach':'Between scans'
    el('state').textContent=phase+' · '+done+' / 20 stops complete'
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
main().catch(fail)

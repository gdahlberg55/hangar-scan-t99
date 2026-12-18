/**
 * node scripts/check-hybrid.mjs <local-url> <new-output-folder> <fixture.stl>
 * Local PowerShell example for a measured miss (new output names required)
 * node --import tsx src/cli.ts --hybrid --stack roof4 --seed 257103 --input part.stl --output roof.ply
 * $env:HYBRID_STACK='roof4'
 * $env:HYBRID_LAYOUT='desktop'
 * $env:HYBRID_EXPECT='missed'
 * $env:HYBRID_CLI_PLY='roof.ply'
 * node scripts/check-hybrid.mjs http://127.0.0.1:5173/ roof-check part.stl
 * CLI exit 2 with a replayed receipt records a non-detection. Use the
 * measured status for HYBRID_EXPECT. It only changes test assertions.
 * HYBRID_STACK=roof4 or roof4-rovers2 sets the layout before upload.
 * HYBRID_REQUIRE_ROUND_TRIP=1 checks for both rovers driving out, settling,
 * registering a parked scan, returning and settling within 80 mm of the dock. The default
 * records refusals and misses without requiring unsupported motion. The
 * default layout follows the URL or Stack C. Conflicting selections fail.
 * Default: both layouts, newer timing, seed 257103. HYBRID_LAYOUT=desktop
 * or mobile limits work to one. HYBRID_PROFILE and HYBRID_SEED may choose
 * the other predefined settings. HYBRID_EXPECT=unsafe (or missed) exercises
 * a negative fixture. HYBRID_EMPTY=1 uses the explicit empty control and
 * does not consume the STL. HYBRID_CLI_PLY can point to an existing trusted
 * CLI baseline to avoid a second large acquisition. Keep all output private.
 */
import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir,readFile,writeFile,stat } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tsImport } from 'tsx/esm/api'

const exec=promisify(execFile)
const [url,output,fixture]=process.argv.slice(2)
if (!url || !output || !fixture) throw Error('Pass a local URL, new output folder and STL.')
const root=new URL(url)
assert(['localhost','127.0.0.1','[::1]'].includes(root.hostname) && root.protocol==='http:' &&
  !root.username && !root.password && !root.hash,'Use a loopback URL')
const selections=root.searchParams.getAll('stack')
assert([...root.searchParams.keys()].every(k=>k==='stack') && selections.length<=1,'Select only one stack')
const stack=process.env.HYBRID_STACK??selections[0]??'C'
assert(!selections.length || selections[0]===stack,'Conflicting browser stack selections')
assert(['C','roof4','roof4-rovers2'].includes(stack),'Unsupported scanner stack')
root.searchParams.set('stack',stack)
const pair=stack==='roof4-rovers2', strictTrip=process.env.HYBRID_REQUIRE_ROUND_TRIP==='1'
assert(!strictTrip || pair,'Round-trip checks require roof4-rovers2')
const fixed=stack==='C'?[0,1,2,3,4,5,6,7]:[0,1,2,3]
const ids=pair?[...fixed,6,7]:fixed
const dir=resolve(output)
const profile=process.env.HYBRID_PROFILE??'newer',seed=process.env.HYBRID_SEED??'257103'
const empty=process.env.HYBRID_EMPTY==='1'
const expected=process.env.HYBRID_EXPECT??(empty?'empty':'detected')
const layouts=process.env.HYBRID_LAYOUT ? [process.env.HYBRID_LAYOUT] : ['desktop','mobile']
assert(layouts.every(s=>s==='desktop'||s==='mobile'))
assert(['newer','earlier'].includes(profile) && ['257103','257104'].includes(seed))
const json=async path=>JSON.parse(await readFile(path,'utf8'))
const save=(path,value)=>writeFile(path,JSON.stringify(value,null,2)+'\n',{flag:'wx'})
const revision=(await exec('git',['rev-parse','HEAD'])).stdout.trim()
const dirty=(await exec('git',['status','--porcelain'])).stdout.trim().length>0
const timeout=45*60_000
const digest=async path=>{
  const h=createHash('sha256')
  for await (const part of createReadStream(path)) h.update(part)
  return h.digest('hex')
}
const objectSha256=empty ? null : await digest(fixture)
await mkdir(dir)
const report={revision,dirty,stack,ids,profile,seed,objectSha256,strictTrip,layouts:[]}
async function cli(args,exit=0) {
  try {
    const run=await exec(process.execPath,['--import','tsx','src/cli.ts','--hybrid',...args],
      {windowsHide:true,timeout,maxBuffer:4*1024*1024})
    assert.equal(exit,0,'Expected an unsuccessful replay')
    return JSON.parse(run.stdout)
  } catch(error) {
    if (error.code!==exit || !exit) throw error
    if (exit===2) return JSON.parse(error.stdout)
    assert(error.stderr?.trim())
    return error.stderr.trim()
  }
}
const navigation=log=>log.rovers.flatMap((r,step)=>r.navigation?.map(n=>({step,id:r.id,...n}))??[])

// Chrome and Node can differ at the last bit of atan2. Keep the actual
// archives intact, compare positions and angles to 1e-9 in this diagnostic,
// and report navigation packet hashes separately from exported source bytes.
function roverDigest(log) {
  const serialized=JSON.stringify(log.rovers,(key,v)=>{
    if (key==='sha256') return undefined // MID navigation only
    if (['xM','yM','yawRad','steerRad'].includes(key)) return Number(v.toFixed(9))
    return v
  })
  return createHash('sha256').update(serialized).digest('hex')
}
function comparison(log) {
  assert.equal(log.stack,stack)
  for (const stage of ['background','control'])
    assert.deepEqual(log.captures.filter(c=>c.stage===stage).map(c=>c.request.sensorId),fixed)
  for (const c of log.captures) {
    assert(ids.includes(c.request.sensorId))
    assert.equal(c.report.sensorId,c.request.sensorId)
    assert.equal(c.command.sensorId,c.request.sensorId)
    if (pair && c.request.sensorId>=6) {
      const step=log.rovers.find(r=>r.captureId===c.captureId)
      assert.equal(step?.kind,'scan')
      assert.equal(step.id,c.request.sensorId)
      assert.equal(step.parked,true)
      assert.equal(step.registered,!!c.registration)
      assert.equal(step.retained,c.accepted)
      assert.equal(step.startS,c.startS)
      assert(Math.abs(step.endS-c.transferEndS)<1e-6)
      assert.equal(c.stage,'precision')
      assert.equal(c.divisor,4)
      const poses=step.motion.filter(m=>m.id===step.id)
      assert(poses.length>=2)
      for (const pose of poses) assert.deepEqual(pose.base,poses[0].base)
    }
  }
  if (pair) assert(log.rovers.length && log.rovers.every(r=>
    [6,7].includes(r.id) && r.id===r.command.id && r.motion.every(m=>[6,7].includes(m.id))))
  return {
    stack:log.stack,
    profile:log.profile,seed:log.seed,revision:log.revision,status:log.status,
    objectSha256:log.objectSha256,mapSha256:log.mapSha256,
    plySha256:log.plySha256,bytes:log.bytes,pointCount:log.pointCount,
    simulatedS:log.simulatedS,clock:log.clock,collisions:log.collisions,
    ...(pair ? {roverSha256:roverDigest(log),sourceSha256:log.sourceSha256} : {}),
    perHead:ids.map(i=>log.captures.filter(c=>c.request.sensorId===i)
      .reduce((sum,c)=>sum+c.accepted,0))
  }
}

// Validate actual downloaded sensor bytes independently of the ledger.
async function plyCounts(path,log) {
  const counts=new Map(ids.map(id=>[id,0]))
  let next=log.bytes-log.pointCount*13+12
  for await (const part of createReadStream(path)) {
    for (;next<part.length;next+=13) {
      const id=part[next]
      assert(counts.has(id),'Unexpected PLY sensor '+id)
      counts.set(id,counts.get(id)+1)
    }
    next-=part.length
  }
  return [...counts.values()]
}

const {roverSummary}=pair ? await tsImport('../src/ui/rover-summary.ts',import.meta.url) : {}
const browser=await chromium.launch({channel:'chrome',headless:true})
report.browser=browser.version()

// Sample this one isolated browser's renderer, GPU, worker and browser
// processes together. RSS includes shared pages and misses between-sample
// peaks. Non-Windows hosts still report browser wall time.
async function monitor() {
  const memory={method:'RSS unavailable on this host',samples:0}
  if (process.platform!=='win32') return async()=>memory
  const cdp=await browser.newBrowserCDPSession()
  memory.method='Sampled sum of Chrome process working sets, shared pages can repeat and short peaks can be missed'
  let sampling=false
  async function poll() {
    if (sampling) return
    sampling=true
    try {
      const {processInfo}=await cdp.send('SystemInfo.getProcessInfo')
      const ids=processInfo.map(p=>p.id).filter(id=>Number.isSafeInteger(id)&&id>0)
      assert(ids.length)
      const query='(Get-Process -Id '+ids.join(',')+' -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum'
      const {stdout}=await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',query],{windowsHide:true})
      const bytes=Number(stdout.trim())
      if (bytes>0) {
        memory.peakBytes=Math.max(memory.peakBytes??0,bytes)
        memory.samples++
      }
    } catch { memory.partial=true }
    finally { sampling=false }
  }
  const timer=setInterval(poll,1500)
  return async()=>{
    clearInterval(timer)
    while(sampling) await new Promise(done=>setTimeout(done,50))
    await cdp.detach()
    return memory
  }
}

async function checkLayout(name) {
  const mobile=name==='mobile', viewport=mobile ? {width:390,height:844} : {width:1440,height:900}
  const context=await browser.newContext({viewport,hasTouch:mobile,isMobile:mobile,
    deviceScaleFactor:mobile ? 2 : 1,acceptDownloads:true,serviceWorkers:'block'})
  const folder=join(dir,name)
  await mkdir(folder)
  const evidence={name,viewport,errors:[],geometry:[],requests:[]}
  report.layouts.push(evidence)
  const page=await context.newPage()
  page.on('pageerror',error=>evidence.errors.push(error.message))
  page.on('console',msg=>{if(msg.type()==='error') evidence.errors.push(msg.text())})
  await context.route('**/*',route=>{
    const request=route.request(),target=new URL(request.url())
    if (['blob:','data:'].includes(target.protocol)) return route.continue()
    if (target.origin!==root.origin || !['GET','HEAD'].includes(request.method())) {
      evidence.errors.push('Forbidden network action '+request.method())
      return route.abort()
    }
    evidence.requests.push(target.pathname)
    return route.continue()
  })
  const pressControl=id=>mobile ? page.tap('#'+id) : page.click('#'+id)
  const click=async id=>{
    if (['home','fit','top','follow','execution','walk','resetView'].includes(id) &&
        !await page.locator('#'+id).isVisible() && await page.locator('#viewMenu').isVisible())
      await pressControl('viewMenu')
    await pressControl(id)
  }
  const text=id=>page.locator('#'+id).innerText()
  const shot=label=>page.screenshot({path:join(folder,label+'.png')})
  // Check the complete DOM even when survey replay hides the scanner pins.
  const installation=async()=>{
    const labels=ids.map(id=>'S'+id)
    for (const selector of ['.pin','#stations button']) {
      const actual=await page.locator(selector).evaluateAll(nodes=>nodes.map(node=>({
        id:node.dataset.sensorId,text:node.querySelector('span')?.textContent??node.textContent,
      })))
      assert.deepEqual(actual,labels.map((text,i)=>({id:String(ids[i]),text})))
    }
    assert.equal(await text('layout'),pair?'roof4-rovers2 · 4 overhead + 2 mobile':
      stack==='roof4'?'roof4 · 4 overhead S70s':'Stack C · Fixed survey')
    assert.equal(await text('product'),pair?'6 × FARO Focus S70':stack==='roof4'?'4 × FARO Focus S70':'FARO Focus S70')
  }
  const layout=async label=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const geometry=await page.evaluate(()=>{
      const rect=id=>document.querySelector(id).getBoundingClientRect()
      const pinButtons=[...document.querySelectorAll('.pin:not([hidden])')]
      const pins=pinButtons.map(el=>el.getBoundingClientRect())
      // A pin's pseudo-element sits on the projected optical centre, so
      // scrollWidth includes its intentional offset. Measure the text itself.
      const clippedPins=pinButtons.filter((el,i)=>{
        const r=document.createRange()
        r.selectNodeContents(el)
        const text=r.getBoundingClientRect(),box=pins[i]
        const marker=getComputedStyle(el,'::after')
        const x=box.left+parseFloat(marker.left)+5,y=box.top+parseFloat(marker.top)+5
        const scene=rect('#scene')
        return text.left<box.left || text.right>box.right || text.top<box.top || text.bottom>box.bottom ||
          !Number.isFinite(x+y) || x<scene.left || x>scene.right || y<scene.top || y>scene.bottom
      }).map(el=>el.textContent)
      const overlap=pins.some((a,i)=>pins.slice(i+1).some(b=>
        a.left<b.right && b.left<a.right && a.top<b.bottom && b.top<a.bottom))
      const primary=[...document.querySelectorAll('.primary:enabled')].map(el=>{
        const style=getComputedStyle(el)
        return {id:el.id,color:style.color,background:style.backgroundColor}
      })
      return {width:innerWidth,height:innerHeight,content:document.body.scrollWidth,
        pins:pins.length,overlap,primary,clippedPins,
        viewsGap:rect('#layers').left-rect('.views').right,
        stationsEnd:rect('#stations').bottom, downloadsTop:rect('.exports').top,
        timeGap:rect('#frame').left-rect('#interval').right,
        over:[...document.querySelectorAll('button:not(.pin),select,.line,dl,dd,p')].filter(el=>el.clientWidth>0 &&
          el.scrollWidth>el.clientWidth+1).map(el=>el.id||el.className||el.tagName)}
    })
    evidence.geometry.push({label,...geometry})
    assert(geometry.content<=geometry.width+1 && geometry.viewsGap>=-1 && geometry.timeGap>=-1,JSON.stringify(geometry))
    assert.deepEqual(geometry.over,[])
    await installation()
    assert.equal(geometry.pins,ids.length)
    assert.equal(geometry.overlap,false)
    assert.deepEqual(geometry.clippedPins,[])
    for (const action of geometry.primary) {
      assert.equal(action.color,'rgb(11, 40, 38)')
      assert(['rgb(85, 235, 208)','rgb(137, 251, 231)'].includes(action.background))
    }
    if (geometry.width===320) {
      await page.locator('#details summary').click()
      evidence.narrowActions=await page.evaluate(()=>{
        const actions=[...document.querySelectorAll('button:enabled,select:enabled,summary,input[type=range]')]
          .filter(el=>el.checkVisibility() && !el.closest('dialog'))
        return actions.map(el=>{
          el.scrollIntoView({block:'center'})
          const r=el.getBoundingClientRect()
          const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
          return {control:el.id||el.textContent.trim(),reachable:el.contains(target)}
        })
      })
      await page.locator('#details summary').click()
      await page.evaluate(()=>window.scrollTo(0,0))
      assert(evidence.narrowActions.every(a=>a.reachable),JSON.stringify(evidence.narrowActions.filter(a=>!a.reachable)))
    }
    if (geometry.width===1440 && geometry.downloadsTop)
      assert(geometry.stationsEnd<=geometry.downloadsTop+1,'Downloads cover station rows')
  }
  const stop=await monitor()
  try {
    assert((await page.goto(root.href))?.ok())
    await page.waitForSelector('#choose:enabled')
    assert.equal(await text('phase'),'Ready')
    assert.equal(await page.locator('canvas').count(),1)
    await installation()
    assert.equal(await page.locator('#target option').count(),48)
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(()=>document.activeElement.id),'choose')
    await layout('idle')
    await shot('idle')
    await page.selectOption('#profile',profile)
    await page.selectOption('#seed',seed)
    await click('layers')
    await page.locator('#targets').uncheck()
    await page.locator('#targets').check()
    await page.keyboard.press('Escape')
    if (!empty) {
      await page.setInputFiles('#object',resolve(fixture))
      await page.waitForSelector('#cancel:visible')
      await click('cancel')
      assert.equal(await text('phase'),'Cancelled')
      assert(await page.isDisabled('#ply'))
    }
    // Capture real count changes before the first occupied sweep. Sampling
    // the final screen alone cannot detect delayed admission contacts.
    await page.evaluate(()=>{
      const contacts=document.querySelector('#contacts')
      const trace=[]
      window.contactHistory=trace
      // Snapshot the live controls in the first capture's own task. The
      // worker may finish before Playwright makes another round trip.
      const captures=document.querySelector('#captures')
      const busy=()=>document.body.classList.contains('busy')
      new MutationObserver(()=>{
        if (window.liveCapture || !busy() || !(Number(captures.textContent)>0)) return
        const byId=id=>document.querySelector('#'+id)
        const slider=byId('seek')
        window.liveCapture={
          cancel:byId('cancel').checkVisibility(),configuration:byId('configuration').textContent,
          locked:byId('ply').disabled,workerTime:byId('workerTime').textContent,
          replayHidden:byId('replaySurvey').hidden,surveyHidden:byId('surveyPanel').hidden,
          limit:Number(slider.max)
        }
        byId('speed').value='8'
        byId('end').click()
        function observePlayback() {
          if (!busy()) return
          const value=slider.valueAsNumber
          if (window.liveSeek===undefined) {
            window.liveSeek=value
            byId('speed').value='128'
          } else if (value>window.liveSeek) {
            window.liveAdvance=value
            return
          }
          requestAnimationFrame(observePlayback)
        }
        requestAnimationFrame(observePlayback)
      }).observe(captures,{childList:true})
      const elapsed=document.querySelector('#compute')
      window.browserClocks=[]
      new MutationObserver(()=>{
        const seconds=parseFloat(elapsed.textContent)
        if (Number.isFinite(seconds)) window.browserClocks.push(seconds)
      }).observe(elapsed,{childList:true})
      const read=File.prototype.arrayBuffer
      File.prototype.arrayBuffer=function() {
        window.readStarted??=performance.now()
        return read.call(this)
      }
      new MutationObserver(()=>{
        if (document.body.classList.contains('busy')) trace.push({
          sweeps:Number(document.querySelector('#captures').textContent),
          recorded:contacts.textContent,
          limit:Number(document.querySelector('#seek').max)
        })
      }).observe(contacts,{childList:true})
    })
    const started=Date.now()
    if (empty) await click('empty')
    else await page.setInputFiles('#object',resolve(fixture))
    await page.waitForFunction(()=>window.liveCapture ||
      !document.body.classList.contains('busy'),null,{timeout:90_000})
    const t=()=>page.locator('#seek').evaluate(s=>s.valueAsNumber)
    await page.waitForFunction(()=>window.liveAdvance || !document.body.classList.contains('busy'),null,{timeout:60_000})
    const live=await page.evaluate(()=>({capture:window.liveCapture,seek:window.liveSeek,
      advance:window.liveAdvance,busy:document.body.classList.contains('busy')}))
    evidence.liveCapture=live.capture
    evidence.liveSeek=live.seek
    evidence.livePlayback=live.advance ? 'advanced' : 'completed before advance'
    if (live.capture) {
      const c=live.capture
      assert(c.cancel && c.locked && c.replayHidden && c.surveyHidden && c.workerTime==='—')
      assert(c.configuration.startsWith(stack==='C'?'Stack C':stack+' · '))
      if (live.seek!==undefined) assert(live.seek>0 && live.seek>=c.limit-1e-6)
    }
    if (live.advance) assert(live.advance>live.seek)
    if (live.busy) await shot('live')
    await page.waitForFunction(()=>!document.body.classList.contains('busy'),null,{timeout})
    evidence.browserWallS=(Date.now()-started)/1000
    evidence.phase=await text('phase')
    assert(await page.isEnabled('#ply'),await page.locator('#notice').textContent())
    assert(live.capture,'Run completed without a buffered capture event')
    evidence.clocks=await page.evaluate(()=>({
      samples:window.browserClocks,elapsed:parseFloat(document.querySelector('#compute').textContent),
      worker:parseFloat(document.querySelector('#workerTime').textContent)
    }))
    const {samples,elapsed,worker}=evidence.clocks
    assert(samples.length>1 && samples.every((s,i)=>!i || s>=samples[i-1]),'Browser elapsed rolled back')
    assert.equal(samples.at(-1),elapsed)
    assert(elapsed>=worker && worker>0)
    if (!empty) {
      evidence.sinceRead=await page.evaluate(()=>(performance.now()-window.readStarted)/1000)
      assert(evidence.sinceRead>=elapsed-.05 && evidence.sinceRead<elapsed+2)
    }
    await click('end')
    await layout('closed')
    await shot('closed')
    for (const [width,height] of [[320,640],[844,390],[820,585]]) {
      await page.setViewportSize({width,height})
      await layout('resize')
    }
    await page.setViewportSize(viewport)
    await page.locator('#seek').focus()
    const end=await t()
    await page.keyboard.press('ArrowLeft')
    assert(await t()<end)
    await page.locator('#seek').press('Home')
    assert.equal(await t(),0)
    const seekSurvey=async time=>page.evaluate(async seconds=>{
      const slider=document.querySelector('#seek')
      slider.valueAsNumber=seconds
      slider.dispatchEvent(new Event('input'))
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    },time)
    const surveyState=async (label,phase)=>{
      await page.waitForFunction(phase=>document.querySelector('#frame').textContent.includes(phase),phase)
      assert.equal(await page.locator('.pin:visible').count(),0)
      await installation()
      const report=await page.evaluate(()=>{
        const p=document.querySelector('#surveyPanel')
        const r=document.querySelector('#frame').getBoundingClientRect()
        return {caption:document.querySelector('#optics').textContent,frame:document.querySelector('#frame').textContent,
          site:document.querySelector('#surveySite').value,details:p.innerText,
          timeGap:r.left-document.querySelector('#interval').getBoundingClientRect().right,
          overflow:[...p.querySelectorAll('button,select,p')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.id),
          width:document.body.scrollWidth}
      })
      assert(report.timeGap>=-1 && report.width<=page.viewportSize().width+1)
      assert.deepEqual(report.overflow,[])
      evidence.survey.push({label,time:await t(),...report})
      await shot(label)
      return report
    }
    evidence.survey=[]
    await page.locator('#replaySurvey').press('Enter')
    await page.waitForSelector('#surveyPanel:visible')
    await seekSurvey(1)
    await surveyState('setup','Setup')
    await seekSurvey(150)
    await surveyState('placement','Place')
    await click('faceI')
    const first=await surveyState('face-I','Observe')
    assert(first.caption.includes('Face I') && first.caption.includes('tie-0'))
    assert(first.details.includes('1.5°') && first.details.includes('86.603'))
    await click('surveyHead')
    await shot('head')
    await click('surveyTripod')
    await shot('tripod')
    await click('floorTie')
    const floor=await surveyState('floor','Observe')
    assert(floor.caption.includes('tie-4') && floor.caption.includes('support unresolved'))
    await page.setViewportSize({width:320,height:640})
    await surveyState('floor-narrow','Observe')
    await page.setViewportSize(viewport)
    await click('faceII')
    const second=await surveyState('face-II','Observe')
    assert(second.caption.includes('Face II'))
    await seekSurvey(630)
    await surveyState('target','Observe')
    await seekSurvey(697)
    await surveyState('reverse','Reverse')
    await click('faceII')
    const reading=await t()
    await page.selectOption('#speed','1')
    await click('play')
    await page.waitForFunction(t=>document.querySelector('#seek').valueAsNumber>t,reading)
    await page.selectOption('#speed','128')
    await page.waitForFunction(t=>document.querySelector('#seek').valueAsNumber>t+8,reading)
    await click('play')
    await seekSurvey(1300)
    const move=await surveyState('move','Move')
    assert(move.details.includes('target-39') && move.site==='1')
    assert(move.details.includes('Logged move'))
    await page.selectOption('#surveySite','3')
    const fourth=await surveyState('site-4','Observe')
    assert.equal(fourth.site,'3')
    await seekSurvey(5353.61)
    assert(await page.isHidden('#surveyPanel'))
    await layout('acquisition')
    await shot('acquisition')
    await click('log')
    await page.locator('#events button:not(.alarm)').first().click()
    await shot('survey')
    await click('log')
    await page.locator('#events button[data-capture]').last().click()
    await page.waitForFunction(()=>document.querySelector('#frame').textContent.includes('Sweep'))
    await shot('sweep')
    const inspector=page.locator('#stations button.active')
    await inspector.click()
    await shot('station')
    await click('home')
    if (await page.isEnabled('#fit')) await click('fit')
    if (await page.isVisible('#inspect')) {
      await click('inspect')
      assert.equal(await page.locator('.pin:visible').count(),0)
      evidence.preview=await text('scale')
      await shot('preview')
      await click('inspect')
    }
    const files={}
    for (const key of ['receipt','json','ply','hsc']) {
      const [download]=await Promise.all([page.waitForEvent('download',{timeout}),click(key)])
      const filename=download.suggestedFilename()
      assert.match(filename,/^scan-[a-f0-9-]+\.(ply(\.hsc|\.json)?|receipt\.json)$/)
      const path=join(folder,filename)
      await download.saveAs(path)
      assert.equal(await download.failure(),null)
      files[key]=path
    }
    const receipt=await json(files.receipt)
    assert.equal(worker,Number(receipt.wallS.toFixed(2)))
    const log=await json(files.json)
    const base=join(folder,'scan-'+receipt.runId)
    assert.deepEqual(files,{receipt:base+'.receipt.json',json:base+'.ply.json',ply:base+'.ply',hsc:base+'.ply.hsc'})
    assert.equal(log.status,expected)
    assert.equal(log.stack,stack)
    assert.equal(receipt.stack,stack)
    assert.equal(receipt.profile,profile)
    assert.equal(receipt.seed,Number(seed))
    assert.equal(receipt.replayed,true)
    if (expected==='missed' || expected==='empty') {
      assert.equal(log.pointCount,0)
      assert.equal(evidence.phase,expected==='missed'?'Missed':'Empty room')
    }
    if (expected==='detected') assert(log.pointCount>0)
    if (log.pointCount===0) {
      assert(await page.isHidden('#inspect'))
      assert.equal(await text('points'),'0')
      assert.equal(evidence.preview,undefined)
      const ply=await readFile(files.ply)
      assert.match(ply.toString('ascii'),/\nelement vertex 0\n[\s\S]*end_header\n$/)
    }
    assert.equal(log.profile,profile)
    assert.equal(log.seed,Number(seed))
    assert.equal(log.objectSha256,objectSha256)
    assert.equal(receipt.revision,log.revision)
    assert.equal(receipt.status,expected)
    assert.equal(receipt.pointCount,log.pointCount)
    assert.equal(receipt.plySha256,log.plySha256)
    assert.equal(receipt.archiveBytes,(await stat(files.hsc)).size)
    assert.equal(receipt.bytes,(await stat(files.ply)).size)
    assert.equal(log.plySha256,await digest(files.ply))
    assert.equal(receipt.archiveSha256,await digest(files.hsc))
    const inliers=new Set(log.captures.flatMap(c=>c.report.fit?.accepted ? c.report.fit.used : []))
    const observed=log.checks.filter(c=>c.observations.length).length
    evidence.targetSummary=await page.locator('#observed').textContent()
    assert(evidence.targetSummary.includes('used '+inliers.size+' of 40 controls'))
    assert(evidence.targetSummary.includes('observed '+observed+' of 8 independent checks'))
    assert(evidence.targetSummary.includes(observed===7 ? '1 check was unobserved' : (8-observed)+' checks were unobserved'))
    evidence.downloadLabel=await text('plyLabel')
    if (log.status==='unsafe') assert(evidence.downloadLabel.includes('unsafe'))
    else if (log.pointCount===0) assert.equal(evidence.downloadLabel,'Download empty PLY')
    evidence.receipt=receipt
    evidence.comparison=comparison(log)
    if (pair) {
      evidence.navigation=navigation(log)
      evidence.plyCounts=await plyCounts(files.ply,log)
      assert.deepEqual(evidence.plyCounts,evidence.comparison.perHead)
      evidence.rovers=[6,7].map(id=>roverSummary(log,id))
      assert.equal(await text('roverTime'),log.clock.roverS.toFixed(2)+' s')
      assert(Math.abs(Number(await page.locator('#seek').getAttribute('max'))-log.simulatedS)<1e-6)
      const results=await text('roverResults')
      await click('home')
      await click('log')
      const actions=await page.locator('#events [data-rover]').allTextContents()
      for (const rover of evidence.rovers) {
        assert.equal(rover.retained,evidence.plyCounts[ids.indexOf(rover.id)])
        assert(results.includes('S'+rover.id+' '+rover.retained.toLocaleString('en-US')))
        for (const reason of rover.reasons)
          assert(actions.some(s=>s.startsWith('S'+rover.id+' ') && s.includes(reason)))
      }
      await page.keyboard.press('Escape')
      for (const {id} of evidence.rovers) {
        const row=page.locator('#stations button[data-sensor-id="'+id+'"]')
        const steps=log.rovers.filter(r=>r.id===id)
        const drive=steps.find(r=>r.kind==='drive' && r.command.leg==='outbound' && r.endS>r.startS)
        const back=steps.find(r=>r.kind==='drive' && r.command.leg==='return' && r.endS>r.startS)
        const settle=steps.find(r=>r.kind==='settle' && r.endS>r.startS)
        const scan=log.captures.find(c=>c.request.sensorId===id)
        const seekStep=async (record,title)=>{
          await seekSurvey((record.startS+record.endS)/2)
          assert.equal(await text('frame'),'S'+id+' · '+title)
          assert.equal(await row.locator('.state').innerText(),title)
          assert(!await page.locator('#stations .sweeping').count())
          assert((await row.getAttribute('title')).includes('Wh auxiliary'))
          await shot('S'+id+'-'+title)
        }
        if (drive) await seekStep(drive,'Driving')
        if (settle) await seekStep(settle,'Settling')
        if (scan) {
          await seekSurvey((scan.acquisitionStartS+scan.endS)/2)
          assert.equal(await text('frame'),'S'+id+' · Parked · Sweep')
          assert.equal(await row.locator('.state').innerText(),'Sweep')
          await row.click()
          await shot('S'+id+'-parked')
          await click('home')
        }
        if (back) await seekStep(back,'Returning')
        await seekSurvey(log.survey.clock.totalS+1)
        assert.equal(await row.locator('.state').innerText(),'Docked')
      }
      await click('end')
    }
    evidence.replay=await cli(['--verify',receipt.archiveSha256,'--output',files.ply])
    assert.equal(evidence.replay.replayed,true)
    assert.equal(evidence.replay.stack,stack)
    assert.equal(evidence.replay.pointCount,log.pointCount)
    evidence.liveContacts=await page.evaluate(()=>window.contactHistory)
    const firstOccupied=log.captures.findIndex(c=>c.phase==='occupied')
    if (firstOccupied!==-1) {
      const start=log.captures[firstOccupied].startS
      const admitted=log.collisions.filter(c=>c.timeS===start)
      const throughStart=log.collisions.filter(c=>c.timeS<=start).length
      if (admitted.length) assert(evidence.liveContacts.some(entry=>
        entry.sweeps===firstOccupied && entry.recorded==='Collisions '+throughStart+' so far' &&
          entry.limit===start),'Missing live contacts at admission')
    }
    if (log.collisions.length) assert(evidence.liveContacts.some(entry=>
      entry.recorded==='Collisions '+log.collisions.length+' so far'),'Missing live contacts before closure')
    evidence.contacts=[]
    for (const [i,c] of log.collisions.entries()) {
      await click('log')
      const row=page.locator('#events .alarm').nth(i)
      const label=await row.innerText()
      assert(label.includes(c.partA) && label.includes(c.partB))
      await row.click()
      await page.waitForFunction(()=>document.querySelector('#frame').textContent==='Contact review')
      assert(Math.abs(await t()-c.timeS)<1e-7)
      const atContact=await text('impact')
      const atCount=log.collisions.filter(hit=>hit.timeS<=c.timeS).length
      assert(atContact.includes(c.partA) && atContact.endsWith('('+atCount+')'))
      await shot('contact-'+i)
      evidence.contacts.push(label)
      await click('exitReview')
      // The log jump above uses the exact timestamp. Chrome rounds range
      // values, so check the slider on either side of that instant.
      for (const time of [c.timeS-1e-5,c.timeS+1e-5]) {
        const visible=log.collisions.filter(hit=>hit.timeS<=time)
        const shown=await page.evaluate(async time=>{
          const slider=document.querySelector('#seek')
          slider.valueAsNumber=time
          slider.dispatchEvent(new Event('input'))
          await new Promise(resolve=>requestAnimationFrame(resolve))
          const impact=document.querySelector('#impact')
          return impact.hidden ? '' : impact.textContent
        },time)
        if (!visible.length) assert.equal(shown,'')
        else assert(shown.includes(visible.at(-1).partA) && shown.endsWith('('+visible.length+')'))
      }
    }
    if (!empty) {
      await page.emulateMedia({reducedMotion:'reduce'})
      await click('replaySurvey')
      await page.waitForSelector('#surveyPanel:visible')
      assert.equal(await t(),0)
      assert.equal(await page.getAttribute('#play','aria-label'),'Play')
      await shot('reduced-replay')
      // Hold the new file read in this tab. Even before worker creation
      // the elapsed clock must advance and the old survey must disappear.
      await page.evaluate(()=>{
        File.prototype.arrayBuffer=()=>new Promise(resolve=>{window.pendingRead=resolve})
      })
      await page.setInputFiles('#object',resolve(fixture))
      await page.waitForSelector('#cancel:visible')
      await page.waitForSelector('#surveyPanel',{state:'hidden'})
      assert(await page.isHidden('#replaySurvey'))
      assert(await page.isDisabled('#ply'))
      assert.equal(await text('workerTime'),'—')
      assert.equal(await page.locator('#surveySite option').count(),0)
      await installation()
      assert(await page.isHidden('#inspect'))
      assert(await page.isHidden('#impact'))
      assert(await page.isDisabled('#fit'))
      assert.equal(await text('points'),'—')
      assert.equal(await text('captures'),'—')
      assert.equal(await page.locator('#events button').count(),0)
      assert.equal(await page.locator('#stations button.active').count(),0)
      assert.equal(await page.locator('#viewport.points-only').count(),0)
      if (pair) {
        assert(await page.isHidden('#roverResults'))
        assert.equal(await text('roverTime'),'—')
        for (const id of [6,7])
          assert.equal(await page.locator('#stations [data-sensor-id="'+id+'"] .state').innerText(),'Docked')
      }
      for (const key of Object.keys(files)) assert(await page.isDisabled('#'+key))
      await page.waitForFunction(()=>parseFloat(document.querySelector('#compute').textContent)>=.25)
      assert.equal(await text('phase'),'Reading')
      await click('cancel')
      await page.evaluate(()=>window.pendingRead(new ArrayBuffer(0)))
      assert.equal(await text('phase'),'Cancelled')
      assert.equal(await text('compute'),'—')
    }
    await page.setInputFiles('#object',{name:'invalid.stl',mimeType:'application/octet-stream',buffer:Buffer.alloc(0)})
    assert.equal(await text('phase'),'Stopped')
    for (const key of Object.keys(files)) assert(await page.isDisabled('#'+key))
    assert(await page.isDisabled('#log'))
    assert(await page.isDisabled('#fit'))
    // A real oversized File assembled from repeated immutable MiB blocks
    // exercises resource refusal without reading a large invalid STL.
    await page.evaluate(()=>{
      const mb=new Blob([new Uint8Array(1024*1024)])
      const dataTransfer=new DataTransfer()
      dataTransfer.items.add(new File(Array(129).fill(mb),'oversize.stl'))
      document.dispatchEvent(new DragEvent('drop',{dataTransfer}))
    })
    assert.equal(await text('phase'),'Resource limit')
    assert(await page.isDisabled('#ply'))
    evidence.refusal=await text('notice')
    assert.deepEqual(evidence.errors,[])
    return files
  } finally {
    evidence.memory=await stop()
    await context.close()
    await save(join(folder,'check.json'),evidence)
  }
}

async function negativeChecks(files,receipt,other) {
  const verify=['--verify',receipt.archiveSha256,'--output',files.ply]
  const bad=receipt.archiveSha256.replace(/^./,v=>v==='0'?'1':'0')
  const errors={wrongReceipt:await cli(['--verify',bad,'--output',files.ply],1)}
  if (other) errors.swappedArchive=await cli([...verify,'--archive',other.hsc],1)
  if (receipt.bytes<8*1024*1024) {
    const bytes=await readFile(files.ply)
    const log=await json(files.json)
    const path=join(dir,'changed.ply')
    const header=bytes.indexOf('end_header\n')+11
    assert(header>10 && header<1024)
    await writeFile(join(dir,'short.ply'),bytes.subarray(0,-1),{flag:'wx'})
    errors.short=await cli(['--verify',receipt.archiveSha256,'--output',join(dir,'short.ply'),
      '--log',files.json,'--archive',files.hsc],1)
    if (!receipt.pointCount) return errors
    bytes.writeFloatLE(bytes.readFloatLE(header)+0.02,header)
    log.plySha256=createHash('sha256').update(bytes).digest('hex')
    await writeFile(path,bytes,{flag:'wx'})
    await save(path+'.json',log)
    errors.rehashed=await cli(['--verify',receipt.archiveSha256,'--output',path,'--archive',files.hsc],1)
  }
  return errors
}

try {
  const files=[]
  for (const layout of layouts) {
    files.push(await checkLayout(layout))
    console.log(layout,report.layouts.at(-1).phase,report.layouts.at(-1).browserWallS+' s')
  }
  for (const result of report.layouts) assert.deepEqual(result.comparison,report.layouts[0].comparison)
  if (!empty || stack!=='C') {
    let path=process.env.HYBRID_CLI_PLY
    if (!path) {
      path=join(dir,'cli.ply')
      const input=empty?['--empty']:['--input',resolve(fixture)]
      const receipt=await cli(['--stack',stack,'--profile',profile,'--seed',seed,...input,'--output',path],
        expected==='detected'?0:2)
      await save(join(dir,'cli.receipt.json'),receipt)
    }
    const cliLog=await json(path+'.json')
    const baseline=comparison(cliLog)
    if (pair) {
      const reference=navigation(cliLog)
      report.navigationDifferences=[]
      for (const layout of report.layouts) {
        const byStep=packets=>new Map(packets.map(p=>[p.step,p]))
        const cli=byStep(reference), actual=byStep(layout.navigation)
        for (const step of new Set([...cli.keys(),...actual.keys()])) {
          const expected=cli.get(step)??null, found=actual.get(step)??null
          if (JSON.stringify(expected)!==JSON.stringify(found))
            report.navigationDifferences.push({layout:layout.name,step,expected,found})
        }
      }
      report.navigationPacketParity=report.navigationDifferences.length===0
      if (!report.navigationPacketParity)
        console.warn(report.navigationDifferences.length+' navigation discrepancies recorded in checks.json')
    }
    assert.equal(await digest(path),baseline.plySha256)
    assert.deepEqual(report.layouts[0].comparison,baseline)
    report.cliParity=true
  }
  report.tampering=await negativeChecks(files[0],report.layouts[0].receipt,files[1])
  if (strictTrip) for (const result of report.layouts) {
    assert.equal(result.comparison.collisions.length,0)
    assert(result.rovers.every(r=>r.roundTrip),JSON.stringify(result.rovers))
  }
  report.pass=true
} finally {
  await browser.close()
  await save(join(dir,'checks.json'),report)
}

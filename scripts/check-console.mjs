/** Interaction checks on the working viewer. Supply a nonempty, detectable STL. */
import { chromium } from '@playwright/test'
import { mkdir,readFile,writeFile } from 'node:fs/promises'
import { resolve,join } from 'node:path'
import assert from 'node:assert/strict'

const [url, directory, file] = process.argv.slice(2)
if (!url || !directory || !file) throw Error('Pass the site, a new output folder and an STL.')
const origin = new URL(url)
if (!['localhost','127.0.0.1','[::1]'].includes(origin.hostname) && origin.protocol !== 'https:') throw Error('Use HTTPS for remote testing.')
const out = resolve(directory)
await mkdir(out)
const browser = await chromium.launch({channel:'chrome',headless:true})
const details = []
const errors = []
try {
  for (const touch of [false,true]) {
    const name = touch ? 'phone' : 'desktop'
    const context = await browser.newContext({hasTouch:touch,isMobile:touch,
      viewport:touch ? {width:390,height:844} : {width:1440,height:900},
      reducedMotion:touch ? 'reduce' : 'no-preference'})
    const page = await context.newPage()
    let fileSelected = false
    const press = async selector => touch ? page.tap(selector) : page.click(selector)
    const text = id => page.locator('#'+id).innerText()
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,160))})
    await page.route('**/*',route=>{
      const req = route.request()
      const target = new URL(req.url())
      if (['data:','blob:'].includes(target.protocol)) return route.continue()
      if (!fileSelected && target.origin===origin.origin && req.method()==='POST' &&
          target.pathname.startsWith('/cdn-cgi/challenge-platform/')) return route.continue()
      if (target.origin !== origin.origin || !['GET','HEAD'].includes(req.method())) {
        errors.push('Unexpected network request '+req.method()+' '+target.origin)
        return route.abort()
      }
      return route.continue()
    })
    const shot = async (id,fullPage=false)=>{
      await page.waitForTimeout(230)
      const metrics = await page.evaluate(()=>{
        const byId=id=>document.getElementById(id)
        const rect=id=>byId(id).getBoundingClientRect()
        return {width:innerWidth, content:document.documentElement.scrollWidth,
          overflow:[...document.querySelectorAll('#stations button, #viewport #tools button, #clock, .summary, #phase, .exports button, #legend, .transport')].filter(e=>e.offsetWidth && e.scrollWidth>e.clientWidth+2).map(e=>e.id||e.className),
          phase:byId('phase').textContent, frame:byId('frame').textContent,
          rightOfViews:rect('inspect').right, leftOfLayers:rect('layers').left,
          header:rect('choose').right, downloadsY:rect('ply').top, active:document.activeElement?.id}
      })
      details.push({name,id,...metrics})
      if (process.env.SCAN_CAPTURE==='1') await page.screenshot({path:join(out,name+'-'+id+'.png'),fullPage})
      assert(metrics.content<=metrics.width+1,JSON.stringify(metrics))
      assert(metrics.rightOfViews<=metrics.leftOfLayers+1,JSON.stringify(metrics))
      assert.equal(metrics.overflow.length,0,JSON.stringify(metrics))
    }
    const awaitPhase=phase=>page.waitForFunction(phase=>document.querySelector('#phase')?.textContent===phase,phase,{timeout:360000})
    const response=await page.goto(new URL("?legacy=1",origin).href,{waitUntil:'domcontentloaded'})
    assert(response?.ok())
    await awaitPhase('Ready')
    assert.equal(await page.locator('canvas').count(),1)
    await page.waitForLoadState('networkidle')
    fileSelected = true
    if(!touch) {
      await page.keyboard.press('Tab')
      assert.equal(await page.evaluate(()=>document.activeElement.id),'choose')
      await page.locator('#object').setInputFiles({name:'not-geometry.stl',mimeType:'model/stl',buffer:Buffer.from('solid broken\n')})
      await awaitPhase('Stopped')
      assert(await page.locator('#notice').isVisible())
      await shot('error')
    }
    await press('#layers')
    await page.locator('#survey').selectOption('0')
    await page.keyboard.press('Escape')
    assert(await page.locator('#commission').isVisible())
    await press('#stations button:first-child')
    await shot('station')
    await press('#home')
    await page.locator('#speed').selectOption('8')
    const data=await readFile(file)
    const longName='blind-test-'+('off-centre-'.repeat(10))+'review.stl'
    if(touch) {
      await page.locator('#object').setInputFiles({name:longName,mimeType:'model/stl',buffer:data})
    } else {
      const dt=await page.evaluateHandle(({data,longName})=>{
        const t=new DataTransfer()
        t.items.add(new File([Uint8Array.from(atob(data),x=>x.charCodeAt(0))],longName,{type:'model/stl'}))
        return t
      },{data:data.toString('base64'),longName})
      await page.dispatchEvent('#viewport','dragover',{dataTransfer:dt})
      assert(await page.locator('#dropTarget').isVisible())
      await page.dispatchEvent('#viewport','drop',{dataTransfer:dt})
    }
    await page.waitForFunction(()=>Number(document.getElementById('seek').max)>0,null,{timeout:120000})
    await shot('live')
    await awaitPhase('Complete')
    assert.equal(await text('file'),longName)
    assert(await page.locator('#inspect').isVisible())
    await press('#end')
    assert(await page.locator('#ply').isEnabled())
    await shot('result',touch)
    if (await page.locator('#contacts.alarm').count()) {
      await press('#layers')
      await page.locator('#mesh').uncheck()
      await page.keyboard.press('Escape')
      await press('#log')
      await press('#events button.alarm')
      assert(await page.locator('#exitReview').isVisible())
      assert.equal(await text('frame'),'Contact review')
      await shot('contact')
      await press('#exitReview')
      await press('#layers')
      assert(!(await page.locator('#mesh').isChecked()))
      await page.locator('#mesh').check()
      await page.keyboard.press('Escape')
    }
    await press('#inspect')
    await page.waitForFunction(()=>document.querySelector('#frame').textContent==='Point preview')
    assert.equal(await text('inspect'),'Show scene')
    assert.equal(await page.locator('.pin:visible').count(),0)
    await shot('points')
    await press('#inspect')
    await press('#log')
    await press('#trace summary')
    assert((await text('traceData')).includes('Hangar XYZ'))
    await shot('trace')
    await press('#events button:not(.alarm)')
    assert(!(await page.locator('#history').isVisible()))
    await shot('replay')
    const sizes=touch ? [[320,640],[844,390],[768,1024],[390,844]] : [[1024,768],[1366,768],[1536,864],[1920,1080]]
    for(const [width,height] of sizes) {
      await page.setViewportSize({width,height})
      await page.evaluate(()=>window.scrollTo(0,0))
      await shot(width+'x'+height)
    }
    if(touch) {
      await press('#layers')
      await shot('layers')
      await page.keyboard.press('Escape')
    }
    await press('#play')
    await press('#end')
    assert.equal(await text('phase'),'Complete')
    console.log(name+' verified including a point trace and '+sizes.length+' viewport checks')
    await context.close()
  }
  assert.deepEqual(errors,[])
} finally {
  await browser.close()
  await writeFile(join(out,'console.json'),JSON.stringify({details,errors},null,2),{flag:'wx'})
}

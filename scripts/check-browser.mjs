/** Exercise the user-facing flow in isolated Chrome sessions. No server receives the input STL.
 * node scripts/check-browser.mjs http://127.0.0.1:5179 reports case1.stl case2.stl
 */
import { chromium } from '@playwright/test'
import { resolve,basename,extname,join } from 'node:path'
import { createHash } from 'node:crypto'
import { mkdir,readFile,writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const [url, out, ...files] = process.argv.slice(2)
if (!url || !out || !files.length) throw Error('Supply the running site URL, a new evidence folder and one or more test STLs.')
const root=new URL(url)
if(!['localhost','127.0.0.1','[::1]'].includes(root.hostname) && root.protocol!=='https:') throw Error('Use HTTPS for remote testing.')
if(root.search || root.username || root.password || root.hash) throw Error('Pass a plain site URL.')
const dir=resolve(out)
await mkdir(dir,{recursive:false})
const browser=await chromium.launch({channel:'chrome',headless:true})
const summary=[]
try {
  for (const file of files){
    const name=basename(file,extname(file))
    const context=await browser.newContext({viewport:{width:1440,height:900},acceptDownloads:true})
    const page=await context.newPage()
    const errors=[]
    const net=[]
    let fileSelected=false
    let providerChecks=0
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>{
      const req=route.request()
      const target=new URL(req.url())
      if(['data:','blob:'].includes(target.protocol)) return route.continue()
      // Cloudflare may check the browser while loading the empty site.
      // Never allow this exception once the file input can contain data.
      if(!fileSelected && target.origin===root.origin && req.method()==='POST' &&
        target.pathname.startsWith('/cdn-cgi/challenge-platform/')) {
        providerChecks++
        return route.continue()
      }
      if(target.origin!==root.origin || !['GET','HEAD'].includes(req.method())){
        errors.push('Unexpected network action '+req.method()+' '+target.origin)
        return route.abort()
      }
      net.push(target.pathname)
      return route.continue()
    })
    const resp=await page.goto(new URL("?legacy=1",root).href,{waitUntil:'domcontentloaded'})
    assert(resp?.ok(),'Application request failed')
    await page.waitForFunction(()=>document.querySelector('#phase')?.textContent==='Ready',null,{timeout:45000})
    assert.equal(await page.locator('#scene canvas').count(),1,'No 3D viewport')
    await page.waitForLoadState('networkidle')
    await page.selectOption('#speed','128')
    fileSelected=true
    await page.locator('#object').setInputFiles(resolve(file))
    const start=Date.now()
    await page.waitForFunction(()=>['Complete','Stopped'].includes(document.querySelector('#phase')?.textContent),null,{timeout:420000})
    const status=await page.locator('#phase').innerText()
    assert.equal(status,'Complete',await page.locator('#notice').textContent()||'Worker failed')
    const save=async(id,suffix)=>{
      const [d]=await Promise.all([page.waitForEvent('download'),page.click('#'+id)])
      assert.equal(await d.failure(),null)
      const path=join(dir,name+suffix)
      const bytes=await readFile(await d.path())
      await writeFile(path,bytes,{flag:'wx'})
      return bytes
    }
    const ply=await save('ply','.ply')
    const log=JSON.parse((await save('json','.json')).toString('utf8'))
    const end=ply.indexOf('end_header\n')
    assert(end>=0 && end<4096,'Missing PLY header')
    const points=Number(ply.subarray(0,end).toString('ascii').match(/element vertex (\d+)/)?.[1])
    assert.equal(ply.length,end+11+13*points)
    assert.equal(points,log.pointCount)
    assert(log.captures.length>0 && log.simulatedS>0)
    await page.click('#end')
    if (process.env.SCAN_CAPTURE==='1'){
      await page.waitForTimeout(350)
      await page.screenshot({path:join(dir,name+'.png')})
    }
    await page.click('#log')
    assert(await page.locator('#history').isVisible())
    const item={name,points,collisions:log.collisions.length,scans:log.captures.length,
      seconds:log.simulatedS,elapsed:(Date.now()-start)/1000,
      sha256:createHash('sha256').update(ply).digest('hex'),errors,resources:net.length,providerChecks}
    console.log(JSON.stringify(item))
    summary.push(item)
    assert.deepEqual(errors,[])
    await context.close()
  }
} finally {await browser.close();await writeFile(join(dir,'checks.json'),JSON.stringify(summary,null,2),{flag:'wx'})}

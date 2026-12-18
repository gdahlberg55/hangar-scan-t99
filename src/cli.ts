import { closeSync, openSync, readSync } from 'node:fs'
import { lstat, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { options, usage } from './cli-options'
import { runScan } from './core/index'
import { checkRunMode, scanLimits, scanMode } from './shared/scan-mode'
import { engineStack } from './shared/hybrid'

// Check both destinations early, then still use exclusive creation for each write.
async function checkDestination(path: string, label: string) {
  try {
    await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' &&
        await stat(dirname(path)).then(s => s.isDirectory(), () => false)) return
    throw new Error('Cannot access the ' + label + ' folder.')
  }
  throw new Error('The ' + label + ' already exists. Choose a new filename.')
}

async function load(path: string, label: string): Promise<ArrayBuffer> {
  const bytes = await readFile(path).catch(() => { throw new Error('Cannot read the ' + label + '.') })
  return new Uint8Array(bytes).buffer
}

function *fileChunks(path:string) {
  const fd=openSync(path,'r')
  try {
    const buffer=new Uint8Array(1024*1024)
    for (let n; (n=readSync(fd,buffer));) yield buffer.subarray(0,n)
  } finally { closeSync(fd) }
}

async function hybridCommand(args:ReturnType<typeof options>) {
  const started=performance.now()
  const {input,output,log,map,archive,verify}=args
  if (!output || log==='' || archive==='' || map==='') throw new Error(usage)
  const logFile=log??output+'.json', archiveFile=archive??output+'.hsc'
  const {verifyChunks}=await import('./core/hybrid-files')
  async function reopen(receipt:string) {
    if ((await stat(logFile)).size>64*1024*1024) throw new Error('Oversized run log')
    const log=JSON.parse(await readFile(logFile,'utf8'))
    const {pointCount}=log
    verifyChunks({log,pointCount},fileChunks(output!),fileChunks(archiveFile),receipt)
    return {stack:log.stack,status:log.status,mode:log.flight4?'overlap':log.flight3?'optics':'serial',
      profile:log.profile,seed:log.seed,simulatedS:log.simulatedS,
      ...(log.flight4?{width:log.flight4.width,transferPolicy:log.flight4.transferPolicy,
        repeatS:log.flight4.repeatS,firstUseS:log.flight4.firstUseS}:{}),pointCount,plySha256:log.plySha256,archiveSha256:receipt,replayed:true}
  }
  if (verify!==undefined) {
    if (!/^[0-9a-f]{64}$/.test(verify) || [input,map,args.profile,args.seed,args.stack,args.mode,args.empty].some(v=>v!==undefined))
      throw new Error(usage)
    console.log(JSON.stringify(await reopen(verify)))
    return
  }
  const {hybridDefaults,runHybridChunks,maxUploadBytes}=await import('./core/hybrid-session')
  if (args.stack && args.stack.length!==1) throw new Error(usage)
  const stack=engineStack(args.stack?.[0]??hybridDefaults.stack)
  const mode=scanMode(stack,args.mode)
  const profile=args.profile??hybridDefaults.profile, seed=Number(args.seed??hybridDefaults.seed)
  if ((args.empty ? input!==undefined : !input) || (profile!=='newer' && profile!=='earlier') ||
      (args.seed!==undefined && !/^\d+$/.test(args.seed)) || seed>0xffffffff)
    throw new Error(usage)
  const mapFile=map??fileURLToPath(new URL('../public/maps/Hangar_model.stl',import.meta.url))
  const destinations=new Set<string>()
  for (const [label,path] of [['output',output],['log',logFile],['archive',archiveFile]]) {
    const name=basename(path)
    if (process.platform==='win32' && /:|[. ]$/.test(name)) throw new Error('Invalid output filename')
    await checkDestination(path,label)
    const canonical=resolve(await realpath(dirname(path)),name)
    const key=process.platform==='win32'?canonical.toLowerCase():canonical
    if (destinations.has(key)) throw new Error('Use distinct output, log and archive paths.')
    destinations.add(key)
  }
  for (const path of input ? [input,mapFile] : [mapFile]) {
    const info=await stat(path).catch(()=>{throw new Error('Cannot access scan input.')})
    if (!info.isFile() || info.size>maxUploadBytes) throw new Error('Invalid input or upload resource limit exceeded')
  }
  const [objectStl,mapStl]=await Promise.all([input?load(input,'object STL'):null,load(mapFile,'hangar map')])
  const result=await runHybridChunks({objectStl,mapStl},stack,profile,seed,event=>{
    if (event.type==='phase') console.error(event.phase,Math.round(event.timeS)+' s')
    if (event.type==='rover') {
      const r=event.record
      console.error('rover',r.id,r.kind,Math.round(r.endS)+' s',r.refusal??'')
    }
    if (event.type==='capture') {
      const c=event.capture
      console.error(c.stage,c.captureId,Math.round(c.endS)+' s',c.returns+' returns',c.accepted+' retained')
    }
  },scanLimits(stack,mode))
  checkRunMode(result.log,stack,mode)
  const saving=performance.now()
  await writeFile(archiveFile,result.archive,{flag:'wx'})
  await writeFile(output,result.chunks,{flag:'wx'})
  await writeFile(logFile,JSON.stringify(result.log)+'\n',{flag:'wx'})
  const verifying=performance.now()
  const receipt=await reopen(result.archiveSha256)
  const end=performance.now()
  console.log(JSON.stringify({...receipt,profile,seed,bytes:result.log.bytes,archiveBytes:result.archiveBytes,
    contacts:result.log.collisions.length,captures:result.log.captures.length,simulatedS:result.log.simulatedS,
    engineWallS:result.engineWallS,saveS:(verifying-saving)/1000,reopenS:(end-verifying)/1000,
    wallS:(end-started)/1000,processMaxRssKiB:process.resourceUsage().maxRSS}))
  if (result.log.status!=='detected') process.exitCode=2
}

async function main() {
  const args=options(process.argv.slice(2))
  const { input, output, map, log, help } = args
  if (help) return console.log(usage)
  if (args.hybrid) return hybridCommand(args)
  if (!args.legacy || !input || !output || log === '' || map === '') throw new Error(usage)
  const mapFile = map ?? fileURLToPath(new URL('../public/maps/Hangar_model.stl', import.meta.url))
  const logFile = log ?? output + '.json'
  const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
  if (key(output) === key(logFile)) throw new Error('Use distinct output and log paths.')
  await checkDestination(output, 'output')
  await checkDestination(logFile, 'log')
  const [objectStl, mapStl] = await Promise.all([load(input, 'object STL'), load(mapFile, 'hangar map')])
  const result = await runScan({ objectStl, mapStl })
  const { captures, collisions, ...summary } = result.log
  await writeFile(output, result.ply, { flag: 'wx' }).catch(() => {
    throw new Error('Could not create the PLY. Check permissions, storage and filename.')
  })
  await writeFile(logFile, JSON.stringify(result.log, null, 2) + '\n', { flag: 'wx' }).catch(() => {
    throw new Error('The PLY was written but the run log could not be saved.')
  })
  console.log(JSON.stringify({ ...summary, captures: captures.length, collisions: collisions.length }))
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Scan failed.')
  process.exitCode = 1
})

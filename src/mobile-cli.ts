import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { groundFiles } from './core/mobile-files'
import { groundSeed, runGroundSession } from './core/mobile-session'

const usage = 'Usage: node --import tsx src/mobile-cli.ts --map hangar.stl (--input object.stl | --empty) --out new-directory [--seed 1214]'

function options() {
  try {
    const {values, tokens} = parseArgs({
      options: {
        map:{type:'string'}, input:{type:'string'}, empty:{type:'boolean'},
        out:{type:'string'}, seed:{type:'string'},
      }, tokens:true,
    })
    if (tokens.length !== Object.keys(values).length || !values.map || !values.out || values.input === '' ||
        Boolean(values.empty) === Boolean(values.input)) throw Error(usage)
    return {...values, map:values.map, out:values.out}
  } catch { throw Error(usage) }
}

async function main() {
  const args = options()
  if (args.seed !== undefined && !/^\d+$/.test(args.seed)) throw Error('Expected a decimal uint32 seed.')
  const seed = groundSeed(args.seed === undefined ? undefined : Number(args.seed))
  try {
    await lstat(args.out)
    throw Error('Output already exists. Choose a new directory.')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const mapStl = new Uint8Array(await readFile(args.map)).buffer
  const objectStl = args.input ? new Uint8Array(await readFile(args.input)).buffer : undefined
  const result = await runGroundSession({mapStl, objectStl, seed})
  const {ply, measurements, run} = await groundFiles(result)
  // Exclusive creation even if the destination changed during the scan.
  // Write the manifest last so it follows both complete binary files.
  await mkdir(args.out)
  await writeFile(join(args.out, run.ply.file), ply, {flag:'wx'})
  await writeFile(join(args.out, run.measurements.file), measurements, {flag:'wx'})
  await writeFile(join(args.out, 'run.json'), JSON.stringify(run, null, 2) + '\n', {flag:'wx'})
  const {mode, status, stopReason, pointCount, simulatedS, computeS, postprocessS, phases} = run.log
  console.log(JSON.stringify({mode, status, stopReason, pointCount, simulatedS, computeS, postprocessS, phases}))
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Ground scan failed.')
  process.exitCode = 1
})

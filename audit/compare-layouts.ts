// Standalone design experiment. Excluded from normal use. No command-line station tuning.
// Compare the same predeclared installation plans and input, then score outside this process.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { acquire } from '../src/core/session'
import { verifiedInput } from '../src/core/access'
import { createSimulator } from '../src/sim/index'
import { createPlanner } from '../src/planner/index'
import { rig } from '../config/rig'
const layouts = [
  {name:'four', ids:[0,1,6,7]},
  {name:'eight',ids:[0,1,2,3,4,5,6,7]},
]
async function run() {
  const [path,out] = process.argv.slice(2)
  if (!path || !out) throw Error('Supply one unmodified STL and a new evidence directory.')
  const load = async (path:string) => new Uint8Array(await readFile(path)).buffer
  const input = await verifiedInput({mapStl: await load('public/maps/Hangar_model.stl'),objectStl: await load(path)})
  await mkdir(out)
  for (const layout of layouts) {
    const stations = rig.stations.filter(s => layout.ids.includes(s.id))
    if (stations.length !== layout.ids.length) throw Error('Station list has changed')
    const r=acquire(input,{rig:{...rig,stations},createSimulator,createPlanner})
    await writeFile(join(out,layout.name+'.ply'),r.ply,{flag:'wx'})
    await writeFile(join(out,layout.name+'.json'), JSON.stringify(r.log),{flag:'wx'})
    const {captures,collisions,...metrics} = r.log
    console.log(JSON.stringify({name:layout.name, ...metrics, scans:captures.length, contacts:collisions.length}))
  }
}
run().catch(e=>{ console.error(e.message); process.exitCode=1 })

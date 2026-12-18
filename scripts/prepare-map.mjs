import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'
const path = fileURLToPath(new URL('../public/maps/Hangar_model.stl',import.meta.url))
const expected = 'cb89b50e0e96f290c0e971c1e5ae00c18b4b4fd3ed5c4d58014fffac062ab006'
const digest = b => createHash('sha256').update(b).digest('hex')
const source = process.argv[2] ? resolve(process.argv[2]) : path
const raw = await readFile(source).catch(() => { throw Error('Pass the Environment download to npm run prepare:map -- "path/to/Hangar_model.stl"') })
if (digest(raw) !== expected || raw.readUInt32LE(80)!==34156) throw Error('Hangar version differs. Verify the official Environment download before use.')
await mkdir(dirname(path),{recursive:true})
try { await writeFile(path,raw,{flag:'wx'}) }
catch(e){ if(e.code!=='EEXIST') throw e }
if(digest(await readFile(path))!==expected) throw Error('Map already present with different content. Existing file left intact.')
console.log('Map verified. 34,156 triangles in metres.')

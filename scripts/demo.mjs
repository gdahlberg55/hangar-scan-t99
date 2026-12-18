import { existsSync } from 'node:fs'
import { preview } from 'vite'

if (!existsSync('dist/index.html') || !existsSync('dist/maps/Hangar_model.stl')) {
  console.error('Prepare the hangar map, then run "npm run build" before starting the demo.')
  process.exitCode=1
} else {
  const server=await preview({preview:{host:'127.0.0.1',open:false}})
  const url=new URL('?stack=roof4-rovers2&mode=overlap&speed=2',server.resolvedUrls.local[0])
  console.log('Open the demo in Chrome')
  console.log(url.href)
}

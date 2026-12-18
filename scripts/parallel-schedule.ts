import { readFileSync, statSync } from 'node:fs'
import { replayPairedRun } from '../src/core/parallel-audit'

const [log,receipt,...extra]=process.argv.slice(2)
if(!log || !receipt || extra.length)
  throw new Error('Usage: node --import tsx scripts/parallel-schedule.ts <log.json> <receipt.json>')
for(const file of [log,receipt]) {
  const stat=statSync(file)
  if(!stat.isFile() || stat.size>64*1024*1024) throw new Error('Invalid or oversized replay input')
}
const result=replayPairedRun(readFileSync(log),JSON.parse(readFileSync(receipt,'utf8')))
console.log(JSON.stringify(result))

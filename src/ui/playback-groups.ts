import type { RoverRecord } from '../shared/rover'
import type { ScanMessage } from './scan.worker'

type Capture = Extract<ScanMessage['event'],{type:'capture'}>

// Overlap solves the ground route before casting concurrent roof rays.
// Preserve capture order. Show complete ground steps immediately, keeping
// both halves of paired drives and parked exposures on the same frame.
export class PlaybackGroups {
  readonly captures:Capture[]=[]
  readonly motion:RoverRecord[]=[]

  rover(record:RoverRecord) {
    this.motion.push(record)
    // A final wait can arrive after the roof detail. Keep those files
    // together until processing, even when the last move is a single wait.
    if (this.captures.some(({capture:c})=>c.request.sensorId!==6 && c.request.sensorId!==7)) return false
    const [first,second]=this.motion
    if (first.driveEndS===undefined && !first.pairedScan) return this.motion.length===1
    return this.motion.length===2 && first.id!==second.id && first.kind===second.kind &&
      first.startS===second.startS && first.endS===second.endS &&
      (first.pairedScan ? !!second.pairedScan : second.driveEndS!==undefined)
  }

  clear() {
    this.captures.length=this.motion.length=0
  }
}

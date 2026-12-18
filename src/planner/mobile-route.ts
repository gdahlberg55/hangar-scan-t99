import { Quaternion, Vector3 } from 'three'
import rig from '../../config/mobile-rig.json'
import type { Pose, Vec3 } from '../shared/contracts'
import type { ArmAngles, ArmCommand, CaptureCommand, DriveCommand, MobileCommand, MobileSensorId } from '../shared/mobile'
import { MOBILE_SENSOR } from '../shared/mobile'
import { detailJoints, floorJoints, groundKinematics, stowJoints } from '../shared/ground-kinematics'
import { cellM, type GroundEvidence } from './mobile-evidence'

export const calibrationCommands = (): CaptureCommand[] => [
  { kind:'capture', sensorId:MOBILE_SENSOR.mid360, durationS:1 },
  { kind:'capture', sensorId:MOBILE_SENSOR.phoxiM, durationS:rig.assumptions.wrist.cycleS },
]
const dock = rig.assumptions.base.dock as Pose
const resolution = 0.10
const heading = new Vector3(1,0,0).applyQuaternion(new Quaternion(...dock.quaternion))
const yawRad = Math.atan2(heading.y,heading.x)

function driveTo(pose: Pose): DriveCommand {
  return {kind:'drive', xM:pose.position[0], yM:pose.position[1], yawRad}
}

// Published field is a common volume about the baseline midpoint. Keep
// both the depth estimate and a margin on the transverse coordinates inside.
function inField(wrist: Pose, patch: Patch) {
  const v = new Vector3(...patch.point).sub(new Vector3(...wrist.position))
    .applyQuaternion(new Quaternion(...wrist.quaternion).invert())
  const { distanceM:d, commonField:field } = rig.wrist
  const r = patch.uncertaintyM
  if (v.x-r < d[0] || v.x+r > d[2]) return false
  const i = v.x-r < d[1] ? 0 : 1
  const t = (v.x-r-d[i])/(d[i+1]-d[i])
  const fits = (width: number[], axis: number) =>
    2*(Math.abs(axis)+r) < (1-t)*width[i] + t*width[i+1]
  return fits(field.widthM,v.y) && fits(field.heightM,v.z)
}

type Phase = 'survey' | 'floor' | 'select' | 'inspect' | 'stow' | 'return' | 'done'
type Refusal = { command: MobileCommand, reason: string, witness?: Vec3 }
type Patch = {
  point: Vec3, uncertaintyM: number, seenClose: boolean,
  minZ: number, maxZ: number, maxErrorM: number, count: number
}

export class GroundRoute {
  private phase: Phase = 'survey'
  private base = dock
  private joints = stowJoints()
  private readonly path: Pose[] = [dock]
  private readonly trail: Pose[] = []
  private readonly refusals: Refusal[] = []
  private readonly patches = new Map<string, Patch>()
  private extraFloor = false
  private inspection = false
  private reason: string | null = null
  constructor(private readonly evidence: GroundEvidence) {}

  record(p: Vector3, uncertaintyM: number, sensor: MobileSensorId) {
    const k = [p.x,p.y,p.z].map(v => Math.floor(v/resolution)).join('/')
    const patch = this.patches.get(k)
    const close = sensor === MOBILE_SENSOR.phoxiM
    if (!patch) this.patches.set(k, {
      point:p.toArray(), uncertaintyM, seenClose:close, count:1,
      minZ:p.z, maxZ:p.z, maxErrorM:uncertaintyM,
    })
    else {
      patch.count++
      patch.minZ = Math.min(patch.minZ,p.z)
      patch.maxZ = Math.max(patch.maxZ,p.z)
      patch.maxErrorM = Math.max(patch.maxErrorM,uncertaintyM)
      patch.seenClose ||= close
      if (uncertaintyM < patch.uncertaintyM) {
        patch.uncertaintyM = uncertaintyM
        patch.point = p.toArray()
      }
    }
  }

  stop(reason: string) {
    this.phase = 'done'
    this.reason = reason
    return null
  }

  expected(sensor: MobileSensorId) {
    const frames = groundKinematics(this.base, this.joints)
    return sensor === MOBILE_SENSOR.mid360 ? frames.mid : frames.camera
  }

  private clear(from: Pose, joints: ArmAngles, command: DriveCommand | ArmCommand) {
    const check = this.evidence.check(from, joints, command)
    if (!check.ok) this.refusals.push({command, reason:check.reason!, witness:check.witness})
    return check.ok
  }

  private escape() {
    let from = this.base
    for (let i = this.trail.length-1; i >= 0; i--) {
      if (!this.clear(from, stowJoints(), driveTo(this.trail[i]))) return false
      from = this.trail[i]
    }
    return true
  }

  private view() {
    const scored: {command: ArmCommand, gain:number}[] = []
    for (const jointsRad of detailJoints()) {
      const command: ArmCommand = {kind:'arm', jointsRad}
      const frames = groundKinematics(this.base, jointsRad)
      let gain = 0, blockage: Refusal | undefined
      for (const patch of this.patches.values()) {
        if (patch.seenClose || !inField(frames.wrist, patch)) continue
        const p = new Vector3(...patch.point)
        let visible = true
        for (const aperture of ['camera','projector'] as const) {
          const source = new Vector3(...frames[aperture].position)
          const d = p.distanceTo(source)
          const ray = p.clone().sub(source).normalize()
          // Leave the measured target cell and its uncertainty band intact.
          for (let t = 0; t < d - Math.sqrt(3)*cellM - patch.uncertaintyM; t += cellM/3) {
            const witness = source.clone().addScaledVector(ray,t).toArray()
            const state = this.evidence.state(witness)
            if (state === 'observed') continue
            blockage = {command, reason:state + ' ' + aperture + ' path', witness}
            visible = false
            break
          }
          if (!visible) break
        }
        if (visible) gain++
      }
      if (gain) scored.push({command,gain})
      else if (blockage) this.refusals.push(blockage)
    }
    return scored.sort((a,b) => b.gain - a.gain).map(v => v.command)
  }

  private deploy(command: ArmCommand, inspection: boolean) {
    if (!this.clear(this.base, this.joints, command) ||
        !this.clear(this.base, command.jointsRad, {kind:'arm', jointsRad:stowJoints()})) return null
    this.joints = command.jointsRad
    this.phase = 'inspect'
    this.inspection = inspection
    return command
  }

  private advance() {
    let direction = heading, nearest = Infinity
    for (const patch of this.patches.values()) {
      if (patch.seenClose) continue
      const delta = new Vector3(...patch.point).sub(new Vector3(...this.base.position)).setZ(0)
      if (delta.length() >= nearest || delta.dot(heading) <= 0) continue
      nearest = delta.length()
      direction = delta.normalize()
    }
    // One bounded reconnaissance leg, at most four 200 mm segments.
    // Reobserve at each stop. Do not cross a measured near edge.
    if (this.trail.length >= 4 || nearest < 1.2) return null
    const goal: Pose = {
      position:new Vector3(...this.base.position).addScaledVector(direction,0.2).toArray(),
      quaternion:this.base.quaternion,
    }
    const command = driveTo(goal)
    if (!this.clear(this.base,this.joints,command) || !this.clear(goal,this.joints,driveTo(this.base))) return null
    this.trail.push(this.base)
    this.path.push(goal)
    this.base = goal
    this.extraFloor = false
    this.phase = 'survey'
    return command
  }

  next(): MobileCommand | null {
    if (this.phase === 'done') return null
    if (this.phase === 'survey') { this.phase = 'floor'; return calibrationCommands()[0] }
    if (this.phase === 'floor') { this.phase = 'select'; return calibrationCommands()[1] }
    if (this.phase === 'inspect') { this.phase = 'stow'; return calibrationCommands()[1] }
    if (this.phase === 'stow') {
      const command: ArmCommand = {kind:'arm', jointsRad:stowJoints()}
      if (!this.clear(this.base, this.joints, command)) return this.stop('Cannot verify retraction')
      this.joints = command.jointsRad
      this.phase = this.inspection ? 'return' : 'select'
      return command
    }
    if (!this.escape()) return this.stop('Return route no longer supported')
    if (this.phase === 'select') {
      for (const view of this.view()) {
        const command = this.deploy(view, true)
        if (command) return command
      }
      const move = this.advance()
      if (move) return move
      if (!this.extraFloor) {
        this.extraFloor = true
        for (const q of floorJoints().slice(1)) {
          const command = this.deploy({kind:'arm',jointsRad:q}, false)
          if (command) return command
        }
      }
      this.phase = 'return'
    }
    const previous = this.trail.pop()
    if (!previous) return this.stop(this.path.length > 1 ? 'Back at dock' : 'No supported travel from dock')
    this.path.push(previous)
    this.base = previous
    return driveTo(previous)
  }

  diagnostics() {
    const columns = new Map<string, {x:number,y:number,minZ:number,maxZ:number,uncertaintyM:number}>()
    for (const {point:[x,y], minZ,maxZ,maxErrorM:uncertaintyM} of this.patches.values()) {
      const i = Math.floor(x/resolution), j = Math.floor(y/resolution), key = i+'/'+j
      const c = columns.get(key)
      if (!c) columns.set(key, {x:i,y:j,minZ,maxZ,uncertaintyM})
      else {
        c.minZ = Math.min(c.minZ,minZ); c.maxZ = Math.max(c.maxZ,maxZ)
        c.uncertaintyM = Math.max(c.uncertaintyM, uncertaintyM)
      }
    }
    // Open measured boundaries, never a filled hull or an upper bound.
    const footprint = [...columns.values()]
    const perimeter = footprint.filter(({x,y}) =>
      [[1,0],[0,1],[-1,0],[0,-1]].some(([i,j]) => !columns.has((x+i)+'/'+(y+j))))
    const estimate = footprint.map(({x,y,maxZ,uncertaintyM}) => ({
      x, y, highestMeasuredM:maxZ, predictedHeightM:maxZ + uncertaintyM, above:'unknown',
    }))
    const unobservedCells = this.refusals.flatMap(r => r.witness && r.reason.startsWith('unknown') ? [r.witness] : [])
    return structuredClone({plannedPath:this.path, stopReason:this.reason, refusals:this.refusals,
      footprint, perimeter, estimate, estimateCellM:resolution, evidenceCellM:cellM, unobservedCells})
  }
}

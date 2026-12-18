import { vz600i } from '../../config/rig'
import type { MotionSample, ScanRequest } from '../shared/contracts'
import type { Installation } from './survey'

const tau = 2 * Math.PI
const eps = 1e-10

export function schedule(unit: Installation, r: ScanRequest, startS: number) {
  const s = unit.station.sensor
  const p = { ...vz600i, ...s }
  const { cols, rows, azStartRad: az, elStartRad: el, azStepRad: da, elStepRad: de } = r
  if (r.targetPose) throw new Error('A fixed station cannot change pose')
  if (![cols, rows].every(n => Number.isInteger(n) && n > 0) || cols * rows > 1_000_000)
    throw new Error('A raster must contain 1 to 1,000,000 samples')
  if (![az, el, da, de].every(Number.isFinite) ||
      da < p.azMinStepRad - eps || da > p.azMaxStepRad + eps ||
      de < p.elMinStepRad - eps || de > p.elMaxStepRad + eps ||
      az < s.azMinRad - eps || az + (cols - 1)*da > s.azMaxRad + eps ||
      el < s.elMinRad - eps || el + (rows - 1)*de > s.elMaxRad + eps)
    throw new Error('Raster outside scanner field or pitch limits')

  // Always budget an entire line, even when only a vertical crop is retained.
  const shots = Math.max(rows, Math.ceil((s.elMaxRad - s.elMinRad) / de - eps))
  const vmax = p.maxYawRadPerS
  const lineS = Math.max(1 / p.maxLinesPerSecond, shots / s.pointsPerSecond, da / vmax)
  if (lineS > 1 / p.minLinesPerSecond + eps) throw new Error('Line rate too low')

  // Conservative assumed acceleration: half a second to rated yaw speed.
  // Slew to the run-up point, settle, accelerate, scan, then coast down.
  const accel = vmax / 0.5
  const speed = cols > 1 ? da / lineS : 0
  const rampS = speed / accel
  const runUp = 0.5 * speed * rampS
  const delta = az - runUp - unit.head
  const slew = delta - tau * Math.round(delta / tau)
  const peak = Math.min(vmax, Math.sqrt(Math.abs(slew) * accel))
  const rise = peak / accel
  const cruise = peak ? Math.max(0, Math.abs(slew) / peak - rise) : 0
  const pose = unit.station.pose
  const motion: MotionSample[] = []
  const add = (timeS: number, head: number) => {
    if (motion.at(-1)?.timeS !== timeS) motion.push({ timeS, pose, joints: { head } })
  }
  const pre = unit.head + slew
  const sign = Math.sign(slew)
  add(startS, unit.head)
  add(startS + rise, unit.head + sign * 0.5 * peak * rise)
  add(startS + rise + cruise, pre - sign * 0.5 * peak * rise)
  const settled = startS + 2*rise + cruise + s.setupS
  add(startS + 2*rise + cruise, pre)
  add(settled, pre)
  const first = pre + runUp
  const last = first + (cols - 1)*da
  const scanStart = settled + rampS
  const scanEnd = scanStart + cols * lineS
  add(scanStart, first)
  add(scanEnd, last + speed * lineS)
  const head = last + speed * lineS + runUp
  const endS = scanEnd + rampS
  add(endS, head)
  return { motion, head, endS }
}

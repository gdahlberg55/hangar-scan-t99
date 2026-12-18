import { Vector3 } from 'three'
import type { ScanRequest, Station } from '../shared/contracts'
import type { Alignment } from './registration'
import { pointLimit } from './cloud'

const degree = Math.PI / 180
const searchStep = 0.24 * degree
const cellWidth = 2 * degree

export function discover({ id, sensor: s }: Station): ScanRequest {
  const step = Math.max(searchStep, s.minStepRad)
  const cols = Math.max(1, Math.floor((s.azMaxRad - s.azMinRad) / step))
  const rows = Math.max(1, Math.floor((s.elMaxRad - s.elMinRad) / step))
  return {
    sensorId: id, stage: 'discovery',
    azStartRad: (s.azMaxRad + s.azMinRad - (cols - 1) * step) / 2,
    elStartRad: (s.elMaxRad + s.elMinRad - (rows - 1) * step) / 2,
    azStepRad: step, elStepRad: step, cols, rows,
  }
}

/** One extra parallel search batch for an empty first sweep. At grazing
 * incidence, a small object's exposed height above the floor rejection
 * band can span much less angle than its width. Spend twice as many rows
 * per degree as columns and double both densities at longer distances.
 * These are level, inward-facing fixed instruments above the mapped Z=0
 * floor. Use the survey height, never an inferred target position. */
export function searchFloor(views: Evidence[]): PlannedView[] {
  const plan: PlannedView[] = []
  for (const {station, frame} of views) {
    const h = frame.origin.z
    if (!(h > 0 && h <= 2)) continue
    const s = station.sensor
    const left = Math.max(s.azMinRad, -Math.PI / 2)
    const right = Math.min(s.azMaxRad, Math.PI / 2)
    for (const [near, far, pitch] of [[7,20,0.1], [20,60,0.05]]) {
      const azStepRad = Math.max(s.minStepRad, pitch * degree)
      const elStepRad = Math.max(s.minStepRad, pitch * degree / 2)
      const bottom = Math.max(s.elMinRad, -Math.atan2(h, near) - elStepRad)
      const top = Math.min(s.elMaxRad, -Math.atan2(h, far) + elStepRad)
      if (top <= bottom || right <= left) continue
      const rows = 1 + Math.floor((top - bottom) / elStepRad)
      const cols = 1 + Math.floor((right - left) / azStepRad)
      const width = Math.floor(1_000_000 / rows)
      for (let i = 0; i < cols; i += width) {
        plan.push({keepThrough: pointLimit, request: {
          sensorId: station.id, stage: 'discovery', searchPass: 1,
          azStepRad, elStepRad, azStartRad: left + i * azStepRad,
          elStartRad: bottom, cols: Math.min(width, cols - i), rows,
        }})
      }
    }
  }
  return plan
}

interface Region {
  left: number; right: number; bottom: number; top: number
  hits: number; rangeSum: number
}
function empty(): Region {
  return { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity, hits: 0, rangeSum: 0 }
}

function envelope(cells: Region[]) {
  const b = empty()
  for (const c of cells) {
    b.left = Math.min(b.left, c.left)
    b.right = Math.max(b.right, c.right)
    b.bottom = Math.min(b.bottom, c.bottom)
    b.top = Math.max(b.top, c.top)
    b.hits += c.hits
    b.rangeSum += c.rangeSum
  }
  return b
}

function area(b: Region) {
  return (b.right - b.left + 2 * searchStep) * (b.top - b.bottom + 2 * searchStep)
}

// Split where it saves empty raster area, or to balance a large contiguous
// field across independently bounded requests. No model of the target shape.
function split(cells: Region[]) {
  const parent = envelope(cells)
  let best = 0
  let parts: Region[][] = []
  for (const axis of ['left', 'bottom'] as const) {
    const sorted = [...cells].sort((a,b) => a[axis] - b[axis])
    const n = sorted.length
    const prefix = [sorted[0]], suffix = [sorted[n-1]]
    for (let i = 1; i < n; i++) {
      prefix.push(envelope([prefix[i-1], sorted[i]]))
      suffix.push(envelope([suffix[i-1], sorted[n-i-1]]))
    }
    for (let i = 1; i < n; i++) {
      if (Math.floor(sorted[i-1][axis] / cellWidth) === Math.floor(sorted[i][axis] / cellWidth)) continue
      const a = prefix[i-1], b = suffix[n-i-1]
      const gain = area(parent) - area(a) - area(b)
      const balance = Math.min(a.hits, b.hits) / parent.hits
      const score = gain + area(parent) * 0.45 * balance
      if (score > best && (gain > area(parent) * 0.1 || parent.hits > 800)) {
        best = score
        parts = [sorted.slice(0,i), sorted.slice(i)]
      }
    }
  }
  return { best, parts }
}

interface Window {
  id: number; az: number; el: number; width: number; height: number
  weight: number; finest: number; fill: number
}

export class Evidence {
  private cells = new Map<number, Region>()
  constructor(readonly station: Station, readonly frame: Alignment) {}

  record(local: Vector3, d: number) {
    const az = Math.atan2(local.y, local.x)
    const el = Math.asin(Math.max(-1, Math.min(1, local.z / d)))
    const s = this.station.sensor
    if (az < s.azMinRad || az > s.azMaxRad || el < s.elMinRad || el > s.elMaxRad) return
    const key = Math.floor(az / cellWidth) * 128 + Math.floor(el / cellWidth)
    const cell = this.cells.get(key) ?? empty()
    cell.left = Math.min(cell.left, az)
    cell.right = Math.max(cell.right, az)
    cell.bottom = Math.min(cell.bottom, el)
    cell.top = Math.max(cell.top, el)
    cell.hits++
    cell.rangeSum += d
    this.cells.set(key, cell)
  }

  windows(sparse: Vector3[]): Window[] {
    // A tiny patch may fall between discovery rays at another station.
    // Reproject actual measurements into otherwise unproductive views.
    if (!this.cells.size && sparse.length) {
      const inverse = this.frame.rotation.clone().invert()
      const s = this.station.sensor
      for (const p of sparse) {
        const v = p.clone().sub(this.frame.origin).applyQuaternion(inverse)
        const d = v.length()
        if (d >= s.minRangeM && d <= s.maxRangeM) this.record(v,d)
      }
    }
    if (!this.cells.size) return []
    const groups = [Array.from(this.cells.values())]
    while (groups.length < 8) {
      const choices = groups.map(split)
      const i = choices.reduce((a, b, j) => b.best > choices[a].best ? j : a, 0)
      if (!choices[i].best) break
      groups.splice(i, 1, ...choices[i].parts)
    }
    const { sensor: s, id } = this.station
    return groups.map(group => {
      const r = envelope(group)
      const az = Math.max(s.azMinRad, r.left - searchStep)
      const el = Math.max(s.elMinRad, r.bottom - searchStep)
      const width = Math.min(s.azMaxRad, r.right + searchStep) - az
      const height = Math.min(s.elMaxRad, r.top + searchStep) - el
      const d = r.rangeSum / r.hits
      // Projected area grows with squared distance. Discount distant angular
      // uncertainty and sparse patches to spend more rays on reliable returns.
      const fill = Math.min(1, r.hits * searchStep ** 2 / (width * height))
      const weight = r.hits * Math.sqrt(fill) * d ** 2 / (1 + (d * s.angleSigmaRad / 0.003) ** 2)
      const finest = Math.max(s.minStepRad, Math.min(searchStep / 2, 0.0022 / d))
      return { id, az, el, width, height, weight, finest, fill }
    })
  }
}

function raster(w: Window, allowance: number): ScanRequest | undefined {
  // Even pitch in both axes. Increase pitch to fit the allocation, counting
  // endpoints too. Centre the undershoot symmetrically inside the window.
  let step = Math.max(w.finest, Math.sqrt(w.width * w.height / allowance))
  let cols, rows
  for (;;) {
    if (step > searchStep) return
    cols = Math.floor(w.width / step) + 1
    rows = Math.floor(w.height / step) + 1
    if (cols * rows <= allowance) break
    step *= Math.max(1.002, Math.sqrt(cols * rows / allowance))
  }
  return {
    stage: 'precision', sensorId: w.id, cols, rows,
    azStartRad: w.az + (w.width - (cols - 1) * step) / 2,
    elStartRad: w.el + (w.height - (rows - 1) * step) / 2,
    azStepRad: step, elStepRad: step,
  }
}

export interface PlannedView {
  request: ScanRequest
  keepThrough: number
}

/** Calculate the entire parallel stage at the discovery barrier. The
 * expected yield comes exclusively from the search raster, with a margin
 * for extra detail between rays. Never use a sibling's precision results. */
export function precision(evidence: Evidence[], sparse: Vector3[], discoveryCount: number) {
  const windows = evidence.flatMap(e => e.windows(sparse))
  const cap = (w: Window) => Math.min(1_000_000,
    (1 + Math.floor(w.width / w.finest)) * (1 + Math.floor(w.height / w.finest)))
  // Allocate saturated windows first so unused rays go to the other views.
  windows.sort((a,b) => cap(a) / a.weight - cap(b) / b.weight)
  const plan: PlannedView[] = []
  let raysLeft = 14_000_000
  let space = pointLimit - discoveryCount
  while (windows.length && space > 0 && raysLeft > 0) {
    const total = windows.reduce((sum,w) => sum + w.weight, 0)
    const expected = windows.reduce((sum,w) => sum + w.weight * (0.15 + 0.85 * w.fill), 0)
    const w = windows.shift()!
    const allocation = w.weight * Math.min(raysLeft / total, space / expected)
    const allowance = Math.floor(Math.min(cap(w), raysLeft, allocation))
    if (allowance < 4) continue
    const request = raster(w, allowance)
    if (request) {
      const rays = request.cols * request.rows
      const reserve = Math.floor(rays * (0.15 + 0.85 * w.fill))
      raysLeft -= rays
      space -= reserve
      plan.push({ request, keepThrough: reserve })
    }
  }
  plan.sort((a,b) => a.request.azStartRad - b.request.azStartRad)
  // Reserve each later window's predicted output. This limits storage only,
  // never the timing, order or shape of an already planned capture.
  let limit = pointLimit
  for (let i = plan.length - 1; i >= 0; i--) {
    const reserve = plan[i].keepThrough
    plan[i].keepThrough = limit
    limit -= reserve
  }
  return plan
}

import { BoxGeometry, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { rig } from '../../config/rig'
import { createSimulator } from './index'
import { loadSurface, prepareRig } from './scene'
import { install } from './survey'

const east = install(rig.stations[0], 0x73b921f4)

function cube(size: number, x: number, y: number, z: number) {
  return new BoxGeometry(size,size,size).translate(x,y,z).toNonIndexed().getAttribute('position').array
}

function stl(...parts: ArrayLike<number>[]) {
  const count = parts.reduce((sum, p) => sum + p.length / 9, 0)
  const bytes = new ArrayBuffer(84 + count * 50)
  const view = new DataView(bytes)
  view.setUint32(80, count, true)
  let offset = 96
  for (const p of parts) {
    for (let i = 0; i < p.length; i += 9) {
      for (let k = 0; k < 9; k++) view.setFloat32(offset + 4*k, p[i+k], true)
      offset += 50
    }
  }
  return bytes
}

const binary = (...parts: ArrayLike<number>[]) => loadSurface(stl(...parts)).bvh
const remote = binary(cube(1,0,0,0))
function contacts(...parts: ArrayLike<number>[]) {
  return prepareRig([east], remote, binary(...parts)).collisions
    .filter(c => c.partB === 'Object').map(c => c.partA)
}

describe('East low physical contacts', () => {
  it('retains scanner enclosure when a second overlapping shell also contains the scanner', () => {
    const a = cube(0.65,39,10,0.85), b = cube(0.65,38.95,10,0.85)
    const body = 'East low #0 ' + east.station.sensor.model
    expect(contacts(a)).toContain(body)
    expect(contacts(a,b)).toContain(body)
    expect(contacts(b,a)).toContain(body)
    expect(contacts(cube(0.2,38.5,10,0.85), cube(0.2,39.5,10,0.85))).toEqual([])
  })

  it('clears a 4 mm cube below the rotating head outside the quick mount', () => {
    expect(contacts(cube(0.004,39-0.110,10,0.85-0.202))).toEqual([])
    const gap = new Vector3(0.11,0,-0.202).applyQuaternion(east.rotation).add(east.origin)
    expect(contacts(cube(0.004,gap.x,gap.y,gap.z))).toEqual([])
    const clearance = new Vector3(0.128,0,0).applyQuaternion(east.rotation).add(east.origin)
    expect(contacts(cube(0.001,clearance.x,clearance.y,clearance.z))).toEqual([])
  })

  it('detects small targets in the head, stationary base and projecting connectors', () => {
    for (const [x,y,z] of [[0.08,0.077,-0.175], [0.06,0,-0.202], [0.071,0.012,-0.202], [0.071,-0.012,-0.202]]) {
      const p = new Vector3(x,y,z).applyQuaternion(east.rotation).add(east.origin)
      const names = contacts(cube(0.001,p.x,p.y,p.z))
      expect(names).toHaveLength(1)
      expect(names[0]).toContain(east.station.sensor.model)
    }
  })
})

describe('rotating head', () => {
  function probe(x: number, z: number, size = 0.004) {
    const p = new Vector3(x,0,z).applyQuaternion(east.rotation).add(east.origin)
    const sim = createSimulator({
      rig: { stations: [east.station], fiducials: [] }, seed: 0x73b921f4,
      mapStl: stl(cube(1,0,0,0)), objectStl: stl(cube(size,p.x,p.y,p.z)),
    })
    return (az: number) => sim.capture({
      stage: 'discovery', sensorId: east.station.id, azStartRad: az, elStartRad: 0,
      azStepRad: 0.001, elStepRad: 0.001, cols: 1, rows: 1,
    })
  }

  it('allows the 4 mm probe in the carry opening at rest and through rotation', () => {
    const move = probe(0.04,0.085)
    expect(move(0).collisions).toEqual([])
    expect(move(Math.PI).collisions).toEqual([])
  })

  it('reports entry during a slew, skips held contacts and reports a new entry after separation', () => {
    const move = probe(0.08,0.085)
    const first = move(Math.PI/2)
    expect(first.collisions).toHaveLength(1)
    const c = first.collisions[0]
    const motion = first.motion!
    expect(c.timeS).toBeGreaterThan(first.startS)
    expect(c.timeS).toBeLessThan(first.endS - east.station.sensor.setupS)
    const k = motion.findIndex(s => s.timeS >= c.timeS)
    const a = motion[k-1], b = motion[k]
    const yaw = a.joints!.head + (b.joints!.head-a.joints!.head)*(c.timeS-a.timeS)/(b.timeS-a.timeS)
    expect(yaw).toBeGreaterThan(0.92)
    expect(yaw).toBeLessThan(1.03)
    const target = new Vector3(0.08,0,0.085).applyQuaternion(east.rotation).add(east.origin)
    expect(new Vector3(...c.position).distanceTo(target)).toBeLessThan(0.0036)
    expect(move(Math.PI/2).collisions).toEqual([])
    expect(move(0).collisions).toEqual([])
    const again = move(Math.PI/2)
    expect(again.collisions).toHaveLength(1)
    expect(again.collisions[0].timeS).toBeGreaterThan(again.startS)
  })

  it('finds a transient crossing even when both endpoints are clear', () => {
    const move = probe(0.08,0.085)
    const c = move(Math.PI)
    expect(c.collisions).toHaveLength(1)
    expect(c.collisions[0].timeS).toBeGreaterThan(0)
    expect(move(Math.PI).collisions).toEqual([])
  })

  it('finds a corner grazing a 1 mm probe only as that corner rotates past it', () => {
    const move = probe(0.124,-0.175,0.001)
    expect(move(0).collisions).toEqual([])
    const out = move(Math.PI/2)
    expect(out.collisions).toHaveLength(1)
    expect(out.collisions[0].timeS).toBeGreaterThan(out.startS)
    expect(move(0).collisions).toHaveLength(1)
  })

  it('holds contact across motions when either solid completely encloses the other', () => {
    for (const size of [0.001,0.65]) {
      const move = probe(0.01,-0.01,size)
      const head = 'East low #0 ' + east.station.sensor.model
      const startup = move(0).collisions.filter(c => c.partA === head)
      expect(startup).toHaveLength(1)
      expect(startup[0].timeS).toBe(0)
      expect(move(Math.PI/2).collisions).toEqual([])
      expect(move(0).collisions).toEqual([])
    }
  })
})

const facet = [
  'facet normal 1 0 0', '  outer loop', '   vertex 1 0 0',
  '   vertex 1 1 0', '   vertex 1 0 1', '  endloop', 'endfacet',
].join('\n')
const solid = 'solid A\n' + facet + '\nendsolid A\n'
const ascii = (text: string) => loadSurface(new TextEncoder().encode(text).buffer)

describe('ASCII STL boundaries', () => {
  it('keeps all complete solids, signed exponents, CRLFs and an optional BOM', () => {
    const second = 'solid second part\n' + facet.replace('1 1 0','+2e0 1 0') + '\nendsolid second part'
    const result = ascii('\uFEFF  ' + solid + second.replaceAll('\n','\r\n'))
    expect(result.xyz).toHaveLength(18)
    expect(result.xyz[12]).toBe(2)
  })

  it('rejects a complete first solid followed by a truncated second solid', () => {
    expect(() => ascii(solid + 'solid B\n' + facet)).toThrow(/STL/i)
  })

  it('rejects malformed facet structure and trailing content', () => {
    for (const invalid of [
      solid.replace('vertex 1 1 0', ''), solid.replace('endloop',''),
      solid.replace('endfacet',''), solid.replace('vertex 1 1 0','vertex x 1 0'),
      solid.replace('endsolid A','endsolid B'), solid + 'trailing text',
    ]) expect(() => ascii(invalid)).toThrow(/STL/i)
  })
})

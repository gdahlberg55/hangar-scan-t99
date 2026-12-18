import { expect, test } from 'vitest'
import { Box3, Mesh, Quaternion, Vector3 } from 'three'
import { createVZ600i, createWallMount } from '../assets/products/vz600i'
import bom from '../docs/hardware/bom.json'
import { rig, vz600i } from './rig'

test('each optical frame points inward from a separate surveyed wall station', () => {
  const stations = rig.stations
  expect(stations.length).toBeLessThanOrEqual(20)
  expect(new Set(stations.map(s => s.id)).size).toBe(stations.length)
  for (const s of stations) {
    expect(Number.isInteger(s.id) && s.id >= 0 && s.id <= 255).toBe(true)
    const q = new Quaternion(...s.pose.quaternion)
    expect(q.length()).toBeCloseTo(1)
    const wall = new Vector3(-1, 0, 0).applyQuaternion(q).add(new Vector3(...s.pose.position))
    expect(Math.min(40 - Math.abs(wall.x), 36 - Math.abs(wall.y))).toBeCloseTo(0)
    expect(new Vector3(1, 0, 0).applyQuaternion(q).dot(wall)).toBeLessThan(0)
    expect(s.sensor).toEqual(vz600i)
    expect(s.positionSigmaM).toBeGreaterThan(0)
    expect(s.rotationSigmaRad).toBeGreaterThan(0)
  }
})

test('display envelope agrees with the product and swept collision volume', () => {
  const scanner = createVZ600i()
  const size = new Box3().setFromObject(scanner, true).getSize(new Vector3())
  expect(size.x).toBeCloseTo(vz600i.depthM, 6)
  expect(size.y).toBeCloseTo(vz600i.widthM, 6)
  expect(size.z).toBeCloseTo(vz600i.heightM, 6)
  const head = scanner.getObjectByName('head')
  expect(head).toBeInstanceOf(Mesh)
  let radius = 0
  scanner.traverse(child => {
    if (!(child instanceof Mesh)) return
    const p = child.geometry.getAttribute('position')
    for (let i = 0; i < p.count; i++) radius = Math.max(radius, Math.hypot(p.getX(i), p.getY(i)))
  })
  expect(radius).toBeLessThanOrEqual(0.13)
  const bracket = new Box3().setFromObject(createWallMount(), true)
  expect(bracket.min.x).toBeCloseTo(-1, 6)
  expect(bracket.min.z).toBeCloseTo(-0.65, 6)
  expect(new Box3().setFromObject(scanner, true).min.z).toBeCloseTo(-0.215, 6)
})

test('budget matches the installed array and has a source for every row', () => {
  expect(bom.lines[0].item).toContain(vz600i.model)
  for (const line of bom.lines.slice(0, 5)) expect(line.qty).toBe(rig.stations.length)
  const refs = new Set(bom.sources.map(s => s.id))
  expect(bom.sources.some(s => s.url === vz600i.datasheet)).toBe(true)
  for (const line of bom.lines) {
    expect(line.totalUsd).toBe(line.qty * line.unitUsd)
    expect(line.refs.length).toBeGreaterThan(0)
    expect(line.refs.every(id => refs.has(id))).toBe(true)
    expect(line.notes.length).toBeGreaterThan(0)
  }
  expect(bom.lines.reduce((t, line) => t + line.totalUsd, 0)).toBe(bom.totalUsd)
})

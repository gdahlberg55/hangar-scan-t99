import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { makeSurveyReference } from '../../config/hybrid'
import { commissionSurvey } from './control-survey'
import { gaussian } from './survey'
import { asin, atan2, cos, log, sin } from './survey-math'

// These error bounds test approximation to the mathematical function.
// scripts/check-survey.mjs separately requires exact cross-runtime equality.
function near(actual: number, expected: number) {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(4 * Number.EPSILON * Math.abs(expected))
}

it('preserves signed zero and the direction of the negative-axis cut', () => {
  for (const z of [-0, 0]) {
    expect(sin(z)).toBe(z)
    expect(asin(z)).toBe(z)
    expect(cos(z)).toBe(1)
    for (const x of [0, 1]) expect(atan2(z, x)).toBe(z)
    for (const x of [-0, -1]) expect(atan2(z, x)).toBe(Object.is(z, -0) ? -Math.PI : Math.PI)
    expect(atan2(1, z)).toBe(Math.PI / 2)
    expect(atan2(-1, z)).toBe(-Math.PI / 2)
  }
})

it('resolves tiny components on both sides of a quadrant and near vertical', () => {
  // Independent references evaluated at the binary64 inputs with mpmath
  // at 90 decimal digits, then converted once to binary64.
  for (const [x, s, c] of [
    [1.5707963267948963, 1, 2.83276944882399e-16],
    [1.5707963267948966, 1, 6.123233995736766e-17],
    [1.5707963267948968, 1, -1.6081226496766366e-16],
    [Math.PI, 1.2246467991473532e-16, -1],
    [3 * Math.PI / 2, -1, -1.8369701987210297e-16],
    [2 * Math.PI, -2.4492935982947064e-16, 1],
  ]) {
    near(sin(x), s)
    near(sin(-x), -s)
    near(cos(x), c)
    near(cos(-x), c)
  }
  near(atan2(Math.SQRT2 - 1, 1), 0.39269908169872425)
  near(atan2(1, Math.SQRT2 - 1), 1.1780972450961724)
  near(atan2(-3, -0.9), -1.8622531212727638)
  near(asin(0.9999999999999999), 1.5707963118937354)
  near(asin(-1), -Math.PI / 2)
  near(log(2 ** -62), -42.97512519471661)
  near(log(0.7071067811865475), -0.34657359027997275)
  near(log(0.7071067811865476), -0.3465735902799726)
  near(log(0.9999999999999999), -1.1102230246251565e-16)
  expect(log(1)).toBe(0)
  expect(log(0)).toBe(-Infinity)
  expect(log(-1)).toBeNaN()
  expect(log(1.1)).toBeNaN()
  expect(asin(1 + Number.EPSILON)).toBeNaN()
  expect(cos(7)).toBeNaN()
})

it('covers all bearing octants, normalized elevations and polar radii', () => {
  let worstRelative = 0
  function sample(actual: number, expected: number) {
    if (actual !== expected) worstRelative = Math.max(worstRelative, Math.abs((actual - expected) / expected))
  }
  for (let i = -4096; i <= 4096; i++) {
    const x = i / 4096, a = x * 2 * Math.PI, radius2 = 2 ** (31 * x - 31)
    const s = Math.sin(a), c = Math.cos(a)
    sample(sin(a), s)
    sample(cos(a), c)
    sample(atan2(s, c), Math.atan2(s, c))
    sample(asin(x), Math.asin(x))
    sample(log(radius2), Math.log(radius2))
  }
  expect(worstRelative).toBeLessThanOrEqual(4 * Number.EPSILON)
})

it('takes one log per accepted polar pair and retains the spare, sign and rejection order', () => {
  // Independent xorshift32 stream, then 90-digit polar reference at each
  // binary64 radius. Two rejected pairs occur before the fourth entry.
  const accepted = [
    [0.6730665887567252, 0.013527253721217285, -0.8897409935036344],
    [0.7415914623576004, 0.7315365550471195, -0.2505350736900506],
    [0.04154439009867114, -2.176465009613132, 1.2747492407816972],
    [0.9570222005029982, -0.17646725956520187, 0.238152652436476],
  ]
  const radii: number[] = []
  const portable = gaussian(101, r => { radii.push(r); return log(r) })
  const legacy = gaussian(101), native = gaussian(101, Math.log)
  for (const [i, [r, x, y]] of accepted.entries()) {
    for (const expected of [x, y]) {
      near(portable(), expected)
      expect(radii).toHaveLength(i + 1)
      expect(radii[i]).toBe(r)
      const value = legacy()
      expect(value).toBe(native())
      near(value, expected)
    }
  }
})

it.each([257103, 257104])('isolates held-out checks from all control and datum observations for %i', seed => {
  const map = new Uint8Array(readFileSync('public/maps/Hangar_model.stl')).buffer
  const reference = makeSurveyReference()
  const full = commissionSurvey(map, reference, seed)
  const controlsOnly = commissionSurvey(map, { ...reference, checks: [] }, seed)
  expect(full.checks).toHaveLength(8)
  expect(controlsOnly.checks).toHaveLength(0)
  expect(full.controls).toEqual(controlsOnly.controls)
  const ids = new Set(reference.controls.map(t => t.id))
  for (const [i, site] of full.sites.entries()) {
    expect(site.datum).toEqual(controlsOnly.sites[i].datum)
    expect(site.estimate).toEqual(controlsOnly.sites[i].estimate)
    expect(site.sights.filter(s => ids.has(s.id))).toEqual(controlsOnly.sites[i].sights)
  }
})

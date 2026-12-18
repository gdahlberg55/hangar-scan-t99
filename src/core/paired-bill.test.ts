import { expect, it } from 'vitest'
import { roof4Bill, roof4Rovers2Bill } from '../../config/hybrid'

it('cites the packaged support estimate for each of the four overheads in the paired fleet', () => {
  const paired = roof4Rovers2Bill.suspension
  expect(paired.sources).toEqual(['docs/hardware/paired/bom.md#roof-support'])
  expect(paired.assets).toHaveLength(4)
  expect(paired.unitUsd).toEqual([400, 1050])
  expect(paired.assets).not.toBe(roof4Bill.suspension.assets)
  expect({ ...paired, sources: roof4Bill.suspension.sources }).toEqual(roof4Bill.suspension)
})

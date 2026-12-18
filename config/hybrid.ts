import type { Fiducial, Vec3 } from '../src/shared/contracts'
import { RESERVED_ROVER_IDS, ROOF_IDS, type Pose, type Profile, type Rig, type Stack, type Station, type SurveyReference } from '../src/shared/hybrid'
import { focusS70 } from './focus-s70'
import { rangerBill, rangerDock, rangerOptic } from './ranger'

// The overlap installation samples the empty and occupied room at the
// same pitch. Earlier serial and roof-only studies retain their 1/32 grid.
export const overlapDiscovery=Object.freeze({
  divisor:16 as const,
  revision:'P4 / roof4-rovers2 / discovery 1/16',
})

/** Nominal installation only. Use makePlannerRig with measured controls for acquisition.
 * The horizontal zero bearing faces the hangar centre.
 */
export function makeRig(stack: Stack, profile: Profile): Rig {
  if (stack !== 'C' && stack !== 'roof4' && stack !== 'roof4-rovers2') throw new Error('Unreleased stack: ' + stack)
  const bill = stack === 'C' ? cBill : stack === 'roof4' ? roof4Bill : roof4Rovers2Bill
  function station(id: number, name: string, position: Vec3, inverted = false): Station {
    const asset = assetKey('scanner', id)
    if (bill.scanner.assets.filter(key => key === asset).length !== 1)
      throw new Error('Missing or duplicate scanner asset: ' + id)
    const halfYaw = Math.atan2(-position[1], -position[0]) / 2
    const s = Math.sin(halfYaw), c = Math.cos(halfYaw)
    // Yaw about world Z, then roll the roof heads 180° about local X.
    const pose: Pose = { position, quaternion: inverted ? [c, s, 0, 0] : [0, 0, s, c] }
    return {
      id, name, pose, asset, sensor: focusS70(profile),
      // Provisional commissioning uncertainties per axis, to validate against measured control.
      positionSigmaM: 0.0015, rotationSigmaRad: 0.002 * Math.PI / 180,
    }
  }
  const [sw, nw, se, ne] = ROOF_IDS
  const stations = [
    station(sw, 'Southwest roof', [-16, -10, 27], true),
    station(nw, 'Northwest roof', [-16, 10, 27], true),
    station(se, 'Southeast roof', [16, -10, 27], true),
    station(ne, 'Northeast roof', [16, 10, 27], true),
  ]
  if (stack === 'C') {
    stations.push(
      station(4, 'West end', [-39.6, 0, 1.2]),
      station(5, 'East end', [39.6, 0, 1.2]),
      station(6, 'South side', [0, -35.6, 1.2]),
      station(7, 'North side', [0, 35.6, 1.2]),
    )
  }
  if (stack === 'roof4-rovers2') for (const id of RESERVED_ROVER_IDS) {
    const pose = rangerOptic(rangerDock(id))
    stations.push({ ...station(id, 'Ranger ' + id, pose.position), pose })
  }
  return { stations, fiducials: controlSites() }
}

// Ten staggered control sites per wall. Nominal seats project 0.20 m from
// the 80 × 72 m empty hangar walls, away from the 6 m and 12 m catwalks.
function controlSites(): Fiducial[] {
  const positions: Vec3[] = []
  for (const side of [-1, 1]) {
    for (const [along, height] of [
      [-28, 3], [-22, 15], [-16, 9], [-10, 2], [-5, 14],
      [4, 8], [11, 4], [17, 15], [23, 2], [31, 10],
    ]) {
      positions.push([side * 39.8, along + side, height])
      positions.push([along - side, side * 35.8, height + 0.5])
    }
  }
  return positions.map((position, i) => ({ id: assetKey('target', i), position, diameterM: 0.1 }))
}

/** Private reference for the simulator and independent evaluation. Never pass to the planner. */
export function makeSurveyReference(): SurveyReference {
  const controls = controlSites()
  const positions: Vec3[] = [
    [-39.8, -13, 3.5], [-39.8, 19, 9], [39.8, -18, 14], [39.8, 15, 2.5],
    [-14, -35.8, 3], [21, -35.8, 10], [-22, 35.8, 8], [16, 35.8, 4],
  ]
  const checks = positions.map((position, i) => ({
    id: assetKey('target', controls.length + i), position, diameterM: 0.1,
  }))
  return { controls, checks }
}

/** Construct the planner packet after commissioning. Only read the 40 known control IDs.
 * Rebuild nominal station specs and copy exactly three measured coordinates per control.
 */
export function makePlannerRig(stack: Stack, profile: Profile,
  measured: readonly { id: string; position: ArrayLike<number> }[]): Rig {
  const rig = makeRig(stack, profile)
  for (const control of rig.fiducials) {
    const matches = measured.filter(point => point.id === control.id)
    if (matches.length !== 1) throw new Error('Missing or duplicate control: ' + control.id)
    const p = matches[0].position
    const xyz: Vec3 = [p[0], p[1], p[2]]
    if (p.length !== 3 || !xyz.every(Number.isFinite)) throw new Error('Invalid control: ' + control.id)
    control.position = xyz
  }
  return rig
}

function assetKey(prefix: string, id: number) { return prefix + '-' + id }

/** Research pricing scenarios in USD. Asset keys identify individual inventory units.
 * The S70 and TS60 are used. Only five S70s were shown at the low price, and the low
 * TS60 offer has ended. The control station and computer rows are sample BOM allowances.
 * Excludes unquoted structural work, restraints, utilities, safety integration, licences,
 * calibration and commissioning. No installed cost, attachment or supply guarantee.
 */
function item(prefix: string, model: string, qty: number, unitUsd: [number, number], sources: string[]) {
  return {
    model, unitUsd, sources,
    assets: Array.from({ length: qty }, (_, index) => assetKey(prefix, index)),
    device: prefix === 'scanner' || prefix === 'survey',
    specFile: prefix === 'scanner' ? 'config/focus-s70.ts' : 'config/hybrid.ts',
  }
}

// Use fresh rows and inventory for each layout. Forty control spheres and
// eight withheld checks share one survey instrument, tripod and prism.
const acquisition = (heads: number) => ({
  scanner: item('scanner', 'FARO Focus S70', heads, [16170, 19496.03], [
    'https://topotrade.com/en/equipment/faro-laser-scanner-s70-907631919512',
    'https://www.ebay.com/itm/267631694968',
  ]),
  survey: item('survey', 'Leica Nova TS60 I', 1, [30946, 37500], [
    'https://topotrade.com/en/equipment/leica-ts60-0-5-imaging-total-station-with-accessories-fdd5ec8a98e4',
    'https://oventosystems.com/total-stations/leica-geosystems-ts60/',
  ]),
  tripod: item('tripod', 'Leica GST120-9 tripod', 1, [525, 540], [
    'https://shop.leica-geosystems.com/survey/accessory/geosystems/leica-gst120-9-wooden-tripod/buy',
    'https://shop.leica-geosystems.com/reality-capture/accessory/rtc/gst120-9-wooden-tripod/buy',
  ]),
  prism: item('prism', 'Leica GPH1P reference prism', 1, [1900, 1960], [
    'https://www.allenprecision.com/shop/1-106737-555631-gph1p-single-prism-assembly-1350',
    'https://shop.leica-geosystems.com/survey/accessory/geosystems/leica-gph1p-single-prism-precision-reflector/buy',
  ]),
  target: item('target', 'Omni 4130 100 mm sphere', 48, [208.75, 208.75], [
    'https://surveypro.us.com/products/100mm-scanner-sphere-with-prism-1',
  ]),
  seat: item('seat', 'SECO 5114-050 mounts', 48, [78.07, 97.58], [
    'https://aaisurvey.com/collections/accessories-1/products/seco-single-mag-mount-with-5-8-x-11-tip',
  ]),
  adapter: item('adapter', 'Lidaholics Focus S overhead adapter', heads, [453.6, 453.6], [
    'https://www.lidaholics.com/product/overhead-3d-safety-adapter-for-faro-focus-s-focus-m-focus-premium-focus-core-5-8-inch-female-thread',
  ]),
})

const ceilingPlate = () => item('ceilingPlate', 'Chief CMA395W angled adapter', ROOF_IDS.length, [59.95, 66.4], [
  'https://www.bhphotovideo.com/c/product/462529-REG/Chief_CMA395W_CMA_395_Angled_Ceiling_Plate.html',
  'https://www.bhphotovideo.com/c/product/462529-REG/Chief_CMA395W_CMA_395_Angled_Ceiling_Plate.html/overview',
])

const utilities = (heads: number) => ({
  supply: item('supply', 'FARO Focus QuickCharge supply', heads, [125, 125], [
    'https://shop.everscan.com/catalog/accessories/batteries-chargers/faro-focus-s-focus-m-focus-premium-focus-core-and-scanlocalizer-quickcharge-power-supply/',
  ]),
  relay: item('relay', 'IDEM SCR21-280001-P', 1, [177, 177], [
    'https://www.automationdirect.com/adc/shopping/catalog/safety/safety_relay_modules/2-channel_e-stop_-z-_safety_gate_relays/scr21-280001-p',
  ]),
  stop: item('stop', 'Schneider Harmony XB4 station', 1, [80, 250], [
    'https://gmr-hack-26.vercel.app/files/sample-bom.pdf#page=4',
  ]),
  host: item('host', 'Neousys Nuvo-9160GC', 1, [1750, 3500], [
    'https://gmr-hack-26.vercel.app/files/sample-bom.pdf#page=3',
  ]),
  gpu: item('gpu', 'PNY RTX 2000 Ada 16 GB', 1, [625, 1008], [
    'https://gmr-hack-26.vercel.app/files/sample-bom.pdf#page=3',
  ]),
  memoryAndNetwork: item('memoryAndNetwork', '64 GB RAM + 2 TB + dual 10 GbE', 1, [600, 1300], [
    'https://gmr-hack-26.vercel.app/files/sample-bom.pdf#page=3',
  ]),
  accessPoint: item('accessPoint', 'UniFi U7 Pro', 2, [189, 189], [
    'https://store.ui.com/us/en/products/u7-pro?variant=u7-pro-us',
  ]),
  switch: item('switch', 'UniFi Lite 8 PoE', 1, [109, 109], [
    'https://store.ui.com/us/en/category/switching-utility/products/usw-lite-8-poe',
  ]),
})

// Preserve the original C research scenarios and four wall brackets.
export const cBill = {
  ...acquisition(8),
  bracket: item('bracket', 'SECO 4852-18 bracket', 4, [608.16, 735.32], [
    'https://www.superiorinstrument.com/heavy-duty-column-clamp-with-sliding-pole-p/4852-18.htm',
    'https://surveysupplyinc.com/Seco-Heavy-Duty-Column-Clamp-w-Sliding-Clamp-4852-18/',
  ]),
  ceilingPlate: ceilingPlate(),
  extension: item('extension', 'Chief CMS0608 extension', 4, [183.2, 183.2], [
    'https://www.bhphotovideo.com/c/accessories/Extension-Columns-for-the-Chief-CMA/256139-REG-86206',
  ]),
  ...utilities(8),
}

// C1M replaces the catalog extension with a shorter suspended member,
// transition and restraint. This is an allowance, not a validated assembly.
export const roof4Bill = {
  ...acquisition(ROOF_IDS.length),
  ceilingPlate: ceilingPlate(),
  suspension: item('suspension', 'Provisional reduced suspended member, transition and cable restraint',
    ROOF_IDS.length, [400, 1050], ['Hybrid - 01/C1M-costs.json#/estimates/1']),
  ...utilities(ROOF_IDS.length),
}

// The two ground mounts, onboard equipment and incremental safety items
// are priced in rangerBill. Overhead adapters and supports stay at four.
export const roof4Rovers2Bill = {
  ...structuredClone(roof4Bill),
  ...rangerBill,
  suspension: {
    ...structuredClone(roof4Bill.suspension),
    sources: ['docs/hardware/paired/bom.md#roof-support'],
  },
  scanner: { ...acquisition(6).scanner, assets: [...ROOF_IDS,...RESERVED_ROVER_IDS].map(id=>assetKey('scanner',id)) },
  supply: utilities(6).supply,
}

export const surveyInstrument = {
  asset: assetKey('survey', 0),
  datasheet: 'https://leica-geosystems.com/-/media/files/leicageosystems/products/datasheets/leica_nova_ts60_ds.pdf?hash=B81667060FA78A2309F64647E8E7D612&rev=b3896fb797cf44c38c7e67e89c526495&sc_lang=pt-br#page=2',
  angleSigmaRad: 0.5 * Math.PI / 648_000,
  // GPH1P only. Verify offsets and concentricity separately on the Omni spheres.
  prismSigmaM: 0.0006, prismPpm: 1, typicalPrismShotS: 2.4,
} as const

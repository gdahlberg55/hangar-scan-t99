import type { ScanRequest, SensorSpec } from '../src/shared/contracts'
import type { Profile } from '../src/shared/hybrid'

const faro = 'https://knowledge.faro.com/Hardware/Focus/Focus/'
export const focusEvidence = {
  datasheet: faro + 'Technical_Specification_Sheet_for_the_Focus_Laser_Scanner',
  // Focus S manual 2018 pp. 52, 79, 90–99, 116–118, 144–149. August 2021 pp. 46–47.
  earlier: 'https://echosurveying.com/docs/Faro_Focus_M70_S70_S150_S350_User_Manual.pdf#page=52',
  newer: 'https://www.scribd.com/document/761894833/08M85E00-FARO-FOCUS-Laser-Scanner-August-2021',
  inversion: faro + 'Inverted_-Upside-Down-_Mounting_Guidelines_for_the_Focus_Laser_Scanner',
  automation: faro + 'Automation_Interface_Manual_for_the_Focus_Laser_Scanner',
  activation: faro + 'FARO_Focus_API-LSWebAPI',
  readout: 'https://knowledge.faro.com/Software/FARO_SCENE/SCENE/FARO_SCENE_Standalone_API',
} as const

export const focusIntegration = {
  activation: 'Start on Power for external supply. WLAN HTML5 or SCENE remote scan start.',
  readout: 'Enable SD file access again after reboot or upload to SCENE. SCENE API reads Focus S raw data.',
  unverified: [
    'LS Web API control and SCENE API access require approved partner contracts. Verify firmware and optional automation on every head.',
    'Unattended startup, calibration, thermal readiness, interference, settling, transfer throughput and recharge time.',
    'Full product geometry and rights, optical datum, retention, service clearances and cable routing.',
    'FARO specifies a custom locked plate for inversion, no quick release and 180 mm fan clearance. Commercial adapter compliance remains open.',
  ],
  power: { externalV: 19, idleW: 15, scanningW: 25, chargingW: 80, batteryV: 14.4, nominalHours: 4.5 },
  // Aggregate 3D checks only. Never add them to the per-axis noise.
  pointAccuracyM: { at10m: 0.002, at25m: 0.0035 },
} as const

/** Stationary 1× quality. Net laser seconds by resolution divisor, excluding all other work. */
const netScanS = {
  newer: { 1: 878, 2: 229, 4: 75 },
  earlier: { 1: 919, 2: 275, 4: 114 },
}

export function focusS70(profile: Profile) {
  if (profile !== 'newer' && profile !== 'earlier') throw new Error('Unknown Focus S70 profile')
  return {
    model: 'FARO Focus S70',
    datasheet: focusEvidence.datasheet,
    profile,
    netScanS: { ...netScanS[profile] },
    minRangeM: 0.6,
    maxRangeM: 70, // 10% or 90% reflectance, normal incidence
    maxRangeAt2PercentM: 50,
    azMinRad: -Math.PI, azMaxRad: Math.PI,
    // The 300° mirror sweep covers two 150° sectors. Inversion is in the station pose.
    elMinRad: -Math.PI / 3, elMaxRad: Math.PI / 2,
    minStepRad: 2 * Math.PI / 40_960,
    pointsPerSecond: 976_000, // maximum mode in the 2018 manual, not a time model
    maxVerticalHz: 97,
    beamDiameterM: 0.00212, beamDivergenceRad: 0.0003, // 1/e
    angleSigmaRad: 19 * Math.PI / 648_000, // per axis after warm-up
    systematicRangeM: 0.001, // around 10 m and 25 m
    rangeSigmaM: 0.0015, // assumed 1× scatter. Published plane noise applies only at 122 kpts/s.
    setupS: 10, // study allowance for a ready fixed head, separate from cold start and transfer
  } satisfies SensorSpec & Record<string, unknown>
}

export type DiscoveryDivisor = 16 | 32
export type Divisor = 1 | 2 | 4 | DiscoveryDivisor

// Manual 2018 pp. 52–53 and August 2021 pp. 46–47. Both discovery modes use 4× quality.
export const discoveryScanS = {
  16: { newer: 40, earlier: 87 },
  32: { newer: 28, earlier: 67 },
} satisfies Record<DiscoveryDivisor, Record<Profile, number>>
export const coarseScanS = discoveryScanS[32]

export function isDiscoveryDivisor(n: number): n is DiscoveryDivisor {
  return n === 16 || n === 32
}

export interface RasterCrop { col: number; row: number; cols: number; rows: number }

/** Public S70 pitch and grid for both the planner and simulator. One column
 * pair per mirror turn, sampled at cell centres either side of local zenith.
 * The manuals specify pitch and field, not the precise edge phase or overlap.
 * Omit the crop for a complete scan. Split wraparound requests at ±π. */
export function focusRaster(sensorId: number, divisor: Divisor, crop?: RasterCrop): ScanRequest {
  if (!isDiscoveryDivisor(divisor) && ![1, 2, 4].includes(divisor)) throw new Error('Unsupported Focus resolution')
  const width = 40960 / divisor, height = Math.round(width * 150 / 360)
  const step = 2 * Math.PI / width
  const { col, row, cols, rows } = crop ?? { col: 0, row: 0, cols: width, rows: height }
  if (![col, row, cols, rows].every(Number.isInteger) || col < 0 || row < 0 ||
      cols < 1 || rows < 1 || col + cols > width || row + rows > height)
    throw new Error('Focus window outside scanner field or grid')
  return {
    sensorId, stage: isDiscoveryDivisor(divisor) ? 'discovery' : 'precision', cols, rows,
    azStartRad: -Math.PI + col * step, elStartRad: Math.PI/2 - (height - row - 0.5) * step,
    azStepRad: step, elStepRad: step,
  }
}

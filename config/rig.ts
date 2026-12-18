import type { Rig, SensorSpec, Station, Vec3 } from '../src/shared/contracts'

const deg = Math.PI / 180

/** RIEGL VZ-600i, technical data pp. 7–8. SI units unless noted. */
export const vz600i = {
  model: 'RIEGL VZ-600i',
  datasheet: 'https://www.riegl.com/fileadmin/media/Products/01_Terrestrial_Scanning/RIEGL_VZ-600i/RIEGL_VZ-600i_Datasheet_2026-11-03.pdf',
  product: 'https://www.riegl.com/en-usa/products/detail/riegl-vz-600i',
  control: 'https://github.com/riegllms/ros-riegl-vz',
  mode: '2200 kHz peak, first return, matte target reflectance assumed >= 20%',
  minRangeM: 0.5,
  maxRangeM: 100,
  azMinRad: -Math.PI,
  azMaxRad: Math.PI,
  elMinRad: -40 * deg,
  elMaxRad: 65 * deg,
  // Shared lower bound permits equal pitch in both axes.
  minStepRad: 0.0015 * deg,
  azMinStepRad: 0.0015 * deg,
  azMaxStepRad: 0.86 * deg,
  elMinStepRad: 0.0007 * deg,
  elMaxStepRad: 0.54 * deg,
  peakPulseHz: 2_200_000,
  minLinesPerSecond: 4,
  maxLinesPerSecond: 420,
  maxYawRadPerS: 2 * Math.PI,
  beamDivergenceRadAt1e2: 0.00035,
  angleSigmaRad: 0.0028 * deg,
  precisionAt25mM: 0.0015,
  precisionAt100mM: 0.002,
  rangeAccuracyThrough50mM: 0.003,
  rangeAccuracyBeyond50mM: 0.005,
  widthM: 0.173,
  heightM: 0.305,
  depthM: 0.184,
  massUpperBoundWithoutBatteriesKg: 6,
  supply: { minVdc: 11, maxVdc: 34, typicalW: 72, peakW: 85, batteriesInstalled: 0 },
  // Engineering assumptions for the common engine interface.
  rangeSigmaM: 0.003, // aggregate near-range accuracy, not just repeatability
  pointsPerSecond: 1_000_000, // derated from ~30 million in <30 s on Panorama_6mm
  setupS: 2, // warm command and settle allowance
} satisfies SensorSpec & Record<string, unknown>

// Map-only placement. One metre from each wall to the optical axis.
// Stations look perpendicular to the wall at azimuth zero. +Z remains vertical.
function station(id: number, name: string, position: Vec3, yawDeg: number): Station {
  const half = yawDeg * deg / 2
  return {
    id,
    name,
    pose: { position, quaternion: [0, 0, Math.sin(half), Math.cos(half)] },
    sensor: vz600i,
    // Residuals after independent site survey. Estimates to verify at commissioning.
    positionSigmaM: 0.0015,
    rotationSigmaRad: 0.002 * deg,
    asset: 'assets/products/vz600i.ts',
  }
}

export const rig: Rig = {
  stations: [
    station(0, 'East low', [39, 10, 0.85], 180),
    station(1, 'West low', [-39, -10, 0.85], 0),
    station(2, 'South low', [10, -35, 0.85], 90),
    station(3, 'North low', [-10, 35, 0.85], -90),
    station(4, 'East high', [39, -10, 18.5], 180),
    station(5, 'West high', [-39, 10, 18.5], 0),
    station(6, 'South high', [-10, -35, 18.5], 90),
    station(7, 'North high', [10, 35, 18.5], -90),
  ],
  // Independent pre-survey before operation, temporary control removed.
  fiducials: [],
}

import { Quaternion, Vector3 } from 'three'
import rig from '../../config/mobile-rig.json'
import type { Cloud, Registration } from '../shared/contracts'
import { MOBILE_SENSOR, type CaptureCommand, type MobileCommand, type MobileObservation } from '../shared/mobile'
import { GroundEvidence } from './mobile-evidence'
import { MobileMeasurements, RegistrationRejected } from './mobile-returns'
import { GroundRoute, calibrationCommands } from './mobile-route'

export { calibrationCommands }
export interface GroundUpdate {
  registration: Registration | null
  acceptedReturnIndices: Uint32Array
  firstPlyIndex: number | null
}

/** All poses are measured estimates or nominal kinematics implied by completed
 * commands. The caller halts the session on failed execution. The seed is
 * deliberately unused, so identical histories give identical commands. */
export function createGroundPlanner({mapStl}: {mapStl: ArrayBuffer, seed: number}) {
  const measurements = new MobileMeasurements(mapStl, undefined, plausible)
  const evidence = new GroundEvidence(mapStl)
  const route = new GroundRoute(evidence)
  const quality: ReturnType<MobileMeasurements['calibrate']>['quality'][] = []
  const calibrated = new Set<number>()
  let started = false, disposed = false
  let pending: CaptureCommand | null = null
  let result: Cloud | undefined

  function plausible(s: MobileObservation, pose = s.estimatedPose) {
    const limits = s.sensorId === MOBILE_SENSOR.mid360 ? rig.assumptions.ground : rig.assumptions.wrist
    const expected = route.expected(s.sensorId)
    const pos = new Vector3(...pose.position).distanceTo(new Vector3(...expected.position))
    const angle = new Quaternion(...pose.quaternion).angleTo(new Quaternion(...expected.quaternion))
    return s.positionSigmaM >= 0 && s.positionSigmaM <= limits.positionSigmaM &&
      s.rotationSigmaRad >= 0 && s.rotationSigmaRad <= limits.rotationSigmaRad &&
      pos <= 5*s.positionSigmaM + 1e-6 && angle <= 5*s.rotationSigmaRad + 1e-6
  }

  return {
    calibrate(s: MobileObservation): GroundUpdate {
      if (started || disposed || result) throw new Error('Calibration phase closed.')
      if (!calibrationCommands().some(c => c.sensorId === s.sensorId) || !plausible(s))
        throw new Error('Invalid ground calibration pose or sensor.')
      const update = measurements.calibrate(s)
      quality.push({...update.quality})
      if (update.quality.distributedCalibration) calibrated.add(s.sensorId)
      return update
    },
    next(): MobileCommand | null {
      if (pending) throw new Error('Waiting for the requested observation.')
      if (result || disposed) return null
      started = true
      if (calibrationCommands().some(c => !calibrated.has(c.sensorId)))
        return route.stop('Insufficient independent ground calibration')
      const command = route.next()
      if (command?.kind === 'capture') pending = command
      return structuredClone(command)
    },
    observe(s: MobileObservation): GroundUpdate {
      if (!pending || pending.sensorId !== s.sensorId || disposed)
        throw new Error('Observation does not match pending ground capture.')
      pending = null
      if (!plausible(s)) {
        route.stop('Unresolved sensor pose or uncertainty')
        return { registration:null, acceptedReturnIndices:new Uint32Array(), firstPlyIndex:null }
      }
      try {
        const update = measurements.observe(s, {
          ray:(origin,p,r,floorError) => evidence.read(origin,p,r,floorError),
          block:(p,r) => evidence.block(p,r),
          foreground:(p,r) => route.record(p,r,s.sensorId),
        })
        quality.push({...update.quality})
        return update
      } catch (error) {
        if (!(error instanceof RegistrationRejected)) throw error
        route.stop(error.message)
        return {registration:null, acceptedReturnIndices:new Uint32Array(), firstPlyIndex:null}
      }
    },
    get diagnostics() {
      return {...route.diagnostics(), quality:structuredClone(quality),
        opticalCompatibility:'Assumed exclusive windows in simulation only'}
    },
    finish() {
      if (pending || disposed) throw new Error('Ground measurements not available for closure.')
      return result ??= measurements.finish()
    },
    dispose() { disposed = true; evidence.dispose(); measurements.dispose() },
  }
}

import type { Pose } from '../src/shared/contracts'
import { sin, cos } from '../src/shared/survey-math'
import type { BasePose, RangerSpec, RoverId } from '../src/shared/rover'

/** Published geometry and operating limits. Wheel dimensions are the OEM
 * simulation model. Body weight, charger and payload differ by revision. */
export const rangerSources = {
  platform:'https://global.agilex.ai/products/ranger-mini-3-omnidirectional-field-robotics',
  model:'https://github.com/agilexrobotics/ugv_gazebo_sim/blob/49e93b4b936f33880f92102d9a1f0d8a8552efd5/ranger_mini/ranger_mini_v3/urdf/ranger_mini.xacro',
  battery:'https://www.agilex.ai/page/6908c1285e78cfa260412be9?mi=0&rn=RANGER+MINI+3.0',
  mid:'https://www.livoxtech.com/mid-360/specs',
  safety:'https://cdn.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf',
  auxiliary:'https://us.ecoflow.com/collections/river-2-series/products/river-2-pro-portable-power-station',
  computer:'https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform',
}

/** Provisional low-speed crab trial. No chassis spin, Ackermann motion or
 * driving scans. Enclosing mast/steering/sensor bounds include margin.
 * 720 × 500 × 345 mm chassis with 105 mm clearance, 2 m/s advertised.
 * 239.5 mm riser including lock plus the Focus 135.5 mm optical reference.
 * Up to 100 kg assumed carried (current page 120, older manual 100).
 * B9 closed-installation study. Partial mass sensitivity ~30.76 kg,
 * including packaging and stock allowances. Installed load is unverified.
 * Braking, controls latency, levelling, load distribution and settling are
 * trial assumptions. Safety field design and stop chain require validation.
 */
export const rangerSpec = {
  radiusM:.68, lengthM:1.06, widthM:.82, heightM:.78, opticalHeightM:.72,
  wheelbaseM:.494, trackM:.386, wheelRadiusM:.1, wheelWidthM:.08,
  speedMps:.6, accelerationMps2:.5, brakingMps2:.5, steeringRadPerS:1,
  latencyS:.2, settleS:4, clearanceM:.15, maxLegM:5,
  // Independent navigation head. 200k first returns/s, two nominal frames.
  midOriginM:[.42,0,.48], midPitchRad:24*Math.PI/180, midRangeM:40, senseS:.2,
  // Provisional receiver separation for this digital comparison only.
  // Unverified for direct beams. Independent of the reflected target cutoff.
  midGuardM:40, dockToleranceM:.08,
  // SICK Core I/O 1075843. No measured-data output. Field state only.
  sickOriginM:[.435,.32,.15], sickRangeM:5.5, fieldSupplementM:.065,
  sickFovRad:275*Math.PI/180, sickStepRad:.39*Math.PI/180, responseS:.07,
  // 48 V × 24 Ah. Full-load three hours implies 384 W average.
  // Use three hours for a conservative 10 A recharge including taper.
  // RIVER 2 Pro. Full at occupancy and already powered. Sustained warm
  // planning draws include conversion losses. Neither AC cold start nor
  // field charging, thermal limits or installed load has been qualified.
  batteryWh:1152, reserveWh:230.4, auxBatteryWh:768, auxReserveWh:153.6,
  chargeS:10800, auxChargeS:5400, driveW:384, idleW:65, auxW:440, scanExtraW:15,
} satisfies RangerSpec & Record<string,unknown>

export const rangerInstallation='B9-closed-345'

export function rangerDock(id:RoverId):BasePose {
  if (id!==6 && id!==7) throw new Error('Unknown Ranger')
  const sign=id===6 ? -1 : 1
  // Fixed surveyed homes for the fitted rear power shelf. Keep the return
  // aisle open while moving each chassis out of the roof sampling shadow.
  return {xM:sign*11.6,yM:sign*30,yawRad:-sign*Math.PI/2}
}

export function rangerOptic({xM,yM,yawRad}:BasePose):Pose {
  return {position:[xM,yM,rangerSpec.opticalHeightM],quaternion:[0,0,sin((yawRad%(2*Math.PI))/2),cos((yawRad%(2*Math.PI))/2)]}
}

// Increment over the four-head bill, excluding the two S70s and supplies
// added to its existing rows. The original relay and stop count toward the
// combined totals of two and four. Mounting, power conversion and safety
// integration remain unquoted. Asking prices include unavailable listings.
const sample='https://gmr-hack-26.vercel.app/files/sample-bom.pdf#page='
function row(key:string,model:string,qty:number,unitUsd:[number,number],sources:string[],device=false) {
  return {model,unitUsd,sources,device,specFile:'config/ranger.ts',
    assets:Array.from({length:qty},(_,i)=>'ranger-'+key+'-'+i)}
}
export const rangerBill={
  ranger:row('base','AgileX Ranger Mini 3.0',2,[13695.95,17500],[
    'https://www.trossenrobotics.com/ranger-mini-3-0','https://www.robotsusa.com/Agilex-RANGER-MINI-3.htm'],true),
  mid:row('mid','Livox MID-360',2,[900,980],[
    'https://mylidarstore.com/products/livox-mid-360-3d-lidar','https://www.ebay.com/itm/317769708515'],true),
  sick:row('sick','SICK microScan3 Core I/O 1075843',4,[3080.17,8553.01],[
    'https://us.wiautomation.com/sick/general-automation/sensors/1075843',
    'https://www.digikey.com/en/products/detail/sick-inc/1075843/22680515'],true),
  mobileAdapter:row('adapter','Lidaholics Focus S overhead adapter',2,[453.6,453.6],[
    'https://www.lidaholics.com/product/overhead-3d-safety-adapter-for-faro-focus-s-focus-m-focus-premium-focus-core-5-8-inch-female-thread']),
  auxiliary:row('aux','EcoFlow RIVER 2 Pro',2,[369,529],[rangerSources.auxiliary]),
  mobileRelay:row('relay','IDEM SCR21-280001-P',1,[177,177],[
    'https://www.automationdirect.com/adc/shopping/catalog/safety/safety_relay_modules/2-channel_e-stop_-z-_safety_gate_relays/scr21-280001-p']),
  mobileStop:row('stop','Schneider Harmony XB4 station',3,[80,250],[sample+'4']),
  wirelessStop:row('wireless','FORT wireless E-stop',2,[350,3000],[sample+'3']),
  mobileHost:row('host','Neousys Nuvo-9160GC',2,[1750,3500],[sample+'3']),
  mobileGpu:row('gpu','PNY RTX 2000 Ada 16 GB',2,[625,1008],[sample+'3']),
  mobileMemory:row('ram','64 GB RAM + 2 TB + dual 10 GbE',2,[600,1300],[sample+'3']),
  bridge:row('bridge','Moxa AWK-1137C-US',2,[663,800],[sample+'3']),
}

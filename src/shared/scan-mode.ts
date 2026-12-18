import { engineStack, type EngineStack } from './hybrid'

export type ScanMode='serial'|'overlap'

// One explicit option for the exact paired run. A missing mode retains
// the existing serial contract, including older worker messages.
export function scanMode(stack:EngineStack,values:readonly string[]=[]):ScanMode {
  engineStack(stack)
  if (values.length===0) return 'serial'
  if (values.length===1 && values[0]==='serial') return 'serial'
  if (values.length===1 && values[0]==='overlap' && stack==='roof4-rovers2') return 'overlap'
  throw Error('Invalid scan mode. Overlap requires one roof4-rovers2 stack.')
}

export function scanLimits(stack:EngineStack,mode:ScanMode) {
  return scanMode(stack,[mode])==='overlap' ? {optics:4 as const,overlap:true} : {}
}

type Report={experiment:string;width:number;transferPolicy:string;sharedMbps:number;repeatS:number;firstUseS:number}
export function checkRunMode(log:{stack:string;flight3?:unknown;flight4?:Report},stack:EngineStack,mode:ScanMode) {
  const f=log.flight4
  if (log.stack!==stack || log.flight3!==undefined || (mode==='serial' ? f!==undefined :
      stack!=='roof4-rovers2' || !f || f.experiment!=='overlap' || f.width!==4 ||
      f.transferPolicy!=='ready-ground-first' || f.sharedMbps!==100))
    throw Error('Unexpected scan stack, optical width or transfer policy.')
}

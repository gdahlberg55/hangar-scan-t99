import { scanMode, type ScanMode } from '../shared/scan-mode'
import { engineStack, type Profile } from '../shared/hybrid'

const demo='?stack=roof4-rovers2&mode=overlap&speed=2'
const linkTags=new Set(['utm_source','utm_medium','utm_campaign','utm_term','utm_content','utm_id',
  'gclid','fbclid','msclkid'])

// Sharing a bare link may add tags. Never strip explicit routing or speed choices.
function demoQuery(search:string) {
  const query=new URLSearchParams(search)
  for (const key of query.keys()) if (!linkTags.has(key)) return query
  return new URLSearchParams(demo)
}

/** Select exactly once on navigation, before an upload or empty control. */
export function browserPlan(search:string) {
  const query=demoQuery(search)
  const values=query.getAll('stack')
  if (values.length>1 || (values.length && query.get('legacy')==='1')) throw new Error('Select only one scanner stack.')
  if (query.has('optics') || query.has('overlap') || query.has('width') ||
      (query.has('mode') && query.getAll('legacy').includes('1'))) throw Error('Invalid scan mode.')
  const stack=engineStack(values[0]??'C')
  return {stack,mode:scanMode(stack,query.getAll('mode'))}
}

export function browserStack(search:string) {
  return browserPlan(search).stack
}

export function demoPlayback(mode:ScanMode,search:string) {
  const speed=demoQuery(search).getAll('speed')
  return mode==='overlap' && speed.length===1 && speed[0]==='2'
}

export function reproductionCommand(run:ReturnType<typeof browserPlan> & {profile:Profile,seed:number},occupied:boolean) {
  const {stack,mode,profile,seed}=run
  const input=occupied?'--input ../inputs/object.stl':'--empty'
  return `npm run scan -- --hybrid --stack ${stack} --mode ${mode} --profile ${profile} --seed ${seed} `+
    `${input} --output ../cli-${seed}/scan.ply`
}

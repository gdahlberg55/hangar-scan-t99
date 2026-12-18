import { parseArgs } from 'node:util'

export const usage = [
  'Usage: npm run scan -- --input object.stl --output scan.ply [--map Hangar_model.stl] [--log run.json]',
  'The default map is public/maps/Hangar_model.stl. The default log is <output>.json.',
  'Plain input/output uses --hybrid --stack roof4-rovers2 --mode overlap --profile newer --seed 257103.',
  'Add --legacy for the original RIEGL engine. It cannot be combined with hybrid options.',
  'For other configurations use --hybrid [--stack C|roof4|roof4-rovers2] [--mode serial|overlap] [--profile newer|earlier] [--seed 257103] [--archive readings.hsc].',
  'Explicit --hybrid defaults to Stack C, serial, newer and seed 257103. Overlap requires --stack roof4-rovers2.',
  'For the empty-room control use --hybrid and replace --input object.stl with --empty.',
  'Hybrid runs also save <output>.hsc by default. Preserve stdout separately as the independent receipt.',
  'Reopen with --hybrid --verify <archiveSha256> --output scan.ply [--log run.json] [--archive readings.hsc].',
  'Use an existing destination folder and new filenames. Existing files are preserved.',
].join('\n')

function parse(args:string[]) {
  try {
    return parseArgs({
      args,
      options: {
        input: { type: 'string' }, output: { type: 'string' }, legacy: { type: 'boolean' },
        hybrid: { type:'boolean' }, stack:{ type:'string', multiple:true }, mode:{type:'string',multiple:true}, empty:{ type:'boolean' }, profile:{ type:'string' }, seed:{ type:'string' },
        archive:{ type:'string' }, verify:{ type:'string' },
        map: { type: 'string' }, log: { type: 'string' }, help: { type: 'boolean', short: 'h' },
      },
    }).values
  } catch {
    throw new Error(usage)
  }
}

export function options(args:string[]) {
  const values=parse(args)
  if (values.help) return values
  if (values.hybrid && values.legacy) throw new Error(usage)
  if (values.hybrid) return values
  const {input,output,profile,seed,archive,verify,stack,mode,empty}=values
  if (!input || !output || [profile,seed,archive,verify,stack,mode,empty].some(v=>v!==undefined)) throw new Error(usage)
  if (values.legacy) return values
  return {...values,hybrid:true,stack:['roof4-rovers2'],mode:['overlap'],profile:'newer',seed:'257103'}
}

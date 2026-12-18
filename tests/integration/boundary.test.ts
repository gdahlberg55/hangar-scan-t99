import { relative, sep } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { runScan } from '../../src/core'

// Resolve the actual dependency graph, including helpers and re-exports.
// Check the core as a positive control so a broken resolver cannot pass.
function dependencies(entry: string) {
  const program = ts.createProgram([entry], {
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [], noLib: true, noEmit: true, allowJs: true,
  })
  return program.getSourceFiles()
    .filter(f => !f.isDeclarationFile && !program.isSourceFileFromExternalLibrary(f))
    .map(f => relative(process.cwd(), f.fileName).split(sep).join('/'))
}

it('resolves the actual planner and simulator imports through both engine entry points', () => {
  expect(dependencies('src/core/index.ts')).toContain('src/sim/index.ts')
  expect(dependencies('src/core/hybrid-session.ts')).toEqual(expect.arrayContaining([
    'src/sim/focus.ts','src/sim/ranger.ts','src/planner/hybrid.ts','src/planner/rover.ts',
  ]))
})

it.each([
  ['index','src/planner/views.ts'],
  ['mobile','src/planner/mobile-returns.ts'],
  ['hybrid','src/planner/control.ts'],
  ['rover','src/planner/rover-scan.ts'],
])('keeps simulator, orchestration, display assets and UI outside the %s planner import graph', (name,helper) => {
  const entry = 'src/planner/'+name+'.ts'
  const planner = dependencies(entry)
  expect(planner).toEqual(expect.arrayContaining([entry,helper]))
  expect(planner.filter(p => !/^(src\/(planner|shared)|config)\//.test(p))).toEqual([])
})

it('rejects a substituted map before it can expose object bytes to the planner', async () => {
  const data = new ArrayBuffer(134)
  await expect(runScan({ mapStl: data.slice(0), objectStl: data })).rejects.toThrow(/hangar map/i)
})

it('reports empty uploads before any simulation or planning', async () => {
  await expect(runScan({ mapStl: new ArrayBuffer(1), objectStl: new ArrayBuffer(0) }))
    .rejects.toThrow(/empty object/i)
})

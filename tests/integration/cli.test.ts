import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { options } from '../../src/cli-options'

function cli(...args: string[]) {
  return spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { encoding: 'utf8' })
}

it('resolves a bare CLI entry exactly like the explicit paired run, including optional paths',()=>{
  const paths=['--input','object.stl','--output','scan.ply']
  for (const extra of [[],['--map','map.stl','--log','log.json']]) {
    const args=[...paths,...extra]
    const explicit=options(['--hybrid','--stack','roof4-rovers2','--mode','overlap','--profile','newer','--seed','257103',...args])
    expect(options(args)).toEqual(explicit)
  }
})

it('leaves explicit hybrid entry defaults, overrides and receipt verification untouched',()=>{
  const paths=['--input','object.stl','--output','scan.ply']
  expect(options(['--hybrid',...paths])).toEqual({hybrid:true,input:'object.stl',output:'scan.ply'})
  expect(options(['--hybrid',...paths,'--stack','roof4','--mode','serial','--profile','earlier','--seed','257104']))
    .toMatchObject({stack:['roof4'],mode:['serial'],profile:'earlier',seed:'257104'})
  const digest='0'.repeat(64)
  expect(options(['--hybrid','--verify',digest,'--output','scan.ply']))
    .toEqual({hybrid:true,verify:digest,output:'scan.ply'})
})

it('lists the supported options and default entry without opening an input or starting a scan', () => {
  const result = cli('--help')
  expect(result.status).toBe(0)
  for (const flag of ['--input', '--output', '--map', '--log', '--legacy', 'roof4-rovers2', 'overlap']) expect(result.stdout).toContain(flag)
})

it('keeps RIEGL available through the --legacy entry and rejects hybrid options there', () => {
  const paths=['--input','missing.stl','--output','package.json']
  expect(options(['--legacy',...paths])).toEqual({legacy:true,input:'missing.stl',output:'package.json'})
  expect(cli('--legacy',...paths).stderr).toMatch(/already exists/i)
  expect(cli('--legacy','--hybrid',...paths).stderr).toMatch(/usage/i)
  expect(cli('--legacy','--seed','257103',...paths).stderr).toMatch(/usage/i)
})

it('preserves numeric seed validation at the explicit hybrid entry before opening the input',()=>{
  const args=['--hybrid','--input','missing.stl','--output','package.json','--seed']
  for (const seed of ['0','4294967295']) expect(cli(...args,seed).stderr).toMatch(/already exists/i)
  for (const seed of ['1e3','4294967296']) expect(cli(...args,seed).stderr).toMatch(/usage/i)
})

it('preflights the archive for a bare CLI command before opening the input', () => {
  const alias=cli('--input','missing.stl','--output','test.ply','--log','test.ply.hsc')
  expect(alias.status).toBe(1)
  expect(alias.stderr).toMatch(/distinct/i)
})

it('rejects object tuning and incomplete commands', () => {
  for (const args of [['--input', 'object.stl'], ['--output', 'scan.ply'],
    ['--input', 'object.stl', '--output', 'scan.ply', '--seed', '8']]) {
    const result = cli(...args)
    expect(result.status).toBe(1)
    expect(result.stderr).toMatch(/usage/i)
  }
})

it('rejects an occupied destination before loading a scan and keeps paths out of the diagnostic', () => {
  const result = cli('--input', 'absent.stl', '--output', 'package.json')
  expect(result.status).toBe(1)
  expect(result.stderr).toMatch(/already exists/i)
  expect(result.stderr).not.toContain(process.cwd())
})

it('rejects output and log aliases without writing either file', () => {
  const result = cli('--input', 'absent.stl', '--output', './out.ply', '--log', 'out.ply')
  expect(result.status).toBe(1)
  expect(result.stderr).toMatch(/distinct/i)
})

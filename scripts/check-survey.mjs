// node --import tsx scripts/check-survey.mjs
// Check the complete TS60 packet in memory. Only the empty hangar is needed.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { runInThisContext } from 'node:vm'
import { chromium } from '@playwright/test'
import { build } from 'vite'
import { makeSurveyReference } from '../config/hybrid.ts'
import { commissionSurvey } from '../src/sim/control-survey.ts'

const map = readFileSync('public/maps/Hangar_model.stl')
const reference = makeSurveyReference()
const bundle = await build({
  logLevel: 'error',
  build: {
    write: false,
    lib: { entry: 'src/sim/control-survey.ts', name: 'Survey', formats: ['iife'] },
  },
})
const [{ output: [{ code }] }] = bundle
const bundled = runInThisContext('(() => {\n' + code + '\nreturn Survey })()')
const hash = value => createHash('sha256').update(value).digest('hex')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  console.log({ node: process.version, chrome: browser.version(), bundle: hash(code), map: hash(map) })
  const page = await browser.newPage()
  await page.addScriptTag({ content: code })
  let equal = true
  for (const seed of [257103, 257104]) {
    const direct = commissionSurvey(new Uint8Array(map).buffer, reference, seed)
    const node = bundled.commissionSurvey(new Uint8Array(map).buffer, reference, seed)
    assert.deepStrictEqual(node, direct)
    const chrome = await page.evaluate(({ base64, reference, seed }) => {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
      return window.Survey.commissionSurvey(bytes.buffer, reference, seed)
    }, { base64: map.toString('base64'), reference, seed })
    const coordinates = packet => packet.controls.flatMap(c => c.position)
    const actual = coordinates(chrome)
    const differences = coordinates(direct).filter((n, i) => !Object.is(n, actual[i])).length
    console.log({ seed, direct: hash(JSON.stringify(direct)), node: hash(JSON.stringify(node)),
      chrome: hash(JSON.stringify(chrome)), differingControlCoordinates: differences })
    if (!isDeepStrictEqual(chrome, direct)) equal = false
  }
  assert(equal, 'Chrome and Node must agree exactly on every field of both surveys')
} finally {
  await browser.close()
}

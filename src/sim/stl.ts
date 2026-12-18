import { STLLoader } from 'three/addons/loaders/STLLoader.js'

// The permissive ASCII loader can return a complete prefix of a damaged file.
// Consume every token, including the final endsolid, before exposing a surface.
function asciiVertices(bytes: ArrayBuffer) {
  const text = new TextDecoder().decode(bytes)
  const tokens = /\S+/g
  const restOfLine = /[^\r\n]*/y
  const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
  const coordinates: number[] = []
  function next() {
    return tokens.exec(text)?.[0]
  }
  function expectToken(word: string) {
    if (next() !== word) throw new Error('Malformed ASCII STL, expected ' + word)
  }
  function name() {
    restOfLine.lastIndex = tokens.lastIndex
    const value = restOfLine.exec(text)![0].trim()
    tokens.lastIndex = restOfLine.lastIndex
    return value
  }
  function triple(vertex: boolean) {
    for (let i = 0; i < 3; i++) {
      const s = next()
      if (!s || !number.test(s) || !Number.isFinite(Number(s)))
        throw new Error('Malformed ASCII STL vector')
      if (vertex) coordinates.push(Number(s))
    }
  }
  let word = next()
  while (word) {
    if (word !== 'solid') throw new Error('Expected solid in ASCII STL')
    const start = name()
    const before = coordinates.length
    word = next()
    while (word === 'facet') {
      expectToken('normal')
      triple(false)
      expectToken('outer')
      expectToken('loop')
      for (let i = 0; i < 3; i++) {
        expectToken('vertex')
        triple(true)
      }
      expectToken('endloop')
      expectToken('endfacet')
      word = next()
    }
    if (word !== 'endsolid' || before === coordinates.length)
      throw new Error('Incomplete ASCII STL solid or facet')
    const end = name()
    if (start && end && start !== end) throw new Error('Mismatched ASCII STL solid names')
    word = next()
  }
  return new Float32Array(coordinates)
}

export function readVertices(bytes: ArrayBuffer) {
  // Bound the binary loader's allocation by the actual payload length.
  if (bytes.byteLength < 84) throw new Error('Empty or truncated STL')
  const size = 84 + 50 * new DataView(bytes).getUint32(80, true)
  let xyz: Float32Array
  if (size === bytes.byteLength) {
    xyz = new STLLoader().parse(bytes).getAttribute('position').array as Float32Array
  } else {
    const prefix = new TextDecoder().decode(new Uint8Array(bytes, 0, 80))
    if (!prefix.trimStart().startsWith('solid') || prefix.includes('\0'))
      throw new Error('Invalid binary STL length')
    xyz = asciiVertices(bytes)
  }
  if (!xyz.length || xyz.length % 9 || !xyz.every(Number.isFinite))
    throw new Error('STL needs finite triangular faces in metres')
  return xyz
}

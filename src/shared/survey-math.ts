// A last-bit difference in native transcendental functions can
// propagate through registration and straddle an exported float32 midpoint.
// Use bounded series in binary64, retaining all digits of the measurements.
const halfPi = Math.PI / 2
const halfPiTail = 6.123233995736766e-17 // exact pi/2 minus its binary64 approximation, rounded

// The polar generator supplies squared radii in (0, 1). Scale by exact
// powers of two until |t| <= 0.172, then log(m) = 2 atanh(t).
export function log(m: number) {
  if (m === 0) return -Infinity
  if (!(m > 0 && m <= 1)) return NaN
  let exponent = 0
  while (m < Math.SQRT1_2) {
    m *= 2
    exponent--
  }
  const t = (m - 1) / (m + 1)
  let sum = 0
  for (let n = 23; n >= 1; n -= 2) sum = 1 / n + t * t * sum
  return exponent * Math.LN2 + 2 * t * sum
}

// Reduce a bearing or elevation to the nearest quadrant. Subtract the
// low part as well, especially for near-axis returns. Evaluate sine up
// through degree 19 or cosine through degree 18 on [-pi/4, pi/4].
function circular(x: number, shift: 0 | 1) {
  if (Math.abs(x) > 2 * Math.PI) return NaN
  if (x === 0) return shift ? 1 : x
  const quadrant = Math.round(x / halfPi)
  const r = (x - quadrant * halfPi) - quadrant * halfPiTail
  const phase = (quadrant + shift) & 3
  const odd = phase % 2 === 0
  let sum = 1
  for (let n = odd ? 19 : 18; n >= 2; n -= 2) sum = 1 - r * r * sum / (n * (n - 1))
  const value = odd ? r * sum : sum
  return phase >= 2 ? -value : value
}

export function sin(x: number) { return circular(x, 0) }
export function cos(x: number) { return circular(x, 1) }

// Fold a finite direction into the first octant, then subtract pi/4
// above pi/8. The alternating atan series now has |t| <= sqrt(2)-1.
export function atan2(y: number, x: number) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return NaN
  const a = Math.abs(x), b = Math.abs(y)
  const slope = b > a ? a / b : a === 0 ? 0 : b / a
  const offset = slope > Math.SQRT2 - 1
  const t = offset ? (slope - 1) / (slope + 1) : slope
  let sum = 0
  for (let n = 45; n >= 1; n -= 2) sum = 1 / n - t * t * sum
  let angle = offset ? Math.PI / 4 + t * sum : t * sum
  if (b > a) angle = halfPi - angle
  if (x < 0 || Object.is(x, -0)) angle = Math.PI - angle
  return y < 0 || Object.is(y, -0) ? -angle : angle
}

export function asin(z: number) {
  // Factoring 1-z² avoids cancellation close to vertical.
  return atan2(z, Math.sqrt((1 - z) * (1 + z)))
}

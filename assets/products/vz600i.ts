/**
 * Original render-only equivalent of the RIEGL VZ-600i.
 * See README.md for provenance, measured envelope and approximate details.
 * +X forward, +Y left, +Z up. Public scene units are metres.
 */
import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, ExtrudeGeometry,
  Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Shape,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const shell = 0xf4f4ef, ruby = 0xb62231, seam = 0x303543, rim = 0xb8bfca
const glass = 0x170f25, cobalt = 0x16426b, aluminium = 0xd2d8dc

// Build in mm and combine by rigid link to keep the array light on draw calls.
class Surface {
  private faces: BufferGeometry[] = []

  part(raw: BufferGeometry, color: number, x: number, y: number, z: number) {
    const g = raw.index ? raw.toNonIndexed() : raw
    const colors = new Float32Array(g.getAttribute('position').count * 3)
    const c = new Color(color)
    for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i)
    g.setAttribute('color', new Float32BufferAttribute(colors, 3))
    g.translate(x, y, z)
    this.faces.push(g)
  }

  panel(color: number, x: number, y: number, z: number, dx: number, dy: number, dz: number,
        radius = 0, pitch = 0) {
    const g = radius ? new RoundedBoxGeometry(dx, dy, dz, 1, radius) : new BoxGeometry(dx, dy, dz)
    this.part(g.rotateY(pitch), color, x, y, z)
  }

  // Profile in XZ, spanning the given width about y.
  profile(color: number, y: number, width: number, contour: number[][]) {
    const shape = new Shape()
    contour.forEach(([x, z], i) => i ? shape.lineTo(x, z) : shape.moveTo(x, z))
    shape.closePath()
    const g = new ExtrudeGeometry(shape, { depth: width, bevelEnabled: false })
    this.part(g.rotateX(Math.PI / 2), color, 0, y + width / 2, 0)
  }

  disc(color: number, x: number, y: number, z: number, r: number, length: number, axis: 'x' | 'y' | 'z') {
    const g = new CylinderGeometry(r, r, length, 24)
    if (axis === 'x') g.rotateZ(Math.PI / 2)
    if (axis === 'z') g.rotateX(Math.PI / 2)
    this.part(g, color, x, y, z)
  }

  finish(name: string) {
    const g = mergeGeometries(this.faces)
    g.scale(0.001, 0.001, 0.001)
    const link = new Mesh(g, new MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.18 }))
    link.name = name
    return link
  }
}

export function createVZ600i(): Group {
  const rig = new Group()
  rig.name = 'RIEGL VZ-600i'
  const base = new Surface()
  base.disc(seam, 0, 0, -213, 59, 4, 'z')
  base.disc(aluminium, 0, 0, -202, 64, 18, 'z')
  base.disc(0x777c86, 0, 0, -192, 62, 2, 'z')
  for (const y of [-12, 12]) {
    base.disc(seam, 64, y, -202, 8, 9, 'x')
    base.disc(rim, 69, y, -202, 6, 3, 'x')
    base.disc(0x313842, 71, y, -202, 4, 2, 'x')
  }
  rig.add(base.finish('quick mount'))

  const head = new Surface()
  // Recessed, raked front optical bed and two flanking red cheeks.
  head.profile(ruby, 0, 139, [[-86, -191], [88, -191], [87, -110], [40, 72], [-82, 72]])
  for (const side of [-1, 1]) {
    head.profile(0xa4202b, side * 56, 26,
      [[32, 71], [72, 77], [88, -110], [87, -189], [30, -189]])
    // Pale side guards, integral carry openings, vent slots and pack bay covers.
    const y = side * 77
    head.panel(shell, 0, y, -23, 184, 19, 177, 6)
    head.panel(shell, 0, y, -151.5, 184, 19, 79, 5)
    head.panel(rim, 0, y, -111.6, 175, 17, 1)
    head.panel(shell, 0, y, 83, 182, 19, 14, 5)
    for (const x of [-77, 77]) head.panel(shell, x, y, 70, 28, 19, 30, 4)
    for (let i = -7; i <= 7; i++) {
      head.panel(0x82868a, i * 8, side * 86.2, -93, 3, 0.6, 26)
      head.panel(0x989d9d, i * 7, side * 86.2, 49, 2.8, 0.6, 15, 0, 0.32)
    }
    // Circular registration motif, without reproducing a trademark graphic.
    head.disc(seam, 0, side * 86.1, -19, 24, 0.6, 'y')
    head.disc(shell, 0, side * 86.35, -19, 21, 0.3, 'y')
    head.panel(0xf49422, 0, side * 86.45, -19, 51, 0.1, 1.8)
    head.panel(0xf49422, 0, side * 86.45, -19, 1.8, 0.1, 51)
  }

  const rake = -Math.atan(47 / 182)
  const frontX = (z: number) => 40 + (72 - z) * 47 / 182
  head.panel(seam, frontX(-21) + 1, 0, -21, 3, 79, 177, 1, rake)
  head.panel(glass, frontX(5) + 3, 0, 5, 2, 73, 122, 1, rake)
  head.panel(0x716581, frontX(54) + 4.2, 0, 54, 0.8, 65, 4, 0, rake)
  head.panel(0x463653, frontX(-36) + 4.2, 0, -36, 0.8, 64, 31, 0, rake)
  head.panel(0x464658, 89, 0, -151, 2, 77, 74, 1)
  for (const z of [-83, -132, -175]) {
    const x = z > -110 ? frontX(z) + 4 : 90
    const pitch = z > -110 ? rake : 0
    head.panel(rim, x, 0, z, 1, 20, 19, 0, pitch)
    head.panel(cobalt, x + 0.8, 0, z, 1, 17, 16, 0, pitch)
    head.panel(0x598ebb, x + 1.4, -3, z + 2, 0.2, 3, 3, 0, pitch)
  }

  // Portrait touchscreen, status indicator, single control and paired grilles.
  head.panel(ruby, -85, 0, -27, 7, 134, 208, 3)
  head.panel(seam, -89, 0, -25, 4, 113, 177, 2)
  head.panel(0x637d94, -91.2, 0, -25, 1, 94, 151)
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      head.panel(row === 1 ? 0x539f99 : 0x394b66, -91.85, (col - 1) * 29, 22 - row * 32, 0.3, 21, 21)
    }
  }
  head.panel(seam, -88, 0, -144, 5, 33, 32, 2)
  head.panel(0x4bdc80, -91, 0, -144, 2, 26, 26, 1)
  head.panel(0x344140, -91.8, 0, -144, 0.4, 20, 20)
  for (const side of [-1, 1]) {
    for (let i = -3; i <= 3; i++) head.panel(seam, -86.7, 41 * side, -144 + i * 3, 1.8, 23, 1.6)
  }
  head.panel(0x652632, -86, 0, -176, 3, 103, 10)
  rig.add(head.finish('head'))
  return rig
}

/** Fixed wall support, same optical datum as the product. No additional joint. */
export function createWallMount(): Group {
  const mount = new Group()
  mount.name = 'Survey bracket'
  const frame = new Surface()
  frame.panel(0x556272, -450, 0, -225, 1100, 210, 20)
  frame.panel(0x44505d, -987.5, 0, -400, 25, 210, 500)
  for (const y of [-75, 75]) {
    frame.panel(0x67778a, -527.5, y, -422.5, Math.hypot(895, 375), 40, 40, 0, -Math.atan2(375, 895))
    for (const z of [-185, -565]) frame.disc(rim, -971, y, z, 11, 8, 'x')
  }
  mount.add(frame.finish('braced shelf'))
  return mount
}

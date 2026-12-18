"""A second suite defined after freezing the scanning implementation.

Each piece is a separate, synthetic, stationary object in hangar coordinates.
This generator and its parameters are never imported by the scanner.
"""
from hashlib import sha256
from pathlib import Path
import sys

from trimesh import creation
from fixtures import shape_on_floor


def forms():
    # First five for a fresh command-line checkout.
    yield 'H01', 'tall tapered vessel', shape_on_floor(
        creation.revolve([[0, 0], [1.1, 0], [2.5, 5.6], [2.1, 8.7], [1.7, 8.7],
                          [2.0, 5.6], [.7, .45], [0, .45]], sections=57), (-20.86, 16.48), (0, 0, 31))
    yield 'H02', 'long asymmetric capsule', shape_on_floor(
        creation.capsule(radius=.82, height=16.3, count=[20, 32]).apply_scale([.63, 1, 1]),
        (11.42, -9.7), (3, 76, -23))
    yield 'H03', 'flat 65 mm slab', shape_on_floor(
        creation.box([3.34, 2.4, .065]), (-27.12, -22.48), (0, 0, 54))
    yield 'H04', 'faceted triangular prism', shape_on_floor(
        creation.cylinder(radius=1.15, height=4.7, sections=3), (-9.673, 3.344), (41, 21, 9))
    yield 'H05', 'tilted thin annulus', shape_on_floor(
        creation.annulus(r_min=2.54, r_max=2.94, height=.31, sections=89),
        (26.01, 25.13), (68, -13, 61))
    # The remaining five go through the published browser app.
    yield 'H06', 'recessed flange', shape_on_floor(
        creation.revolve([[.82, 0], [1.9, 0], [1.9, .22], [1.05, .22],
                          [1.05, 2.65], [1.6, 2.65], [1.6, 3.05], [.82, 3.05], [.82, 0]],
                         sections=73), (7.72, 26.36), (12, 53, 7))
    yield 'H07', 'off-centre small ellipsoid', shape_on_floor(
        creation.icosphere(subdivisions=3).apply_scale([.21, .12, .09]),
        (-23.74, 6.45), (14, 3, -17))
    yield 'H08', 'wide low solid', shape_on_floor(
        creation.box([28.16, 8.3, 1.25]), (-3.14, .22), (10, 11, 32))
    yield 'H09', 'tall hexagonal column', shape_on_floor(
        creation.cylinder(radius=1.79, height=14.84, sections=6), (31.22, -19.44), (0, 0, 1))
    yield 'H10', 'sideways open dish', shape_on_floor(
        creation.revolve([[0, 0], [1.12, 0], [2.17, .52], [3.52, 1.9],
                          [3.42, 1.98], [2.06, .63], [1.08, .14], [0, .14]], sections=88),
        (-21.34, -15.19), (78, -4, 39))


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Supply a new directory for the ten held-out inputs.')
    directory = Path(sys.argv[1])
    directory.mkdir(parents=True, exist_ok=False)
    for key, label, shape in forms():
        if not (shape.is_watertight and shape.volume > 0):
            raise RuntimeError('Invalid closed solid for ' + key)
        raw = shape.export(file_type='stl')
        with (directory / (key + '.stl')).open('xb') as output:
            output.write(raw)
        print(key, label, len(shape.faces), sha256(raw).hexdigest())

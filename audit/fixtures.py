"""Create the independent test pieces in metres. Used only outside the simulator.

Run with the evaluation environment, e.g. python audit/fixtures.py "work/cases".
The requested output folder must be new. No reference clouds are created here.
"""
from hashlib import sha256
from pathlib import Path
import sys

import numpy as np
import trimesh
from trimesh import creation


def shape_on_floor(shape, xy, angles=(0, 0, 0)):
    """Apply the specified X, Y, Z rotations, then rest the lowest vertex on Z = 0."""
    shape.apply_transform(trimesh.transformations.euler_matrix(*np.radians(angles)))
    shape.apply_translation([*xy, -shape.bounds[0, 2]])
    return shape


def cases():
    # L and W are separate sets for the local and browser runs.
    yield 'L01', shape_on_floor(creation.box([1.37, .8, .6]), (17.12, -11.23), (0, 0, 37))
    yield 'L02', shape_on_floor(creation.cylinder(radius=.67, height=7.25, sections=72),
                                (-19.1, 23.8), (0, 90, 11))
    yield 'L03', shape_on_floor(creation.torus(2.3, .59, major_sections=32, minor_sections=32),
                                (-14.4, -10.33), (18, 42, 73))
    cup = [[0, 0], [1.45, 0], [1.45, 1.8], [1.22, 1.8], [1.22, .17], [0, .17]]
    yield 'L04', shape_on_floor(creation.revolve(cup, sections=72), (21.33, 5.5))
    yield 'L05', shape_on_floor(creation.box([.19, .24, .17]), (5.802, 8.147), (0, 0, 19))

    oval = creation.icosphere(subdivisions=3).apply_scale([3.1, 1.6, 1.3])
    yield 'W01', shape_on_floor(oval, (14.2, -18.98), (0, 11, 33))
    yield 'W02', shape_on_floor(creation.cone(radius=3.28, height=9.3, sections=66),
                                (-20, 2.7), (0, 0, 6))
    spindle = [[0, 0], [.52, 0], [.52, 1.2], [1.6, 1.2], [1.6, 1.7], [.52, 1.7], [.52, 3.2], [0, 3.2]]
    yield 'W03', shape_on_floor(creation.revolve(spindle, sections=44), (4.53, -9.73), (0, 0, 17))
    yield 'W04', shape_on_floor(creation.icosphere(subdivisions=2, radius=.31),
                                (-21.2, -16.8), (0, 8, 23))
    yield 'W05', shape_on_floor(creation.box([14.35, 5.7, 2.93]), (-7.3, 4.4), (0, 0, -33))

    # Explicit stress tests. Q01 deliberately intersects the east scanner bracket.
    yield 'Q01', shape_on_floor(creation.box([.64, .65, 1.65]), (39, 10))
    yield 'Q02', shape_on_floor(creation.box([.7, .32, .05]), (3, 3.5), (0, 0, 27))


def main(directory):
    directory.mkdir(parents=True, exist_ok=False)
    for key, shape in cases():
        data = shape.export(file_type='stl')
        with (directory / (key + '.stl')).open('xb') as output:
            output.write(data)
        print(key, len(shape.faces), sha256(data).hexdigest())


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Supply one new destination directory.')
    main(Path(sys.argv[1]))

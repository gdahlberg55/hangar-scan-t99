# Autonomous scanning and registration

The planner receives a public rig, the empty hangar map and successful mixed local XYZ measurements with survey estimates. Its only control output is a sequence of rectangular angular rasters. It has no object input or simulator import. The seed field is unused.

## Acquisition

1. Queue a full-field 0.24° discovery sweep for each fixed instrument before reading any returns. The instrument field and minimum increment come from the supplied rig.
2. Register each scan and reject known surfaces. Accumulate remaining directions, ranges and counts in 2° angular cells at the observing station. Use evidence before duplicate removal so repeated views of the same patch are still candidates.
   * Only if **every** initial sweep has no foreground, queue one additional discovery pass (`searchPass: 1`). Each low station scans two inward-facing floor bands. The estimated height above the known floor sets the elevation angles. For floor distances of 7–20 m use 0.10° horizontal and 0.05° vertical steps. For 20–60 m use 0.05° and 0.025°. At 40 m these give about 35 mm lateral and 17 mm vertical spacing. The tighter vertical spacing helps distinguish short objects from the floor rejection band.
   * All fallback commands wait for initial discovery and are fixed before the first fallback reading. Reuse the full-field survey fit. The narrow strips alone would poorly constrain registration. If the second pass is also empty, return a zero-vertex PLY. There is no further search. This bounded policy can still miss small suspended objects, obstructions, and surfaces very close to the floor.
3. After all sweeps, split the measured cells into up to eight windows per station. Splits trade reduced empty area against balance on large, contiguous regions. Expand the measured limits by a discovery increment, then clip them to the instrument field. When the entire discovery set has at most 64 foreground returns, also project those measurements into stations with no detection. These projections only guide acquisition.
4. Allocate up to 14 million detail rays by measured support, angular fill, range and angular uncertainty. The finest requested pitch targets 2.2 mm transverse spacing at the mean measured range, subject to the instrument limits and the available budget. This is a spacing objective. Obliquity, beam spread, noise, occlusion and the finite ray budget limit coverage.
5. Freeze the entire precision queue before issuing its first command. All stations can then scan concurrently after the discovery barrier. Each command contains at most one million rays. Precision returns affect reconstruction only.

## Registration and rejection

The independent estimated optical pose maps each local return into hangar coordinates. On discovery, fit one small point-to-plane correction using at most 12,000 candidate measurements near mapped triangles. The fit includes translation, rotation and a common radial offset in each of the two accuracy bands. A weighted least-squares solve limits outlier influence and regularizes the correction against the survey and sensor uncertainties. Skip grazing and edge matches. Require at least 400 training matches and normal support in all three coordinate directions. Reject updates beyond four prior standard deviations or with less than 3% improvement in clipped squared residual on a held-out fifth of the matches. Otherwise reuse the solution for the fixed station. Poor overlap falls back to the survey.

[Three.js STLLoader](https://threejs.org/docs/pages/STLLoader.html) parses the map. [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh/tree/v0.9.18) accelerates triangle distance queries. A 0.5 m cell can bypass the fine distance check only if its entire circumscribed sphere clears the map plus the tolerance. The rejection radius combines range, angular and survey uncertainties in quadrature with a conservative 5.5 multiplier. The finished floor is at zero. A separate mask uses the [nominal hardware](../../docs/hardware/decision.md) and [mount dimensions](../sim/README.md) with a seat placement allowance. The scanner cylinder, deck, plate, fasteners and two stays are tested individually.

## Measurement retention

Each retained vertex derives from one return through the station registration. No surfaces are filled. A 1.25 mm voxel keeps its first selected return. The bounded index verifies hash collisions against the original stored coordinates. A maximum of 9.5 million vertices limits the binary payload to 123.5 MB plus the header. The planner reserves estimated capacity for later views. If a capture exceeds its available storage, it samples evenly across its measured candidates. This affects storage only. The display receives at most 8,192 new points per update.

Binary little-endian PLY records contain float32 x, y, z in hangar metres and a one-byte unsigned sensor ID. An empty scan produces a valid zero-vertex header. Small surfaces may fall between discovery rays. Points close to known surfaces may be indistinguishable from background. Unknown objects can hide surfaces from every fixed viewpoint.

## Trace one exported point

Each capture update includes `registration.pose`, the estimated sensor-to-hangar pose actually applied, and two signed range corrections in metres. For a capture that added vertices, `registration.example` records the first one retained after filtering, sampling and duplicate rejection. Empty captures omit the example.

1. Compute the length `r` of the original sensor XYZ in `example.local`. Use `nearM` through 50 m inclusive and `farM` beyond 50 m.
2. Multiply the local vector by `1 + correction / r`. Rotate by the applied quaternion (x, y, z, w), then add the applied position. Round each component to float32 to recover `example.world`.
3. From the first byte after the PLY header, advance `13 * example.plyIndex` bytes. The next three little-endian floats reproduce that world XYZ, followed by the one-byte sensor ID. The index starts at zero across the entire cloud.

Run `npm test -- src/planner` for the synthetic tests and `node --import tsx --test tests/integration/scan.e2e.ts` after preparing the map for the public API test.

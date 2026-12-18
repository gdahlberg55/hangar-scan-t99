# Survey validation for the earlier wall-station design

These results describe a prior revision. For the current four-overhead and two-rover workflow, use [the paired survey guide](../EVALUATION.md).

The reference scanner, planner and UI are from commit `8b6e396`. The following measurements use generated objects and the organizer’s example aircraft. They are independent development checks. The private evaluation objects and scoring implementation are unknown.

**How to read the results.** Coverage measures surface area. The 3 mm column is the strict metric. The 100 mm column helps explain gaps. Very different nearby surfaces can fall within 100 mm of one another. The gap between columns combines sampling, noise, registration and geometry. It does not identify a single cause. RMS measures individual accepted returns to the nearest triangle. Points farther than 100 mm are counted separately. Hits are unplanned contact onsets. Simulated seconds use the longest station schedule, including settling and motion. Wall seconds measure the actual engine run including processing on the test machine. Wall time varies across devices.

## Ten new objects after the code was frozen

The upper five used the command line in a clean GitHub clone. The lower five used the hosted site from signed-out Chrome contexts. No parameters changed between objects. All ten PLY files passed a separate structure, schedule and measurement provenance check. Each area estimate uses one million samples with seed 1214.

| ID | Object | Run | ≤3 mm | ≤100 mm | RMS mm | Points | >100 mm | Sim s | Wall s | Hits |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| H01 | Tapered vessel | CLI | 43.25% | 63.66% | 2.89 | 9,346,352 | 0 | 74.64 | 36.21 | 0 |
| H02 | Long capsule | CLI | 72.36% | 99.97% | 3.39 | 8,424,148 | 0 | 135.52 | 54.93 | 0 |
| H03 | 65 mm slab | CLI | 43.90% | 100.00% | 5.16 | 1,968,340 | 0 | 110.25 | 19.34 | 0 |
| H04 | Triangular prism | CLI | 92.83% | 100.00% | 2.93 | 8,637,504 | 0 | 128.14 | 47.10 | 0 |
| H05 | Tilted annulus | CLI | 69.77% | 98.48% | 4.32 | 3,027,076 | 0 | 96.77 | 35.77 | 0 |
| H06 | Recessed flange | Browser | 59.45% | 86.81% | 3.57 | 7,720,142 | 0 | 112.26 | 42.66 | 0 |
| H07 | Small ellipsoid | Browser | 80.62% | 100.00% | 3.92 | 67,452 | 0 | 24.84 | 9.35 | 0 |
| H08 | Wide low solid | Browser | 19.83% | 100.00% | 3.43 | 9,486,345 | 0 | 97.53 | 25.09 | 0 |
| H09 | Tall hexagonal column | Browser | 51.27% | 88.31% | 3.22 | 9,433,858 | 0 | 68.65 | 22.50 | 0 |
| H10 | Open dish on its side | Browser | 79.97% | 100.00% | 2.78 | 9,411,761 | 0 | 90.09 | 49.36 | 0 |

Across these ten objects the mean 3 mm coverage was **61.33%** and the median was **64.61%**, with each object weighted equally. The range was 19.83–92.83%. The low value on H08 shows that coarse proximity can be almost perfect even when the cloud is far too sparse for a strict metric. H01 and H06 have areas with no nearby returns even at the looser threshold. Fixed sightlines make deep cavities and overhangs difficult.

## Initial suite

Five local and five published-site runs used 250,000 samples per object, seed 1214. These cases supported development and regression testing. Treat them separately from the later set.

| ID | Object | Run | ≤3 mm | ≤100 mm | RMS mm | Points | >100 mm | Sim s | Wall s | Hits |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| L01 | Rotated box | CLI | 74.20% | 85.61% | 3.53 | 1,534,350 | 0 | 59.40 | 14.69 | 0 |
| L02 | Horizontal cylinder | CLI | 84.67% | 97.74% | 3.75 | 8,307,680 | 0 | 142.77 | 37.09 | 0 |
| L03 | Tilted torus | CLI | 78.53% | 99.98% | 2.96 | 8,176,793 | 1 | 118.26 | 35.42 | 0 |
| L04 | Open cup | CLI | 57.98% | 68.38% | 3.12 | 6,590,315 | 0 | 64.10 | 21.78 | 0 |
| L05 | Pocket-sized box | CLI | 73.30% | 100.00% | 3.18 | 81,272 | 0 | 21.28 | 10.58 | 0 |
| W01 | Ellipsoid | Browser | 83.17% | 99.62% | 3.25 | 7,330,278 | 0 | 49.23 | 25.97 | 0 |
| W02 | Cone | Browser | 59.18% | 76.60% | 2.89 | 9,466,751 | 0 | 80.67 | 28.43 | 0 |
| W03 | Stepped spindle | Browser | 68.88% | 98.22% | 3.09 | 5,934,756 | 0 | 106.16 | 22.91 | 0 |
| W04 | Small faceted sphere | Browser | 87.07% | 100.00% | 3.82 | 420,448 | 0 | 30.36 | 9.73 | 0 |
| W05 | Wide rotated box | Browser | 35.06% | 72.43% | 3.18 | 9,466,614 | 0 | 97.57 | 26.41 | 0 |

L03 had one excluded point. The deliberately overlapping fixture Q01 separately generated seven named contacts in the hosted run. It is excluded from the normal-case tables. A 50 mm cube at (2, 4, 0.025) m produced zero detections in the first batch, nine after the fallback search and 3,636 retained points after detail capture. An out-of-range control returned zero points.

## Aircraft and the supplied example

The production worker and command line returned the **same 9,063,001-point PLY** with SHA-256 `4030cc9df4b988f40bf7de44a2cf183653ba5270982806ecbf091770069696db`. The 72 captures took 56.51 simulated seconds with zero logged contacts. The sum of the capture durations was 370.6 head-seconds. Parallel operation assumes coordinated starts, local buffering and negligible interference.

| Cloud | Area at 3 mm | Area at 100 mm | RMS mm | Points beyond 100 mm |
|---|---:|---:|---:|---:|
| Supplied example | 0.1368% | 10.8745% | 3.445 | 0 |
| Eight stations | 6.5771% | 98.3801% | 2.829 | 0 |

Both rows use one million samples, seed 1214, the same unmodified reference and no best fit. Repeating the supplied example with seeds 1215 and 1216 yielded 0.1362% and 0.1321% strict area coverage. A 250,000-sample check of the eight-station result gave 6.5924% on the same PLY. The sampling difference matters when comparing small changes.

The aircraft has about 2,128.5 m² of triangle area. At the selected storage and ray budgets, reaching most regions leaves gaps between individual points. The [earlier wall-station study](hardware/decision.md) reports tradeoffs in cost, acquisition time and coverage. At an estimated $978,484, the eight-station installation gained on the recess and overhang while the cheaper configuration slightly led on strict aircraft coverage. A purchase would require a quote and site validation.

## Check the historical workflow

Use the [map and dependency setup](../README.md) in a fresh source folder. The commands below exercise the legacy path in the current source. The historical numbers above belong to `8b6e396`. The eight-station checker reads the legacy log. In a second terminal, run `npm run build` after map preparation and then `npm run preview`. Leave the server running. Substitute its plain loopback URL below, without a query string or fragment. The browser test adds `?legacy=1`.

Run these examples from the source folder in PowerShell 7 with Python 3.13. Use fresh `.venv` and `work` paths.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-audit.txt
.\.venv\Scripts\python.exe audit/fixtures.py work/initial
.\.venv\Scripts\python.exe audit/holdouts.py work/new
npm run scan -- --legacy --input work/new/H01.stl --output work/H01.ply --log work/H01.json
node --import tsx tests/integration/check-output.ts work/H01.ply work/H01.json
.\.venv\Scripts\python.exe audit/measure.py work/new/H01.stl work/H01.ply --samples 1000000 --seed 1214 --out work/H01.score.json
npm run test:browser -- http://127.0.0.1:4173/ work/browser-check work/new/H06.stl
node --import tsx audit/compare-layouts.ts work/new/H01.stl work/compare-H01
```

The last command is a separate design experiment. It compares predetermined layouts on the same file. It cannot change the normal application's station count. Assess each output separately with `audit/measure.py`.

The test harness used desktop Chrome, touch emulation, keyboard navigation and responsive screens between 320 × 640 and 1920 × 1080, including 844 × 390 landscape. It checked error recovery, the run log, isolated measured preview and contact inspection. This is browser emulation. Hardware and physical phones have not been tested. Availability for a future five-day window requires a separate check after submission.

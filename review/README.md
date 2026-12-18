# Recorded 787-10 survey

[Open the replay](https://hangar-survey-lab-gd.gdahlberg55.chatgpt.site/replay.html) · [Run a new scan](https://hangar-survey-lab-gd.gdahlberg55.chatgpt.site/) · [Return to setup](../README.md)

The replay uses logged vehicle poses, scanner timing and a display sample from the two-rover T99 run. It begins with the occupied discovery scan after commissioning. The six scanning heads consist of four overhead FARO Focus S70s and two mobile S70s. Other devices support survey and navigation. See [all sensor records](../sensor-config.json).

## Read the display

1. Playback starts with zero aircraft points. **First points** jumps to S6’s first file at about 03:07 on the occupied clock. As 24 files arrive, the counter totals their retained points and the view draws a smaller sample. **Final sample** jumps to the end, with 497,868 of 72,190,828 points shown. **Restart** returns to zero. Seeking backwards hides points that had yet to arrive.
2. **Follow S6** and **Follow S7** use the recorded vehicle motion. **Second pass** jumps to the approach for the second group of stops. The trajectories are approximate mirror images. Each vehicle returns to its own dock.
3. The clock shows simulated time. 16× changes the playback speed only. The points represent retained returns. Lines marking a route do not represent measurements. For live scanning and sensor visualization, use the [full simulator](https://hangar-survey-lab-gd.gdahlberg55.chatgpt.site/).

The saved schedule and returns are display assets. The live simulation does not request them. The release excludes the original aircraft model and the full measurement archive. The independent evaluator uses the original object only after a scan finishes.

## Reproduce the comparison

Use the original 787-10 example in its supplied frame and the [command-line procedure](../EVALUATION.md#run-the-cli). Use the newer timing profile, the four-overhead two-rover layout, overlap mode and installation seed 257103 or 257104. The recorded acquisition used engine revision `dea184d972aaefa5f24d59ae53a2f56c4f346f89` in development. The public repository starts with a clean snapshot and has its own commit identity.

| Quantity | 257103 | 257104 |
| --- | ---: | ---: |
| Points in exported PLY | 72,190,828 | 69,810,170 |
| Samples covered within 3 mm out of 1,000,000 | 408,541 | 375,945 |
| Surface within 100 mm | 99.4856% | 99.4818% |
| Underside within 3 mm | 33.40% | 28.37% |
| RMS point-to-surface error | 2.544 mm | 2.737 mm |
| Points excluded beyond 100 mm | 0 | 0 |
| Independent check targets seen by overhead scanners | 2 of 8 | 2 of 8 |
| Largest discrepancy at an observed check target | 12.44 mm | 4.25 mm |
| Occupied cycle, seconds | 1,913.945 | 1,924.089 |
| Warm first use, seconds | 7,777.507 | 7,787.651 |

RMS is the square root of the mean squared point-to-surface distance for retained points within 100 mm. Coverage measures distances in the opposite direction, from sampled surface locations to the nearest retained points. A cluster of accurate points may cover little surface. Both rows use surface sampling seed 1214. The underside region is a local diagnostic.

In the first recording, the four overhead heads accounted for 21.5483% coverage at 3 mm. Returns exclusive to the rovers added 19.3058 percentage points in that same schedule. This breakdown isolates measurements within the recorded run. A reoptimized roof-only system could behave differently.

## Provenance

- Original PLY SHA-256 for 257103 — `0658f1b94beb9edfd7d24102b9308bb10861894e713406ccc8e57d087bfa4ed7`
- Original run log SHA-256 — `d889f9fc863ff60f2781e10d1204b131f22ce33de4c37c47ebb1bf84bd55b5ff`
- Display sampling uses every 145th vertex starting at zero, sorted by the recorded file delivery times within the capture groups. The binary display file contains three little-endian float32 values per point in metres. The schedule gives cumulative point counts after each transfer.
- The display uses a model of the hangar and the recorded point sample. It does not contain the input aircraft mesh. A live scan uses the supplied mesh in the simulator and viewer and keeps it out of the planner.

## Limitations

The browser and command line share the acquisition code. Hardware performance, mounting, braking, optical coexistence and installation costs require site engineering. See the [equipment notes](../docs/hardware/paired/Hangar-Scan-BOM.pdf). A rover may decline a viewpoint if the system cannot establish a parked position and exit. During development, five local browser runs and five command-line runs used **ten distinct input files**. On the third browser case S6 could not establish a supported parked view and exit. The other four browser cases and all five command-line cases met the acquisition criteria. These results leave cross-interface reproducibility on those inputs open. The organizer’s hidden objects were unavailable.

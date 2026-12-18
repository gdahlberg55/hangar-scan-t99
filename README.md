# Hangar Scan

[**Open the simulator**](https://hangar-survey-lab-gd.gdahlberg55.chatgpt.site/) · [**Watch the 787-10 replay**](https://hangar-survey-lab-gd.gdahlberg55.chatgpt.site/replay.html) · [**Equipment and system design (PDF)**](docs/hardware/paired/Hangar-Scan-BOM.pdf) · [**Sensor configuration**](sensor-config.json)

Four overhead scanners survey the room and locate the object. Two rovers park at additional viewpoints to capture surfaces missed from above. The system estimates scanner poses and combines their measurements into a single point cloud in hangar coordinates.

## Start here

- **Scan a new object.** Use a regular desktop Chrome window with WebGL 2 and several GB of free site storage. Private or guest windows can limit temporary storage. Select **Open STL** and choose a file already positioned in metres with Z up. The browser processes the file on the device. The scanner runs autonomously through acquisition, registration and export. The hangar starts empty. Autoplay advances to the object when the room is ready. At 2× the occupied 787 sequence lasts about 16 minutes once loaded. Processing time depends on the device. Choose **Watch rover departure** to follow the first drive. Save all four files once verification finishes.
- **Watch a recorded example.** No input is required. The replay starts at zero points. The first scan file arrives about 12 seconds into 16× playback. **First points** jumps to that delivery. Select **Follow S6**, **Follow S7** or **Top** to see the routes. **Final sample** jumps to the end. **Restart** clears the display and begins again.
- **Run from source.** Follow [Prepare the map](#prepare-the-map) and [Use the browser](#use-the-browser) below, or run the [command line](EVALUATION.md#run-the-cli).

[How it works and AI assistance](docs/README.md) · [Check a saved scan](EVALUATION.md#verify-saved-files) · [Recorded survey details](review/README.md) · [Bill of materials with source links](docs/hardware/paired/bom.md)

## Recorded 787-10 example

| Installation | 3 mm surface coverage | 100 mm surface coverage | RMS error | Occupied cycle | Warm first use | Logged contacts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 257103, replay | 40.8541% | 99.4856% | 2.544 mm | 31:54 | 2:09:38 | 0 |
| 257104 | 37.5945% | 99.4818% | 2.737 mm | 32:04 | 2:09:48 | 0 |

These are local simulation results for the organizer’s example. Each row uses one million area-weighted surface samples. The clock for an occupied cycle starts after the survey and empty-room setup. Warm first use includes both. Actual processing time depends on the computer. The independent score uses the full output cloud. The replay displays a smaller sample.

**Registration limits.** The overhead scanners saw two of eight independent check targets in each installation. The largest discrepancies were 12.44 mm for 257103 and 4.25 mm for 257104. These checks sample the alignment at specific locations. The RMS column measures the cloud against the aircraft surface.

Both rovers stopped five times ahead of the wing and five times behind it on their respective sides. Neither went directly beneath the fuselage in this example. Coverage remains weaker near the wing roots and underside. The simulation cannot certify a physical installation.

## Prepare the map

Use Node.js 22.12 or newer and npm. For the 3D view use desktop Chrome with WebGL 2 and local site storage. These examples use PowerShell 7. Open the folder containing `package.json` and create a sibling folder called `inputs`. Use a fresh extraction with write access to its parent. Git is optional.

| Path from the source folder | What to supply |
| --- | --- |
| `../inputs/Hangar_model.stl` | Original Environment download with the exact header and bytes. |
| `../inputs/object.stl` | One nonempty binary or ASCII STL up to 128 MiB, already placed in hangar metres with +Z up. |

Run each command separately and stop on error. Map preparation checks the original and copies it to `public/maps/Hangar_model.stl`. It leaves a mismatched destination untouched and stops.

```powershell
npm ci
npm run prepare:map -- "../inputs/Hangar_model.stl"
```

The Environment file has 34,156 triangles. [Map preparation](scripts/prepare-map.mjs) checks the SHA-256 fingerprint `cb89b50e0e96f290c0e971c1e5ae00c18b4b4fd3ed5c4d58014fffac062ab006`. Keep the original for validation.

For a command-line scan, create a fresh output folder and run the default command. Keep the final JSON line as the receipt. For reproducible comparisons use the [receipt-saving instructions](EVALUATION.md#run-the-cli) instead.

```powershell
New-Item -ItemType Directory -Path ../quick -ErrorAction Stop
npm run scan -- --input ../inputs/object.stl --output ../quick/scan.ply
```

The default uses the same four overhead scanners, two rovers, overlap schedule, newer timing and seed 257103 as the browser. For a small part, keep its original position and units and use the same command. The planner may choose a shorter route. See [practice cases](EVALUATION.md#optional-practice-cases) and [equipment datasheets](docs/README.md#equipment-and-power).

## Use the browser

```powershell
npm run build
npm run demo
```

Leave the terminal open. In Chrome use the complete local address under **Open the demo in Chrome**. The bare address and the full query `?stack=roof4-rovers2&mode=overlap&speed=2` select the same setup. Partial queries can change the defaults.

1. Check **B+C · 4 overhead + 2 mobile · Overlap**, **Newer**, seed **257103** and **2×**. Select **Open STL**. Survey and empty setup run automatically. **Run empty room** is a separate control. If you copy its command, change the output to a fresh path such as `../cli-empty-257103/scan.ply` to keep the object scan separate.
2. In the default view, the hangar starts empty. Playback advances to the model once setup finishes. If you paused or use reduced motion, press **Play** or **Fast-forward to latest capture**. During discovery, both rovers wait for four overhead scans. **Watch rover departure** appears after the first drive. Choose **S6** or **S7** and use that button to follow from the first move. **Follow execution** follows the active task. On smaller screens, camera controls are in **Views**.
3. Open **Run log** and check [each rover’s stops and returns](EVALUATION.md#check-each-rover). A detected object with a rover refusal shows **Partial scan**. The warning gives the first refusal per affected rover, its time, reason and retained count. The log keeps all refusals. The planner can choose up to two outings per rover, with a maximum of 20 mobile captures across the fleet. A planned station can yield no points.
4. Treat any contact as **Unsafe**. Select the event to inspect the parts and location, then choose **Exit contact view**. Preserve the evidence even when the survey fails.

Live playback pauses when it catches up to the calculation. The rovers park for precision sweeps. Overhead detail is computed after the route so the moving vehicles can block rays, then displayed at its original time. Use **Replay from rover departure** to see both together. Keep the tab open until you save all four files. **Watch the 787 replay** opens a separate recording.

**Layers** and playback speed change the display only. In **Walkaround**, drag to look, move with WASD or the arrows and press Esc to exit. After verification, try **Replay TS60** or **Stations → Inspect return**. **View points** hides the input mesh and shows up to 160,000 samples. Export the PLY for every retained point.

## Save one run

Choose **Download PLY** for a normal detection. The button says **Download partial PLY** for a nonempty partial scan. **Download unsafe PLY** takes precedence even at zero points. Other zero-point runs use **Download empty PLY**.

Save all four downloads with the same `scan-<run-id>` prefix. Create the sibling folders below and rename the files as shown. Keep the original receipt separate. Use new paths for each run.

| Download | Suffix | Destination for seed 257103 |
| --- | --- | --- |
| PLY button | `.ply` | `../browser-257103/scan.ply` |
| Log JSON | `.ply.json` | `../browser-257103/scan.ply.json` |
| Evidence HSC | `.ply.hsc` | `../browser-257103/scan.ply.hsc` |
| Receipt | `.receipt.json` | `../receipt-257103/browser.receipt.json` |

Allow several gigabytes each for browser storage and downloads. The 3 GiB free-space warning is advisory. Above 512 MiB combined PLY and HSC the worker tries temporary site files. Without that support the combined limit is 2,000,000,000 bytes. If storage is unavailable or a large export fails, the [explicit CLI command](EVALUATION.md#run-the-cli) runs a fresh survey with the same settings.

Wait for all downloads to finish and [verify the files](EVALUATION.md#verify-saved-files). If **Discard temporary copies** appears, save every run in the tab before using it. It clears temporary copies and links for the whole tab. Saved files stay intact. Closing the tab can leave site data on disk.

Keep the [third-party notices](public/licenses.txt) with the browser files. The map and object are separate inputs.

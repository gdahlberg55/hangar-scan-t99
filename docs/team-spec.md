# Scan engine interfaces

The browser worker and CLI share one autonomous scan engine. The simulator receives the unknown object. The planner learns about it through noisy instrument readings. [Shared types](../src/shared/contracts.ts) define plain records, arrays, typed arrays and buffers for [structured cloning](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Structured_clone_algorithm). The methods stay inside one worker or Node process.

```mermaid
flowchart LR
  Upload[Object STL] --> Sim[Simulator]
  Map[Verified hangar and nominal rig] --> Sim
  Map --> Plan[Planner and registration]
  Plan -->|angular raster| Sim
  Sim -->|mixed local returns and survey estimate| Guard[Measurement guard]
  Guard --> Plan
  Sim -->|scene, motion and contacts| UI[Display and run log]
  Plan -->|measured previews| UI
  Plan --> PLY[Object cloud in metres]
```

| Module | Named export | Contract |
| --- | --- | --- |
| [Hardware](../config/rig.ts) | `rig` | Nominal poses, per-product limits, survey uncertainty and any permanent targets. |
| [Simulator](../src/sim/index.ts) | `createSimulator(input: SimulatorInput): Simulator` | Synchronous `capture` and `scene()` for the display triangle buffer. |
| [Planner](../src/planner/index.ts) | `createPlanner(input: PlannerInput): Planner` | Alternate `next()` and `observe(observation)`, then call `finish()` after null. |
| [Engine](../src/core/index.ts) | `runScan(input: RunInput, onEvent?: OnEvent): Promise<RunResult>` | Pass both STL ArrayBuffers. The result contains the binary PLY, vertex count and run log. |
| [UI worker](../src/ui/scan.worker.ts) | `await runScan({mapStl, objectStl}, event => postMessage(event))` | Store each capture on its station timeline. Send the resolved result as a completion message. Handle rejection. |

## Scope and conventions

* Only the simulator parses the object. The UI may display the simulator's `ready.objectTriangles`. The planner may parse the supplied map. No imports from simulator, core, UI or CLI in planner code, including via re-exports. Never route object data, collision telemetry, exact misses, truth transforms, mesh labels, file metadata or the simulator random seed into planning or reconstruction.
* [The input guard](../src/core/access.ts) verifies a private map copy. [The engine](../src/core/session.ts) gives each side separate maps, cloned nominal settings and independent fixed seeds. It copies just the measured XYZ triples and estimated pose components into a fresh observation, rejecting malformed or non-finite packets. The planner receives neither the unused bytes behind a typed array view nor the simulator's extra metadata. This is an application boundary within one process. Source review and the dependency test complement the runtime checks.
* In metres, +Z up. Optical pose maps sensor to hangar. Unit quaternion xyzw. Azimuth turns +X toward +Y, elevation from XY toward +Z. Ray direction is `[cos(el)*cos(az), cos(el)*sin(az), sin(el)]`. Each start is the first ray. Last angle is `start + (count - 1) * step`. Steps are positive radians. Keep each request at most 1,000,000 rays. Use consecutive requests to tile a larger field. Account for physical acquisition and overhead across tiles.
* One outstanding request at a time. Planner retains the request between calls. Simulator returns all detected noisy points mixed in sensor-local metres, and an independently estimated sensor pose. No padding for misses. An empty observation is valid. Planner returns the number accepted in that capture and optionally up to 8,192 preview points. Finish returns binary little-endian PLY, float32 x y z in hangar metres then uchar sensor, 13 bytes per vertex. A zero-vertex result is valid.
* Exclude known hardware using [nominal installation dimensions](../src/sim/README.md) and measurement uncertainty, including the active station's bracket and the other stations. Keep nearby unmodeled surfaces eligible. Only the simulator knows the as-installed poses.
* Core emits `ready`, then `planned` and `capture` for each request, then `processing` before resolving. A capture event contains its own log entry and optional estimated preview. No callbacks cross worker boundaries.

## Trace one output point

`CaptureLog.estimatedPose` is the noisy survey estimate **before** map refinement. After `planner.observe` returns, the engine copies the optional `Update.registration` into that capture's audit record. This record never enters later observations or commands. Older logs can omit it.

* `registration.pose` is the sensor-to-hangar pose actually applied. If the map fit was rejected, the planner can retain the survey estimate.
* `nearM` and `farM` are signed **additive** corrections in metres. For local XYZ vector `p`, compute range `r = length(p)`. Use `nearM` at or below 50 m and `farM` above 50 m. Multiply `p` by `(r + correction) / r`, rotate by the applied quaternion and add the applied position.
* When a point survives filtering and merge, `registration.example` can link the capture's first retained sensor reading (`local`) to its registered hangar coordinates (`world`). The zero-based `plyIndex` counts vertices from the beginning of the combined cloud. Read its XYZ and sensor byte at offset `headerBytes + 13 * plyIndex`. The coordinates are stored as float32. A capture without a retained vertex has no example.

## Timing and playback

Every station has its own simulated clock, in seconds from the same zero. Separate stations can work concurrently. Commands on one station run serially, including motion and settling. The simulator schedules commands and the core checks each interval.

1. **Initial discovery.** Queue one sweep per station before observing results. A missing `ScanRequest.searchPass` or an explicit zero identifies this batch.
2. **Empty search.** When all initial stations miss, the [current planner](../src/planner/README.md) queues one additional batch of floor sweeps from the low stations with `stage: 'discovery'` and `searchPass: 1`. The interface allows consecutive integers for further passes. The first command of a new batch must wait for the last command of the previous batch. Queue each complete batch before reading its results. The pass identifier is preserved in planned events, capture requests and JSON logs. If the search budget expires without evidence, export an empty cloud.
3. **Precision.** Freeze all detail requests and sample allocations using completed discovery evidence. Omit `searchPass` on precision requests. Even the earliest precision motion must wait for the final discovery command to finish. Recomputing a peer's allocation from an unfinished scan would use evidence unavailable at its start. Manage the output memory cap separately during merge.

For example, if discovery ends at 5 s and 7 s, both stations may start pass 1 at 7 s. If they finish at 12 s and 15 s, the earliest precision start is 15 s. The engine evaluates one command at a time to bound memory. Events and `captures` follow evaluation order. Sort by time for playback, animate each station track, and reveal only the previews whose captures have finished.

Simulator owns motion and contact detection. Include startup contacts once in the first capture, even if multiple stations start at zero. Each unplanned onset supplies both part names, position and time. Motion samples and collisions remain on the presentation and audit side. The aggregate collision log is chronological.

`simulatedS` is the largest capture end. `computeS` measures engine wall time including planning, physics, online registration, event delivery and the final `postprocessS` spent finishing the cloud. File I/O and playback are separate. Playback speed never changes acquisition or planning.

## Run from the repository root

```sh
npm ci
npm run prepare:map -- "Hangar_model.stl"
npm run scan -- --input "object.stl" --output "scan.ply" --log "run.json"
node --import tsx tests/integration/check-output.ts "scan.ply" "run.json"
npm run check
npm test
npm run test:engine
```

Use new filenames in an existing directory. The [CLI](../src/cli.ts) uses [exclusive creation](https://nodejs.org/download/release/v22.23.2/docs/api/fs.html#file-system-flags) to preserve existing files. Omit `--log` to write `<output>.json`. Use `--map` to pass the official Environment file in another location. Both runtimes check the same [SHA-256 digest](https://nodejs.org/download/release/v22.23.2/docs/api/webcrypto.html#subtledigestalgorithm-data) before planning. For the browser use localhost or HTTPS for Web Crypto.

The saved-output check validates every vertex, sensor ID and the overlap schedule without access to the target file. The engine tests use in-memory surfaces and the full map. The off-centre check tests background removal with a 30 mm margin. The empty-scene check places a surface beyond sensor range and expects zero exported vertices. A 50 mm cube tests recovery after an empty initial search and the transition to precision. The separate area coverage evaluation uses a 3 mm threshold.

# How the survey works

[Start the demo](../README.md) · [Verify the files](../EVALUATION.md#verify-saved-files) · [Read the clocks](../EVALUATION.md#read-the-clocks)

The object stays fixed throughout the survey. The robots use noncontact measurement. Any simulated contact is reported as unsafe. The simulator uses the object STL for returns and contact detection. The viewer can display the mesh. The planner uses map data, surveyed controls, measurements and estimated poses. Surface grading runs separately after acquisition.

```mermaid
flowchart LR
    A[Survey and empty room] --> B[Occupied discovery]
    B --> C[Roof detail]
    B --> D[Route and parked scans]
    C --> E[Register returns]
    D --> E
    E --> F[PLY and evidence]
    F --> G[Offline grading]
```

## Scene and source notes

The detailed room in [hangar.glb](../public/room/hangar.glb) is a static Blender 5.2.2 export built around the organizer’s hangar model. Window openings, lighting and interior finishes serve the display. The scanner and contact simulation use the original [prepared map](../scripts/prepare-map.mjs). The viewer loads the selected object separately. The visible instrument and rover assemblies are authored representations. Their appearance cannot establish mechanical fit.

The browser uses Three.js and three-mesh-bvh. [Notices](../public/licenses.txt) travel with the browser files. The [lockfile](../package-lock.json) records the build and test dependencies. The map and the object are supplied separately. Use controlled local addresses for tests with private geometry.

**AI assistance.** I used AI to research equipment, compare designs, develop the simulator and viewer, and check code, calculations and documentation. I chose the four-overhead and two-rover comparison, asked for matching passes on both sides, and used the coverage gaps to set the next route tests. The run log and replay files show which measurements the system actually retained.

## Measurement and motion

1. A temporary Leica Nova TS60 I surveys 40 control sites and eight independent check sites. Four inverted S70s measure the empty room and register their readings against the controls. The eight check sites stay out of the fit.
2. S0–S3 survey the occupied room. Both controllers wait for complete discovery files. Roof detail can continue while the rovers travel. Missing measurements leave space unknown.
3. S6 and S7 share the roof observations. Each uses its own ground readings to check a proposed path and its exit. One rover’s successful passage cannot clear a path for the other.
4. Each parked scan uses a fitted pose and range correction to put retained precision readings in hangar metres. The HSC archive preserves local measurements and ray references for replay.

## Where the rovers can go

The [planner](../src/planner/rover-evidence.ts) tests mapped floor and obstacles on **600 mm squares**. It checks measured clearance separately on **100 mm squares**. Each layer needs two distinct measured source squares, independently for the floor and each of five 240 mm height bands. Repeated readings in one square count once. For marginal support a single reading must reach the farthest corner within the distance limit.

After sensor filtering, the planner expands an obstacle hit by its uncertainty. For example, a roof foreground hit has 35 mm of padding. Every fine square touched by that box is blocked, including both sides of a shared edge. A corner can block four squares. The height test includes the padding below the floor and above 1.2 m. The first blocking observation stays on record. A block overrides earlier clearance. Extra optical detail can close a path but cannot open it.

At 0.6 m/s, the model adds 0.48 m ahead for latency and braking on a moving leg. The separate fleet reservation adds 0.042 m for one response interval, giving 0.522 m total. The rover’s 0.68 m radius grows by 0.15 m plus position uncertainty. The 0.15 m already covers the 0.065 m field supplement. These are simulation assumptions.

## Routes and readout

The [overlap session](../src/core/hybrid-session.ts) uses planner seed 174. The [route](../src/planner/rover.ts) depends on discovery.

| Decision | Maximum parked exposures per rover |
| --- | --- |
| Fallback | Up to two on one outing. |
| Split | Up to four outbound and a possible fifth on the return. |
| Reciprocal split | Up to five more after both rovers return with five eligible views each. |

For the second outing, the planner reflects the other rover’s registered stations across a measured axis. It tries direct paths, bends and nearby offsets. If these fail, a bounded search tries connected measured floor. It can try intermediate headings when the first steps are blocked. Each leg must work in both directions. New evidence, drift, power or storage can shorten the route.

The fleet can attempt **up to 20 mobile captures**, ten per rover across two outings each. Both rovers must settle at home after the first outing before a second can start. Confirm each departure and return in the [motion records](../EVALUATION.md#check-each-rover). A refused command without exposure earns no scan. A failed fit still consumes the attempt.

The [paired allocation](../src/shared/rover.ts) permits up to 6,291,456 rays per mobile scan, including up to 3,145,728 for navigation. During the reciprocal pass, two eligible heads can each gain up to 524,288 rays within that ceiling. A shared snapshot protects roof detail and later readouts. After the first increase, the planner also protects two spare readouts. Those slots do not authorize more travel or exposures. Each exposure costs the full sweep and file transfer even if fewer cells are read.

The [readout planner](../src/planner/rover-scan.ts) ranks regions for detailed sampling. Once roof discovery confirms a patch, the surrounding blocks of an unconfirmed hint below 50 mm get one third of that hint’s usual priority. Its central block keeps full priority. Stronger evidence in the same region can still win. This weighting cannot establish route clearance.

## Equipment and power

Find the product specifications and datasheet references in [Focus S70](../config/focus-s70.ts) under `focusEvidence`, [Ranger Mini, MID-360 and microScan3](../config/ranger.ts) under `rangerSources` and [Nova TS60](../config/hybrid.ts) under `datasheet`. These files link to external sources. The table gives simulation assumptions.

| Component | Modeled assumptions |
| --- | --- |
| [S70 scanners](../config/focus-s70.ts) | Nominal 0.6–70 m under modeled conditions. Range scatter 1.5 mm and angular scatter 19 arcseconds per axis. Warm setup adds 10 s per sweep. |
| [Rover hardware and homes](../config/ranger.ts) | AgileX Ranger Mini 3.0 at 0.6 m/s with 4 s settling. Each carries one Livox MID-360 for navigation and two SICK microScan3 units for protective fields. S6 starts at (−11.6, −30) m facing +90° and S7 at (+11.6, +30) m facing −90° in hangar XY. |
| Per rover | The 1,152 Wh base draws 65 W idle or 384 W driving. The 768 Wh auxiliary pack supplies 440 W normally and 455 W while scanning. Both start warm and full at occupancy. |
| [Output](../src/core/hybrid-audit.ts) | Maximum 100,663,296 retained points. Readout can omit eligible shots earlier. |

## Limits

The [viewer](../src/ui/viewer.ts) uses an authored rover and a detailed room with a simpler enclosure as fallback. Amber dashes mark plans, solid paths trace simulated motion, and cyan and emerald rays show sampled S70 returns. Visible markers and field outlines cannot prove observations or continuous protection.

Only overhead measurements contribute to independent setup checks. The TS60 combined shot allowance of 4 s is optimistic. The temporary floor reference still needs a suitable support. The overlap model assumes synchronized warm instruments, buffering and sustained throughput. The interference screen covers the roof heads. No cold start or recharge credit enters the estimate. Mobile interference, mechanical fit, braking and installed performance remain unverified.

[Equipment PDF](hardware/paired/Hangar-Scan-BOM.pdf) · [Itemized estimate](hardware/paired/bom.md) · [Machine-readable estimate](hardware/paired/bom.json) · [Sensor configuration](../sensor-config.json) · [Third-party notices](../public/licenses.txt)

Use the **113-line paired bill** for pricing. Its 15 counted devices include six precision scanners. The core estimate is **$238,579.79–$321,670.83**. Conditional items and credits can raise the upper estimate by $23,291.02 to **$344,961.85**. Installation labor, calibration services and software rights remain unquoted.

The sensor file preserves the engine’s earlier 29-row estimate under `inventory.sourceBill` to explain the simulation inputs. Its $203,832.34–$278,712.26 range is superseded. Adding it to the paired bill would double-count equipment.

| Item | How the paired bill accounts for it |
| --- | --- |
| FARO Focus S70 | Five loose scanners at $16,114 each in the low case, plus one $25,951 kit. The kit row charges only the difference above the loose rate for the sixth head. |
| 19 V supplies | One included in that kit and five purchased separately. Six heads have power. |
| Mobile relays | Two at $177, one on each rover. |
| Remote stops | Two FORT handhelds at $6,432 total, plus two receivers estimated at $5,733.72–$6,401.72 total. |

### Reading the printed bill

For a paper copy, look up each source code in the [source records](hardware/paired/bom.json) under `sources`. The [itemized Markdown](hardware/paired/bom.md) links each row directly. Some codes share a URL because they document separate uses of the same listing. S034 refers to pages 3–4 of the [organizer’s example](https://gmr-hack-26.vercel.app/files/sample-bom.pdf#page=3). It supplies an allowance only. The supplier links identify the hardware.

The P03 cord assumption applies to the low case. The `s70Mains` row covers missing scanner cords. For each protective field scanner the sensor file reports 7 W typical and the power budget allows 34 W. With the optional fan, estimated auxiliary demand per rover is 442.06 W idle and 455.58 W active, exceeding the simulated figures by 2.06 W and 0.58 W respectively.

Check [roof support](hardware/paired/bom.md#roof-support), labor, conditional costs and unquoted work before interpreting the totals. See [simulated timing](../EVALUATION.md#read-the-clocks) for the setup and repeat boundaries.

The [eight-station estimate](hardware/bom.md) records an earlier design. The [four-overhead and two-rover bill](hardware/paired/Hangar-Scan-BOM.pdf) applies to this release.

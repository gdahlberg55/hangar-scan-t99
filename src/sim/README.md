# Fixed scanner simulation

Only the simulator loads the object. `scene()` returns a separate display buffer. `capture()` returns mixed local XYZ, a measured installation estimate and a separate display log. The planner receives only the observation. See [team interfaces](../../docs/team-spec.md), [hardware assumptions](../../docs/hardware/decision.md) and [sensor data and sources](../../config/rig.ts).

## Known background for registration

**Include the installed rig in background rejection.** A rearward ray can return a point on the firing unit's own shelf or wall plate. Other scanners and their supports also produce returns. Use the public station placements and product dimensions, with a noise allowance. No simulator imports or per-ray labels are necessary. Each mount has these local limits in metres relative to its nominal optical centre.

| Part | Geometry |
| --- | --- |
| Rotating head | Product mesh at simulated yaw. Sweep screen radius 0.12425, Z from −0.191 to +0.090 |
| Quick mount | Three fixed steps of radii 0.059, 0.064 and 0.062, Z from −0.215 to −0.191 |
| Two connectors | Along X from +0.0595 to +0.072, Y ±0.012, Z −0.202, stepped radii 0.008, 0.006 and 0.004 |
| Deck | X −1 to +0.10, Y ±0.105, Z −0.235 to −0.215 |
| Plate | X −1 to −0.975, Y ±0.105, Z −0.65 to −0.15 |
| Stays | 40 mm square from (−0.975, ±0.075, −0.61) to (−0.08, ±0.075, −0.235) |
| Fastener heads | Radius 11 mm, X −0.975 to −0.967, Y ±0.075, Z −0.185 or −0.565 |

## Concurrent acquisition

The planner queues a complete discovery pass before that pass starts. The first pass uses `searchPass: 0` or omits the field. Its independent station queues start at time zero. If the planner requests another pass, all stations wait for the slowest previous command to finish coasting. The first command with a higher pass number sets that shared start time. Peers in the same pass can then overlap. Each station still waits for its own previous coast before starting a new slew.

The planner fixes the complete precision queue using discovery measurements. Precision waits for the last discovery pass to finish and omits `searchPass`. The simulator rejects decreasing pass numbers and discovery commands after precision begins.

The simulator computes observations one request at a time. Timestamps describe physical concurrency, so capture records across different stations can arrive out of time order. Elapsed acquisition time is the maximum end time. Compute time, including planning, is measured separately. Startup contacts appear only on the first successful capture, even when several scanners start together.

This schedule assumes a static scene, independent head drives and wired supplies, synchronized command dispatch, and enough local buffering or network capacity for simultaneous acquisition. Setup covers warm command handling and settling. Installation, survey and commissioning precede the timed run.

**Laser interference is an unverified commissioning assumption.** The model assumes that simultaneous operation with the configured pulse rates and sectors produces negligible cross-talk. It does not simulate foreign pulses or assert manufacturer-guaranteed isolation. Commissioning would compare single-unit and concurrent scans for dropped returns, spurious ranges and shifts in repeatability, especially where instruments face one another. If interference is significant, conflicting sectors would need staggered operation and a new timing estimate.

## Acquisition and limits

* Survey occurs in the empty building before scanning. Placement scatter around the nominal seat is assumed to be 2 mm and 0.02° per axis. The instrument centre is observed separately. Four temporary surveyed target centres form a horizontal square at local X 3 and 23 m, Y ±10 m, Z 0. Opposite measured sides recover two directions for an orthonormal frame. The target-centre uncertainty represents repeated observations, calibrated to the configured orientation uncertainty. Temporary targets are removed. Survey errors persist for the run.
* Each shot samples one direction in the Gaussian beam footprint. The closest double-sided hit on any surface wins before range rejection. This models edge sampling statistically. It omits waveform processing, material variation and multi-echo extraction. The reported direction uses noisy encoder angles. A persistent random range offset and independent repeatability noise share the specified radial variance.
* Each station clock includes slew, settling, run-up, full line cost and coast for each command. Acceleration assumes 0.5 s to maximum yaw speed. Each vertical line is discretized at its commanded azimuth. The head joint uses unwrapped radians. For multi-column captures the last three motion samples mark acquisition start, acquisition end and coast end. One-column commands end at acquisition end.

## Contact and STL assumptions

The 130 mm installation clearance radius includes free space. A clearance incursion alone generates no collision. A 64-sided prism screens the rotating head's sweep. Its largest modeled vertex radius is 124.209 mm rounded up. Only candidates reaching this screen need further head contact checks. Rays from other instruments retain the conservative sweep as an occluder, so changes to contact testing leave acquisition unchanged. The stationary base and both connectors use separate 32-sided circumscribed steps. Brackets are stationary. Planned wall attachments and joints within a station are exempt.

For nearby surfaces, the simulator tests the [viewer head mesh](../../assets/products/vz600i.ts) at the installed transform and yaw. The carry opening remains clear of a 4 mm cube centred 40 mm forward and 85 mm above the optical origin. A cube at 80 mm forward at that height can strike the handle during a slew. The simulator checks the starting pose and follows the same piecewise-linear yaw between motion samples as playback. It tests at intervals of at most 0.1° (about 0.217 mm of outer tip travel), then bisects observed entries ten times. A named pair logs one event per contact onset. Continued contact across commands generates no repeat event. Separation permits a later onset.

The timing is approximate. Brief grazing contact or separation wholly between probes can be missed. Coplanar overlap has no unique contact point. Optical offset and housing detail are estimates. The installed stations have disjoint sweeps. For hypothetical overlapping stations, a moving head is tested against its peer's last processed yaw, so simultaneous motion of two overlapping heads would require a joint timeline.

Triangle clipping catches a surface crossing a part even if all facet vertices lie outside it. For complete enclosure, equal vertex coordinates establish shared edges. Each connected shell is tested separately along six rays. An odd crossing count in every direction on one shell indicates enclosure. Overlapping closed shells are treated as a union of solids. Open seams, nonmanifold edges and nested shells intended to represent hollow cavities can make the inside ambiguous.

Binary STL requires an exact facet count and payload length. ASCII STL is consumed through the final solid. Each nonempty solid needs paired boundary lines and complete triangular facets with normals. When both boundary names are present they must agree. A malformed later solid rejects the entire upload.

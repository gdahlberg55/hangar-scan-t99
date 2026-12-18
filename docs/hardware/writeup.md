# Adaptive scanning from eight surveyed stations

**Earlier eight-station layout.** This document preserves the design study. Use the [paired equipment bill](paired/Hangar-Scan-BOM.pdf) for the current four-overhead and two-rover configuration.

Four low scanners look across the floor at 0.85 m. Four more at 18.5 m look over the same space from staggered positions. Each RIEGL VZ-600i can search the room and rescan selected angular windows. This arrangement pays for eight laser scanners to avoid indoor flight, repeated vehicle positioning and uncertain crane dynamics. Wired power eliminates recharge stops. The rotating scanner heads are the only exposed moving parts.

During commissioning, four temporary survey targets establish each station's orientation. An independent survey fix estimates its optical centre. Both estimates include noise. The targets and supports leave before the object arrives. The viewer shows nominal mounts and commanded head rotation. Reconstruction starts from the survey estimates and accepts a bounded pose and range correction only if it improves agreement with independent measurements of the known hangar.

All heads search concurrently. The planner excludes building and equipment returns from each sweep. Only after all discovery sweeps finish does it assign finer scans from the remaining evidence. Different heads can work in parallel. Each head completes its motion, settling, full vertical lines and deceleration before its next command. Elapsed acquisition ends when the last head stops. Total head time sums all capture durations, including overlaps. Host computation is measured separately.

The model assumes coordinated starts, local buffering and negligible laser interference. It omits network delays, including delivery of discovery data for planning and final measurements for export. Verify trigger timing, transfer rates and simultaneous firing on site. Staggering conflicting scans would increase elapsed time.

The planner filters each scan in hangar coordinates, samples evenly when a window exceeds its storage allowance and retains the first selected measurement per 1.25 mm cell. The binary PLY records coordinates in metres and the contributing sensor ID. No object mesh or surface labels enter planning or reconstruction.

At 40 m, 0.004° spacing gives a 2.79 mm pitch, but beam spread adds about 14 mm to the illuminated diameter. The scanner's stated ranging accuracy is 3 mm through 50 m and 5 mm farther away, before pose error. Dense sampling cannot guarantee coverage within 3 mm. Small objects may slip between search rays, points close to walls may be rejected, and no fixed station can see through an obstruction.

[Manufacturer specifications](https://www.riegl.com/fileadmin/media/Products/01_Terrestrial_Scanning/RIEGL_VZ-600i/RIEGL_VZ-600i_Datasheet_2026-11-03.pdf) · [Survey and acquisition assumptions](decision.md) · [Cost evidence](bom.md)

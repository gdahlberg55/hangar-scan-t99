# Eight-station installation budget

**$978,484 USD** as of 2026-12-16. [Machine-readable costs and assumptions](bom.json) · [Station definitions](../../config/rig.ts) · [Engineering decision](decision.md)

| Product or work | Qty | Unit | Extended | Basis | Source | Notes |
| --- | ---: | ---: | ---: | --- | --- | --- |
| RIEGL VZ-600i scanner package | 8 | $112,147 | $897,176 | Benchmark | [S1](https://www.riegl.com/en-usa/products/detail/riegl-vz-600i), [S2](https://api.usaspending.gov/api/v2/awards/CONT_AWD_140G0324P0294_1434_-NONE-_-NONE-/), [S3](https://www.find-tender.service.gov.uk/Notice/021571-2026/PDF), [S14](https://www.riegl.com/fileadmin/media/Products/01_Terrestrial_Scanning/RIEGL_VZ-600i/RIEGL_VZ-600i_Datasheet_2026-11-03.pdf) | Each unit covers search and precision. Eight viewpoints add high and low sightlines without travel or repeated setup. |
| RIEGL AC supply HW-VZXX-04-000-00 | 8 | $550 | $4,400 | Estimate | [S1](https://www.riegl.com/en-usa/products/detail/riegl-vz-600i) | Direct mains avoids battery swaps on elevated stations. |
| RIEGL M12–RJ45 HW-GP-03-056-00 | 8 | $225 | $1,800 | Estimate | [S1](https://www.riegl.com/en-usa/products/detail/riegl-vz-600i) | Factory 3 m data tail avoids a custom scanner pinout. |
| Braced steel survey shelf and adapter | 8 | $2,200 | $17,600 | Estimate | [S1](https://www.riegl.com/en-usa/products/detail/riegl-vz-600i), [S4](https://www.hilti.com/c/CLS_MODULAR_SUPPORT_SYSTEM/CLS_BRACKETS_MSS) | One metre of stand-off gives head clearance. Bracing limits motion between surveys. |
| Local power and Leviton Cat 6A drop | 8 | $1,450 | $11,600 | Estimate | [S5](https://leviton.com/content/dam/leviton/network-solutions/product_documents/product_specification/Leviton_11X-IUTAP_Cat_6A_UTP_CMP_Cable.pdf), [S1](https://www.riegl.com/en-usa/products/detail/riegl-vz-600i) | Dedicated copper and power drops keep the floor clear. |
| Ubiquiti USW-Pro-8-PoE | 2 | $384 | $768 | Listed | [S6](https://store.ui.com/us/en/products/usw-pro-8-poe) | Two distribution points keep copper within reach and provide optical uplinks. Scanner power is separate. |
| Ubiquiti UACC-OM-MM-10G-D | 2 | $20 | $40 | Listed | [S7](https://store.ui.com/us/en/category/accessory-tech-cabling/collections/accessories-pro-multi-mode-optical-fiber/products/10-gbps-multi-mode-optical-module) | One optic per end links opposite walls over fiber. |
| Corning OM4 002T58-35390-OR link | 1 | $2,400 | $2,400 | Estimate | [S8](https://ecatalog.corning.com/optical-communications/US/en/Fiber-Optic-Cables/Indoor/Indoor-Plenum-Cables/Zipcord-Tight-Buffered-Cable%2C-Plenum/p/002T58-35390-OR) | A perimeter trunk avoids a floor crossing and long copper runs. |
| APC NetShelter wall enclosure kit | 2 | $1,100 | $2,200 | Estimate | [S9](https://www.se.com/us/en/product-range/65999-netshelter-wallmount-enclosures/) | Protects the switches and keeps utilities outside the scan volume. |
| Dell Pro Max Tower T2 control station | 1 | $4,500 | $4,500 | Estimate | [S10](https://www.dell.com/en-us/shop/workstations/scr/desktop/appref%3Dprecision-product-line) | Local control, buffering and merge avoid cloud transfer. |
| Commissioning survey with Leica Nova TS60 | 1 | $18,000 | $18,000 | Estimate | [S11](https://leica-geosystems.com/en-us/products/total-stations/robotic-total-stations/leica-nova-ts60), [S1](https://www.riegl.com/en-usa/products/detail/riegl-vz-600i) | Independent survey controls pose drift. Temporary targets leave no permanent blind spots. |
| Temporary access and rigging | 1 | $12,000 | $12,000 | Estimate | [S12](https://www.genielift.com/docs/default-source/product-specifications/articulated-boom-lift/en-au/z-8060-product-specifications-2019.pdf) | Provides access for the 18.5 m mounts and survey control. Removed before operation. |
| Scanner integration allowance | 1 | $6,000 | $6,000 | Estimate | [S13](https://github.com/riegllms/ros-riegl-vz), [S1](https://www.riegl.com/en-usa/products/detail/riegl-vz-600i) | Remote commands support adaptive capture. Confirm licensed dependencies before deployment. |
| **Total** | | | **$978,484** | | | |

## Price basis

The sensors account for $897,176, 91.7% of the budget. [USGS award 140G0324P0294](https://www.usaspending.gov/award/CONT_AWD_140G0324P0294_1434_-NONE-_-NONE-) is a historical package benchmark. Its [official API record](https://api.usaspending.gov/api/v2/awards/CONT_AWD_140G0324P0294_1434_-NONE-_-NONE-/) identifies RIEGL USA, the instrument and the obligation. No 2026 US list price or firm quote is assumed. A 20% change in the scanner allowance alone moves the total by approximately $179,435. Each additional complete station costs $116,572 before network or commissioning changes. This is why the baseline holds at eight instruments despite spare device capacity.

Listed prices are from the US manufacturer store. For estimated rows the link identifies the product, support family or instrument class. Labor and allowance figures below are engineering estimates. Confirm local scope, stocking, electrical service, mounting, structural design, survey stability and software entitlements before procurement. Excludes tax, freight beyond the access allowance, building reinforcement, service renewals, long-term recalibration and ongoing energy. The existing hangar, distribution feeds and building datum are assumed available. The existing crane remains stationary and carries no added equipment.

1. **RIEGL VZ-600i scanner package** — USGS purchase 140G0324P0294 obligated $112,146.75 to RIEGL USA in August 2024 for a VZ-600i laser scanner. Use one whole award per site rounded to $112,147. Quantity and accessory split are unverified. The UK RAIB award of £77,279 excluding VAT is a separate comparison only.
2. **RIEGL AC supply HW-VZXX-04-000-00** — Allow $450 per supply plus $100 for local line cord and retention. Confirm regional cable kit.
3. **RIEGL M12–RJ45 HW-GP-03-056-00** — Allow $200 per tail and $25 strain relief. Confirm negotiated link rate.
4. **Braced steel survey shelf and adapter** — Custom. Allow $850 fabrication, $450 locking quick-mount interface and retention, $300 anchors and backing, $600 fitting per station. Hilti is a support reference only. Verify structure, vibration and access on site.
5. **Local power and Leviton Cat 6A drop** — Per station allow $750 branch extension and outlet, $500 cable and terminations, $200 tray, protection and test. Assumes existing distribution capacity.
6. **Ubiquiti USW-Pro-8-PoE** — US store shows $349 base and $384 including surcharge. Budget the latter. Disable PoE on scanner ports.
7. **Ubiquiti UACC-OM-MM-10G-D** — US store single module price.
8. **Corning OM4 002T58-35390-OR link** — Allow 180 m at $5/m plus $1,500 for pathway share, LC duplex termination, patching and test.
9. **APC NetShelter wall enclosure kit** — Allow $650 for a small cabinet and shelf, $450 for power, grounding, mounting and patch leads per cabinet.
10. **Dell Pro Max Tower T2 control station** — Family listed from $1,476. Allow $3,024 beyond that for a 64 GB RAM, 2 TB SSD workstation configuration, network interface, display and peripherals.
11. **Commissioning survey with Leica Nova TS60** — Five crew days at $3,000 plus $3,000 for instrument rental, survey fixtures, check points and adjustment. Reuse included 50 mm targets on temporary supports.
12. **Temporary access and rigging** — Allow $5,000 for a Genie Z-80/60-class lift rental and transport plus $7,000 for access crew, temporary control stands, suspension and stabilization. Site approval required.
13. **Scanner integration allowance** — Allow 40 h at $150 for integration and interface checks. No fee assumed for the published ROS wrapper. Confirm vendor libraries and entitlements separately.

## Installation assumptions

Use two protected distribution points on opposite sides, midway along the east and west walls, at about 10 m elevation, in utility space outside the scan volume. Route the four stations on each half to the nearer switch. The longest simple perimeter path is about 76 m including the vertical run, leaving margin for the 3 m tail, patch leads and service loops. Verify the installed channel length. Allow 180 m of duplex fiber between switches along the perimeter and a local wired controller at the east end. Cables run behind walls and inside or along the mounting supports. The visual model omits the concealed utilities.

With all eight scanners active, the array draws about 576 W typical and 680 W maximum at the DC inputs. Size building service separately for conversion losses, switches and computer. External AC supplies power every capture. Onboard packs, chargers and battery swaps are out of the operating cycle. Four temporary target positions per station are surveyed during commissioning. The crew removes targets, supports and access equipment before discovery. No permanent fiducials, mobile bases or external actuators are added.

The network allowance assumes each scanner buffers data locally and sends it to the controller. The simulation allows concurrent acquisition across stations and waits for all discovery sweeps before precision work. Its elapsed acquisition time excludes data delivery and synchronization delays. Check actual controller throughput, stage start skew and laser interference before relying on the parallel timing estimate. The budget assumes software coordination over the listed network. Any dedicated timing equipment or link upgrades would need separate pricing. See [timing assumptions](decision.md#what-the-scan-clock-measures).

## Sources

- [S1 · RIEGL VZ-600i, specifications and accessories under Download Area](https://www.riegl.com/en-usa/products/detail/riegl-vz-600i)
- [S2 · USAspending, USGS 140G0324P0294, total_obligation](https://api.usaspending.gov/api/v2/awards/CONT_AWD_140G0324P0294_1434_-NONE-_-NONE-/)
- [S3 · UK Find a Tender, RAIB3007, award 021571-2026](https://www.find-tender.service.gov.uk/Notice/021571-2026/PDF)
- [S4 · Hilti, modular support reference only](https://www.hilti.com/c/CLS_MODULAR_SUPPORT_SYSTEM/CLS_BRACKETS_MSS)
- [S5 · Leviton, 11X-IUTAP Cat 6A plenum](https://leviton.com/content/dam/leviton/network-solutions/product_documents/product_specification/Leviton_11X-IUTAP_Cat_6A_UTP_CMP_Cable.pdf)
- [S6 · Ubiquiti, Pro 8 PoE](https://store.ui.com/us/en/products/usw-pro-8-poe)
- [S7 · Ubiquiti, 10G multimode module](https://store.ui.com/us/en/category/accessory-tech-cabling/collections/accessories-pro-multi-mode-optical-fiber/products/10-gbps-multi-mode-optical-module)
- [S8 · Corning, OM4 duplex cable](https://ecatalog.corning.com/optical-communications/US/en/Fiber-Optic-Cables/Indoor/Indoor-Plenum-Cables/Zipcord-Tight-Buffered-Cable%2C-Plenum/p/002T58-35390-OR)
- [S9 · Schneider Electric, APC NetShelter wall enclosures](https://www.se.com/us/en/product-range/65999-netshelter-wallmount-enclosures/)
- [S10 · Dell, Pro Max Tower T2 family](https://www.dell.com/en-us/shop/workstations/scr/desktop/appref%3Dprecision-product-line)
- [S11 · Leica, Nova TS60](https://leica-geosystems.com/en-us/products/total-stations/robotic-total-stations/leica-nova-ts60)
- [S12 · Genie, Z-80/60 lift class](https://www.genielift.com/docs/default-source/product-specifications/articulated-boom-lift/en-au/z-8060-product-specifications-2019.pdf)
- [S13 · RIEGL, ROS 2 interface and dependencies](https://github.com/riegllms/ros-riegl-vz)
- [S14 · RIEGL VZ-600i datasheet, 3 November 2026, pp. 6–8](https://www.riegl.com/fileadmin/media/Products/01_Terrestrial_Scanning/RIEGL_VZ-600i/RIEGL_VZ-600i_Datasheet_2026-11-03.pdf)

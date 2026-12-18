# Hangar scan bill of materials

**Equipment and fabrication estimate · 18 December 2026 · USD**

Simulation engine `dea184d972aaefa5f24d59ae53a2f56c4f346f89`

Four overhead S70 stations and two mobile stations use 15 counted products. The six precision heads, two bases, two MID-360 units, four protective scanners and temporary TS60 are counted once each. The 48 passive targets remain separate.

[Item tables](#precision-scanners) · [Scope review](#cost-scope-and-remaining-work) · [Loading and fit](#the-equipment-envelope) · [Power](#power-margins-per-rover) · [System explanation](#system-explanation) · [Timing](#commissioning-and-repeat-time)

## Purchase scenarios

| Basis | Low case | High case |
|---|---:|---:|
| Core equipment and shop work | $238,579.79 | $321,670.83 |
| Triggered additions | $0.00 | $24,198.22 |
| Credit for two displaced adapters | $0.00 | -$907.20 |
| Purchase case total | $238,579.79 | $344,961.85 |
| Fixed and shared | $126,387.22 | $179,856.40 |
| Two mobile packages | $112,192.57 | $165,105.45 |

The placement rows divide the same purchase total. Equipment and bundled goods contribute $233,269.79 to $330,749.35. Outside fabrication and harness work add $5,310.00 to $14,212.50. The estimate includes all three optional GPUs. Field labor, site reconstruction and subscriptions remain outside the estimate.

| Upper case only | Net addition |
|---|---:|
| Automation and links, after credit | $16,126.60 |
| Battery, cord and kit shortfalls | $4,212.51 |
| Survey kit shortfalls | $1,558.25 |
| Processors if hosts arrive bare | $726.00 |
| Additional panel cooling | $376.50 |
| Regional charging provision | $159.98 |
| Two control power packages | $131.18 |
| **Total** | **$23,291.02** |

## Price basis

Every table shows two linked cases, low then high. Quantity splits list fixed and shared units first, then both mobile units. The sixth scanner adjustment and the negative credits belong with their corresponding base rates. The higher endpoint assumes every enumerated shortfall. Site requirements can increase costs further.

Listings are supplier comparisons. Prior prices include dated allowances. Shop work uses estimated hours at $120 to $150 per hour. Allowances use comparable material or subsystems. Conditional entries apply only if needed, and credits reverse displaced costs. S025 identifies the short structure estimate. S034 identifies organizer sample amounts on pages 3 and 4. The public product links on those rows support identification. The sample itself has no public price URL.

All amounts are planning references in USD. Suppliers have made no combined offer. Nine historical lines use organizer sample amounts. Pricing dates are preserved in the machine-readable item data. Current stock, eligible sale regions and validity of older endpoints remain open.

## Item tables

### Precision scanners

787 simulation, seeds 257103 and 257104. Last roof file at 537.160 s in both runs. Full occupied cycles took 1,913.945 s and 1,924.089 s.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| scanner · FARO Focus S70 • six scanner positions | 6 (4 + 2) | $16,114.00 / $19,496.03 | $96,684.00 / $116,976.18 | Listing | Four fixed heads see upper surfaces. Two mobile heads look under overhangs. One model simplifies spares and training. Prefer lower offers if calibration, firmware and control rights qualify. At 3 mm, roof returns alone covered 21.5483% and 21.5498% of samples in the same schedules. All six covered 40.8541% and 37.5945%. No separate roof-only timing is implied. | [N01](https://topotrade.com/en/equipment/faro-laser-scanner-s70-907631919512) · [S002](https://www.ebay.com/itm/267631694968) · [S008](https://www.sepltd.com/wp-content/uploads/2024/10/Focus-S70-tech-sheet.pdf#page=2) · [S009](https://knowledge.faro.com/Hardware/Focus/Focus/Technical_Specification_Sheet_for_the_Focus_Laser_Scanner#FocusM_and_FocusS) · [N03](https://knowledge.faro.com/Hardware/Focus/Focus/Connecting_to_the_Focus_using_WLAN) · [N43](https://knowledge.faro.com/Hardware/Focus/Focus/FARO_Focus_API-LSWebAPI) · [N04](https://knowledge.faro.com/Software/FARO_SCENE/SCENE/Download_and_Installation_of_the_FARO_LS_SDK) · [N02](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) · [S001](https://topotrade.com/en/equipment/faro-laser-scanner-s70-907631919512) |
| scannerKit · Sixth S70 kit • price adjustment | 1 (0 + 1) | $9,837.00 / $6,454.97 | $9,837.00 / $6,454.97 | Allowance | Use one $25,951 kit for position six when loose supply runs short. Add only the difference from its base price. Includes supply, card, two batteries, dock, case and tripod. A sixth loose head would need a fresh bundle comparison. | [N02](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) · [S008](https://www.sepltd.com/wp-content/uploads/2024/10/Focus-S70-tech-sheet.pdf#page=2) · [N03](https://knowledge.faro.com/Hardware/Focus/Focus/Connecting_to_the_Focus_using_WLAN) · [N43](https://knowledge.faro.com/Hardware/Focus/Focus/FARO_Focus_API-LSWebAPI) · [N01](https://topotrade.com/en/equipment/faro-laser-scanner-s70-907631919512) · [S002](https://www.ebay.com/itm/267631694968) · [S003](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) |
| supply · Focus S 19 V QuickCharge supply | 5 (4 + 1) | $125.00 / $125.00 | $625.00 / $625.00 | Listing | Five external supplies keep long scans independent of battery swaps. One comes with the kit. Credit any other compatible supply included with a head. Confirm cord and continuous duty. | [S010](https://shop.everscan.com/catalog/accessories/batteries-chargers/faro-focus-s-focus-m-focus-premium-focus-core-and-scanlocalizer-quickcharge-power-supply/) · [S136](https://media.faro.com/-/media/Project/FARO/FARO/FARO/Resources/2021/01/15/22/34/Tech-Sheet-FARO-Focus-Laser-Scanners-ENG.pdf?rev=cb02264ffcbd4123b82a5c42f29b14be#page=2) · [N01](https://topotrade.com/en/equipment/faro-laser-scanner-s70-907631919512) · [N02](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) · [N54](https://shop.everscan.com/catalog/accessories/batteries-chargers/faro-focus-s-focus-m-focus-premium-focus-core-and-scanlocalizer-quickcharge-power-supply/) |
| sdMedia · 32 GB SDHC Class 10 card equivalent | 5 (4 + 1) | $19.99 / $19.99 | $99.95 / $99.95 | Listing | Local cards buffer scans while another head uses the shared link. Credit supplied cards after verifying capacity, endurance and sustained writes. | [N06](https://www.bhphotovideo.com/c/product/1658088-REG/sandisk_sdsdun4_032g_gn6in_32gb_ultrasdhc_uhs_1_sd.html/overview) · [N05](https://knowledge.faro.com/Hardware/Focus/Focus/Memory_Cards_Used_With_the_FARO_Laser_Scanner_and_Formatting_Instructions) · [N02](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) |
| s70Mains · Regional 19 V adapter AC cord allowance | 6 (4 + 2) | $0.00 / $7.92 | $0.00 / $47.52 | If needed | Budget local AC cords only for supplies delivered without usable leads. Verify the regional plug and equipment inlet before relying on this price. | [S085](https://www.monoprice.com/Product?p_id=5285) · [S010](https://shop.everscan.com/catalog/accessories/batteries-chargers/faro-focus-s-focus-m-focus-premium-focus-core-and-scanlocalizer-quickcharge-power-supply/) · [N02](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) |
| kitDefect · Sixth kit supply and card shortfall only | 1 (0 + 1) | $0.00 / $144.99 | $0.00 / $144.99 | If needed | Replace a missing or failed kit supply or card only. Credit the working part if just one fails. The existing kit price already covers both. | [S010](https://shop.everscan.com/catalog/accessories/batteries-chargers/faro-focus-s-focus-m-focus-premium-focus-core-and-scanlocalizer-quickcharge-power-supply/) · [N06](https://www.bhphotovideo.com/c/product/1658088-REG/sandisk_sdsdun4_032g_gn6in_32gb_ultrasdhc_uhs_1_sd.html/overview) · [N02](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) |
| battDefect · Replacement PowerBlock only for nonserviceable used units | 6 (4 + 2) | $0.00 / $670.00 | $0.00 / $4,020.00 | If needed | A serviceable battery supports interruptions in external power. Replace only failed or missing packs. No extra runtime or reduction of the mains budget is assumed. | [N55](https://shop.everscan.com/catalog/accessories/batteries-chargers/faro-focus-s-focus-m-focus-premium-focus-core-and-scanlocalizer-power-block-battery/) · [N01](https://topotrade.com/en/equipment/faro-laser-scanner-s70-907631919512) · [N02](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) |

**Section total**  $107,245.95 to $128,368.61

### Automation exposure

The wired case is conditional on scanner compatibility. Supplier prices cannot establish control or extraction rights.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| autoReserve · Automation base interface cost exposure only | 6 (4 + 2) | $0.00 / $2,769.97 | $0.00 / $16,619.82 | If needed | A compatible interface could automate six triggers and file access without roof visits. Omit if licensed network control and extraction work on all six. Helical accessory pricing is a proxy. S70 compatibility and rights remain open. | [N50](https://shop.laserscanning-europe.com/DEMO-Automation-Adapter-for-Focus-S-scanner) · [N51](https://www.federalreserve.gov/releases/g5a/20260105/default.htm) · [N49](https://knowledge.faro.com/Software/BuildIT/BuildIT_Metrology/Scanning_with_Multiple_Focus_Scanners_Simultaneously_in_BuildIT_Metrology) · [N52](https://hts-3d.com/brochures/FARO_Laser_Scanner_Accessories.pdf#page=19) · [N53](https://www.manuallib.com/file/faro-focuss70-user-manual/) · [S004](https://knowledge.faro.com/Hardware/Focus/Focus/Automation_Interface_Manual_for_the_Focus_Laser_Scanner) |
| autoCredit · Conditional credit for displaced mobile adapter proxies | 2 (0 + 2) | $0.00 / -$453.60 | $0.00 / -$907.20 | Credit | Remove both mobile base allowances only when an automation base takes over their mechanical function. Restore $907.20 if both remain necessary. | [S022](https://www.lidaholics.com/product/overhead-3d-safety-adapter-for-faro-focus-s-focus-m-focus-premium-focus-core-5-8-inch-female-thread) · [N49](https://knowledge.faro.com/Software/BuildIT/BuildIT_Metrology/Scanning_with_Multiple_Focus_Scanners_Simultaneously_in_BuildIT_Metrology) · [N52](https://hts-3d.com/brochures/FARO_Laser_Scanner_Accessories.pdf#page=19) |
| autoLinkRoof · Conditional roof data runs distinct from two Wi-Fi access point links | 4 (4 + 0) | $0.00 / $101.82 | $0.00 / $407.28 | If needed | Wired transfer could bypass unreliable roof radio paths. Include only if the approved interface requires Ethernet. Verify connector, reach, security and throughput. | [S112](https://www.monoprice.com/product?p_id=9828) · [N49](https://knowledge.faro.com/Software/BuildIT/BuildIT_Metrology/Scanning_with_Multiple_Focus_Scanners_Simultaneously_in_BuildIT_Metrology) |
| autoLinkRover · Conditional local scanner data cable per rover | 2 (0 + 2) | $0.00 / $3.35 | $0.00 / $6.70 | If needed | A short scanner link lets each host collect its own file before wireless transfer. Omit if a proven integrated path exists. Bridge and MID leads serve different ports. | [S113](https://www.monoprice.com/product?p_id=9799) · [N49](https://knowledge.faro.com/Software/BuildIT/BuildIT_Metrology/Scanning_with_Multiple_Focus_Scanners_Simultaneously_in_BuildIT_Metrology) · [S052](https://neousys-web-bucket.s3.us-west-1.amazonaws.com/datasheet/nuvo-9160gc-intel14th-gpu-embedded-computer.pdf?2026=#page=1) |
| accessPoint · UniFi U7 Pro | 2 (2 + 0) | $189.00 / $189.00 | $378.00 / $378.00 | Prior price | Two access points offer alternate radio paths around the object. Consolidate only after a coverage test under load. Both share the 100 Mbit/s link. | [S055](https://store.ui.com/us/en/products/u7-pro?variant=u7-pro-us) · [S056](https://techspecs.ui.com/unifi/wifi/u7-pro) · [N32](https://techspecs.ui.com/unifi/wifi/u7-pro) |
| switch · UniFi Lite 8 PoE | 1 (1 + 0) | $109.00 / $109.00 | $109.00 / $109.00 | Prior price | One switch powers and connects both access points. Reuse an existing switch with sufficient ports and power. Scanner power remains separate. | [S057](https://store.ui.com/us/en/category/switching-utility/products/usw-lite-8-poe) · [S058](https://techspecs.ui.com/unifi/switching/usw-lite-8-poe) · [N33](https://techspecs.ui.com/unifi/switching/usw-lite-8-poe?subcategory=all-switching) |
| accessKit · Access point retention, protection and route consumables | 2 (2 + 0) | $18.70 / $59.24 | $37.40 / $118.48 | Allowance | Supports cable routing and retains the radios in service. Credit delivered mounts once. Verify cable category, run length and power loss. | [S072](https://www.homedepot.com/p/338765814) · [S112](https://www.monoprice.com/product?p_id=9828) · [N32](https://techspecs.ui.com/unifi/wifi/u7-pro) · [N33](https://techspecs.ui.com/unifi/switching/usw-lite-8-poe?subcategory=all-switching) |

**Section total**  $524.40 to $16,732.08

### Roof support

Four overhead stations. The original adapter cost is fully reversed. The fixed plate still needs engineering approval.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| adapter · Lidaholics Focus S overhead adapter | 4 (4 + 0) | $453.60 / $453.60 | $1,814.40 / $1,814.40 | Prior price | These four off-the-shelf prices show the cost displaced by a locked plate. L03 cancels them in full. No adapter purchase or inverted fit is assumed. | [S022](https://www.lidaholics.com/product/overhead-3d-safety-adapter-for-faro-focus-s-focus-m-focus-premium-focus-core-5-8-inch-female-thread) |
| L03 · Credit four fixed Lidaholics interfaces | 4 (4 + 0) | -$453.60 / -$453.60 | -$1,814.40 / -$1,814.40 | Credit | Removes all four adapter costs above. The inverted scanners require custom plates and positive locks. FARO prohibits the Quick Release in this orientation. | [S022](https://www.lidaholics.com/product/overhead-3d-safety-adapter-for-faro-focus-s-focus-m-focus-premium-focus-core-5-8-inch-female-thread) |
| ceilingPlate · Chief CMA395W angled adapter | 4 (4 + 0) | $59.95 / $66.40 | $239.80 / $265.60 | Prior price | An adjustable seat accommodates roof pitch without four different top plates. Omit only for an equivalent rated interface. Verify substrate, strength and the custom 1.5 in NPT transition. | [S023](https://www.bhphotovideo.com/c/product/462529-REG/Chief_CMA395W_CMA_395_Angled_Ceiling_Plate.html) · [S024](https://www.bhphotovideo.com/c/product/462529-REG/Chief_CMA395W_CMA_395_Angled_Ceiling_Plate.html/overview) |
| suspension · Suspended support, transition and cable restraint | 4 (4 + 0) | $400.00 / $1,050.00 | $1,600.00 / $4,200.00 | Prior price | Inversion puts the downward field over the object without a floor stand. The 1,920.056 mm spindle gap needs a rigid support, 1.5 in NPT transition and service restraint. Reuse only a verified equivalent. | [S025](#roof-support) · [N45](https://knowledge.faro.com/Hardware/Focus/Focus/Inverted_-Upside-Down-_Mounting_Guidelines_for_the_Focus_Laser_Scanner) · [S023](https://www.bhphotovideo.com/c/product/462529-REG/Chief_CMA395W_CMA_395_Angled_Ceiling_Plate.html) · [S059](https://www.grainger.com/product/Aluminum-Plate-6061-845T01) · [N42](https://sandsmachine.com/s_about.htm) |
| L01 · Grainger 845T01 blank for custom locking plate | 4 (4 + 0) | $37.49 / $50.72 | $149.96 / $202.88 | Prior price | Four blanks provide material for the required locked interface. A finished plate would replace this stock and L02. Verify strength and 180 mm fan clearance. | [S059](https://www.grainger.com/product/Aluminum-Plate-6061-845T01) · [S007](https://knowledge.faro.com/Hardware/Focus/Focus/Inverted_-Upside-Down-_Mounting_Guidelines_for_the_Focus_Laser_Scanner) |
| L02 · Machining of scanner-end locked plate | 4 (4 + 0) | $360.00 / $900.00 | $1,440.00 / $3,600.00 | Shop work | Allow 3–6 shop hours per station to fit the inverted head and secure fasteners against release. A catalog quick release cannot substitute. Confirm load, rotation and cooling. | [S119](https://sandsmachine.com/s_about.htm) · [S007](https://knowledge.faro.com/Hardware/Focus/Focus/Inverted_-Upside-Down-_Mounting_Guidelines_for_the_Focus_Laser_Scanner) · [N45](https://knowledge.faro.com/Hardware/Focus/Focus/Inverted_-Upside-Down-_Mounting_Guidelines_for_the_Focus_Laser_Scanner) |
| roofLock · Roof locks, anchor and long restraint allowance | 4 (4 + 0) | $37.69 / $69.59 | $150.76 / $278.36 | Allowance | Independent retention limits reliance on the primary joint. Allow positive locks, anchor fittings and $18.99 per 8 ft material comparison. Replace with a rated quote after verifying slack and fit. | [S072](https://www.homedepot.com/p/338765814) · [N45](https://knowledge.faro.com/Hardware/Focus/Focus/Inverted_-Upside-Down-_Mounting_Guidelines_for_the_Focus_Laser_Scanner) · [S071](https://www.bhphotovideo.com/c/product/1020065-REG/impact_sc_3230_safety_cable_3mm.html) · [N57](https://www.uscargocontrol.com/products/wire-rope-sling-single-leg-6x19-thimble-and-thimble-1-4-x-8) · [N58](https://www.fastenersplus.com/products/wire-rope-sling-single-leg-6x19-thimble-and-thimble-1-4-x-8) |

**Section total**  $3,580.52 to $8,546.84

### Building attachments

The 48 target tethers and four longer roof restraints have separate price references. Structural capacity and final attachment details remain open.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| F07 · Newhouse BC38 3/8 in beam clamp | 16 (16 + 0) | $5.62 / $7.60 | $89.92 / $121.60 | Prior price | Allow $89.92 to $121.60 for four clamp equivalents at each roof station. These attach the sloped plates to the building. The actual substrate, anchors and load path could change this amount. | [S070](https://www.homedepot.com/p/325186289) |
| F08 · Target tether proxy • Impact SC-3230 | 48 (48 + 0) | $5.91 / $7.99 | $283.68 / $383.52 | Prior price | One allowance per passive target. The 32 in lighting cable measures 812.8 mm and cannot span the 1,782.6 mm roof restraint. Confirm target attachment and rating. | [S071](https://www.bhphotovideo.com/c/product/1020065-REG/impact_sc_3230_safety_cable_3mm.html) |
| F09 · MYWISH SF-DP00075 bolt, nut and washers, 30 sets | 10 (8 + 2) | $18.70 / $25.30 | $187.00 / $253.00 | Prior price | Eight packs serve fixed hardware and one pack serves each rover. Substrate anchors have a separate allowance. Credit any supplied anchors once. F04 includes kit screws. | [S072](https://www.homedepot.com/p/338765814) · [S066](https://www.sick.com/media/docs/7/57/757/operating_instructions_microscan3_core_i_o_en_im0063757.pdf#page=71) |
| roofService · Permanent service supports and route fittings | 4 (4 + 0) | $22.48 / $91.20 | $89.92 / $364.80 | Allowance | Keep power and data runs clear of rotating heads. Reuse existing rated supports where routes, isolation and clearance allow. Lengths are estimates. | [S070](https://www.homedepot.com/p/325186289) · [S025](#roof-support) · [N23](https://www.homedepot.com/b/Electrical/100-ft/12-2/N-5yc1vZarcdZ1z1uh23Z1z1uhc6) |
| targetAnchor · 48 target interfaces, substrate-side anchor hardware lot | 1 (1 + 0) | $208.00 / $584.00 | $208.00 / $584.00 | Allowance | One lot covers wall attachment for 48 prepared brackets. Reuse proven site anchors where compatible. Actual substrate and load capacity are unknown. | [N35](https://www.homedepot.com/b/Hardware-Fasteners-Anchors/Hilti/3-8/3/N-5yc1vZc2e5ZpxZ1z0vrvsZ1z1aytx) · [S067](https://www.homedepot.com/p/202034282) · [S072](https://www.homedepot.com/p/338765814) |
| F05 · Everbilt 15252 steel bracket, 8 x 10 in | 48 (48 + 0) | $3.38 / $4.58 | $162.24 / $219.84 | Prior price | At $162.24 to $219.84, 48 brackets aim to set each target 200 mm off the wall. The 8 in envelope only approximates that distance. Verify stiffness and actual center. Seats are separate. | [S067](https://www.homedepot.com/p/202034282) |
| F06 · Grainger A36 steel blank 6 x 6 x 0.25 in, 866HP7 or 835ND7 | 48 (48 + 0) | $23.49 / $32.80 | $1,127.52 / $1,574.40 | Prior price | A stable steel face lets the magnetic seat return to its reference location. Omit where the bracket itself provides suitable contact. Check retention and corrosion. | [S068](https://www.grainger.com/product/Carbon-Steel-Plate-A36-866HP7) · [S069](https://www.grainger.com/product/Carbon-Steel-Plate-A36-835ND7) |

**Section total**  $2,148.28 to $3,501.16

### Survey instruments

One temporary instrument transfers the hangar datum. The final three items apply only if a serviceable kit lacks them.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| survey · Leica Nova TS60 I | 1 (1 + 0) | $30,946.00 / $37,500.00 | $30,946.00 / $37,500.00 | Prior price | One TS60 transfers a common reference across four setups for all six scanners. It also keeps eight checks outside the fit. Reuse a calibrated station if uncertainty and visibility are adequate. The low offer expired. No accuracy premium was measured. | [S011](https://topotrade.com/en/equipment/leica-ts60-0-5-imaging-total-station-with-accessories-fdd5ec8a98e4) · [S012](https://oventosystems.com/total-stations/leica-geosystems-ts60/) · [S013](https://leica-geosystems.com/-/media/files/leicageosystems/products/datasheets/leica_nova_ts60_ds.pdf?hash=266F462EC744F05D093601AF900133D5&sc_lang=en-us#page=2) · [S014](https://terrawisesolutions.com/wp-content/uploads/2023/12/Leica_MultiStation-MS60_User-Manual.pdf#page=83) |
| tripod · Leica GST120-9 tripod | 1 (1 + 0) | $525.00 / $540.00 | $525.00 / $540.00 | Prior price | One tripod supports all four setups. Moving it costs time but avoids three purchases. Deduct a compatible bundled tripod after checking fit and stability. | [S015](https://shop.leica-geosystems.com/survey/accessory/geosystems/leica-gst120-9-wooden-tripod/buy) · [S016](https://shop.leica-geosystems.com/reality-capture/accessory/rtc/gst120-9-wooden-tripod/buy) |
| prism · Leica GPH1P reference prism | 1 (1 + 0) | $1,900.00 / $1,960.00 | $1,900.00 / $1,960.00 | Prior price | One shared reference prism ties each setup to wall and floor marks. Moving it avoids duplicate prisms but adds survey time. Reuse a matched prism only after verifying center, offset and seating repeatability. | [S017](https://www.allenprecision.com/shop/1-106737-555631-gph1p-single-prism-assembly-1350) · [S018](https://shop.leica-geosystems.com/survey/accessory/geosystems/leica-gph1p-single-prism-precision-reflector/buy) · [S019](https://leica-geosystems.com/-/media/files/leicageosystems/products/datasheets/leica_reflectors_ds.ashx?hash=0FD380E53C81F0FB653FEA03F761448E&sc_lang=en) |
| T01 · Leica GEB242 793975 battery | 1 (1 + 0) | $0.00 / $661.25 | $0.00 / $661.25 | If needed | A serviceable battery keeps the TS60 mobile between sites. Allow $488.75–$661.25 only if absent or unusable. The expired offer included one. Verify local stock. | [S120](https://shop.hexagonmi.com/na/en_US/USD/Catalog/Laser-Tracker/Electronics/Batteries/GEB242-Lithium-Ion-Battery/p/793975) |
| T02 · Leica GKL311 799185 charger | 1 (1 + 0) | $0.00 / $391.00 | $0.00 / $391.00 | If needed | A charger supports later survey work. Allow $330–$391 only if absent. The expired offer included one. Check lead and regional compatibility. | [S121](https://www.allenprecision.com/shop/1-101226-799185-gkl311-single-charger-842) · [S122](https://shop.hexagonmi.com/na/en_US/USD/Catalog/Laser-Tracker/Electronics/Batteries/GKL311-Charger-Pro-3000/p/799185) |
| T03 · Leica GDF321 777508 tribrach | 1 (1 + 0) | $0.00 / $506.00 | $0.00 / $506.00 | If needed | The tribrach supports repeatable leveling after each move. Allow $374–$506 only if missing. Verify height and fit. The tripod serves a separate function. | [S123](https://www.allenprecision.com/shop/1-106610-777508-gdf321-pro-tribrach-no-op-1324) |

**Section total**  $33,371.00 to $41,558.25

### Control and check targets

Two of eight checks were visible in each simulation. Maximum discrepancies were 12.44 mm for seed 257103 and 4.25 mm for seed 257104.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| target · Omni 4130 100 mm sphere | 48 (48 + 0) | $208.75 / $208.75 | $10,020.00 / $10,020.00 | Prior price | Forty alignment spheres tie views together. Eight separate targets expose registration drift. Reuse surveyed targets only if stable and visible. Report missed checks and verify the assumed prism offset. | [S020](https://surveypro.us.com/products/100mm-scanner-sphere-with-prism-1) |
| seat · SECO 5114-050 mounts | 48 (48 + 0) | $78.07 / $97.58 | $3,747.36 / $4,683.84 | Prior price | Repeatable seats reduce the need to resurvey disturbed targets. Credit equivalent fixed mounts only after checking thread fit, retention and repeatability. Wall brackets and tethers remain separate. | [S021](https://aaisurvey.com/collections/accessories-1/products/seco-single-mag-mount-with-5-8-x-11-tip) |
| F03 · SECO 2080-00 Leica stud adapter | 1 (1 + 0) | $26.29 / $35.57 | $26.29 / $35.57 | Prior price | Sharing one $26.29 to $35.57 stud lets the prism move between two supports. A matching thread does not establish the 86.603 mm low center or tilted sightline. | [S062](https://secure.fltgeosystems.com/brands/seco/prisms-prism-poles/prism-poles/seco-prism-adapter-5-8-x-11-to-leica-stud-sec2080-00/) |
| X01 · Machining for the two transferable survey supports | 2 (2 + 0) | $240.00 / $750.00 | $480.00 / $1,500.00 | Shop work | Allow 2–5 hours each for the wall and low fixtures so one prism can serve both. A verified commercial seat could replace this machining. The 86.603 mm center and sightline still need proof. | [S119](https://sandsmachine.com/s_about.htm) |
| X02 · Wall target backing and bracket preparation | 48 (48 + 0) | $30.00 / $75.00 | $1,440.00 / $3,600.00 | Shop work | Allow 0.25–0.5 h per bracket for consistent mounting holes and finished edges. Credit matching predrilled hardware. F05 and F06 supply stock. Seats and site labor are separate. | [S119](https://sandsmachine.com/s_about.htm) |
| datumHardware · Transferable prism seating and repeatable datum hardware lot | 1 (1 + 0) | $37.40 / $101.44 | $37.40 / $101.44 | Allowance | Prices registration hardware without assuming the required 86.603 mm center or a clear 35.264 degree sightline. No second prism. | [S072](https://www.homedepot.com/p/338765814) · [S059](https://www.grainger.com/product/Aluminum-Plate-6061-845T01) · [S062](https://secure.fltgeosystems.com/brands/seco/prisms-prism-poles/prism-poles/seco-prism-adapter-5-8-x-11-to-leica-stud-sec2080-00/) |

**Section total**  $15,751.05 to $19,940.85

### Mobile stations

787, newer profile, four overlapping roof heads, 20 parked views. Seeds 257103 and 257104. One million surface samples at 3 mm, sample seed 1214.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| ranger · AgileX Ranger Mini 3.0 | 2 (0 + 2) | $13,695.95 / $17,500.00 | $27,391.90 / $35,000.00 | Prior price | Two bases reach low views without fixed floor stations. Rover returns added 19.3058 and 16.0447 percentage points beyond the recorded roof returns, including 143,333 and 121,344 of 440,174 underside samples. A changed fleet needs retesting. Confirm price, variant, braking and charger. | [S026](https://www.trossenrobotics.com/ranger-mini-3-0) · [S027](https://www.robotsusa.com/Agilex-RANGER-MINI-3.htm) · [S028](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=12) · [S029](https://www.agilex.ai/page/6908c1285e78cfa260412be9?mi=0&rn=RANGER+MINI+3.0) · [S030](https://global.agilex.ai/products/ranger-mini-3-omnidirectional-field-robotics) · [S031](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=5) · [S139](https://github.com/agilexrobotics/ugv_gazebo_sim/blob/49e93b4b936f33880f92102d9a1f0d8a8552efd5/ranger_mini/ranger_mini_v3/urdf/ranger_mini.xacro) · [N27](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=5) · [N28](https://store.indrorobotics.com/products/ranger-mini-3-0) |
| auxiliary · EcoFlow RIVER 2 Pro | 2 (0 + 2) | $369.00 / $529.00 | $738.00 / $1,058.00 | Prior price | One 768 Wh pack per rover keeps scanner and host loads off the traction battery. Omit only if a qualified onboard source preserves drive reserve, startup and runtime. Verify retention and surge capacity. | [S032](https://us.ecoflow.com/collections/river-2-series/products/river-2-pro-portable-power-station) · [S033](https://websiteoss.ecoflow.com/cms/upload/2023/7/12/EcoFlow%20RIVER%202%20Pro-User%20Manual%20%28EN%2BFR%2BCHT%29%20V1.0_1689127643678.pdf#page=4) · [N29](https://us.ecoflow.com/products/river-2-pro-portable-power-station?variant=41809720344649) |
| mobileAdapter · Lidaholics Focus S overhead adapter | 2 (0 + 2) | $453.60 / $453.60 | $907.20 / $907.20 | Prior price | The locks aim to repeat upright scanner height after travel. This overhead part is a price proxy. Credit both only if the automation interface also provides validated mechanical retention. | [S022](https://www.lidaholics.com/product/overhead-3d-safety-adapter-for-faro-focus-s-focus-m-focus-premium-focus-core-5-8-inch-female-thread) |
| F02 · 80/20 3030 square extrusion | 20 (0 + 20) | $2.87 / $2.87 | $57.40 / $57.40 | Prior price | Allow $57.40 for 10 in per rover before trimming the risers. X03 covers shop cuts. If the supplier cuts instead, apply $4.01 once per vendor cut and remove duplicate shop work. Confirm minimums. | [S061](https://8020.net/3030.html) |
| X03 · Rover S70 riser end machining | 2 (0 + 2) | $240.00 / $600.00 | $480.00 / $1,200.00 | Shop work | Allow 2–4 hours per rover to match riser faces and hold the 720 mm optical height. A verified finished riser could replace this work. Confirm final fit. Locks and stock are separate. | [S119](https://sandsmachine.com/s_about.htm) |
| bridge · Moxa AWK-1137C-US | 2 (0 + 2) | $663.00 / $800.00 | $1,326.00 / $1,600.00 | Prior price | Each bridge lets a mobile host send files without a trailing cable. Reuse integrated radio only after a loaded coverage test. Standard antennas are included. The 100 Mbit/s model allows no protocol overhead or speed gain. | [S034](#price-basis) · [S035](https://www.moxa.com/Moxa/media/PDIM/S100000315/moxa-awk-1137c-series-manual-v1.1.pdf#page=9) · [S036](https://www.moxa.com/getmedia/f0818d32-bdc6-439c-885e-8f33ae8bd503/moxa-awk-1137c-series-datasheet-v2.0.pdf#page=5) · [N31](https://moxa.com/getmedia/2b0ea5e4-dc27-46d6-9ddd-744342b0129e/moxa-awk-1137c-series-manual-v6.3.pdf#page=5) |

**Section total**  $30,900.50 to $39,822.60

### Deck and load restraint

The installed center of gravity, moving clearance, braking, shelf stiffness and hold-down capacity remain unresolved.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| F01 · Grainger 845T01 6061-T6 blank, 6 x 6 x 0.5 in | 8 (2 + 6) | $37.49 / $50.72 | $299.92 / $405.76 | Prior price | At $299.92 to $405.76, two blanks support the shared prism. Each rover gets two riser faces and a navigation tilt blank. Material alone does not establish stiffness, clearance or fit. | [S059](https://www.grainger.com/product/Aluminum-Plate-6061-845T01) · [S039](https://dl.djicdn.com/downloads/Livox/Mid-360/QSG/Livox_Mid-360_Quick_Start_Guide_multi.pdf#page=6) · [S060](https://online.kaiseraluminum.com/depot/PublicProductInformation/Document/1015/Kaiser_Aluminum_6061_Sheet_Coil_and_Plate.pdf#page=2) |
| F10 · Husky FH0898 four cam straps | 2 (0 + 2) | $8.18 / $11.06 | $16.36 / $22.12 | Prior price | Allow $16.36 to $22.12 for four strap equivalents per rover to retain payloads. Verify deck mounts, braking loads and stability before relying on them. | [S073](https://www.homedepot.com/p/206802389) |
| F11 · Grainger 845T01 blank equivalents for deck retention hardware | 4 (0 + 4) | $37.49 / $50.72 | $149.96 / $202.88 | Prior price | Four stock blanks cover deck tabs and restraint pieces for two rovers. F17 carries separate cantilever shelf stock. Check anchorage, loading, airflow and steering. | [S059](https://www.grainger.com/product/Aluminum-Plate-6061-845T01) · [S074](https://hubbellcdn.com/salesdrawings/HWDA101206-S.pdf#page=1) · [S075](https://cdn.automationdirect.com/static/drawings/2d/a101206.pdf#page=1) |
| F17 · OnlineMetals 1149 aluminum 6061-T6511 | 2 (0 + 2) | $46.17 / $62.47 | $92.34 / $124.94 | Prior price | One 6 by 24 by 0.25 in blank per rover allows the rear shelf without taking F11 stock. Trimming, tabs, fasteners, vibration and bending remain open. | [S135](https://www.onlinemetals.com/en/buy/aluminum/0-25-x-6-aluminum-rectangle-bar-6061-t6511-extruded/pid/1149) |
| X05 · Rover payload tabs and enclosure preparation | 2 (0 + 2) | $240.00 / $600.00 | $480.00 / $1,200.00 | Shop work | Allow 2–4 h per rover to match tabs and panel fittings to the existing deck. Credit a compatible mounting kit. F11 supplies stock. Verify restraint and heat paths before installation. | [S119](https://sandsmachine.com/s_about.htm) · [S074](https://hubbellcdn.com/salesdrawings/HWDA101206-S.pdf#page=1) · [S092](https://cdn.automationdirect.com/static/specs/cutsheet/A101206_cutsheet.pdf#page=1) |
| trayWork · Cantilever shelf finishing and retention interfaces | 2 (0 + 2) | $120.00 / $450.00 | $240.00 / $900.00 | Shop work | Finishing the rear shelf creates room for the upright box. Credit a finished compatible tray. Check bending, vibration and steering clearance with the full payload. | [N42](https://sandsmachine.com/s_about.htm) · [S135](https://www.onlinemetals.com/en/buy/aluminum/0-25-x-6-aluminum-rectangle-bar-6061-t6511-extruded/pid/1149) |
| restraint · Equipment hold-downs and isolator stock per rover | 2 (0 + 2) | $74.98 / $202.88 | $149.96 / $405.76 | Allowance | Hold-downs limit load shift under braking. Use verified supplied restraints where available. The panel, MID and GPU have separate hardware. Check spindle engagement and loaded balance. | [S059](https://www.grainger.com/product/Aluminum-Plate-6061-845T01) · [S073](https://www.homedepot.com/p/206802389) · [S074](https://hubbellcdn.com/salesdrawings/HWDA101206-S.pdf#page=1) |

**Section total**  $1,428.54 to $3,261.46

### Navigation and cabling

Each rover keeps one MID-360 at its modeled optical center. The inclined support and the field harness are separate costs.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| mid · Livox MID-360 | 2 (0 + 2) | $900.00 / $980.00 | $1,800.00 / $1,960.00 | Prior price | Each rover needs fresh floor and obstacle observations between parked S70 scans. The MID-360 updates travel decisions without adding precision points. Substitution needs equivalent coverage and latency. Verify optical interference and cable clearance. | [S037](https://mylidarstore.com/products/livox-mid-360-3d-lidar) · [S038](https://www.ebay.com/itm/317769708515) · [S039](https://dl.djicdn.com/downloads/Livox/Mid-360/QSG/Livox_Mid-360_Quick_Start_Guide_multi.pdf#page=6) · [S040](https://robu-prod-media.s3.ap-south-1.amazonaws.com/uploads/2025/02/Livox_Mid-360_User_Manual_EN.pdf#page=7) · [S041](https://robu-prod-media.s3.ap-south-1.amazonaws.com/uploads/2025/02/Livox_Mid-360_User_Manual_EN.pdf#page=8) · [S042](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=10) · [S043](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=7) · [S044](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=12) · [S137](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=11) |
| X04 · MID tilt carrier preparation | 2 (0 + 2) | $120.00 / $300.00 | $240.00 / $600.00 | Shop work | Two inclined carriers set the navigation field without changing optical aim. Reuse F01 stock. A verified matching mount could replace this work. Post and bearing work are separate. | [S119](https://sandsmachine.com/s_about.htm) · [S039](https://dl.djicdn.com/downloads/Livox/Mid-360/QSG/Livox_Mid-360_Quick_Start_Guide_multi.pdf#page=6) · [S137](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=11) |
| midPost · Inclined MID post, toe and fastener material | 2 (0 + 2) | $56.19 / $126.74 | $112.38 / $253.48 | Allowance | Covers additional inclined seating material at constant optical pose. Extrinsic calibration, tolerance, heat path and cable clearance remain open. | [S059](https://www.grainger.com/product/Aluminum-Plate-6061-845T01) · [S072](https://www.homedepot.com/p/338765814) · [N22](https://www.sachtleben-technology.com/wp-content/uploads/2024/07/LivoxMid-360UserManual.pdf#page=8) |
| midSeatWork · Incremental MID bearing and post shop work | 2 (0 + 2) | $120.00 / $300.00 | $240.00 / $600.00 | Shop work | Allow 1–2 extra hours per rover for the inclined bearing beyond X04. Credit a finished seat only if it preserves the 47 mm datum. Field alignment and validation remain separate. | [N42](https://sandsmachine.com/s_about.htm) · [S137](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=11) |
| W02 · Livox-cable-1.5M 1-to-3 breakout | 2 (0 + 2) | $50.99 / $68.99 | $101.98 / $137.98 | Prior price | Bench leads simplify sensor checks before integration. Omit any supplied duplicates. The splitter is for testing only. W09 and midLoom cover field service. | [S107](https://openelab.com/products/livox-aviation-connector-splitter-cable?variant=56579064758596) · [S108](https://dl.djicdn.com/downloads/Livox/Mid-360/QSG/Livox_Mid-360_Quick_Start_Guide_multi.pdf#page=8) · [S040](https://robu-prod-media.s3.ap-south-1.amazonaws.com/uploads/2025/02/Livox_Mid-360_User_Manual_EN.pdf#page=7) · [S041](https://robu-prod-media.s3.ap-south-1.amazonaws.com/uploads/2025/02/Livox_Mid-360_User_Manual_EN.pdf#page=8) · [S043](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=7) · [N22](https://www.sachtleben-technology.com/wp-content/uploads/2024/07/LivoxMid-360UserManual.pdf#page=8) |
| W09 · Shielded MID field harness materials, required DC rating at least 30 V | 2 (0 + 2) | $77.68 / $139.35 | $155.36 / $278.70 | Allowance | The 24.92 V case exceeds a 24 V lead. A 30 V DC component is priced to cover that gap. A finished M12 assembly can replace W09 and midLoom after Ethernet, shielding, sealing and timing checks. | [N21](https://www.digikey.com/en/products/detail/phoenix-contact/1434730/4449230) · [N20](https://www.phoenixcontact.com/en-us/products/sensoractuator-cable-sac-12p-10-35tfs-sh-sco-1434730) · [N48](https://www.bhphotovideo.com/c/product/1395810-REG/platinum_tools_751_1_keystone_cat6a_tool_less_shielded.html) · [N22](https://www.sachtleben-technology.com/wp-content/uploads/2024/07/LivoxMid-360UserManual.pdf#page=8) · [S114](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=8) · [N56](https://www.livoxtech.com/mid-360/specs) |
| midLoom · Off-site field breakout assembly and testing | 2 (0 + 2) | $60.00 / $225.00 | $120.00 / $450.00 | Shop work | Prices breakout work and bench checks once. A complete assembly price replaces this and W09. Field routing is excluded. | [N42](https://sandsmachine.com/s_about.htm) · [N22](https://www.sachtleben-technology.com/wp-content/uploads/2024/07/LivoxMid-360UserManual.pdf#page=8) |

**Section total**  $2,769.72 to $4,280.16

### Protective fields and local stops

Four protective scanners monitor motion. Base controls and four extra local stop stations remain separate.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| sick · SICK microScan3 Core I/O 1075843 | 4 (0 + 4) | $3,080.17 / $8,553.01 | $12,320.68 / $34,212.04 | Prior price | Two opposed fields per rover monitor both travel directions. MID navigation alone cannot establish protective coverage. Credit only validated equivalent fields. Includes plug 2073156. W01 and F04 are separate. Upper price unconfirmed. | [S045](https://us.wiautomation.com/sick/general-automation/sensors/1075843) · [S046](https://www.digikey.com/en/products/detail/sick-inc/1075843/22680515) · [S047](https://www.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf#page=2) · [S048](https://www.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf#page=3) · [S049](https://www.sick.com/media/docs/7/57/757/operating_instructions_microscan3_core_i_o_en_im0063757.pdf#page=152) · [S124](https://www.doigcorp.com/SICK-microScan-1075843-MICS3-AAAZ55AZ1P01) · [N19](https://www.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf#page=9) |
| F04 · SICK 2073851 mounting kit 1a | 4 (0 + 4) | $105.40 / $142.60 | $421.60 / $570.40 | Prior price | These brackets keep each protective field aligned under motion. Credit equivalent supplied mounts after clearance checks. The optional 2073852 alignment kit is outside this budget. | [S063](https://www.doigcorp.com/2073851-SICK-Mounting-Kit-1a) · [S064](https://www.sick.com/media/pdf/9/49/149/dataSheet_Mounting-kit-1a_2073851_en.pdf#page=2) · [S065](https://www.sick.com/media/pdf/1/51/151/dataSheet_Mounting-kit-2a_2073852_en.pdf#page=2) · [S066](https://www.sick.com/media/docs/7/57/757/operating_instructions_microscan3_core_i_o_en_im0063757.pdf#page=71) |
| W01 · SICK 2079314 8-pin M12 to leads, 2 m | 4 (0 + 4) | $34.85 / $47.15 | $139.40 / $188.60 | Prior price | One 2079314 lead per scanner connects the protective outputs. Credit supplied leads. Check 2 A rating against the duration of a possible 3 A startup. No second system plug. | [S105](https://www.doigcorp.com/2079314-SICK-DOL-1208G02MD25KM1) · [S106](https://www.sick.com/media/pdf/2/52/152/dataSheet_DOL-1208G02MD25KM1_2079314_en.pdf#page=2) · [S047](https://www.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf#page=2) · [S048](https://www.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf#page=3) · [S049](https://www.sick.com/media/docs/7/57/757/operating_instructions_microscan3_core_i_o_en_im0063757.pdf#page=152) · [N19](https://www.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf#page=9) |
| stop · Schneider Harmony XB4 station | 1 (1 + 0) | $80.00 / $250.00 | $80.00 / $250.00 | Prior price | One extra fixed XB4 costs $80 to $250 for local stop access. The price excludes system integration. Verify suffix, contacts, enclosure and placement. | [S034](#price-basis) · [N34](https://www.se.com/us/en/product/XB4BS8444/emergency-stop-push-button-harmony-xb4-metal-red-mushroom-40mm-22mm-trigger-latching-turn-to-release-2nc/) · [S028](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=12) |
| mobileStop · Schneider Harmony XB4 station | 3 (0 + 3) | $80.00 / $250.00 | $240.00 / $750.00 | Prior price | Three extra XB4 stations provide reachable stops beyond the built-in controls. Reduce only after an access review. Verify contacts, positions and wiring. No braking gain assumed. | [S034](#price-basis) · [N34](https://www.se.com/us/en/product/XB4BS8444/emergency-stop-push-button-harmony-xb4-metal-red-mushroom-40mm-22mm-trigger-latching-turn-to-release-2nc/) · [S028](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=12) |
| relay · IDEM SCR21-280001-P | 1 (1 + 0) | $177.00 / $177.00 | $177.00 / $177.00 | Prior price | A dedicated relay passes fixed stop requests independently of the data link. Reuse a validated equivalent. Wiring, logic and actual stop behavior still need verification. | [S050](https://www.automationdirect.com/adc/shopping/catalog/safety/safety_relay_modules/2-channel_e-stop_-z-_safety_gate_relays/scr21-280001-p) · [S051](https://cdn.automationdirect.com/static/specs/viperscr21.pdf#page=1) · [N44](https://cdn.automationdirect.com/static/specs/viperscr21.pdf#page=1) |
| mobileRelay · Local final stop relay allowance, IDEM SCR21-280001-P equivalent | 2 (0 + 2) | $177.00 / $177.00 | $354.00 / $354.00 | Allowance | Each base needs an independent stop interface. Separate from remote reception and input evaluation. Credit if validated equipment already implements this function. | [N44](https://cdn.automationdirect.com/static/specs/viperscr21.pdf#page=1) · [S050](https://www.automationdirect.com/adc/shopping/catalog/safety/safety_relay_modules/2-channel_e-stop_-z-_safety_gate_relays/scr21-280001-p) |

**Section total**  $13,732.68 to $36,502.04

### Remote stops and evaluation

Two radio pairs replace the prior remote allowance. Signal evaluation and output isolation are costed separately.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| wirelessStop · FORT WES-001-901 handheld with starter accessories | 2 (0 + 2) | $3,216.00 / $3,216.00 | $6,432.00 / $6,432.00 | Listing | One handheld per rover permits a stop request from outside its path. Reuse an authorized equivalent only after proving coverage and response. Receivers cost extra. Handhelds use their own batteries. | [N07](https://shop.us-lidar.com/products/wireless-e-stop-starter-kit/6892810000002570039) · [N10](https://www.fortrobotics.com/hubfs/ActiveDownloads/FORT%20WES%20User%20Manual%20%28935-0004%20Rev%20B%29.pdf#page=2) · [N11](https://fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Datasheet%2010042023.pdf#page=4) |
| vsc · FORT enclosed VSC-006-901 with 100-0161 accessory set equivalent | 2 (0 + 2) | $2,866.86 / $3,200.86 | $5,733.72 / $6,401.72 | Allowance | Each vehicle needs a local receiver for its remote stop path. Credit an integrated equivalent only after pairing and response tests. Verify VSC-006-901 and 100-0161 contents. FORT lists 8 W maximum depending on RF output, separately from 1.5 A. | [N08](https://shop.us-lidar.com/products/vehicle-safety-controller-starter-kit-902-928-mhz/6892810000002570230) · [N09](https://shop.us-lidar.com/products/vehicle-safety-controller-w-starter-kit/6892810000002570639) · [N11](https://fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Datasheet%2010042023.pdf#page=4) · [N12](https://www.fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Enclosed%20User%20Manual.pdf#page=3) |
| stopLogic · Independent protective logic allowance, MOSAIC-M1 equivalent | 2 (0 + 2) | $503.00 / $503.00 | $1,006.00 / $1,006.00 | Allowance | Separate logic combines protective fields, local stops and radio requests. Credit a base controller only if it evaluates every input with verified response. Receiver pairing alone cannot establish safe stopping. | [N15](https://www.automationdirect.com/adc/shopping/catalog/safety/safety_controllers/master_module/mosaic-m1) · [N16](https://cdn.automationdirect.com/static/archive/specs/mosaicm1-2024-05-15--02-45-26.pdf#page=2) · [N46](https://cdn.automationdirect.com/static/manuals/mosaic/inserts/854079701.pdf#page=17) |
| stopExpansion · Additional input capacity and master connection equivalent | 2 (0 + 2) | $353.50 / $353.50 | $707.00 / $707.00 | Allowance | Extra monitored channels keep field and stop requests distinct. Omit if the final input schedule fits the main controller. Validate channel count and wiring. | [N17](https://cdn.automationdirect.com/static/specs/mosaicmi8.pdf#page=1) · [N18](https://cdn.automationdirect.com/static/specs/mosaicacc.pdf#page=1) · [N15](https://www.automationdirect.com/adc/shopping/catalog/safety/safety_controllers/master_module/mosaic-m1) |
| serviceLead · Shared commissioning lead, MOSAIC-CSU equivalent | 1 (1 + 0) | $37.50 / $37.50 | $37.50 / $37.50 | Allowance | Provides a programming interface for logic distinct from receiver integration. Included USB cables may be reusable. No labor or software rights. | [N18](https://cdn.automationdirect.com/static/specs/mosaicacc.pdf#page=1) · [N11](https://fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Datasheet%2010042023.pdf#page=4) |
| contactFusing · External contact protection, one common project lot | 1 (1 + 0) | $62.60 / $125.20 | $62.60 / $125.20 | Allowance | Provides for external output protection distinct from input bus breakers. Require matched DC-rated holders, fault ratings and correct timing. Price references do not form a qualified pair. | [N39](https://cdn.automationdirect.com/static/specs/dinfused.pdf#page=1) · [N40](https://www.digikey.com/en/products/detail/littelfuse-inc/0287004-PXCN/3102554) · [N44](https://cdn.automationdirect.com/static/specs/viperscr21.pdf#page=1) |

**Section total**  $13,978.82 to $14,709.42

### DC conversion and protection

The mobile units each carry a host supply and an accessory supply. The 90 W shared branch serves the fixed installation.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| P01 · MEAN WELL GST360A24-C6P, 24 V 360 W | 5 (1 + 4) | $90.44 / $122.36 | $452.20 / $611.80 | Prior price | Separate supplies keep three hosts and two accessory buses from competing at startup. A 90 W unit cannot cover the 216.87 W mobile estimate with fan. Verify cold start, heat and derating. | [S081](https://www.digikey.com/en/products/detail/mean-well-usa-inc/GST360A24-C6P/22119351) · [S053](https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform) · [S052](https://neousys-web-bucket.s3.us-west-1.amazonaws.com/datasheet/nuvo-9160gc-intel14th-gpu-embedded-computer.pdf?2026=#page=1) · [S082](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=4) · [S125](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=3) · [S126](https://www.trcelectronics.com/collections/24-volt-dc-power-supplies/products/mean-well-gst360a24-c6p) · [N12](https://www.fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Enclosed%20User%20Manual.pdf#page=3) · [N38](https://cdn.automationdirect.com/static/specs/stego388x388.pdf#page=10) |
| P02 · MEAN WELL GST90A24-P1M, 24 V 90 W | 1 (1 + 0) | $26.18 / $35.42 | $26.18 / $35.42 | Prior price | One smaller supply avoids buying 360 W for the shared branch. Confirm its load and isolation. It cannot support mobile startup. | [S083](https://www.digikey.com/en/products/detail/mean-well-usa-inc/GST90A24-P1M/7703720) · [S084](https://www.meanwell.com/Upload/PDF/GST90A/GST90A-SPEC.PDF#page=3) · [S049](https://www.sick.com/media/docs/7/57/757/operating_instructions_microscan3_core_i_o_en_im0063757.pdf#page=152) |
| P03 · Monoprice 5285 6 ft C13 mains lead | 6 (2 + 4) | $5.86 / $7.92 | $35.16 / $47.52 | Prior price | At $35.16 to $47.52, six mains leads serve P01 and P02 at the six-piece price. Scanner cords are assumed bundled. Verify local plugs and retention. | [S085](https://www.monoprice.com/Product?p_id=5285) · [S084](https://www.meanwell.com/Upload/PDF/GST90A/GST90A-SPEC.PDF#page=3) · [S082](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=4) |
| P05 · ABRA BB-DC-2.5-F barrel socket | 1 (1 + 0) | $2.05 / $2.77 | $2.05 / $2.77 | Prior price | One P1M barrel socket remains for the shared P02 only. Contact rating and retention open. | [S089](https://abra-electronics.com/interconnects/connectors/dc-power-jacks-plugs/bb-dc-2-5-f-dc-dc-plug-5-5-2-5-mm-female-to-screw-terminal-adapter.html) · [S084](https://www.meanwell.com/Upload/PDF/GST90A/GST90A-SPEC.PDF#page=3) |
| P07 · RECOM RACPRO1-4SP/24V/5A four-channel protector | 3 (1 + 2) | $111.35 / $150.65 | $334.05 / $451.95 | Prior price | Separate branches help isolate a sensor or radio fault. Four mobile channels serve two SICK units, MID and radio. Reuse equivalent protection only after checking fault and shutdown timing. | [S095](https://www.automationdirect.com/adc/shopping/catalog/circuit_protection_-z-_fuses_-z-_disconnects/circuit_breakers_-a-_circuit_protectors/electronic_circuit_protection/racpro1-4sp-z-24v-z-5a) · [S096](https://recom-power.com/pdf/AC-DC-accessories/RACPRO1-4SP_24V_5A.pdf#page=2) · [S138](https://recom-power.com/pdf/AC-DC-accessories/RACPRO1-4SP_24V_5A.pdf#page=6) · [N13](https://www.automationdirect.com/adc/shopping/catalog/circuit_protection_-z-_fuses_-z-_disconnects/circuit_breakers_-a-_circuit_protectors/electronic_circuit_protection/gecp-1ch-1-10a) |
| controlProtection · Additional protected control way, GECP-1CH-1-10A equivalent | 2 (0 + 2) | $52.00 / $52.00 | $104.00 / $104.00 | Allowance | A separate way protects controls when the four sensing and radio channels are occupied. Omit only for equivalent branch protection. Check selectivity, reset and rail space. | [N13](https://www.automationdirect.com/adc/shopping/catalog/circuit_protection_-z-_fuses_-z-_disconnects/circuit_breakers_-a-_circuit_protectors/electronic_circuit_protection/gecp-1ch-1-10a) · [N14](https://cdn.automationdirect.com/static/specs/gladcirprot.pdf#page=5) · [S096](https://recom-power.com/pdf/AC-DC-accessories/RACPRO1-4SP_24V_5A.pdf#page=2) |

**Section total**  $953.64 to $1,253.46

### Power interfaces

Five matched supply interfaces are required. The control supply and tail form one conditional $131.18 reserve for both vehicles.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| W08 · Five terminated 360 W interfaces, material allowance | 5 (1 + 4) | $16.94 / $33.88 | $84.70 / $169.40 | Allowance | Five matched leads carry power to three hosts and two accessory buses. Credit complete delivered leads. Verify C6P pinout, current sharing, heat and reach. | [S127](https://www.newark.com/molex/215328-2062/wtb-cable-6pos-plug-free-end-11/dp/77AH5912) · [S128](https://www.molex.com/content/dam/molex/molex-dot-com/products/automated/en-us/salesdrawingpdf/215/215328/2153282062_sd.pdf?inline=#page=1) · [S082](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=4) · [S052](https://neousys-web-bucket.s3.us-west-1.amazonaws.com/datasheet/nuvo-9160gc-intel14th-gpu-embedded-computer.pdf?2026=#page=1) |
| hostLoom · Off-site harness completion per 360 W interface | 5 (1 + 4) | $30.00 / $112.50 | $150.00 / $562.50 | Shop work | Bench assembly and continuity checks reduce field termination work. Omit for complete tested leads. Site routing remains separate. | [N42](https://sandsmachine.com/s_about.htm) · [S082](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=4) |
| controlSupply · Conditional additional control supply, inlet and socket allowance | 2 (0 + 2) | $0.00 / $46.11 | $0.00 / $92.22 | If needed | Reserve a separate control feed only if validation requires it. The 8 W receiver plus fan leaves 18.55 W at startup. The 13.34 W deficit is synthetic. Check heat and outlets. | [S083](https://www.digikey.com/en/products/detail/mean-well-usa-inc/GST90A24-P1M/7703720) · [S084](https://www.meanwell.com/Upload/PDF/GST90A/GST90A-SPEC.PDF#page=3) · [S085](https://www.monoprice.com/Product?p_id=5285) · [S089](https://abra-electronics.com/interconnects/connectors/dc-power-jacks-plugs/bb-dc-2-5-f-dc-dc-plug-5-5-2-5-mm-female-to-screw-terminal-adapter.html) · [N12](https://www.fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Enclosed%20User%20Manual.pdf#page=3) · [N29](https://us.ecoflow.com/products/river-2-pro-portable-power-station?variant=41809720344649) · [N38](https://cdn.automationdirect.com/static/specs/stego388x388.pdf#page=10) |
| controlTail · Conditional control supply terminal and local DC lead stock | 2 (0 + 2) | $0.00 / $19.48 | $0.00 / $38.96 | If needed | Terminate the extra supply only when required. Omit both conditional rows if the standard feed qualifies. Together they add $131.18. Connector fit remains open. | [S127](https://www.newark.com/molex/215328-2062/wtb-cable-6pos-plug-free-end-11/dp/77AH5912) · [S128](https://www.molex.com/content/dam/molex/molex-dot-com/products/automated/en-us/salesdrawingpdf/215/215328/2153282062_sd.pdf?inline=#page=1) · [S089](https://abra-electronics.com/interconnects/connectors/dc-power-jacks-plugs/bb-dc-2-5-f-dc-dc-plug-5-5-2-5-mm-female-to-screw-terminal-adapter.html) |
| W04 · AutomationDirect A3031808-1 18 AWG 8-core, 20 ft | 3 (1 + 2) | $46.24 / $62.56 | $138.72 / $187.68 | Prior price | At $138.72 to $187.68, three 20 ft control-wire lots cover stock. Check gauge, length and termination. Extra power and stop wiring need a circuit schedule. | [S111](https://www.automationdirect.com/adc/shopping/catalog/bulk_wire_-a-_cable/low_voltage_control_-a-_signal_cable/a3031808-1) · [S082](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=4) |
| stopWiring · Additional field signal and stop wire material | 3 (1 + 2) | $46.24 / $125.12 | $138.72 / $375.36 | Allowance | Allows field distribution and return signals. Verify shielding, independent paths and insulation before procurement. Use as a rate only, never as proof of power-wire suitability. | [S111](https://www.automationdirect.com/adc/shopping/catalog/bulk_wire_-a-_cable/low_voltage_control_-a-_signal_cable/a3031808-1) · [N44](https://cdn.automationdirect.com/static/specs/viperscr21.pdf#page=1) |

**Section total**  $512.14 to $1,426.12

### Enclosures and rails

Three enclosures are budgeted. The two mobile boxes use upright service envelopes. Internal packing remains provisional.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| P06 · Wiegmann A101206, nominal 12 × 10 × 6 in | 3 (1 + 2) | $38.68 / $52.33 | $116.04 / $156.99 | Prior price | One shared and two upright mobile boxes protect terminations. Reuse an enclosure only after checking entry space, cooling, backing, retention and vehicle suitability. Empty boxes only. | [S090](https://www.automationdirect.com/adc/shopping/catalog/enclosures_-a-_racks/junction_boxes/a101206) · [S074](https://hubbellcdn.com/salesdrawings/HWDA101206-S.pdf#page=1) · [S091](https://hubbellcdn.com/specsheet/A101206.pdf#page=1) · [S075](https://cdn.automationdirect.com/static/drawings/2d/a101206.pdf#page=1) · [S092](https://cdn.automationdirect.com/static/specs/cutsheet/A101206_cutsheet.pdf#page=1) · [S094](https://hubbellcdn.com/ohwassets/HCI/Wiegmann/catalog-pages/WIEGMANN_CATALOG_2018_SECTION_N1.pdf#page=16) |
| P08 · DINnector DN-QD12DR-A double-level terminals | 3 (1 + 2) | $41.23 / $55.78 | $123.69 / $167.34 | Prior price | One terminal pack per panel. The reference has diodes between levels. Confirm the required function and rating. Price reference only. | [S097](https://www.automationdirect.com/adc/shopping/catalog/wire_-a-_cable_termination/terminal_blocks/double-level_feedthrough_terminal_blocks/dn-qd12dr-a) · [S098](https://cdn.automationdirect.com/static/specs/screwlessdinnectors.pdf#page=4) · [S099](https://cdn.automationdirect.com/static/specs/cutsheet/DN-QD12DR-A_cutsheet.pdf) |
| P09 · DINnector DN-R35S1-2 rail | 1 (1 + 0) | $7.86 / $10.64 | $7.86 / $10.64 | Prior price | One $7.86 to $10.64 two-rail pack serves all three panels using offcuts. Confirm usable lengths and end fittings before counting that saving. | [S100](https://www.automationdirect.com/adc/shopping/catalog/wire_-a-_cable_management/din_rail/din_rail/dn-r35s1-2) · [S098](https://cdn.automationdirect.com/static/specs/screwlessdinnectors.pdf#page=4) |
| railEnds · DIN rail stops, shared lot | 1 (1 + 0) | $13.50 / $27.00 | $13.50 / $27.00 | Allowance | Keeps rail devices from shifting. Check actual module count and rail width. | [N37](https://www.automationdirect.com/adc/shopping/catalog/wire_-a-_cable_termination/terminal_blocks/end_brackets/dn-eb35-a-10) · [S100](https://www.automationdirect.com/adc/shopping/catalog/wire_-a-_cable_management/din_rail/din_rail/dn-r35s1-2) |
| panelBacking · Panel backing, retention and mounting hardware per enclosure | 3 (1 + 2) | $57.38 / $129.96 | $172.14 / $389.88 | Allowance | Backing holds panel hardware under motion. Credit an equivalent supplied plate and fixings. F12–F16 cover the frame only. Verify vibration and lid access. | [S090](https://www.automationdirect.com/adc/shopping/catalog/enclosures_-a-_racks/junction_boxes/a101206) · [S072](https://www.homedepot.com/p/338765814) · [S074](https://hubbellcdn.com/salesdrawings/HWDA101206-S.pdf#page=1) · [S092](https://cdn.automationdirect.com/static/specs/cutsheet/A101206_cutsheet.pdf#page=1) |
| panelEntries · Glands, seals, locknuts and strain relief per panel | 3 (1 + 2) | $15.00 / $30.00 | $45.00 / $90.00 | Allowance | Allows differing entry counts and sealing. Size, retention under motion and door access still need an actual cable schedule. | [N36](https://www.automationdirect.com/adc/shopping/catalog/wire_-a-_cable_management/cable_glands/national_pipe_thread_%28npt%29/bspbx-12-w) · [S074](https://hubbellcdn.com/salesdrawings/HWDA101206-S.pdf#page=1) |
| panelThermal · Thermal hardware contingency only | 3 (1 + 2) | $0.00 / $125.50 | $0.00 / $376.50 | If needed | Add a grille and fan only if passive cooling fails. One 2.7 W fan per rover takes estimated active draw to 455.58 W, 0.58 W above the model. Verify heat and enclosure fit. | [N38](https://cdn.automationdirect.com/static/specs/stego388x388.pdf#page=10) · [S074](https://hubbellcdn.com/salesdrawings/HWDA101206-S.pdf#page=1) · [N12](https://www.fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Enclosed%20User%20Manual.pdf#page=3) |

**Section total**  $478.23 to $1,218.35

### Enclosure support and wiring

The rail prices cover the frame. Cable allowances include off-the-shelf stock and separate connection materials.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| F12 · 80/20 20-2020 base stock 300 mm | 4 (0 + 4) | $5.89 / $7.97 | $23.56 / $31.88 | Prior price | Two splice rails per rover span the rear shelf and deck boundary. One vendor cut per length. Verify loaded joints. | [S131](https://8020.net/20-2020.html) |
| F13 · 80/20 20-2020 upright stock 280 mm | 4 (0 + 4) | $5.67 / $7.67 | $22.68 / $30.68 | Prior price | Two uprights per rover permit a vertical mounting plane. One vendor cut per length. Verify the wall pattern and edge distances. | [S131](https://8020.net/20-2020.html) |
| F14 · 80/20 20-4119 | 8 (0 + 8) | $4.38 / $5.92 | $35.04 / $47.36 | Prior price | Four angle brackets per rover allow two restraints per upright. Capacity and interference remain open. | [S132](https://8020.net/20-4119.html) |
| F15 · 80/20 11-5308 M5 x 8 | 16 (0 + 16) | $0.45 / $0.61 | $7.20 / $9.76 | Prior price | Two screws per frame angle. Enclosure and deck retention beyond the angles use a separate allowance. | [S133](https://8020.net/11-5308.html) · [S132](https://8020.net/20-4119.html) · [S074](https://hubbellcdn.com/salesdrawings/HWDA101206-S.pdf#page=1) |
| F16 · 80/20 14122 M5 T-nut | 16 (0 + 16) | $0.31 / $0.43 | $4.96 / $6.88 | Prior price | Two T-nuts per angle only. Verify thread engagement and load. | [S134](https://8020.net/14122.html) · [S132](https://8020.net/20-4119.html) |
| W07 · AutomationDirect SEL.9.223 black cable ties | 1 (1 + 0) | $2.76 / $3.74 | $2.76 / $3.74 | Prior price | One $2.76 to $3.74 pack of 100 ties organizes panel wiring. Equipment retention and suspension service restraints require separate hardware. | [S104](https://www.automationdirect.com/adc/shopping/catalog/wire_-a-_cable_management/cable_ties_-a-_mounts/standard_cable_ties/sel.9.223) |
| panelWiring · Internal connection consumables per panel | 3 (1 + 2) | $24.75 / $49.50 | $74.25 / $148.50 | Allowance | Covers material beyond W04 and W07. P08 diode blocks are price proxies only. No additional terminal block count assumed. Field installation and testing remain separate. | [N41](https://cdn.automationdirect.com/static/catalog/images/product-pdf/TB-Terminal-Blocks.pdf#page=116) · [S097](https://www.automationdirect.com/adc/shopping/catalog/wire_-a-_cable_termination/terminal_blocks/double-level_feedthrough_terminal_blocks/dn-qd12dr-a) · [S111](https://www.automationdirect.com/adc/shopping/catalog/bulk_wire_-a-_cable/low_voltage_control_-a-_signal_cable/a3031808-1) |

**Section total**  $170.45 to $278.80

### Site utilities and data

Seven service positions cover four elevated scanners, one shared station and two charging locations. Route lengths are estimates.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| W03 · Permanent roof feed material per station | 4 (4 + 0) | $167.00 / $501.00 | $668.00 / $2,004.00 | Allowance | Four permanent feeds avoid routine battery access at roof height. Credit existing suitable building circuits. Route lengths are illustrative. Temporary leads do not establish a permanent installation. | [N23](https://www.homedepot.com/b/Electrical/100-ft/12-2/N-5yc1vZarcdZ1z1uh23Z1z1uhc6) · [S109](https://www.homedepot.com/p/304113910) · [S110](https://www.homedepot.com/p/304113911) |
| floorFeeds · Incoming shared bench and two charging service feeds | 3 (3 + 0) | $167.00 / $334.00 | $501.00 / $1,002.00 | Allowance | Separate service points supply the central station and two charging positions. Credit suitable existing circuits. Check upstream capacity before assuming simultaneous charging. | [N23](https://www.homedepot.com/b/Electrical/100-ft/12-2/N-5yc1vZarcdZ1z1uh23Z1z1uhc6) · [N27](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=5) · [N29](https://us.ecoflow.com/products/river-2-pro-portable-power-station?variant=41809720344649) |
| feedEnds · Incoming protection, receptacles, disconnect and grounding materials per position | 7 (7 + 0) | $109.27 / $245.84 | $764.89 / $1,720.88 | Allowance | Local protection and disconnects let each service point be isolated. Credit equipment already present at the seven endpoints. Verify voltage, loads and panel fit. P06 boxes are separate. | [N24](https://www.homedepot.com/b/Electrical-Wiring-Devices-Light-Controls-Electrical-Outlets-Receptacles/Leviton/20-amp/HF-GFCI/N-5yc1vZc33aZwcZ1z17lfhZ1z257y8) · [N25](https://www.homedepot.com/b/Electrical-Power-Distribution-Electrical-Panels-Protective-Devices-Circuit-Breakers/Single/Single-Item/QO/N-5yc1vZbm16Z1z1xyriZ1z1zcx5Z1z1zwni) · [S090](https://www.automationdirect.com/adc/shopping/catalog/enclosures_-a-_racks/junction_boxes/a101206) |
| regional · Regional charger interface allowance at facility | 2 (2 + 0) | $0.00 / $79.99 | $0.00 / $159.98 | If needed | Add conversion only if the supplied 220 V charger cannot use local power. Verify frequency, input and certification. A compatible regional charger avoids this allowance. No automated dock. | [N26](https://www.homedepot.com/p/302542246) · [N27](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=5) · [N28](https://store.indrorobotics.com/products/ranger-mini-3-0) |
| W05 · Monoprice 9828 Cat6 100 ft | 2 (2 + 0) | $25.08 / $33.94 | $50.16 / $67.88 | Prior price | Two wired access-point runs carry both power and data. Reuse tested building cabling if lengths and losses permit. These do not supply roof scanner power or the optional scanner data links. | [S112](https://www.monoprice.com/product?p_id=9828) |
| W06 · Monoprice 9799 Cat6 7 ft | 5 (1 + 4) | $2.47 / $3.35 | $12.35 / $16.75 | Prior price | One fixed host and two mobile bridge patches remain. Two more allow one female RJ45 breakout per rover. Confirm cable length, ports and timing. Credit if integrated. | [S113](https://www.monoprice.com/product?p_id=9799) · [S041](https://robu-prod-media.s3.ap-south-1.amazonaws.com/uploads/2025/02/Livox_Mid-360_User_Manual_EN.pdf#page=8) · [S114](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=8) |

**Section total**  $1,996.40 to $4,971.49

### Computers and storage

All three computers retain separate memory and network allowances. With a graphics card installed, the estimate assumes onboard Ethernet.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| host · Neousys Nuvo-9160GC | 1 (1 + 0) | $1,750.00 / $3,500.00 | $1,750.00 / $3,500.00 | Prior price | One central host coordinates six scanners and merges registered files. Reuse existing compute if storage, memory, software and sustained throughput qualify. The higher price brings no measured scan-time reduction. | [S034](#price-basis) · [S052](https://neousys-web-bucket.s3.us-west-1.amazonaws.com/datasheet/nuvo-9160gc-intel14th-gpu-embedded-computer.pdf?2026=#page=1) · [S053](https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform) |
| mobileHost · Neousys Nuvo-9160GC | 2 (0 + 2) | $1,750.00 / $3,500.00 | $3,500.00 / $7,000.00 | Prior price | Each rover processes navigation locally and buffers files while the shared link is busy. Reuse suitable onboard compute only after checking latency, power, storage and cooling. No speed premium was measured. | [S034](#price-basis) · [S052](https://neousys-web-bucket.s3.us-west-1.amazonaws.com/datasheet/nuvo-9160gc-intel14th-gpu-embedded-computer.pdf?2026=#page=1) · [S053](https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform) |
| memoryAndNetwork · 64 GB RAM + 2 TB storage, including a dual 10 GbE price allowance | 1 (1 + 0) | $600.00 / $1,300.00 | $600.00 / $1,300.00 | Prior price | Memory and storage hold incoming files and the merged cloud. Dual 10 GbE is part of the sample allowance. Onboard Ethernet avoids a second card in the GPU slot. Seek separate pricing before deducting unused networking. | [S034](#price-basis) · [S052](https://neousys-web-bucket.s3.us-west-1.amazonaws.com/datasheet/nuvo-9160gc-intel14th-gpu-embedded-computer.pdf?2026=#page=1) · [S053](https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform) |
| mobileMemory · 64 GB RAM + 2 TB storage, including a dual 10 GbE price allowance | 2 (0 + 2) | $600.00 / $1,300.00 | $1,200.00 / $2,600.00 | Prior price | Two storage bundles let the hosts buffer full files during link contention. The shared 100 Mbit/s link limits transfer. Use onboard ports with each GPU. Credit unused 10 GbE only after itemizing the bundle. | [S034](#price-basis) · [S052](https://neousys-web-bucket.s3.us-west-1.amazonaws.com/datasheet/nuvo-9160gc-intel14th-gpu-embedded-computer.pdf?2026=#page=1) · [S053](https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform) |
| bareCpu · CPU shortfall only if computer is bare | 3 (1 + 2) | $0.00 / $242.00 | $0.00 / $726.00 | If needed | Processor cost applies only to bare hosts. Deduct every supplied CPU. Check compatibility, cooling and the complete 200 W host allowance with the optional graphics card. | [N30](https://www.intel.com/content/www/us/en/products/sku/236784/intel-core-i5-processor-14500-24m-cache-up-to-5-00-ghz/specifications.html) · [S053](https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform) |

**Section total**  $7,050.00 to $15,126.00

### Optional graphics hardware

All three card prices are included. The estimate takes no savings or measured acceleration credit for the optional hardware.

| Line / equipment | Qty and split | Unit USD | Line USD | Class | Notes | Sources |
|---|---:|---:|---:|---|---|---|
| gpu · PNY RTX 2000 Ada 16 GB | 1 (1 + 0) | $625.00 / $1,008.00 | $625.00 / $1,008.00 | Prior price | One optional card reserves local capacity for accelerated registration or visualization. No acceleration was demonstrated. Prefer CPU-only if it meets the workload. The card occupies the sole x16 slot. Verify PNY fit, holder cost and cooling. | [S034](#price-basis) · [S054](https://www.pny.com/file%20library/company/support/product%20brochures/nvidia%20rtx/english/proviz-rtx-2000-ada-datasheet.pdf#page=2) · [S052](https://neousys-web-bucket.s3.us-west-1.amazonaws.com/datasheet/nuvo-9160gc-intel14th-gpu-embedded-computer.pdf?2026=#page=1) · [S053](https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform) |
| mobileGpu · PNY RTX 2000 Ada 16 GB | 2 (0 + 2) | $625.00 / $1,008.00 | $1,250.00 / $2,016.00 | Prior price | Two optional cards could process data near the scanners. No mobile GPU benefit was measured. Omit if the CPUs meet navigation and file-processing needs. Each card uses its host’s only x16 slot. Check power, PNY retention and heat. | [S034](#price-basis) · [S054](https://www.pny.com/file%20library/company/support/product%20brochures/nvidia%20rtx/english/proviz-rtx-2000-ada-datasheet.pdf#page=2) · [S052](https://neousys-web-bucket.s3.us-west-1.amazonaws.com/datasheet/nuvo-9160gc-intel14th-gpu-embedded-computer.pdf?2026=#page=1) · [S053](https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform) |
| gpuFixture · GPU holder and cooling accessories per optional card | 3 (1 + 2) | $37.49 / $146.72 | $112.47 / $440.16 | Allowance | Retention and cooling protect each optional card during service. Credit bundled accessories or omit them with their cards. The three cards plus these allowances total $1,987.47–$3,464.16. No exact PNY kit fit is established. | [S059](https://www.grainger.com/product/Aluminum-Plate-6061-845T01) · [S053](https://www.neousys-tech.com/en/product/feature/expansion-cassette/nuvo-9160gc-intel-12th-gpu-computing-platform) · [N38](https://cdn.automationdirect.com/static/specs/stego388x388.pdf#page=10) |

**Section total**  $1,987.47 to $3,464.16

### Roof geometry and cost change

At both lateral offsets of 10 m the roof is 31 - 10 x 7/36 m high. Subtract the 27 m optical origin and 135.5 mm nominal seat for the spindle gap. The separate restraint spans the reach less 177 and 96 mm. The roof plane reference and displayed wire do not establish an independent anchor.

Service lead and secondary restraint are distinct. The modeled straight segment excludes slack and terminations. No fit, load rating or acceptable arrest distance has been established.

F08 covers 48 passive targets. The four longer roof comparisons are priced only in roofLock. Each includes one $18.99 equivalent plus anchor and lock hardware.

[N45](https://knowledge.faro.com/Hardware/Focus/Focus/Inverted_-Upside-Down-_Mounting_Guidelines_for_the_Focus_Laser_Scanner) · [S024](https://www.bhphotovideo.com/c/product/462529-REG/Chief_CMA395W_CMA_395_Angled_Ceiling_Plate.html/overview) · [S071](https://www.bhphotovideo.com/c/product/1020065-REG/impact_sc_3230_safety_cable_3mm.html) · [N57](https://www.uscargocontrol.com/products/wire-rope-sling-single-leg-6x19-thimble-and-thimble-1-4-x-8) · [N58](https://www.fastenersplus.com/products/wire-rope-sling-single-leg-6x19-thimble-and-thimble-1-4-x-8)

## Cost scope and remaining work

| ID | Scope | Included allowance and remaining condition |
|---|---|---|
| U01 | Roof access and structure | Locks, feeds and four long restraint estimates are included. Independent anchors, rated retention, clearance, access and structural signoff remain open. |
| U02 | Used heads and software | Six heads, storage, power and possible interface costs are included. Confirm approved control and extraction, condition and license terms. |
| U03 | Survey control | One shared set, 48 targets, two preparations and missing-kit options are priced. Verify prism seating, alignment and calibration. |
| U04 | Rover fit and restraint | Shelf finishing and retention stock supplement the original tabs. Validate full load, steering, vibration, braking and coupling. |
| U05 | Navigation seat | Two new bearing estimates add to the first carriers. Confirm clearance, heat path, location and optical alignment. |
| U06 | P06 support and internals | Three boxes include allowances for backing, entries and retention. Thermal work is conditional. Verify service space and mobile suitability. |
| U07 | 24 V and mains integration | Seven incoming endpoints, branch protection and conditional extra power sets are included. Validate cold starts, outlets and protection. |
| U08 | Host power harness | Five completed lead equivalents include shop time. Confirm mating, termination and current. Credit bundled assemblies. |
| U09 | MID field harness | Two field harness estimates replace the prior 24 V references. Verify data, power, timing, mating and sealing. Bench leads remain separate. |
| U10 | Field termination and testing | Stock and hardware are priced. On-site routing, termination and electrical tests remain outside. Remove duplicate finished-lead work. |
| U11 | Protective sensing and stops | Two radio pairs and independent control allowances supplement existing stops. Validate field coverage, receiver variants and final output paths. |
| U12 | Compute, radio and cooling | Three optional GPUs remain priced. Confirm CPU inclusion, cooling, brackets, actual transfer rate and radio performance. |
| U13 | Site completion and recurring expense | Incoming leads and regional charging options are priced. Site labor, structural work, tax, freight, subscriptions, energy and upkeep remain separate. |

## Buying assumptions

The subtotal excludes installation labor, calibration services and software rights. Hardware allowances do not resolve the following conditions.

### S70 availability

The low case uses five loose units at $16,114 each. The upper comparison uses an ended offer at $19,496.03. One $25,951 kit supplies the sixth head, a supply and a card. The six scanners therefore cost $106,521.00 to $123,431.15. Confirm availability, calibration, firmware and bundle contents by serial number.

[N01](https://topotrade.com/en/equipment/faro-laser-scanner-s70-907631919512) · [S001](https://topotrade.com/en/equipment/faro-laser-scanner-s70-907631919512) · [S002](https://www.ebay.com/itm/267631694968) · [N02](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) · [S003](https://www.topotrade.com/en/equipment/faro-s70-scanner-411bc0aa841e) · [N54](https://shop.everscan.com/catalog/accessories/batteries-chargers/faro-focus-s-focus-m-focus-premium-focus-core-and-scanlocalizer-quickcharge-power-supply/)

### Inverted supports

Allow a custom plate with positive fastener locks and no FARO Quick Release. Verify at least 5 kg support, free rotation and 180 mm at fan openings. The roof plane, service lead and retention line do not establish a separate anchor. Actual rated retention cost, 1.5 in NPT transition fit and strength remain open.

[N45](https://knowledge.faro.com/Hardware/Focus/Focus/Inverted_-Upside-Down-_Mounting_Guidelines_for_the_Focus_Laser_Scanner) · [S007](https://knowledge.faro.com/Hardware/Focus/Focus/Inverted_-Upside-Down-_Mounting_Guidelines_for_the_Focus_Laser_Scanner) · [S024](https://www.bhphotovideo.com/c/product/462529-REG/Chief_CMA395W_CMA_395_Angled_Ceiling_Plate.html/overview) · [N57](https://www.uscargocontrol.com/products/wire-rope-sling-single-leg-6x19-thimble-and-thimble-1-4-x-8) · [N58](https://www.fastenersplus.com/products/wire-rope-sling-single-leg-6x19-thimble-and-thimble-1-4-x-8)

### Rights and hardware

A browser connection over WLAN does not demonstrate unattended control. FARO lists an adapter for repeatable mounting, extended stationary power, direct SDK triggering and Ethernet. The ordinary S70 offers do not establish an S70A base. The LS Web API is restricted to partners. Custom extraction rights and fees remain unresolved.

[N03](https://knowledge.faro.com/Hardware/Focus/Focus/Connecting_to_the_Focus_using_WLAN) · [N49](https://knowledge.faro.com/Software/BuildIT/BuildIT_Metrology/Scanning_with_Multiple_Focus_Scanners_Simultaneously_in_BuildIT_Metrology) · [S004](https://knowledge.faro.com/Hardware/Focus/Focus/Automation_Interface_Manual_for_the_Focus_Laser_Scanner) · [S005](https://knowledge.faro.com/Hardware/Focus/Focus/FARO_Focus_API-LSWebAPI) · [S006](https://knowledge.faro.com/Software/FARO_SCENE/SCENE/FARO_SCENE_Standalone_API) · [N43](https://knowledge.faro.com/Hardware/Focus/Focus/FARO_Focus_API-LSWebAPI) · [N04](https://knowledge.faro.com/Software/FARO_SCENE/SCENE/Download_and_Installation_of_the_FARO_LS_SDK) · [N52](https://hts-3d.com/brochures/FARO_Laser_Scanner_Accessories.pdf#page=19) · [N53](https://www.manuallib.com/file/faro-focuss70-user-manual/)

### Automation cost sensitivity

An adapter advertised for helical work is a price analogy only. Use its former EUR 2,450 price and the 2025 average of 1.1306 USD per euro. Six interfaces and possible data links, less two displaced mobile adapters, add $16,126.60 in the upper case. A scanner exchange or different mounting scheme requires a new estimate.

[N50](https://shop.laserscanning-europe.com/DEMO-Automation-Adapter-for-Focus-S-scanner) · [N51](https://www.federalreserve.gov/releases/g5a/20260105/default.htm) · [N52](https://hts-3d.com/brochures/FARO_Laser_Scanner_Accessories.pdf#page=19)

### Remaining services

The budget excludes roof access, structural redesign, on-site wiring and testing, installation, commissioning, calibration labor, subscriptions, engineering, taxes, shipping and maintenance. Existing utility capacity is assumed. No vendor has committed to the combined system or a delivery date.

[N23](https://www.homedepot.com/b/Electrical/100-ft/12-2/N-5yc1vZarcdZ1z1uh23Z1z1uhc6) · [N24](https://www.homedepot.com/b/Electrical-Wiring-Devices-Light-Controls-Electrical-Outlets-Receptacles/Leviton/20-amp/HF-GFCI/N-5yc1vZc33aZwcZ1z17lfhZ1z257y8) · [N25](https://www.homedepot.com/b/Electrical-Power-Distribution-Electrical-Panels-Protective-Devices-Circuit-Breakers/Single/Single-Item/QO/N-5yc1vZbm16Z1z1xyriZ1z1zcx5Z1z1zwni)

## The equipment envelope

Dimensions refer to the modeled installation. The purchased articles and additional allowances still require a separate fit review.

### Navigation seat

The MID-360 optical center is at (420, 0, 480) mm in rover coordinates, aimed 24° down. The modeled underside sits 47 mm along the local axis below that center. An inclined bearing preserves this pose. A preliminary cable layout leaves 4.12 mm beside the plug. Verify the required 10 mm surrounding clearance.

[S039](https://dl.djicdn.com/downloads/Livox/Mid-360/QSG/Livox_Mid-360_Quick_Start_Guide_multi.pdf#page=6) · [S137](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=11) · [N22](https://www.sachtleben-technology.com/wp-content/uploads/2024/07/LivoxMid-360UserManual.pdf#page=8)

### Field harness

The 1-to-3 splitter is for bench testing. A 24 V maximum lead cannot cover 24.92 V. The cost reference is rated for 30 V DC only as a component. The final M12 connection still needs verified 100BASE-TX pairs, correct pins, shielding, power contacts, sealing, timing, strain relief and clearance.

[S040](https://robu-prod-media.s3.ap-south-1.amazonaws.com/uploads/2025/02/Livox_Mid-360_User_Manual_EN.pdf#page=7) · [S041](https://robu-prod-media.s3.ap-south-1.amazonaws.com/uploads/2025/02/Livox_Mid-360_User_Manual_EN.pdf#page=8) · [S129](https://www.robotshop.com/products/lidarmagic-15m-m12-splitter-cable-12-pin-female-rj45-bare-wire-power-leads-dji-livox-avia-avia-2-horizon-mid-360-mid-360s-mid-70-lidar-sensor-1-to-2-breakout-cable) · [S130](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=8) · [N20](https://www.phoenixcontact.com/en-us/products/sensoractuator-cable-sac-12p-10-35tfs-sh-sco-1434730) · [N21](https://www.digikey.com/en/products/detail/phoenix-contact/1434730/4449230) · [N48](https://www.bhphotovideo.com/c/product/1395810-REG/platinum_tools_751_1_keystone_cat6a_tool_less_shielded.html) · [N56](https://www.livoxtech.com/mid-360/specs)

### Upright panel

The enclosure occupies 260.35 × 162.052 × 311.15 mm along X, Y and Z. Its back and side project 110 and 77.052 mm beyond the deck. The 172 mm rail allowance does not prove the controls fit. A preliminary check leaves only 0.48° above the box at the MID field boundary.

[S074](https://hubbellcdn.com/salesdrawings/HWDA101206-S.pdf#page=1) · [S092](https://cdn.automationdirect.com/static/specs/cutsheet/A101206_cutsheet.pdf#page=1) · [S100](https://www.automationdirect.com/adc/shopping/catalog/wire_-a-_cable_management/din_rail/din_rail/dn-r35s1-2)

### Mass and turning space

A preliminary 30.76 kg subtotal includes some supply packaging. Five control components total 1.231 kg per rover before wiring. Check overlap before adding them. The model uses 386 mm track, while one catalog gives 370 mm. Verify loaded mass, steering clearance, stability and braking on the selected variant.

[S139](https://github.com/agilexrobotics/ugv_gazebo_sim/blob/49e93b4b936f33880f92102d9a1f0d8a8552efd5/ranger_mini/ranger_mini_v3/urdf/ranger_mini.xacro) · [S030](https://global.agilex.ai/products/ranger-mini-3-omnidirectional-field-robotics) · [N11](https://fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Datasheet%2010042023.pdf#page=4) · [N16](https://cdn.automationdirect.com/static/archive/specs/mosaicm1-2024-05-15--02-45-26.pdf#page=2) · [N17](https://cdn.automationdirect.com/static/specs/mosaicmi8.pdf#page=1) · [N44](https://cdn.automationdirect.com/static/specs/viperscr21.pdf#page=1) · [N14](https://cdn.automationdirect.com/static/specs/gladcirprot.pdf#page=5)

### Survey and spindle

Verify the wall and low prism fixtures. Only the low seat assumes a center 86.603 mm above the floor and a 35.264° upward sightline. The mobile lock uses a nominal seat. Verify actual spindle engagement, vibration and positive retention under load. Displayed parts and reserved cable volumes approximate the installation.

[S013](https://leica-geosystems.com/-/media/files/leicageosystems/products/datasheets/leica_nova_ts60_ds.pdf?hash=266F462EC744F05D093601AF900133D5&sc_lang=en-us#page=2) · [S017](https://www.allenprecision.com/shop/1-106737-555631-gph1p-single-prism-assembly-1350) · [S062](https://secure.fltgeosystems.com/brands/seco/prisms-prism-poles/prism-poles/seco-prism-adapter-5-8-x-11-to-leica-stud-sec2080-00/) · [S022](https://www.lidaholics.com/product/overhead-3d-safety-adapter-for-faro-focus-s-focus-m-focus-premium-focus-core-5-8-inch-female-thread)

## Power margins per rover

| Per rover | Controls W | Start W | Margin W | Idle W | Active W |
|---|---:|---:|---:|---:|---:|
| Original 12 W assumption | 12.00 | 209.06 | 26.36 | 432.08 | 445.60 |
| Rated receiver | 16.50 | 213.94 | 21.48 | 438.32 | 451.84 |
| Rated + panel fan | 19.20 | 216.87 | 18.55 | 442.06 | 455.58 |
| Synthetic extreme | 45.88 | 245.82 | -10.41 | 479.04 | 492.56 |
| Extreme + panel fan | 48.58 | 248.75 | -13.34 | 482.78 | 496.30 |

Startup margin is relative to 235.416 W at assumed low line and heat. Controls replace the original 12 W term in the sensitivity. Rated power depends on radio output. The final two lines are synthetic extremes, outside the manufacturer power specification.

### What the simulation charges

The simulation charges 440 W per rover throughout occupancy and 455 W during setup and scanning. The 12 W row estimates components. Both packs start full. The planner protects more than 153.6 Wh auxiliary and 230.4 Wh drive reserve including retreat. Drive draw is 384 W moving and 65 W otherwise.

[N27](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=5) · [N29](https://us.ecoflow.com/products/river-2-pro-portable-power-station?variant=41809720344649)

### Receiver rating and cooling

FORT lists 8 W maximum, dependent on radio output. Allow 6 W for two logic modules and 2.5 W for one relay. With a 2.7 W fan, idle and active loads exceed the model by 2.06 W and 0.58 W. At 455.58 W, each active minute uses about 0.00967 Wh more per rover.

[N12](https://www.fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Enclosed%20User%20Manual.pdf#page=3) · [N16](https://cdn.automationdirect.com/static/archive/specs/mosaicm1-2024-05-15--02-45-26.pdf#page=2) · [N17](https://cdn.automationdirect.com/static/specs/mosaicmi8.pdf#page=1) · [N38](https://cdn.automationdirect.com/static/specs/stego388x388.pdf#page=10) · [N44](https://cdn.automationdirect.com/static/specs/viperscr21.pdf#page=1)

### What the stress test means

The separate 1.5 A current entry multiplied by 24.92 V gives 37.38 W. This artificial combination exceeds the 8 W specification. Only that synthetic extreme with a fan gives a 13.34 W shortfall. The rated case with a fan retains 18.55 W of startup margin. The $131.18 supply reserve remains conditional.

[N12](https://www.fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Enclosed%20User%20Manual.pdf#page=3) · [N13](https://www.automationdirect.com/adc/shopping/catalog/circuit_protection_-z-_fuses_-z-_disconnects/circuit_breakers_-a-_circuit_protectors/electronic_circuit_protection/gecp-1ch-1-10a) · [S125](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=3)

### Calculation basis

Derated supply = 23.08 V × 15 A × 0.85 × 0.80. Before controls, allow 179.22 W at startup and 93.7 W steady. Divide by 95%, add 1.5 W and divide by 97%. Use 90% adapters, 87% inverter, 200 W host before wire losses and 15 or 25 W scanner at 85% efficiency.

[S082](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=4) · [S125](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=3) · [N29](https://us.ecoflow.com/products/river-2-pro-portable-power-station?variant=41809720344649)

### Reproducing the figures

For startup, two 3 A field scanners at 24.92 V plus 18 W navigation and 11.7 W radio give 179.22 W before controls. For steady demand use 2 × 34 + 14 + 11.7 = 93.7 W before controls. Allow 95% protection efficiency, 1.5 W overhead and 97% wire efficiency. The accessory limit is the assumed 23.08 V × 15 A × 0.85 × 0.80. Apply the adapter and inverter losses to steady demand as above. The higher host option needs verification within the same 200 W host constraint.

The added supply and lead packages cost 2 × ($35.42 + $7.92 + $2.77 + $19.48) = $131.18 if triggered. Electrical design remains outside the estimate. Actual inrush, regulator losses, controller duty, cooling and safety output loads can change the margin.

## Stopping and charging

The quoted ratings below identify component limits. The safety chain and recharge schedule have no field verification.

### Remote stop path

Two 902–928 MHz WES-001-901 handhelds pair by family with enclosed VSC-006-901 receivers. The handheld charge input is 4.5–5.5 V. The receiver accepts 9–36 V DC. Exact receiver kit suffixes, antennas and integration cables need confirmation. The receiver handles a stop request. Field evaluation and output control are separate.

[N07](https://shop.us-lidar.com/products/wireless-e-stop-starter-kit/6892810000002570039) · [N08](https://shop.us-lidar.com/products/vehicle-safety-controller-starter-kit-902-928-mhz/6892810000002570230) · [N09](https://shop.us-lidar.com/products/vehicle-safety-controller-w-starter-kit/6892810000002570639) · [N10](https://www.fortrobotics.com/hubfs/ActiveDownloads/FORT%20WES%20User%20Manual%20%28935-0004%20Rev%20B%29.pdf#page=2) · [N11](https://fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Datasheet%2010042023.pdf#page=4) · [N12](https://www.fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Enclosed%20User%20Manual.pdf#page=3)

### Response and coverage

The FORT default radio timeout is 332 ms. That setting cannot validate a 200 ms motion reaction. SICK lists lead 2079314 for model 1075843. Its stated 2 A rating still needs comparison with the possible 3 A start transient. Confirm protective coverage, noise, direct laser interference and braking under load.

[N11](https://fortrobotics.com/hubfs/FORT%20Vehicle%20Safety%20Controller%20Datasheet%2010042023.pdf#page=4) · [N19](https://www.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf#page=9) · [S049](https://www.sick.com/media/docs/7/57/757/operating_instructions_microscan3_core_i_o_en_im0063757.pdf#page=152) · [S106](https://www.sick.com/media/pdf/2/52/152/dataSheet_DOL-1208G02MD25KM1_2079314_en.pdf#page=2) · [S042](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=10)

### Incoming supplies

One drive charger per base and an AC cord per auxiliary pack are assumed included. Confirm the regional charger voltage. At the shared station two 21 W access points leave a nominal 10 W of the 52 W PoE budget. Roof, network, survey and facility loads are separate from the mobile packs.

[N27](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=5) · [N28](https://store.indrorobotics.com/products/ranger-mini-3-0) · [N29](https://us.ecoflow.com/products/river-2-pro-portable-power-station?variant=41809720344649) · [N32](https://techspecs.ui.com/unifi/wifi/u7-pro) · [N33](https://techspecs.ui.com/unifi/switching/usw-lite-8-poe?subcategory=all-switching)

### Recharge sensitivity

Replacing 80% of two 1,152 Wh drive packs and two 768 Wh auxiliary packs takes 3.072 kWh DC. At 80–90% assumed charging efficiency and 2025 US average industrial and commercial tariffs, that is about $0.29–$0.51 per fleet replenishment. It is a boundary example. No mission electricity cost or shift capacity has been measured.

[N47](https://www.eia.gov/electricity/Annual/table.php?t=epa_01_01.html) · [N27](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=5) · [N29](https://us.ecoflow.com/products/river-2-pro-portable-power-station?variant=41809720344649)

### Power and fit decision

A price reserve for two extra control supply packages is included only in the upper case. Approval depends on cold start, derating, duty, inverter response, protection coordination, cable ratings, cooling and available installation space. No added controller is credited with changing simulated stopping behavior.

[N13](https://www.automationdirect.com/adc/shopping/catalog/circuit_protection_-z-_fuses_-z-_disconnects/circuit_breakers_-a-_circuit_protectors/electronic_circuit_protection/gecp-1ch-1-10a) · [N14](https://cdn.automationdirect.com/static/specs/gladcirprot.pdf#page=5) · [S081](https://www.digikey.com/en/products/detail/mean-well-usa-inc/GST360A24-C6P/22119351) · [S082](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=4) · [S125](https://www.meanwell.com/Upload/PDF/GST360A/GST360A-SPEC.PDF#page=3) · [N44](https://cdn.automationdirect.com/static/specs/viperscr21.pdf#page=1)

## System explanation

## Where the scanners look

Fixed heads identify changes from the empty hangar. The rovers use those observations to look for surfaces hidden from above.

### Survey control

Four inverted S70 optical centers sit at (±16, ±10, 27) m and face the hangar center. A temporary Leica TS60 I surveys 40 control spheres and up to eight independent checks. Control requires observations from at least two sites. The planner receives measured control and room geometry. The object mesh and its pose stay outside the planner.

[S009](https://knowledge.faro.com/Hardware/Focus/Focus/Technical_Specification_Sheet_for_the_Focus_Laser_Scanner#FocusM_and_FocusS) · [S013](https://leica-geosystems.com/-/media/files/leicageosystems/products/datasheets/leica_nova_ts60_ds.pdf?hash=266F462EC744F05D093601AF900133D5&sc_lang=en-us#page=2) · [S020](https://surveypro.us.com/products/100mm-scanner-sphere-with-prism-1)

### Identify changes

Compare matching 1/16 empty and occupied sweeps at 4× quality. A changed direction needs three agreeing cells including itself. These observations select higher resolution roof regions and guide the low stations. Each rover carries an upright S70 at 0.72 m, a MID-360 for navigation and two protective scanners.

[S008](https://www.sepltd.com/wp-content/uploads/2024/10/Focus-S70-tech-sheet.pdf#page=2) · [S009](https://knowledge.faro.com/Hardware/Focus/Focus/Technical_Specification_Sheet_for_the_Focus_Laser_Scanner#FocusM_and_FocusS) · [S042](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=10) · [S047](https://www.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf#page=2) · [M21](https://www.scribd.com/document/761894833/08M85E00-FARO-FOCUS-Laser-Scanner-August-2021)

### Two trips of five views

The rovers start at (−11.6, −30) m and (+11.6, +30) m. Each can make two trips of five views. The first allows four outward stops and one on return. After both return and qualify, each may visit five reflected positions. The ceiling is 20 mobile exposures, including failed fits. Either rover may withdraw earlier.

[S030](https://global.agilex.ai/products/ranger-mini-3-omnidirectional-field-robotics) · [N27](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=5)

### When motion stops

The map uses 600 mm cells. Filtered obstacle hits block every 100 mm square touched by their uncertainty bounds from floor level through 1.2 m, with padding at both ends. Floor and known hardware have separate filters. Each route needs two distinct supporting cells at the floor and in each of five height bands. A blockage takes priority.

[S042](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=10) · [S047](https://www.sick.com/media/pdf/6/46/946/dataSheet_MICS3-AAAZ55AZ1P01_1075843_en.pdf#page=2)

### Stopping space

The planner checks escape and stopping room using a 0.68 m radius, 0.15 m clearance, uncertainty and 0.48 m braking. The fleet calculation allows 0.522 m for braking and response and requires projected separation above 42.404 m. The MID check requires more than 40.840 m plus three times the summed position uncertainties. Neither proves interference immunity.

[S042](https://terra-1-g.djicdn.com/851d20f7b9f64838a34cd02351370894/Livox/Livox_Mid-360_User_Manual_EN.pdf#page=10) · [S049](https://www.sick.com/media/docs/7/57/757/operating_instructions_microscan3_core_i_o_en_im0063757.pdf#page=152)

## How the system builds the point cloud

Only registered S70 returns contribute object points. Navigation and protection guide motion.

### Optical model

The nominal local field spans 360° around the head and −60° to +90° elevation. The model limits range to 0.6–70 m, or 50 m at 2% object reflectance. It assumes 1.5 mm random range scatter, a 1 mm bias scale and 19 arcseconds of angular scatter per axis. Surface angle, return strength and calibration still matter.

[S008](https://www.sepltd.com/wp-content/uploads/2024/10/Focus-S70-tech-sheet.pdf#page=2) · [S009](https://knowledge.faro.com/Hardware/Focus/Focus/Technical_Specification_Sheet_for_the_Focus_Laser_Scanner#FocusM_and_FocusS) · [S136](https://media.faro.com/-/media/Project/FARO/FARO/FARO/Resources/2021/01/15/22/34/Tech-Sheet-FARO-Focus-Laser-Scanners-ENG.pdf?rev=cb02264ffcbd4123b82a5c42f29b14be#page=2)

### Select detail

Each roof detail scan can decode up to 12,582,912 rays. A full eligible discovery cell supplies 64 directions and a clipped first-row cell supplies 40. Reserve selected roof rays first. Each parked head can decode up to 6,291,456 rays. Confirmed surfaces take priority over the outer edges of tentative low observations.

### Share the remaining space

The cloud limit is 100,663,296 points. Two simultaneous rover readouts can each gain up to 524,288 rays within the per-head limit when both can add at least 1,024. Both use the same remaining capacity before either fit. Two reserved slots protect capacity only. They never authorize a third trip.

### Register and combine

Refine vehicle poses against the observed room and surveyed controls. Reject failed fits. Remove room and hardware returns, transform accepted points into hangar coordinates in meters and merge them into a binary PLY. Scanner identifiers and source records trace the retained points. Independent checks stay out of the fit.

[S013](https://leica-geosystems.com/-/media/files/leicageosystems/products/datasheets/leica_nova_ts60_ds.pdf?hash=266F462EC744F05D093601AF900133D5&sc_lang=en-us#page=2) · [S020](https://surveypro.us.com/products/100mm-scanner-sphere-with-prism-1)

### Interpret the output

Count attempted views, accepted fits and retained points separately. A full route needs two departures and returns per rover, ten contributing views each and no refusal or contact. Record each contact once with both parts and time. Assess surface coverage within 3 mm separately from the 100 mm diagnostic and root-mean-square error.

## Commissioning and repeat time

First use includes the control survey, empty-hangar scans and one occupied cycle. All durations below are modeled allowances.

### Survey the empty hangar

Allow 120 s setup at each of four sites, 90 s for each of three moves and 2.9 s per instrument face reversal. Each visible target takes two 4 s observations per site. Each datum tie adds two 60 s prism moves and two 4 s observations. Visibility determines the total survey time. Building reference marks are assumed available.

[S013](https://leica-geosystems.com/-/media/files/leicageosystems/products/datasheets/leica_nova_ts60_ds.pdf?hash=266F462EC744F05D093601AF900133D5&sc_lang=en-us#page=2) · [S017](https://www.allenprecision.com/shop/1-106737-555631-gph1p-single-prism-assembly-1350)

### Establish the baseline

After survey, four warm scanners take an empty 1/16 sweep and a 1/2 control sweep. Each stage allows 10 s setup, then 40 s or 229 s scanning, followed by four file transfers. This adds 53.401 s and 456.561 s, or 509.962 s total. Reuse assumes unchanged control, geometry and scanner alignment.

[M21](https://www.scribd.com/document/761894833/08M85E00-FARO-FOCUS-Laser-Scanner-August-2021) · [M18](https://echosurveying.com/docs/Faro_Focus_M70_S70_S150_S350_User_Manual.pdf#page=52) · [S009](https://knowledge.faro.com/Hardware/Focus/Focus/Technical_Specification_Sheet_for_the_Focus_Laser_Scanner#FocusM_and_FocusS)

### Repeat with an object

Timing starts at occupancy. All four 2,560 × 1,067 discovery files must arrive before dispatch, an estimated 53.401 s. Selected roof detail and guarded rover travel may then overlap. Count elapsed time once through the later finish, including return and transfer. A parked 1/4 scan allows 10 s setup, 75 s scanning and 13.599 s transfer before queueing.

[M21](https://www.scribd.com/document/761894833/08M85E00-FARO-FOCUS-Laser-Scanner-August-2021) · [S009](https://knowledge.faro.com/Hardware/Focus/Focus/Technical_Specification_Sheet_for_the_Focus_Laser_Scanner#FocusM_and_FocusS)

### Transfer the full files

One shared 100 Mbit/s link assigns the next file to a ready rover first. Transfers use the full grid at an estimated 171.18 MB per 44 million samples, even for selective readout. Net scan times use the August 2021 manual, pages 46–47. The 2018 timings differ. Confirm firmware, thermal readiness, link throughput and optical compatibility.

[M21](https://www.scribd.com/document/761894833/08M85E00-FARO-FOCUS-Laser-Scanner-August-2021) · [M18](https://echosurveying.com/docs/Faro_Focus_M70_S70_S150_S350_User_Manual.pdf#page=52) · [N03](https://knowledge.faro.com/Hardware/Focus/Focus/Connecting_to_the_Focus_using_WLAN) · [S006](https://knowledge.faro.com/Software/FARO_SCENE/SCENE/FARO_SCENE_Standalone_API)

### Compare like periods

Report commissioning and repeat time separately from computation and postprocessing. Both rovers start occupancy fully charged. The model allows no in-run charge. Survey, roof and facility loads are separate. The auxiliary estimate already includes each mobile scanner. Cold starts, installation, future realignment and charging downtime require site data.

[S136](https://media.faro.com/-/media/Project/FARO/FARO/FARO/Resources/2021/01/15/22/34/Tech-Sheet-FARO-Focus-Laser-Scanners-ENG.pdf?rev=cb02264ffcbd4123b82a5c42f29b14be#page=2) · [N27](https://www.agilex-italia.it/wp-content/uploads/2025/03/RANGER-MINI-3.0-User-Manual.pdf#page=5) · [N29](https://us.ecoflow.com/products/river-2-pro-portable-power-station?variant=41809720344649)

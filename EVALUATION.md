# Reproduce and check a survey

[Prepare the map](README.md#prepare-the-map) first. Use PowerShell 7 from the folder containing `package.json`. Keep the same placed STL and source package throughout. Save the source commit or ZIP fingerprint separately. The layout label in the log can span multiple builds. Keep the original source ZIP and record its SHA-256 with `Get-FileHash -LiteralPath '../source.zip'` using the actual ZIP path. For a Git checkout record `git rev-parse HEAD` and `git status --short`. A commit alone cannot identify local edits.

## Run the CLI

This matches the [browser’s overlap settings](README.md#use-the-browser). Run once per installation seed in a fresh output folder. Keep the receipt even for a missed or unsafe outcome. For the optional empty control set `$emptyControl = $true` here and in the verifier.

```powershell
$seed = 257103
$emptyControl = $false
$tag = if ($emptyControl) { "empty-$seed" } else { "$seed" }
$sourceArgs = if ($emptyControl) { '--empty' } else { '--input','../inputs/object.stl' }
$sourceArgs = @($sourceArgs)
$out = "../cli-$tag"
$proof = "../receipt-$tag"
$file = "$proof/cli.receipt.json"
if (Test-Path -LiteralPath $file) { throw 'Use a fresh receipt path' }
New-Item -ItemType Directory -Path $out -ErrorAction Stop | Out-Null
if (!(Test-Path -LiteralPath $proof -PathType Container)) {
    New-Item -ItemType Directory -Path $proof -ErrorAction Stop | Out-Null
}
$line = node --import tsx src/cli.ts --hybrid --stack roof4-rovers2 --mode overlap --profile newer --seed $seed @sourceArgs --output "$out/scan.ply"
$code = $LASTEXITCODE
if ($code -notin 0,2) { throw "Acquisition failed with exit code $code" }
$r = $line | ConvertFrom-Json -ErrorAction Stop
if ($r.replayed -ne $true -or $r.archiveSha256 -cnotmatch '^[0-9a-f]{64}$') { throw 'Missing receipt' }
$line | Out-File -LiteralPath $file -Encoding utf8NoBOM -NoClobber -ErrorAction Stop
$r | Select-Object status,pointCount,contacts,captures,repeatS,firstUseS
```

The three result files are `scan.ply`, `scan.ply.json` and `scan.ply.hsc`. Progress uses the error stream. Exit 0 means `detected`. Exit 2 records another outcome such as `empty`, `false-positive`, `missed`, `refused` or `unsafe`. Exit 1 indicates command failure.

- The [default command](README.md#prepare-the-map) uses the same settings at seed 257103. To verify its files set `$out = '../quick'` in the verifier and save the final JSON line as `../receipt-257103/cli.receipt.json` in a fresh comparison folder.
- Use the full explicit command for a different seed. Values are case-sensitive. Bare `--hybrid` selects stack `C` in serial mode. Only `roof4-rovers2` accepts `--mode overlap`.
- The control uses `--empty` in place of `--input`. The browser suggests the same output path for both. For an empty run, use a fresh directory such as `../cli-empty-257103`, with the appropriate seed. A clean control has status `empty`, zero points and zero contacts. Expect exit 2. Keep any false positive, refusal or contact for review.

## Verify saved files

Use the original unsigned receipt. Set `$kind` to `'browser'` for [browser downloads](README.md#save-one-run). Match the seed and file paths to the run. Use the same control switch as above. For the browser control, insert `empty-` before the seed in both folder names.

```powershell
$seed = 257103
$kind = 'cli'
$emptyControl = $false
$tag = if ($emptyControl) { "empty-$seed" } else { "$seed" }
$out = "../$kind-$tag"
$file = "../receipt-$tag/$kind.receipt.json"
if ($kind -cnotin 'cli','browser','browser-overlap') { throw 'Unknown interface' }
$r = Get-Content -Raw -LiteralPath $file -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
$digest = $r.archiveSha256
if ($digest -cnotmatch '^[0-9a-f]{64}$' -or $r.replayed -ne $true) { throw 'Invalid receipt' }
function Confirm-ScanDigest([string]$path, [string]$expected) {
    $actual = (Get-FileHash -LiteralPath $path -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
    if ($expected -cnotmatch '^[0-9a-f]{64}$' -or $actual -cne $expected) { throw "Hash differs for $path" }
}
Confirm-ScanDigest "$out/scan.ply.hsc" $digest
Confirm-ScanDigest "$out/scan.ply" $r.plySha256
$reply = node --import tsx src/cli.ts --hybrid --verify $digest --output "$out/scan.ply" --log "$out/scan.ply.json" --archive "$out/scan.ply.hsc"
if ($LASTEXITCODE -ne 0) { throw 'Saved-file replay failed' }
$v = $reply | ConvertFrom-Json -ErrorAction Stop
foreach ($key in 'stack','mode','profile','seed','width','transferPolicy','status','pointCount','simulatedS','repeatS','firstUseS','plySha256','archiveSha256','replayed') {
    if ($null -eq $v.$key -or $v.$key -cne $r.$key) { throw "Receipt mismatch in $key" }
}
if ($v.seed -ne $seed -or $v.stack -cne 'roof4-rovers2' -or $v.mode -cne 'overlap' -or $v.profile -cne 'newer' -or $v.width -ne 4 -or $v.transferPolicy -cne 'ready-ground-first') { throw 'Unexpected settings' }
$log = Get-Content -Raw -LiteralPath "$out/scan.ply.json" -ErrorAction Stop | ConvertFrom-Json -Depth 100 -ErrorAction Stop
Confirm-ScanDigest './src/core/hybrid-session.ts' '3b29b92c6c96352441b1773a9ca1ac2f7b57b4dd5e7202ccd189683b2534c74e'
if ($log.mapSha256 -cne 'cb89b50e0e96f290c0e971c1e5ae00c18b4b4fd3ed5c4d58014fffac062ab006') { throw 'Unexpected Environment map' }
Confirm-ScanDigest '../inputs/Hangar_model.stl' $log.mapSha256
Confirm-ScanDigest './public/maps/Hangar_model.stl' $log.mapSha256
if ($emptyControl) {
    if ($null -ne $log.objectSha256) { throw 'Expected an empty control' }
} else {
    Confirm-ScanDigest '../inputs/object.stl' $log.objectSha256
}
if ($kind -cne 'cli' -and ($r.revision -cne $log.revision -or $r.mapSha256 -cne $log.mapSha256 -or $r.objectSha256 -cne $log.objectSha256)) { throw 'Browser input mismatch' }
$f = $log.flight4
# Check the policy separately from capture totals.
$records = @($log,$f,$f.fleet,$f.split,$f.reciprocalCapacity) + @($log.rovers)
$records += @($log.clock,$f.fleet.reciprocal) + @($f.fleet.events) + @($f.fleet.returns) + @($log.captures)
$records += @($log.rovers | ForEach-Object { $_.command })
foreach ($record in $records) {
    if ($null -eq $record) { continue }
    $names = $record.PSObject.Properties.Name
    if ($names -ccontains 'underbody' -or $names -ccontains 'underbodyDecision') {
        throw 'Unexpected extra outing or decision'
    }
}
if ($f.sharedMbps -ne 100 -or $r.contacts -ne $log.collisions.Count -or $r.captures -ne $log.captures.Count) { throw 'Link or event counts differ' }
if (($f.split.reciprocal -or $null -ne $f.reciprocalCapacity) -and $f.reciprocalCapacity.pairedReadout -ne $true) { throw 'Unexpected reciprocal policy' }
if ($log.plannerSeed -ne 174 -or $log.tileRays -ne 65536 -or $log.pointLimit -ne 100663296) { throw 'Unexpected planner or limits' }
$fit = $f.fleet.installation
$cfg = Get-Content -Raw -LiteralPath './config/ranger.ts' -ErrorAction Stop
if (!$fit.revision -or !$cfg.Contains("rangerInstallation='$($fit.revision)'")) { throw 'Check installation against source' }
if ($fit.auxIdleW -ne 440 -or $fit.auxScanningW -ne 455 -or $fit.idleW -ne 65 -or $fit.driveW -ne 384 -or $fit.coldStartModeled -ne $false) { throw 'Unexpected power model' }
$mobile = @($log.captures | Where-Object { $_.request.sensorId -in 6,7 })
$limit = if ($f.split.reciprocal) { 10 } elseif ($f.split.returnView) { 5 } elseif ($f.split.traverse) { 4 } else { 2 }
foreach ($id in 6,7) {
    if (@($mobile | Where-Object { $_.request.sensorId -eq $id }).Count -gt $limit) { throw "Excess exposures for S$id" }
}
$v
```

Expect exit 0 from replay and `replayed` true. The [verifier](src/core/hybrid-files.ts) checks the log against the archive and reconstructs every PLY vertex from its retained reading and fitted transform. A successful replay can still describe an unsafe or partial survey. The input hash checks compare the supplied bytes separately. The snippet compares the exact overlap source file and screens the documented defaults after replay. The [repository attributes](.gitattributes) keep TypeScript files on LF line endings, including Windows checkouts. An editor that converts them to CRLF changes the fingerprint. If the hash differs, compare with the unmodified release before continuing. The route checks below still require review. Replay cannot authenticate the source build or recover omitted shots.

The binary little-endian PLY stores three float32 coordinates in metres and a one-byte unsigned `sensor` ID per vertex. The CLI rejects logs over 64 MiB.

## Check each rover

Start with `flight4.split`. A fallback allows at most two attempts per rover. A split allows up to five on one outing. A reciprocal plan can allow a second outing after both first returns. Record the actual exposures even if a planned outing never starts. Count a refused scan command with no exposure separately.

Read the [motion evidence](src/ui/rover-summary.ts) separately for S6 and S7. A vehicle that never left its dock can be marked docked. For each outing, follow these events in `rovers` and preserve the record numbers.

1. **Departure.** Find a successful outbound drive with nonzero travel in that rover’s own `motion[].base` samples. A command or a stationary peer sample alone is insufficient.
2. **Parked measurement.** Match the preceding drive to a stationary 4 s settle, then a parked, registered scan without a refusal. Confirm the rover’s base stays still through exposure. Match its `captureId` to the same scanner in `captures`. Check its fitted registration and `retained` against `accepted`. Count a measured contribution only when the counts agree and are positive.
3. **Return.** Require nonzero return travel after the last scan, then a final stationary 4 s settle. Check both the estimated and simulated final positions against that rover’s [configured home](config/ranger.ts) within 0.08 m. Cross-check `flight4.fleet.returns`. Preserve refused actions and failed fits even if the rover returned.
4. **Report per rover.** Give attempted exposures, registered stops, contributing stops, retained points, return evidence and the first refusal time and reason, if any. Check `refusal`, a `refuse` command and `registered: false`. Use `driveEndS` when present, otherwise `endS`. A receipt’s `captures` includes the roof. For mobile totals count only `captures[].request.sensorId` 6 and 7, including rejected fits.

For a full reciprocal result require two evidenced round trips per rover and five contributing stops on each. Across both rovers the ceiling is 20 exposures. Use the zero-based `flight4.fleet.reciprocal.firstRecord` when present to find the start of the second outing. Check all ten reflected station matches for a full result. A third outing falls outside this configuration, even if both rovers turn back before scanning. For a detour, trace the bends, renewed clearance checks and exit. Mark unrecorded decisions as unverified. Check the first return before any second departure. Require zero contacts, refusals, failed fits and capacity losses, with both packs above reserve. A shorter survey can still yield useful measurements. Report its actual route and limitations separately. Check that each mobile capture’s `report.fit.accepted` is true and `report.registration` matches `registration` before crediting its fit.

Check `batteryWh` and `auxBatteryWh` minima across both units before rounding. Above-reserve operation requires more than 230.4 Wh drive and 153.6 Wh auxiliary. Report `omittedReadoutShots` and `capacityDroppedReturns` separately. The first counts eligible shots omitted before decoding. The second counts returns lost to capacity.

**Contacts.** Count top-level `collisions` once. Action records can repeat them. Inspect the full time, part names and IDs, position, event ID, witness and envelope. A containment witness marks an enclosed point. An envelope can trigger before visible parts touch. A refusal alone is not contact.

**Independent checks.** Count distinct `checks` with observations. Multiply the largest individual `residualM` by 1,000 for millimetres. With no observations, report the residual as unavailable. These checks apply to overhead setup only.

## Optional practice cases

Use a fresh parent folder for each case. Keep the same source and map. Put a copy of the chosen file at `../inputs/object.stl` without moving, scaling or rotating the geometry. Use [the same CLI](#run-the-cli) and browser defaults. For a small part, record a miss or a shorter route as observed. Never assume the aircraft route applies.

Before running other objects, list each distinct file, hash, seed and original placement. Define size and wall-gap thresholds in advance. Use separate output and receipt paths per case. Have another reviewer check the geometry.

| Case | Measurement to record |
| --- | --- |
| Small | Maximum span |
| Near a wall | Shortest wall gap |
| Elevated | Positive floor gap |
| Recessed | Recess depth and opening |
| Rotated | Angle to the nearest room axis |
| Overhung | Projection and clearance underneath |

Keep the original placement and run the same checks for each case. Record the route the engine chose, both rover histories, timing, replay, per-sensor counts and surface estimates. A shape does not guarantee fallback. Keep failed and incomplete attempts in the comparison.

## Compare the interfaces

For each installation seed, **257103** and **257104**, verify the CLI and two fresh browser runs on the same STL. Set the seed before opening the file. Use the original receipt from each run. For the bare address use `$kind = 'browser'`. For `?stack=roof4-rovers2&mode=overlap&speed=2` use `$kind = 'browser-overlap'`. For example, save the explicit run’s files under `../browser-overlap-257103/` and its receipt as `../receipt-257103/browser-overlap.receipt.json`.

Compare events within each seed using full saved values. Preserve event order and annotations, including `eventId`, `partAId`, `partBId`, `witness`, `envelope`, both part labels, `timeS` and `position`. Equal contact counts alone cannot establish agreement. Also compare captures, rover commands, motion, readings, refusals, transfer order and unrounded clocks. Archive hashes can differ because the archive includes host timing. Verify each against its own receipt.

<details>
<summary>Compare saved event records in PowerShell</summary>

```powershell
$keys = 'revision','tileRays','pointLimit','clock','mapSha256','objectSha256','plySha256','sourceSha256','profile','stack','seed','plannerSeed','status','pointCount','simulatedS','survey','checks','flight4','collisions','captures','rovers','omittedReadoutShots','capacityDroppedReturns'
foreach ($seed in 257103,257104) {
    foreach ($kind in 'cli','browser','browser-overlap') {
        $path = "../$kind-$seed/scan.ply.json"
        $run = Get-Content -Raw -LiteralPath $path -ErrorAction Stop | ConvertFrom-Json -Depth 100 -ErrorAction Stop
        $row = $run | Select-Object -Property $keys | ConvertTo-Json -Compress -Depth 100 -ErrorAction Stop
        if ($kind -ceq 'cli') { $baseline = $row }
        elseif (![string]::Equals($row,$baseline,[StringComparison]::Ordinal)) { throw "Inspect differences in $path" }
    }
}
```

This compares the selected records after PowerShell parses the JSON. Inspect any difference in the originals. Require exact PLY digests as well.

</details>

## Read the clocks

Use `flight4` for elapsed simulated seconds. Setup includes the TS60 survey and empty commissioning. `occupiedStartS = surveyS + commissioningS`. Discovery starts there, and the rovers can depart after discovery transfers. Warm first use ends at `firstUseS = max(roofEndS, roverEndS)`. The occupied repeat is `repeatS = firstUseS - occupiedStartS`.

Check all four empty backgrounds and four occupied discovery sweeps at **1/16, 4× quality**, each 2,560 × 1,067 samples. The 0.140625° pitch gives about 110 mm spacing at 45 m at normal incidence. In **Newer**, 10 s of setup and 40 s of parallel capture plus four queued files put `releaseS - occupiedStartS` at **53.40059 s** (53.400593408 s before rounding). This is the earliest modeled release. A parked sweep takes 10 s setup and 75 s net before queueing and transfer.

The [schedule](src/core/overlap-report.ts) shares one 100 Mbit/s link. A ready ground file takes priority when the current transfer finishes. Rebuild `flight4.transfers` from full native grids. Each file takes `grid × (171.18 / 44) × 8 / 100000000` seconds. Within a class, take the earliest ready file then the lowest sensor ID. Check every capture ID, sensor, ready time, start, queue, end and native size against the capture and transfer records. Sum transfer durations to check `linkBusyS`. Rover work and link use overlap. Count them once. The rover auxiliary traces already include mobile scanner power.

The displayed comparison with 616 s uses repeat time only. It does not establish a score. A 2× playback setting changes neither clock. Browser elapsed includes reading and worker verification. Browser receipt `wallS` is worker duration. CLI `wallS` includes saving and reopening.

## Estimate surface coverage

Optional Windows example using Python 3.13. Run after verifying the two occupied CLI outputs. Use a fresh environment and unused score filenames. Keep the original, unrounded scorer JSON.

<details>
<summary>Score the six draws in PowerShell</summary>

```powershell
python -m venv .venv
if ($LASTEXITCODE -ne 0) { throw 'Environment setup failed' }
$py = '.\.venv\Scripts\python.exe'
& $py -m pip install -r requirements-audit.txt
if ($LASTEXITCODE -ne 0) { throw 'Scorer setup failed' }
foreach ($seed in 257103,257104) {
    $out = "../cli-$seed"
    $log = Get-Content -Raw -LiteralPath "$out/scan.ply.json" -ErrorAction Stop | ConvertFrom-Json -Depth 100 -ErrorAction Stop
    if ($log.seed -ne $seed) { throw 'Wrong installation' }
    foreach ($draw in 1214,1215,1216) {
        $dest = "$out/area-$draw.json"
        & $py audit/measure.py ../inputs/object.stl "$out/scan.ply" --samples 1000000 --seed $draw --out $dest | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Scoring failed for $dest" }
        $s = Get-Content -Raw -LiteralPath $dest -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
        if ($s.objectSha256 -cne $log.objectSha256 -or $s.cloudSha256 -cne $log.plySha256) { throw 'Input mismatch' }
        $n = $s.areaSamples
        if ($s.seed -ne $draw -or $n -ne 1000000 -or $null -eq $s.areaWithin100mmPct) { throw 'Wrong draw' }
        if ($null -eq $s.coveredAreaSamples3mm -or $s.coveredAreaSamples3mm -lt 0 -or $s.coveredAreaSamples3mm -gt $n) { throw 'Invalid strict count' }
        $pct = [double]$s.areaWithin100mmPct
        $hits = [long][Math]::Round($pct * $n / 100.0)
        # Allow only floating-point rounding. One sample changes the percentage by 0.0001.
        if ($null -eq $s.areaWithin3mmPct -or -not [double]::IsFinite([double]$s.areaWithin3mmPct) -or -not [double]::IsFinite($pct)) { throw 'Missing or invalid coverage' }
        if ([Math]::Abs((100.0 * $s.coveredAreaSamples3mm / $n) - [double]$s.areaWithin3mmPct) -gt 1e-9) { throw 'Check strict percentage' }
        if ($hits -lt $s.coveredAreaSamples3mm -or $hits -gt $n -or [Math]::Abs((100.0 * $hits / $n) - $pct) -gt 1e-9) { throw 'Check raw percentage' }
        [pscustomobject]@{
            Installation=$seed
            Draw=$draw
            Samples=$n
            Hits3mm=$s.coveredAreaSamples3mm
            Hits100mm=$hits
            Pct3mm=$s.areaWithin3mmPct
            Pct100mm=$pct
            RmsMm=$s.acceptedRmsMm
            Excluded=$s.excludedOver100mm
        }
    }
}
```

</details>

The [scorer](audit/measure.py) applies no realignment. It excludes points over 100 mm from the object for the root mean square (RMS) point-to-surface error. With no accepted points the RMS is unavailable. For coverage it samples the whole surface in proportion to triangle area and measures each sample’s distance to the nearest cloud point. The strict count is `coveredAreaSamples3mm`. The 100 mm diagnostic count is the nearest integer to `areaWithin100mmPct × areaSamples / 100`. Check that it reproduces the raw percentage. Never reconstruct counts from a rounded display or use point counts as the denominator.

Report all three draws and the range of percentages at each threshold per installation. Draw seeds control area sampling independently of installation seeds. A low RMS can coexist with large missing areas.

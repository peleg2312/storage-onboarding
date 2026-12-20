# GameDay 10-vc-vm-leftover-snapshot / break.ps1
# Environment: vCenter, VMware PowerCLI in pwsh. Never connects to an ESXi host.
# Started by break.sh with --apply, after its lab checks. Takes ONE snapshot (name gd-...,
# no memory, no quiesce) of ONE lab VM that has no snapshots, and saves its id.
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$ExpectName,
  [Parameter(Mandatory)][string]$VMPattern,
  [Parameter(Mandatory)][string]$VMName,
  [Parameter(Mandatory)][string]$SnapshotName,
  [Parameter(Mandatory)][string]$StateFile,
  [switch]$Apply
)
. (Join-Path $PSScriptRoot '..' 'lib-vc.ps1')
Gd-RequireApply $Apply.IsPresent

if ($SnapshotName -cnotmatch '^gd-[A-Za-z0-9_.-]{1,60}$') { Gd-Die "-SnapshotName must start with gd-" }
if (-not (Test-Path -LiteralPath $StateFile)) { Gd-Die "state file $StateFile is missing; run this through break.sh" }

Gd-Connect $Server $ExpectName

# ---- checks (read-only) -------------------------------------------------------------
Write-Host "--- Checks (read-only)"
$vm = Gd-LabVM $VMName $VMPattern -NeedPoweredOn
$snaps = @(Get-Snapshot -VM $vm -ErrorAction SilentlyContinue)
if ($snaps.Count -gt 0) {
  Gd-Die "VM '$VMName' already has $($snaps.Count) snapshot(s). This scenario needs a VM with none, so restore removes exactly one."
}
# VERIFY in first dry-run on your version: Runtime.ConsolidationNeeded
if ($vm.ExtensionData.Runtime.ConsolidationNeeded) { Gd-Die "VM '$VMName' already needs disk consolidation; fix that first" }
foreach ($ds in @(Get-Datastore -RelatedObject $vm)) {
  $pct = if ($ds.CapacityGB -gt 0) { [math]::Round(100 * $ds.FreeSpaceGB / $ds.CapacityGB, 1) } else { 0 }
  Gd-Info "datastore $($ds.Name): $pct% free"
  if ($pct -lt 15) { Gd-Die "datastore $($ds.Name) has only $pct% free. A snapshot grows with every write; pick a VM on a datastore with room." }
}

# ---- save state, then change --------------------------------------------------------
Gd-StatePut $StateFile 'vm-id' "$($vm.Id)"
Gd-StatePut $StateFile 'change-started' 'yes'

Write-Host "--- Change"
Write-Host "  >> New-Snapshot -VM $($vm.Name) -Name $SnapshotName -Memory:`$false -Quiesce:`$false"
# VERIFY in first dry-run on your version
$snap = New-Snapshot -VM $vm -Name $SnapshotName -Memory:$false -Quiesce:$false -Confirm:$false
Gd-StatePut $StateFile 'snapshot-id' "$($snap.Id)"

# ---- after (read-only) --------------------------------------------------------------
Write-Host "--- After (read-only)"
$all = @(Get-Snapshot -VM $vm)
Gd-Info "VM $($vm.Name) now has $($all.Count) snapshot(s): $(($all | ForEach-Object { $_.Name }) -join ', ')"
if (-not ($all | Where-Object { $_.Id -ceq "$($snap.Id)" })) { Gd-Die "the new snapshot does not show; run restore.sh and check by hand" }
Gd-Exit 0

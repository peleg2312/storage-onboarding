# GameDay 10-vc-vm-leftover-snapshot / restore.ps1
# Environment: vCenter, VMware PowerCLI in pwsh. Never connects to an ESXi host.
# Started by restore.sh with --apply. Deletes exactly the snapshot break.ps1 made (same
# VM id, same name, same snapshot id). Deleting a snapshot keeps the VM's current data:
# vCenter merges the delta into the disk. Snapshots taken after it are not touched; if
# there are any, the script stops and the state stays open.
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$ExpectName,
  [Parameter(Mandatory)][string]$VMPattern,
  [Parameter(Mandatory)][string]$VMName,
  [Parameter(Mandatory)][string]$SnapshotName,
  [Parameter(Mandatory)][string]$VMId,
  [string]$SnapshotId = 'none',
  [switch]$Apply
)
. (Join-Path $PSScriptRoot '..' 'lib-vc.ps1')
Gd-RequireApply $Apply.IsPresent

if ($SnapshotName -cnotmatch '^gd-[A-Za-z0-9_.-]{1,60}$') { Gd-Die "-SnapshotName must start with gd-" }

Gd-Connect $Server $ExpectName

# ---- checks (read-only) -------------------------------------------------------------
Write-Host "--- Checks (read-only)"
$vm = Gd-LabVM $VMName $VMPattern
if ("$($vm.Id)" -cne $VMId) { Gd-Die "VM '$VMName' has id $($vm.Id), but break.ps1 changed $VMId. Not touching it." }
$all = @(Get-Snapshot -VM $vm -ErrorAction SilentlyContinue)
$mine = @($all | Where-Object { $_.Name -ceq $SnapshotName })

# ---- change -------------------------------------------------------------------------
Write-Host "--- Change"
if ($mine.Count -eq 0) {
  Gd-Info "snapshot '$SnapshotName' is gone already (the trainee deleted it). No change sent."
} else {
  if ($mine.Count -gt 1) { Gd-Die "$($mine.Count) snapshots are named '$SnapshotName'; delete the right one by hand" }
  $snap = $mine[0]
  if ($SnapshotId -ne 'none' -and "$($snap.Id)" -cne $SnapshotId) {
    Gd-Die "snapshot '$SnapshotName' has id $($snap.Id), not $SnapshotId that break.ps1 made. Not touching it."
  }
  # VERIFY in first dry-run on your version: ParentSnapshotId on PowerCLI snapshot objects
  $children = @($all | Where-Object { "$($_.ParentSnapshotId)" -ceq "$($snap.Id)" })
  if ($children.Count -gt 0) {
    Gd-Die "snapshot '$SnapshotName' has $($children.Count) snapshot(s) taken after it. Handle them by hand, then run restore.sh again."
  }
  Write-Host "  >> Remove-Snapshot -Snapshot $SnapshotName (VM $($vm.Name)), without -RemoveChildren"
  # VERIFY in first dry-run on your version
  Remove-Snapshot -Snapshot $snap -Confirm:$false
}

# ---- verify (read-only) -------------------------------------------------------------
Write-Host "--- Verify (read-only)"
$vm2 = Get-VM -Id $vm.Id
$left = @(Get-Snapshot -VM $vm2 -ErrorAction SilentlyContinue | Where-Object { $_.Name -ceq $SnapshotName })
if ($left.Count -gt 0) { Gd-Die "snapshot '$SnapshotName' is still there; check the vCenter task and try again" }
Gd-Info "snapshot '$SnapshotName' is gone. Snapshots left on the VM: $(@(Get-Snapshot -VM $vm2 -ErrorAction SilentlyContinue).Count)"
Gd-Info "needs consolidation: $($vm2.ExtensionData.Runtime.ConsolidationNeeded)"
if ($vm2.ExtensionData.Runtime.ConsolidationNeeded) {
  Gd-Info "consolidate in vCenter: VM > Snapshots > Consolidate (on the VM's Actions menu)."
}
Gd-Exit 0

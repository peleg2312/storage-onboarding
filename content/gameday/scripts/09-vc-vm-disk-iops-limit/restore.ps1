# GameDay 09-vc-vm-disk-iops-limit / restore.ps1
# Environment: vCenter, VMware PowerCLI in pwsh. Never connects to an ESXi host.
# Started by restore.sh with --apply. Puts back the IOPS limit that break.ps1 saved, on
# the same VM (by id) and the same disk (by device key). Exit 3: the limit was changed
# by someone else; nothing is touched and the state stays open.
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$ExpectName,
  [Parameter(Mandatory)][string]$VMPattern,
  [Parameter(Mandatory)][string]$VMName,
  [Parameter(Mandatory)][string]$DiskName,
  [Parameter(Mandatory)][string]$VMId,
  [Parameter(Mandatory)][int]$DiskKey,
  [Parameter(Mandatory)][long]$OldLimit,
  [Parameter(Mandatory)][long]$SetLimit,
  [switch]$Apply
)
. (Join-Path $PSScriptRoot '..' 'lib-vc.ps1')
Gd-RequireApply $Apply.IsPresent

Gd-Connect $Server $ExpectName

# ---- checks (read-only) -------------------------------------------------------------
Write-Host "--- Checks (read-only)"
$vm = Gd-LabVM $VMName $VMPattern
if ("$($vm.Id)" -cne $VMId) { Gd-Die "VM '$VMName' has id $($vm.Id), but break.ps1 changed $VMId. Not touching it." }
$disks = @(Get-HardDisk -VM $vm | Where-Object { $_.ExtensionData.Key -eq $DiskKey })
if ($disks.Count -ne 1) { Gd-Die "the disk break.ps1 changed (device key $DiskKey) is not on $VMName any more; check by hand" }
$disk = $disks[0]
if ($disk.Name -cne $DiskName) { Gd-Info "note: the disk with key $DiskKey is now named '$($disk.Name)'" }
# VERIFY in first dry-run on your version
$rc = Get-VMResourceConfiguration -VM $vm
$dr = @($rc.DiskResourceConfiguration | Where-Object { $_.Key -eq $DiskKey })
if ($dr.Count -ne 1) { Gd-Die "cannot read the IOPS limit of the disk with key $DiskKey; check by hand" }
$cur = [long]$dr[0].DiskLimitIOPerSecond
Gd-Info "IOPS limit of '$($disk.Name)' now: $cur (saved before break: $OldLimit, set by break: $SetLimit)"

# ---- change -------------------------------------------------------------------------
Write-Host "--- Change"
if ($cur -eq $OldLimit) {
  Gd-Info "the limit is already back to $OldLimit (the trainee fixed it). No change sent."
  Gd-Exit 0
}
if ($cur -ne $SetLimit) {
  Gd-Info "the limit is $cur: neither the saved value nor what break set. Someone changed it. Not touching it."
  Gd-Info "Set it by hand in vCenter (VM > Edit Settings > $($disk.Name) > Limit - IOPs), then run restore.sh again to close the state."
  Gd-Exit 3
}
Write-Host "  >> Set-VMResourceConfiguration -Configuration <$($vm.Name)> -Disk '$($disk.Name)' -DiskLimitIOPerSecond $OldLimit"
# VERIFY in first dry-run on your version (-1 = unlimited)
$null = Set-VMResourceConfiguration -Configuration $rc -Disk $disk -DiskLimitIOPerSecond $OldLimit -Confirm:$false

# ---- verify (read-only) -------------------------------------------------------------
Write-Host "--- Verify (read-only)"
$rc2 = Get-VMResourceConfiguration -VM $vm
$now = [long]@($rc2.DiskResourceConfiguration | Where-Object { $_.Key -eq $DiskKey })[0].DiskLimitIOPerSecond
Gd-Info "IOPS limit of '$($disk.Name)' is now $now"
if ($now -ne $OldLimit) { Gd-Die "the limit reads $now, expected $OldLimit. Check by hand." }
Gd-Exit 0

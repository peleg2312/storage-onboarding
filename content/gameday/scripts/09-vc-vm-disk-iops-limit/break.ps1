# GameDay 09-vc-vm-disk-iops-limit / break.ps1
# Environment: vCenter, VMware PowerCLI in pwsh. Never connects to an ESXi host.
# Started by break.sh with --apply, after its lab checks. Sets an IOPS limit on ONE
# virtual disk of ONE lab VM. Saves what restore.ps1 needs in the state file first.
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$ExpectName,
  [Parameter(Mandatory)][string]$VMPattern,
  [Parameter(Mandatory)][string]$VMName,
  [Parameter(Mandatory)][string]$DiskName,
  [Parameter(Mandatory)][int]$Iops,
  [Parameter(Mandatory)][string]$StateFile,
  [switch]$Apply
)
. (Join-Path $PSScriptRoot '..' 'lib-vc.ps1')
Gd-RequireApply $Apply.IsPresent

if ($DiskName -cnotmatch '^Hard disk [0-9]{1,2}$') { Gd-Die "-DiskName must look like 'Hard disk 2'" }
if ($Iops -lt 16 -or $Iops -gt 100000) { Gd-Die "-Iops must be 16 to 100000" }
if (-not (Test-Path -LiteralPath $StateFile)) { Gd-Die "state file $StateFile is missing; run this through break.sh" }

Gd-Connect $Server $ExpectName

# ---- checks (read-only) -------------------------------------------------------------
Write-Host "--- Checks (read-only)"
$vm = Gd-LabVM $VMName $VMPattern -NeedPoweredOn
$disks = @(Get-HardDisk -VM $vm | Where-Object { $_.Name -ceq $DiskName })
if ($disks.Count -ne 1) { Gd-Die "VM '$VMName' has no single disk named '$DiskName'" }
$disk = $disks[0]
# VERIFY in first dry-run on your version: DiskType is 'Flat' for a normal VMDK ('RawPhysical' / 'RawVirtual' for an RDM)
if ("$($disk.DiskType)" -ne 'Flat') {
  Gd-Die "'$DiskName' is a $($disk.DiskType) disk. Only a normal virtual disk (Flat) is allowed."
}
# VERIFY in first dry-run on your version: DiskResourceConfiguration, Key and DiskLimitIOPerSecond (-1 = unlimited)
$rc = Get-VMResourceConfiguration -VM $vm
$dr = @($rc.DiskResourceConfiguration | Where-Object { $_.Key -eq $disk.ExtensionData.Key })
if ($dr.Count -ne 1) { Gd-Die "cannot read the IOPS limit of '$DiskName'" }
$old = [long]$dr[0].DiskLimitIOPerSecond
Gd-Info "VM $($vm.Name) ($($vm.Id)), $DiskName = $($disk.Filename), IOPS limit now: $old (-1 = unlimited)"
if ($old -ne -1) {
  Gd-Die "'$DiskName' already has an IOPS limit ($old). Pick a disk with no limit, so restore puts back exactly 'unlimited'."
}

# ---- save state, then change --------------------------------------------------------
Gd-StatePut $StateFile 'vm-id' "$($vm.Id)"
Gd-StatePut $StateFile 'disk-key' "$($disk.ExtensionData.Key)"
Gd-StatePut $StateFile 'old-limit' "$old"
Gd-StatePut $StateFile 'set-limit' "$Iops"
Gd-StatePut $StateFile 'change-started' 'yes'

Write-Host "--- Change"
Write-Host "  >> Set-VMResourceConfiguration -Configuration <$($vm.Name)> -Disk '$DiskName' -DiskLimitIOPerSecond $Iops"
# VERIFY in first dry-run on your version
$null = Set-VMResourceConfiguration -Configuration $rc -Disk $disk -DiskLimitIOPerSecond $Iops -Confirm:$false

# ---- after (read-only) --------------------------------------------------------------
Write-Host "--- After (read-only)"
$rc2 = Get-VMResourceConfiguration -VM $vm
$now = @($rc2.DiskResourceConfiguration | Where-Object { $_.Key -eq $disk.ExtensionData.Key })[0].DiskLimitIOPerSecond
Gd-Info "IOPS limit of '$DiskName' on $($vm.Name) is now $now"
if ([long]$now -ne $Iops) { Gd-Die "the limit reads $now, expected $Iops. Run restore.sh and check by hand." }
Gd-Exit 0

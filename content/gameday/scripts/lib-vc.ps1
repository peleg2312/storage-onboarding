# SAN GameDay: shared PowerCLI helpers for the vCenter scenarios (09, 10).
# Environment: vCenter, through VMware PowerCLI in pwsh. Never connects to an ESXi host.
#
# The scenario .ps1 files dot-source this file. break.sh / restore.sh start them through
# lib.sh (gd_pwsh) only with --apply, after the bash checks passed (lab-targets.conf,
# prod-deny.conf, VM name pattern, interactive terminal, typed target name).
# Do not run the .ps1 files by hand.
#
# Identity check (Gd-Connect): after Connect-VIServer, $global:DefaultVIServer.Name must
# equal the IDENTITY of the target line in lab-targets.conf, and the server must be a
# vCenter. Otherwise the script disconnects and stops before any read of a VM.
# No password is stored: Get-Credential asks for the lab account every run.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Gd-Info([string]$Message) { Write-Host "GAMEDAY: $Message" }

function Gd-Disconnect {
  $v = Get-Variable -Name DefaultVIServer -Scope Global -ErrorAction SilentlyContinue
  if ($v -and $v.Value) {
    Disconnect-VIServer -Server $v.Value -Force -Confirm:$false -ErrorAction SilentlyContinue | Out-Null
  }
}

function Gd-Exit([int]$Code) {
  Gd-Disconnect
  exit $Code
}

function Gd-Die([string]$Message) {
  Write-Host "GAMEDAY STOP: $Message"
  Gd-Exit 1
}

function Gd-RequireApply([bool]$Apply) {
  if (-not $Apply) {
    Write-Host "Run this through break.sh / restore.sh. They add -Apply only after the lab checks."
    exit 1
  }
}

function Gd-Connect([string]$Server, [string]$ExpectName) {
  if (-not (Get-Module -ListAvailable -Name VMware.VimAutomation.Core)) {
    Gd-Die "VMware PowerCLI (module VMware.VimAutomation.Core) is not installed for pwsh on this machine"
  }
  Import-Module VMware.VimAutomation.Core -ErrorAction Stop | Out-Null
  # Certificate handling follows your own PowerCLI configuration (Get-PowerCLIConfiguration).
  # This script does not change it.
  $cred = Get-Credential -Message "Lab vCenter account for $Server (used for this run only, not stored)"
  if (-not $cred) { Gd-Die "no credentials given" }
  try {
    $null = Connect-VIServer -Server $Server -Credential $cred -ErrorAction Stop
  } catch {
    Gd-Die "cannot connect to $Server : $($_.Exception.Message)"
  }
  $name = "$($global:DefaultVIServer.Name)"
  if ($name -cne $ExpectName) {
    Gd-Die "identity check failed: `$global:DefaultVIServer.Name is '$name', lab-targets.conf says '$ExpectName'"
  }
  # VERIFY in first dry-run on your version: ProductLine is 'vpx' for vCenter, 'embeddedEsx' for an ESXi host
  $line = "$($global:DefaultVIServer.ProductLine)"
  if ($line -cne 'vpx') {
    Gd-Die "$Server is not a vCenter (ProductLine '$line'). GameDay talks to vCenter only, never to an ESXi host."
  }
  Gd-Info "identity check passed: vCenter '$name'"
}

# Gd-LabVM NAME PATTERN [-NeedPoweredOn] : exactly one VM with that exact name, matching the
# lab pattern, not a template; with -NeedPoweredOn it must be running.
function Gd-LabVM([string]$Name, [string]$Pattern, [switch]$NeedPoweredOn) {
  if (-not $Pattern) { Gd-Die "no lab VM pattern given" }
  if ($Name -cnotmatch $Pattern) { Gd-Die "VM '$Name' does not match the lab VM pattern '$Pattern'" }
  $found = @(Get-VM -Name $Name -ErrorAction SilentlyContinue | Where-Object { $_.Name -ceq $Name })
  if ($found.Count -eq 0) { Gd-Die "no VM named '$Name' in this vCenter" }
  if ($found.Count -gt 1) { Gd-Die "$($found.Count) VMs are named '$Name'; give the lab VM a unique name" }
  $vm = $found[0]
  if ($vm.ExtensionData.Config.Template) { Gd-Die "'$Name' is a template; refused" }
  if ($NeedPoweredOn -and "$($vm.PowerState)" -ne 'PoweredOn') {
    Gd-Die "VM '$Name' is $($vm.PowerState). Power it on first, so the trainee can see the effect."
  }
  return $vm
}

# Gd-StatePut FILE KEY VALUE : append one key=value line to the state file break.sh created
function Gd-StatePut([string]$File, [string]$Key, [string]$Value) {
  if ($Value -match "[`r`n]") { Gd-Die "state value for $Key has a line break" }
  Add-Content -LiteralPath $File -Value "$Key=$Value"
}

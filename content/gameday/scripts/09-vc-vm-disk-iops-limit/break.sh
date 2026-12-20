#!/usr/bin/env bash
# GameDay 09-vc-vm-disk-iops-limit / break.sh
# Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
# Sets an IOPS limit on ONE virtual disk of ONE lab VM. The PowerCLI work is in break.ps1.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'U'
Scenario 09-vc-vm-disk-iops-limit (break)
  Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
  Sets "Limit - IOPs" on one virtual disk of one lab VM. Touches that one disk only.
  The VM name must match the lab VM pattern of the target line in lab-targets.conf.
  Refused: templates, powered-off VMs, VMs whose name is not unique, RDM disks, and
  disks that already have an IOPS limit (restore puts back exactly "unlimited").
  Needs pwsh with VMware PowerCLI on this machine. pwsh asks for the lab vCenter
  account each run; nothing is stored.

Required options:
  --vm NAME           the lab VM (plain name: letters, digits, _ . -)
  --disk "Hard disk N"  the virtual disk, as vCenter names it (quote it: it has spaces)
  --iops N            the IOPS limit, 16 to 100000 (for example 100)

Example:
  09-vc-vm-disk-iops-limit/break.sh --target lab-vc --vm gd-lab-app01 --disk "Hard disk 2" --iops 100
U
  gd_usage_common
}

# ---- options ------------------------------------------------------------------------
SCN="09-vc-vm-disk-iops-limit"
gd_parse "$@"
gd_need vm disk iops
VM="${OPT[vm]}" DISK="${OPT[disk]}" IOPS="${OPT[iops]}"
gd_match "$DISK" '^Hard disk [0-9]{1,2}$' "--disk (for example \"Hard disk 2\")"
gd_match "$IOPS" '^[0-9]{1,6}$' "--iops"
IOPS=$((10#$IOPS))
# VERIFY in first dry-run on your version: the smallest IOPS limit vCenter accepts
[ "$IOPS" -ge 16 ] && [ "$IOPS" -le 100000 ] || gd_die "--iops must be 16 to 100000"

gd_target vc
gd_vc_vm "$VM"
gd_begin "$SCN" "Set an IOPS limit of $IOPS on '$DISK' of VM $VM" "one virtual disk, '$DISK' of VM $VM"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- plan ---------------------------------------------------------------------------
echo "--- Plan (one PowerCLI session, in break.ps1)"
echo "  connect     : Connect-VIServer $T_ADDR (asks for the lab account), then check"
echo "                \$global:DefaultVIServer.Name = '$T_ID' and that it is a vCenter"
echo "  read        : Get-VM -Name $VM (exactly one, matches '$T_PAT', not a template, powered on)"
echo "  read        : Get-HardDisk -VM $VM -> '$DISK' (a normal VMDK, not an RDM)"
echo "  read        : Get-VMResourceConfiguration -VM $VM -> current IOPS limit (must be -1, unlimited)"
echo "  save        : vm-id, disk-key, old-limit, set-limit -> $(gd_statefile)"
echo "  change      : Set-VMResourceConfiguration -Disk '$DISK' -DiskLimitIOPerSecond $IOPS"
echo "  read        : the limit again, must be $IOPS"

# ---- save state, run ----------------------------------------------------------------
gd_state_new
gd_state_put vm "$VM"
gd_state_put disk "$DISK"
gd_state_put iops "$IOPS"

echo "--- Run"
if ! gd_pwsh "$HERE/break.ps1" -VMName "$VM" -DiskName "$DISK" -Iops "$IOPS" -StateFile "$(gd_statefile)"; then
  if [ "$APPLY" -eq 1 ] && ! grep -q '^change-started=yes' "$(gd_statefile)"; then
    rm -f "$(gd_statefile)"
    gd_die "break.ps1 stopped before any change. Nothing changed; no state kept."
  fi
  gd_die "break.ps1 stopped after it started the change. Saved state is kept: run restore.sh with the same options."
fi

UNDO="$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vm $VM --disk \"$DISK\""
echo
if [ "$APPLY" -eq 1 ]; then
  echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $UNDO"
else
  echo "DRY RUN only: nothing changed, no fault is active. With --apply this ends with:"
  echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $UNDO"
fi

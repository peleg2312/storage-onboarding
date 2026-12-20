#!/usr/bin/env bash
# GameDay 10-vc-vm-leftover-snapshot / break.sh
# Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
# Takes ONE snapshot of ONE lab VM and leaves it, like a backup job that forgot to clean
# up. The PowerCLI work is in break.ps1.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'U'
Scenario 10-vc-vm-leftover-snapshot (break)
  Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
  Takes one snapshot (no memory, no quiesce) of one lab VM and leaves it in place.
  The snapshot name must start with gd-. The VM name must match the lab VM pattern of
  the target line in lab-targets.conf.
  Refused: templates, powered-off VMs, VMs whose name is not unique, VMs that already
  have a snapshot or need consolidation, and VMs on a datastore under 15% free.
  Needs pwsh with VMware PowerCLI on this machine. pwsh asks for the lab vCenter
  account each run; nothing is stored.
  Do not leave it for days: the snapshot file grows with every write of the VM.

Required options:
  --vm NAME           the lab VM (plain name: letters, digits, _ . -)
  --snapshot gd-NAME  the snapshot name, must start with gd-

Example:
  10-vc-vm-leftover-snapshot/break.sh --target lab-vc --vm gd-lab-db01 --snapshot gd-backup-0412
U
  gd_usage_common
}

# ---- options ------------------------------------------------------------------------
SCN="10-vc-vm-leftover-snapshot"
gd_parse "$@"
gd_need vm snapshot
VM="${OPT[vm]}" SNAP="${OPT[snapshot]}"
gd_match "$SNAP" '^gd-[A-Za-z0-9_.-]{1,60}$' "--snapshot (must start with gd-)"

gd_target vc
gd_vc_vm "$VM"
gd_begin "$SCN" "Take snapshot $SNAP of VM $VM and leave it" "one VM snapshot, $SNAP on VM $VM"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- plan ---------------------------------------------------------------------------
echo "--- Plan (one PowerCLI session, in break.ps1)"
echo "  connect     : Connect-VIServer $T_ADDR (asks for the lab account), then check"
echo "                \$global:DefaultVIServer.Name = '$T_ID' and that it is a vCenter"
echo "  read        : Get-VM -Name $VM (exactly one, matches '$T_PAT', not a template, powered on)"
echo "  read        : Get-Snapshot -VM $VM (must be none), consolidation not needed"
echo "  read        : Get-Datastore -RelatedObject $VM (each 15% free or more)"
echo "  save        : vm-id, then snapshot-id -> $(gd_statefile)"
echo "  change      : New-Snapshot -VM $VM -Name $SNAP -Memory:\$false -Quiesce:\$false"
echo "  read        : Get-Snapshot -VM $VM (the new one shows)"

# ---- save state, run ----------------------------------------------------------------
gd_state_new
gd_state_put vm "$VM"
gd_state_put snapshot "$SNAP"

echo "--- Run"
if ! gd_pwsh "$HERE/break.ps1" -VMName "$VM" -SnapshotName "$SNAP" -StateFile "$(gd_statefile)"; then
  if [ "$APPLY" -eq 1 ] && ! grep -q '^change-started=yes' "$(gd_statefile)"; then
    rm -f "$(gd_statefile)"
    gd_die "break.ps1 stopped before any change. Nothing changed; no state kept."
  fi
  gd_die "break.ps1 stopped after it started the change. Saved state is kept: run restore.sh with the same options."
fi

UNDO="$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vm $VM --snapshot $SNAP"
echo
if [ "$APPLY" -eq 1 ]; then
  echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $UNDO"
else
  echo "DRY RUN only: nothing changed, no fault is active. With --apply this ends with:"
  echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $UNDO"
fi

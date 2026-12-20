#!/usr/bin/env bash
# GameDay 10-vc-vm-leftover-snapshot / restore.sh
# Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
# Deletes exactly the snapshot break.sh made (same VM id, name and snapshot id).
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'U'
Scenario 10-vc-vm-leftover-snapshot (restore)
  Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
  Deletes the one snapshot break.sh made, checked by VM id, name and snapshot id. The
  VM keeps its current data (vCenter merges the snapshot into the disk). If the trainee
  already deleted it, nothing is sent. If newer snapshots hang under it, it stops.

Required options (the same values as break.sh):
  --vm NAME  --snapshot gd-NAME
U
  gd_usage_common
}

st_get() {
  if [ "$APPLY" -eq 1 ] || [ -f "$(gd_statefile)" ]; then gd_state_get "$1"; else echo "<saved-$1>"; fi
}
is_ph() { case "$1" in "<"*">") return 0 ;; esac; return 1; }
st_check() {
  local s; s="$(st_get "$1")"
  is_ph "$s" || [ "$s" = "$2" ] || gd_die "--$1 is '$2' but break.sh saved '$s' for $TARGET"
}

# ---- options ------------------------------------------------------------------------
SCN="10-vc-vm-leftover-snapshot"
gd_parse "$@"
gd_need vm snapshot
VM="${OPT[vm]}" SNAP="${OPT[snapshot]}"
gd_match "$SNAP" '^gd-[A-Za-z0-9_.-]{1,60}$' "--snapshot (must start with gd-)"

gd_target vc
gd_vc_vm "$VM"
gd_begin "$SCN" "Delete snapshot $SNAP of VM $VM (the one break.sh made)" "one VM snapshot, $SNAP on VM $VM"

st_check vm "$VM"
st_check snapshot "$SNAP"
VMID="$(st_get vm-id)" SNAPID="$(st_get snapshot-id)"
if [ "$APPLY" -eq 1 ]; then
  [ -n "$VMID" ] || gd_die "the state file has no vm-id: break.ps1 stopped before the change. Check the VM by hand, then move $(gd_statefile) to $GD_STATE/done/."
  [ -n "$SNAPID" ] || { gd_info "no snapshot id was saved; the snapshot is matched by name only"; SNAPID="none"; }
  gd_match "$SNAPID" '^[A-Za-z0-9_./:-]{1,120}$' "saved snapshot-id"
fi

# ---- plan ---------------------------------------------------------------------------
echo "--- Plan (one PowerCLI session, in restore.ps1)"
echo "  connect     : Connect-VIServer $T_ADDR, identity check '$T_ID', must be a vCenter"
echo "  read        : the VM by name, its id must be $VMID; snapshot $SNAP, its id must be $SNAPID"
echo "  change      : Remove-Snapshot $SNAP (only that one, no -RemoveChildren)"
echo "  read        : the snapshot is gone; is consolidation needed?"

echo "--- Run"
gd_pwsh "$HERE/restore.ps1" -VMName "$VM" -SnapshotName "$SNAP" -VMId "$VMID" -SnapshotId "$SNAPID" \
  || gd_die "restore.ps1 did not finish. State kept: check the VM's snapshots by hand and run restore.sh again."

echo "Mentor should see: in vCenter, VM $VM > Snapshots shows no $SNAP, and the VM's Summary"
echo "  has no 'consolidation is needed' warning. The datastore's used space drops back."
gd_state_done
echo
if [ "$APPLY" -eq 1 ]; then echo "Restored. Check the output above."
else echo "DRY RUN only: nothing changed. With --apply this ends with: Restored. Check the output above."; fi

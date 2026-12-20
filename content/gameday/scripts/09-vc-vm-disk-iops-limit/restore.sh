#!/usr/bin/env bash
# GameDay 09-vc-vm-disk-iops-limit / restore.sh
# Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
# Puts back the IOPS limit break.sh saved (unlimited), on the same VM and disk.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'U'
Scenario 09-vc-vm-disk-iops-limit (restore)
  Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
  Sets the disk's IOPS limit back to the value break.sh saved (-1, unlimited), on the
  same VM (by id) and the same disk (by device key). If the trainee already fixed it,
  nothing is sent. If someone set another value, nothing is touched and the state
  stays open.

Required options (the same values as break.sh):
  --vm NAME  --disk "Hard disk N"
  (--iops is not needed; it is accepted and ignored)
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
SCN="09-vc-vm-disk-iops-limit"
gd_parse "$@"
gd_need vm disk
VM="${OPT[vm]}" DISK="${OPT[disk]}"
gd_match "$DISK" '^Hard disk [0-9]{1,2}$' "--disk (for example \"Hard disk 2\")"

gd_target vc
gd_vc_vm "$VM"
gd_begin "$SCN" "Put the saved IOPS limit back on '$DISK' of VM $VM" "one virtual disk, '$DISK' of VM $VM"

st_check vm "$VM"
st_check disk "$DISK"
VMID="$(st_get vm-id)" KEY="$(st_get disk-key)" OLD="$(st_get old-limit)" SET="$(st_get set-limit)"
if [ "$APPLY" -eq 1 ]; then
  [ -n "$VMID" ] && [ -n "$KEY" ] && [ -n "$OLD" ] && [ -n "$SET" ] \
    || gd_die "the state file has no vm-id/disk-key/old-limit/set-limit: break.ps1 stopped before the change. Check the disk by hand, then move $(gd_statefile) to $GD_STATE/done/."
  gd_match "$KEY" '^[0-9]{1,6}$' "saved disk-key"
  gd_match "$OLD" '^-?[0-9]{1,9}$' "saved old-limit"
  gd_match "$SET" '^[0-9]{1,9}$' "saved set-limit"
fi

# ---- plan ---------------------------------------------------------------------------
echo "--- Plan (one PowerCLI session, in restore.ps1)"
echo "  connect     : Connect-VIServer $T_ADDR, identity check '$T_ID', must be a vCenter"
echo "  read        : the VM by name, its id must be $VMID; the disk with device key $KEY"
echo "  change      : only if the limit is still $SET -> Set-VMResourceConfiguration -DiskLimitIOPerSecond $OLD"
echo "  read        : the limit again, must be $OLD"

echo "--- Run"
rc=0
gd_pwsh "$HERE/restore.ps1" -VMName "$VM" -DiskName "$DISK" -VMId "$VMID" -DiskKey "$KEY" -OldLimit "$OLD" -SetLimit "$SET" || rc=$?
if [ "$rc" -eq 3 ]; then
  gd_die "the limit was changed by someone else. State kept: fix by hand, then run restore.sh again."
elif [ "$rc" -ne 0 ]; then
  gd_die "restore.ps1 failed (exit $rc). State kept: check the disk by hand and run restore.sh again."
fi

echo "Mentor should see: in vCenter, VM $VM > Edit Settings > $DISK > Limit - IOPs = Unlimited,"
echo "  and the disk's IOPS in VM > Monitor > Performance no longer flat at the limit."
gd_state_done
echo
if [ "$APPLY" -eq 1 ]; then echo "Restored. Check the output above."
else echo "DRY RUN only: nothing changed. With --apply this ends with: Restored. Check the output above."; fi

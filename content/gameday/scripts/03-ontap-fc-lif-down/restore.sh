#!/usr/bin/env bash
# GameDay 03-ontap-fc-lif-down / restore.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Sets the FC LIF back to status-admin up.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 03-ontap-fc-lif-down (restore)
  Environment: NetApp ONTAP (cluster shell over ssh)
  Sets the LIF back to status-admin up.

Required options (the same values as break.sh):
  --vserver SVM  --lif LIF
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
st_get() {
  if [ "$APPLY" -eq 1 ] || [ -f "$(gd_statefile)" ]; then gd_state_get "$1"; else echo "<saved-$1>"; fi
}
is_ph() { case "$1" in "<"*">") return 0 ;; esac; return 1; }
st_check() {
  local s; s="$(st_get "$1")"
  is_ph "$s" || [ "$s" = "$2" ] || gd_die "--$1 is '$2' but break.sh saved '$s' for $TARGET"
}
end_restore() {
  echo
  if [ "$APPLY" -eq 1 ]; then echo "Restored. Check the output above."
  else echo "DRY RUN only: nothing changed. With --apply this ends with: Restored. Check the output above."; fi
}

# ---- options ------------------------------------------------------------------------
gd_parse "$@"
gd_need vserver lif
SVM="${OPT[vserver]}" LIF="${OPT[lif]}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$LIF" '^[A-Za-z0-9_.-]{1,64}$' "--lif"

gd_target ontap
gd_begin "03-ontap-fc-lif-down" "Set FC LIF $LIF of SVM $SVM back to status-admin up" "one FC LIF, $LIF in SVM $SVM"

st_check vserver "$SVM"
st_check lif "$LIF"
PROTO="$(st_get data-protocol)"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
# VERIFY in first dry-run on your version
gd_change_try "network interface modify -vserver $SVM -lif $LIF -status-admin up"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "network interface show -vserver $SVM -lif $LIF -fields data-protocol,status-admin,status-oper" || echo "  (read failed; check by hand)"
if is_ph "$PROTO" || [ "$PROTO" = "fcp" ]; then
  # VERIFY in first dry-run on your version
  gd_read "vserver fcp initiator show -vserver $SVM -lif $LIF" || echo "  (read failed; check by hand)"
fi
echo "Mentor should see: status-admin up and status-oper up for $LIF."
if is_ph "$PROTO" || [ "$PROTO" = "fcp" ]; then
  echo "  For fcp: the same initiators as in state/*initiators-before.txt (hosts may need a few seconds to log in)."
else
  echo "  For fc-nvme: the hosts reconnect; check with 'vserver nvme subsystem host show' and in vCenter (Host > Configure > Storage Adapters)."
fi

gd_state_done
end_restore

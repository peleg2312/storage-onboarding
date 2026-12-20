#!/usr/bin/env bash
# GameDay 08-ocp-pvc-access-mode / restore.sh
# Environment: OpenShift (oc)
# Deletes the PVCs this scenario labeled in the GameDay lab namespace. Nothing else.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 08-ocp-pvc-access-mode (restore)
  Environment: OpenShift (oc)
  Deletes, in the lab namespace only, the PVCs labeled
  gameday=true,gameday-scenario=08-ocp-pvc-access-mode. A PVC the trainee created
  without these labels stays. Log in with 'oc login' first.

Required options (the same values as break.sh):
  --namespace NS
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
SCN="08-ocp-pvc-access-mode"
SEL="gameday=true,gameday-scenario=$SCN"
gd_parse "$@"
gd_need namespace
NS="${OPT[namespace]}"

gd_target ocp
gd_begin "$SCN" "Delete the PVCs labeled $SEL in namespace $NS" "PVCs labeled $SEL in $NS"
gd_ocp_namespace "$NS"
st_check namespace "$NS"
PVC="$(st_get pvc)"

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
gd_read "oc -n $NS get pvc -l $SEL -o wide" || echo "  (read failed; check by hand)"
echo "  (these are the only objects the next command deletes; the PVC break.sh made was '$PVC')"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
gd_change_try "oc -n $NS delete pvc -l $SEL --ignore-not-found"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "oc -n $NS get pvc -l $SEL" || echo "  (read failed; check by hand)"
gd_read "oc -n $NS get pvc" || echo "  (read failed; check by hand)"
echo "Mentor should see: 'No resources found' for the labeled PVCs. Any PVC the trainee made"
echo "  without the labels is still listed: delete it by hand when the drill is over."

gd_state_done
end_restore

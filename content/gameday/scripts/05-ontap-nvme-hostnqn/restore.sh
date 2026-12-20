#!/usr/bin/env bash
# GameDay 05-ontap-nvme-hostnqn / restore.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Adds the host NQN back to the NVMe subsystem and removes the decoy, if break.sh added one.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 05-ontap-nvme-hostnqn (restore)
  Environment: NetApp ONTAP (cluster shell over ssh)
  Adds the correct host NQN back when it is missing, and removes "<NQN>-gd-wrong" only
  when break.sh added it and it is still there. Nothing else in the subsystem changes.

Required options (the same values as break.sh):
  --vserver SVM  --subsystem SUB  --host-nqn NQN   (the correct NQN)
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
rd_cap() {
  local _o
  if [ "$APPLY" -eq 1 ]; then
    _o="$(gd_read "$3")" || gd_die "read-only command failed: $3"
    _o="$(printf '%s\n' "$_o" | tr -d '\r')"
  else
    gd_read "$3"; _o="$2"
  fi
  printf -v "$1" '%s' "$_o"
}
guard_note() { [ "$APPLY" -eq 1 ] || echo "  [dry-run] guard : $*"; }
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
has_nqn() { awk -v q="$2" '{for (i = 1; i <= NF; i++) if ($i == q) f = 1} END {exit !f}' <<<"$1"; }

# ---- options ------------------------------------------------------------------------
gd_parse "$@"
gd_need vserver subsystem host-nqn
SVM="${OPT[vserver]}" SUB="${OPT[subsystem]}" NQN="${OPT[host-nqn]}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$SUB" '^[A-Za-z0-9_.-]{1,96}$' "--subsystem"
gd_match "$NQN" '^nqn\.[0-9]{4}-[0-9]{2}\.[A-Za-z0-9.-]+(:[A-Za-z0-9._:-]+)?$' "--host-nqn"
WRONG="${NQN}-gd-wrong"

gd_target ontap
gd_begin "05-ontap-nvme-hostnqn" "Put host NQN back in subsystem $SUB (SVM $SVM)" "one host entry of subsystem $SUB in SVM $SVM"

st_check vserver "$SVM"
st_check subsystem "$SUB"
st_check host-nqn "$NQN"
st_check decoy-nqn "$WRONG"
DECOY="$(st_get decoy)"

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version
rd_cap HOSTS "<subsystem-hosts>" "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB -fields host-nqn"
guard_note "add $NQN only if it is missing; remove $WRONG only if break.sh added it and it is there"
HAS_WRONG=1 HAS_RIGHT=0
if [ "$APPLY" -eq 1 ]; then
  if ! has_nqn "$HOSTS" "$WRONG"; then HAS_WRONG=0; fi
  if has_nqn "$HOSTS" "$NQN"; then HAS_RIGHT=1; fi
fi
[ "$DECOY" != "no" ] || HAS_WRONG=0

# ---- change -------------------------------------------------------------------------
echo "--- Change"
if [ "$HAS_RIGHT" -eq 0 ]; then
  # VERIFY in first dry-run on your version
  gd_change_try "vserver nvme subsystem host add -vserver $SVM -subsystem $SUB -host-nqn $NQN"
else
  gd_info "correct NQN is already in the subsystem (the trainee added it)"
fi
if [ "$HAS_WRONG" -eq 1 ]; then
  [ "$APPLY" -eq 1 ] || echo "  (dry run: sent only when break.sh added the decoy and it is still there)"
  # VERIFY in first dry-run on your version
  gd_change_try "vserver nvme subsystem host remove -vserver $SVM -subsystem $SUB -host-nqn $WRONG"
elif [ "$DECOY" = "yes" ]; then
  gd_info "decoy NQN is not in the subsystem any more (the trainee removed it)"
fi

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB" || echo "  (read failed; check by hand)"
echo "Mentor should see: $NQN listed for subsystem $SUB and no '-gd-wrong' entry"
echo "  (compare with state/*hosts-before.txt). In vCenter, Rescan Storage on the host, then"
echo "  Host > Configure > Storage Adapters (the NVMe adapter) shows its namespaces again."

gd_state_done
end_restore

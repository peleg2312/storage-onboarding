#!/usr/bin/env bash
# GameDay 05-ontap-nvme-hostnqn / break.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Removes ONE host NQN from ONE NVMe subsystem of a LAB ONTAP cluster, so that host
# loses its namespaces. Optionally adds a clearly fake decoy NQN (<NQN>-gd-wrong).
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 05-ontap-nvme-hostnqn (break)
  Environment: NetApp ONTAP (cluster shell over ssh)
  Removes one host NQN from one NVMe subsystem. Touches that one subsystem entry only.
  With --decoy yes it also adds "<the same NQN>-gd-wrong", so the subsystem shows an
  NQN that only looks right. The suffix is fake on purpose: it can never be the real
  NQN of a neighbour host.

Required options:
  --vserver SVM         the SVM that owns the subsystem
  --subsystem SUB       NVMe subsystem name
  --host-nqn NQN        the host NQN now in the subsystem (nqn.YYYY-MM.domain:...)
Optional:
  --decoy yes|no        add the fake decoy NQN (default: no)

Example:
  05-ontap-nvme-hostnqn/break.sh --target lab-ontap --vserver lab_svm1 --subsystem lab_sub1 \
      --host-nqn nqn.2014-08.org.nvmexpress:uuid:00000000-0000-0000-0000-000000000001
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
end_break() {
  echo
  if [ "$APPLY" -eq 1 ]; then
    echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $1"
  else
    echo "DRY RUN only: nothing changed, no fault is active. With --apply this ends with:"
    echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $1"
  fi
}
# has_nqn TEXT NQN: true when a field of TEXT is exactly NQN
has_nqn() { awk -v q="$2" '{for (i = 1; i <= NF; i++) if ($i == q) f = 1} END {exit !f}' <<<"$1"; }
GD_CHANGING=0
trap 'rc=$?; if [ "$rc" -ne 0 ] && [ "$GD_CHANGING" -eq 1 ]; then echo "GAMEDAY: break.sh stopped part-way (exit $rc). Saved state is kept: run restore.sh with the same options to undo." >&2; fi' EXIT

# ---- options ------------------------------------------------------------------------
gd_parse "$@"
gd_need vserver subsystem host-nqn
SVM="${OPT[vserver]}" SUB="${OPT[subsystem]}" NQN="${OPT[host-nqn]}" DECOY="${OPT[decoy]:-no}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$SUB" '^[A-Za-z0-9_.-]{1,96}$' "--subsystem"
gd_match "$NQN" '^nqn\.[0-9]{4}-[0-9]{2}\.[A-Za-z0-9.-]+(:[A-Za-z0-9._:-]+)?$' "--host-nqn"
case "$NQN" in *-gd-wrong) gd_die "--host-nqn is a GameDay decoy, not a real host NQN" ;; esac
case "$DECOY" in yes|no) ;; *) gd_die "--decoy must be yes or no" ;; esac
WRONG="${NQN}-gd-wrong"
[ "${#WRONG}" -le 223 ] || gd_die "--host-nqn is too long to add the decoy suffix (max 223 characters in all)"

gd_target ontap
gd_begin "05-ontap-nvme-hostnqn" "Remove host NQN from subsystem $SUB (SVM $SVM)$( [ "$DECOY" = yes ] && echo ", add decoy $WRONG")" "one host entry of subsystem $SUB in SVM $SVM"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version: field name host-nqn
rd_cap HOSTS "<subsystem-hosts>" "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB -fields host-nqn"
guard_note "refuse unless $NQN is a host of subsystem $SUB"
guard_note "with --decoy yes: refuse if $WRONG is already there"
if [ "$APPLY" -eq 1 ]; then
  has_nqn "$HOSTS" "$NQN" || { printf '%s\n' "$HOSTS"; gd_die "$NQN is not a host of subsystem $SUB in SVM $SVM"; }
  if [ "$DECOY" = yes ] && has_nqn "$HOSTS" "$WRONG"; then gd_die "the decoy $WRONG is already in subsystem $SUB; clean it up first"; fi
  gd_info "host NQN found in subsystem $SUB"
fi

gd_snapshot hosts-before "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB"

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put vserver "$SVM"
gd_state_put subsystem "$SUB"
gd_state_put host-nqn "$NQN"
gd_state_put decoy "$DECOY"
gd_state_put decoy-nqn "$WRONG"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version
gd_change "vserver nvme subsystem host remove -vserver $SVM -subsystem $SUB -host-nqn $NQN"
if [ "$DECOY" = yes ]; then
  # VERIFY in first dry-run on your version
  gd_change "vserver nvme subsystem host add -vserver $SVM -subsystem $SUB -host-nqn $WRONG"
fi
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB"

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vserver $SVM --subsystem $SUB --host-nqn $NQN"

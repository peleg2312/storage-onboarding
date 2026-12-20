#!/usr/bin/env bash
# GameDay 04-ontap-qos-throttle / break.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Creates QoS policy group gd_throttle with a low IOPS ceiling and puts ONE volume in it.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 04-ontap-qos-throttle (break)
  Environment: NetApp ONTAP (cluster shell over ssh)
  Creates the QoS policy group gd_throttle (max-throughput N iops) on a LAB ONTAP
  cluster and assigns it to one volume. Touches that one volume only.
  Refused if gd_throttle already exists, if the volume already has a QoS policy
  (fixed or adaptive), or if any LUN in the volume has its own QoS policy
  (ONTAP allows a policy on the volume or on its LUNs, not both).

Required options:
  --vserver SVM            the SVM that owns the volume
  --volume VOL             the volume name (not a path)
  --iops N                 IOPS ceiling, 10 or more (for example 100)

Example:
  04-ontap-qos-throttle/break.sh --target lab-ontap --vserver lab_svm1 --volume lab_vol1 --iops 100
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
GD_CHANGING=0
trap 'rc=$?; if [ "$rc" -ne 0 ] && [ "$GD_CHANGING" -eq 1 ]; then echo "GAMEDAY: break.sh stopped part-way (exit $rc). Saved state is kept: run restore.sh with the same options to undo." >&2; fi' EXIT

# ---- options ------------------------------------------------------------------------
QPG="gd_throttle"
gd_parse "$@"
gd_need vserver volume iops
SVM="${OPT[vserver]}" VOL="${OPT[volume]}" IOPS="${OPT[iops]}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$VOL" '^[A-Za-z0-9_]{1,203}$' "--volume"
gd_match "$IOPS" '^[0-9]{1,9}$' "--iops"
IOPS=$((10#$IOPS))
[ "$IOPS" -ge 10 ] || gd_die "--iops must be 10 or more"
case "$VOL" in vol0|*_root|root*) gd_die "volume '$VOL' looks like a root volume; refused" ;; esac

gd_target ontap
gd_begin "04-ontap-qos-throttle" "Throttle volume $VOL (SVM $SVM) to $IOPS IOPS with policy group $QPG" "one volume, $VOL in SVM $SVM"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version: field names qos-policy-group, qos-adaptive-policy-group
rd_cap VOLOUT "<volume-qos-fields>" "volume show -vserver $SVM -volume $VOL -fields qos-policy-group,qos-adaptive-policy-group"
# VERIFY in first dry-run on your version (a volume with no LUNs answers "no entries"; that is fine)
LUNCMD="lun show -vserver $SVM -volume $VOL -fields qos-policy-group,qos-adaptive-policy-group"
if [ "$APPLY" -eq 1 ]; then
  LUNOUT="$(gd_read "$LUNCMD" | tr -d '\r' || true)"
else
  gd_read "$LUNCMD"; LUNOUT="<luns-in-volume>"
fi
# VERIFY in first dry-run on your version
rd_cap QOUT "<policy-group-list>" "qos policy-group show -policy-group $QPG"
guard_note "refuse unless volume $VOL exists in SVM $SVM and has no QoS policy (fixed or adaptive)"
guard_note "refuse if any LUN in $VOL has its own QoS policy"
guard_note "refuse if policy group $QPG already exists"

if [ "$APPLY" -eq 1 ]; then
  VROW="$(awk -v s="$SVM" -v v="$VOL" '$1==s && $2==v {print $3, $4; exit}' <<<"$VOLOUT")"
  [ -n "$VROW" ] || { printf '%s\n' "$VOLOUT"; gd_die "volume $VOL not found in SVM $SVM"; }
  read -r VQ VA <<<"$VROW"
  [ "${VQ:--}" = "-" ] && [ "${VA:--}" = "-" ] || gd_die "volume $VOL already has a QoS policy ('$VQ' / '$VA'); pick a volume without one"
  # LUN rows: vserver path qos-policy-group qos-adaptive-policy-group
  if awk -v s="$SVM" '$1==s && $2 ~ /^\/vol\// && (($3 != "-" && $3 != "") || ($4 != "-" && $4 != "")) {f=1} END {exit !f}' <<<"$LUNOUT"; then
    printf '%s\n' "$LUNOUT"
    gd_die "a LUN in $VOL has its own QoS policy; pick another volume"
  fi
  awk -v q="$QPG" '$1==q {f=1} END {exit !f}' <<<"$QOUT" && gd_die "policy group $QPG already exists. Run restore.sh, or delete it by hand after checking it is unused."
  gd_info "volume $VOL has no QoS policy, no LUN in it has one"
fi

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put vserver "$SVM"
gd_state_put volume "$VOL"
gd_state_put qos-policy-group "none"
gd_state_put iops "$IOPS"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version
gd_change "qos policy-group create -policy-group $QPG -vserver $SVM -max-throughput ${IOPS}iops"
# VERIFY in first dry-run on your version
gd_change "volume modify -vserver $SVM -volume $VOL -qos-policy-group $QPG"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "volume show -vserver $SVM -volume $VOL -fields qos-policy-group"
gd_read "qos policy-group show -policy-group $QPG"

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vserver $SVM --volume $VOL"

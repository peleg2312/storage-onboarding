#!/usr/bin/env bash
# GameDay 04-ontap-qos-throttle / restore.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Takes gd_throttle off the volume (back to no policy) and deletes gd_throttle.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 04-ontap-qos-throttle (restore)
  Environment: NetApp ONTAP (cluster shell over ssh)
  If the volume still uses gd_throttle, sets its qos-policy-group back to none (what
  break.sh saved). Then deletes the policy group gd_throttle when nothing uses it.
  If the volume now has another policy, nothing is changed on it: check by hand.

Required options (the same values as break.sh):
  --vserver SVM  --volume VOL
  (--iops is not needed; it is accepted and ignored)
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

# ---- options ------------------------------------------------------------------------
QPG="gd_throttle"
gd_parse "$@"
gd_need vserver volume
SVM="${OPT[vserver]}" VOL="${OPT[volume]}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$VOL" '^[A-Za-z0-9_]{1,203}$' "--volume"

gd_target ontap
gd_begin "04-ontap-qos-throttle" "Take $QPG off volume $VOL (SVM $SVM) and delete $QPG" "one volume, $VOL in SVM $SVM"

st_check vserver "$SVM"
st_check volume "$VOL"
SAVED="$(st_get qos-policy-group)"
if ! is_ph "$SAVED"; then
  [ -n "$SAVED" ] || SAVED="none"
  gd_match "$SAVED" '^[A-Za-z0-9_.-]{1,64}$' "saved qos-policy-group"
  [ "$SAVED" != "$QPG" ] || SAVED="none"
fi

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version
rd_cap VOLOUT "<volume-qos-fields>" "volume show -vserver $SVM -volume $VOL -fields qos-policy-group"
guard_note "change the volume only if it still uses $QPG; skip it if the trainee already removed it"
CURQ="$QPG"
if [ "$APPLY" -eq 1 ]; then
  CURQ="$(awk -v s="$SVM" -v v="$VOL" '$1==s && $2==v {print $3; exit}' <<<"$VOLOUT")"
  [ -n "$CURQ" ] || { printf '%s\n' "$VOLOUT"; gd_die "volume $VOL not found in SVM $SVM"; }
  gd_info "volume $VOL qos-policy-group now: $CURQ"
fi

# ---- change -------------------------------------------------------------------------
echo "--- Change"
if [ "$CURQ" = "$QPG" ]; then
  [ "$APPLY" -eq 1 ] || echo "  (dry run: <saved-qos-policy-group> is 'none', what break.sh saved)"
  # VERIFY in first dry-run on your version ('none' removes the policy from the volume)
  gd_change_try "volume modify -vserver $SVM -volume $VOL -qos-policy-group $SAVED"
elif [ "$CURQ" = "-" ] || [ "$CURQ" = "none" ]; then
  gd_info "volume $VOL has no policy any more (the trainee fixed it). No change on the volume."
else
  gd_info "volume $VOL now uses policy '$CURQ', not $QPG. Not touching it: someone changed it, check by hand."
fi
# VERIFY in first dry-run on your version (fails, and changes nothing, while a workload still uses it)
gd_change_try "qos policy-group delete -policy-group $QPG"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "volume show -vserver $SVM -volume $VOL -fields qos-policy-group" || echo "  (read failed; check by hand)"
gd_read "qos policy-group show -policy-group $QPG" || echo "  (read failed; check by hand)"
echo "Mentor should see: qos-policy-group '-' on volume $VOL,"
echo "  and 'There are no entries matching your query.' for $QPG. Host latency returns to normal."

gd_state_done
end_restore

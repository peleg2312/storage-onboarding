#!/usr/bin/env bash
# GameDay 06-pflex-sdc-iops-limit / restore.sh
# Environment: PowerFlex (scli on the MDM or over ssh)
# Puts the saved per-SDC IOPS limit back (0 = unlimited).
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 06-pflex-sdc-iops-limit (restore)
  Environment: PowerFlex (scli on the MDM or over ssh)
  Sets the IOPS limit of the volume on that SDC back to the value saved by break.sh
  (0, unlimited, when nothing was saved).

  Before you run it: log in yourself with 'scli --login' where scli runs. The script
  never asks for, stores or passes a password.

Required options (the same values as break.sh):
  --volume NAME  --sdc-ip IP
  (--iops is not needed; it is accepted and ignored)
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
gd_need volume sdc-ip
VOL="${OPT[volume]}" IP="${OPT[sdc-ip]}"
gd_match "$VOL" '^[A-Za-z0-9_.-]{1,31}$' "--volume"
gd_match "$IP" '^([0-9]{1,3}\.){3}[0-9]{1,3}$' "--sdc-ip"
IFS=. read -r o1 o2 o3 o4 <<<"$IP"
for o in "$o1" "$o2" "$o3" "$o4"; do [ $((10#$o)) -le 255 ] || gd_die "--sdc-ip has an octet above 255"; done

gd_target pflex
gd_begin "06-pflex-sdc-iops-limit" "Put the saved IOPS limit back for volume $VOL on SDC $IP" "one volume mapping: volume $VOL on SDC $IP"

st_check volume "$VOL"
st_check sdc-ip "$IP"
SAVED="$(st_get limit_iops)"
if ! is_ph "$SAVED"; then
  [ -n "$SAVED" ] || SAVED=0
  gd_match "$SAVED" '^[0-9]{1,9}$' "saved IOPS limit"
fi

# ---- change -------------------------------------------------------------------------
echo "--- Change"
[ "$APPLY" -eq 1 ] || echo "  (dry run: <saved-limit_iops> is the saved number; 0 means unlimited)"
# VERIFY in first dry-run on your version (0 = unlimited)
gd_change_try "scli --set_sdc_volume_limits --volume_name $VOL --sdc_ip $IP --limit_iops $SAVED"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
# VERIFY in first dry-run on your version
gd_read "scli --query_sdc_volume_limits --volume_name $VOL --sdc_ip $IP" || echo "  (read failed; check by hand)"
echo "Mentor should see: IOPS limit $SAVED for $VOL on SDC $IP (0 shows as unlimited)."
echo "  Host latency on the volume returns to normal within a minute."

gd_state_done
end_restore

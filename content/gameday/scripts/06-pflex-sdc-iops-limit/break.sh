#!/usr/bin/env bash
# GameDay 06-pflex-sdc-iops-limit / break.sh
# Environment: PowerFlex (scli on the MDM or over ssh)
# Sets a low per-SDC IOPS limit on one PowerFlex volume mapping in a LAB system.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 06-pflex-sdc-iops-limit (break)
  Environment: PowerFlex (scli on the MDM or over ssh)
  Sets an IOPS limit on the mapping of one volume to one SDC in a LAB PowerFlex system
  (scli --set_sdc_volume_limits). The current limit is saved for restore.

  Before you run it: log in yourself with 'scli --login' on the machine where scli runs
  (this machine when ADDRESS is "local", otherwise the ssh host in lab-targets.conf).
  The script never asks for, stores or passes a password, and uses no --mdm_ip.

Required options:
  --volume NAME     volume name
  --sdc-ip IP       IP address of the SDC the volume is mapped to
  --iops N          IOPS limit, larger than 10 (for example 50)

Example:
  06-pflex-sdc-iops-limit/break.sh --target lab-pflex --volume lab_vol1 --sdc-ip 10.0.0.41 --iops 50
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
rd_cap() {
  local _o
  if [ "$APPLY" -eq 1 ]; then
    _o="$(gd_read "$3")" || gd_die "read-only command failed: $3 (did you run 'scli --login'?)"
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
gd_parse "$@"
gd_need volume sdc-ip iops
VOL="${OPT[volume]}" IP="${OPT[sdc-ip]}" IOPS="${OPT[iops]}"
gd_match "$VOL" '^[A-Za-z0-9_.-]{1,31}$' "--volume"
gd_match "$IP" '^([0-9]{1,3}\.){3}[0-9]{1,3}$' "--sdc-ip"
IFS=. read -r o1 o2 o3 o4 <<<"$IP"
for o in "$o1" "$o2" "$o3" "$o4"; do [ $((10#$o)) -le 255 ] || gd_die "--sdc-ip has an octet above 255"; done
gd_match "$IOPS" '^[0-9]{1,9}$' "--iops"
IOPS=$((10#$IOPS))
# VERIFY in first dry-run on your version: PowerFlex rejects IOPS limits of 10 or lower
[ "$IOPS" -gt 10 ] || gd_die "--iops must be larger than 10"

gd_target pflex
gd_begin "06-pflex-sdc-iops-limit" "Limit volume $VOL on SDC $IP to $IOPS IOPS" "one volume mapping: volume $VOL on SDC $IP"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version: mapped SDCs are listed with 'IP: a.b.c.d'
rd_cap VOLOUT "<volume-details>" "scli --query_volume --volume_name $VOL"
# VERIFY in first dry-run on your version: command name and the IOPS line of its output
rd_cap LIMOUT "<sdc-volume-limit>" "scli --query_sdc_volume_limits --volume_name $VOL --sdc_ip $IP"
guard_note "refuse unless volume $VOL is mapped to the SDC with IP $IP and its current IOPS limit can be read"

CUR="<current-iops-limit>"
if [ "$APPLY" -eq 1 ]; then
  grep -Fq "$VOL" <<<"$VOLOUT" || { printf '%s\n' "$VOLOUT"; gd_die "volume $VOL not found"; }
  IPRE="${IP//./\\.}"
  grep -Eq "IP:[[:space:]]*${IPRE}([^0-9]|\$)" <<<"$VOLOUT" \
    || { printf '%s\n' "$VOLOUT"; gd_die "volume $VOL is not mapped to an SDC with IP $IP"; }
  LINE="$(grep -i 'iops' <<<"$LIMOUT" | head -n1 || true)"
  LOW="${LINE,,}"
  if [[ "$LOW" =~ iops[^0-9a-z]*(limit)?[^0-9a-z]*unlimited ]]; then
    CUR=0
  elif [[ "$LOW" =~ iops[^0-9]*([0-9]+) ]]; then
    CUR="${BASH_REMATCH[1]}"
  elif [[ "$LOW" =~ ([0-9]+)[[:space:]]*iops ]]; then
    CUR="${BASH_REMATCH[1]}"
  else
    printf '%s\n' "$LIMOUT"
    gd_die "cannot read the current IOPS limit; not changing anything"
  fi
  gd_info "current IOPS limit for $VOL on $IP: $CUR (0 = unlimited)"
  [ "$CUR" != "$IOPS" ] || gd_die "the limit is already $IOPS; pick another value"
fi

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put volume "$VOL"
gd_state_put sdc-ip "$IP"
gd_state_put limit_iops "$CUR"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version
gd_change "scli --set_sdc_volume_limits --volume_name $VOL --sdc_ip $IP --limit_iops $IOPS"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "scli --query_sdc_volume_limits --volume_name $VOL --sdc_ip $IP"

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --volume $VOL --sdc-ip $IP"

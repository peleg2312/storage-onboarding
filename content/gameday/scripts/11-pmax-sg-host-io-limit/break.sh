#!/usr/bin/env bash
# GameDay 11-pmax-sg-host-io-limit / break.sh
# Environment: PowerMax (Solutions Enabler symcli, local or over ssh)
# Sets a low host I/O limit (IOPS) on ONE lab storage group that had no host I/O limit.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 11-pmax-sg-host-io-limit (break)
  Environment: PowerMax (Solutions Enabler symcli, local or over ssh)
  Sets a host I/O limit of N IOPS on one storage group of a LAB PowerMax array
  (symsg -sid SID -sg NAME set -iops_max N). The SID always comes from lab-targets.conf.
  Touches that one storage group only: no other SG, no port, no director, nothing
  array-wide. The previous state (no limit) is saved for restore.
  Refused if the SG name does not match the target's lab SG pattern or is on the deny
  list, if the SG does not exist, if it already has a host I/O limit (IOPS or MB/s), or
  if it is a parent SG with child SGs.

  Before you run it: Solutions Enabler must see the LAB array through a gatekeeper on
  the machine where symcli runs (this machine when ADDRESS is "local", otherwise the
  ssh host in lab-targets.conf). The script never asks for, stores or passes a password.

Required options:
  --sg NAME         the storage group name (must match the lab pattern, e.g. ^gd_lab_)
  --iops N          host I/O limit in IOPS: a multiple of 100, at least 100 (for example 300)

Example:
  11-pmax-sg-host-io-limit/break.sh --target lab-pmax --sg gd_lab_sg1 --iops 300
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
rd_cap() {
  local _o
  if [ "$APPLY" -eq 1 ]; then
    _o="$(gd_read "$3")" || gd_die "read-only command failed: $3 (does the storage group exist? does symcli see array $T_ID?)"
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
gd_need sg iops
SG="${OPT[sg]}" IOPS="${OPT[iops]}"
gd_match "$IOPS" '^[0-9]{1,7}$' "--iops"
IOPS=$((10#$IOPS))
# VERIFY in first dry-run on your version: PowerMax takes IOPS limits from 100 to 2,000,000, in steps of 100
[ "$IOPS" -ge 100 ] || gd_die "--iops must be at least 100"
[ $((IOPS % 100)) -eq 0 ] || gd_die "--iops must be a multiple of 100"
[ "$IOPS" -le 2000000 ] || gd_die "--iops must be 2000000 or less"

gd_target pmax
gd_pmax_sg "$SG"
gd_begin "11-pmax-sg-host-io-limit" "Set a host I/O limit of $IOPS IOPS on storage group $SG (array $T_ID)" "one storage group, $SG on array $T_ID"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version: a missing SG makes this command fail.
#   'symsg -sid SID show NAME' is the documented form; if yours wants '-sg NAME show', change
#   every 'show' line in break.sh and restore.sh the same way.
rd_cap SGOUT "<storage-group-details>" "symsg -sid $T_ID show $SG"
guard_note "refuse unless storage group $SG exists on array $T_ID (its Name line is $SG)"
guard_note "refuse if $SG already has a host I/O limit (IOPS or MB/s), or the limit cannot be read"
guard_note "refuse if $SG is a parent SG with child SGs (one object only)"

if [ "$APPLY" -eq 1 ]; then
  # VERIFY in first dry-run on your version: the first line reads "Name: <sg>"
  grep -Eq "^[[:space:]]*Name[[:space:]]*:[[:space:]]*${SG}[[:space:]]*\$" <<<"$SGOUT" \
    || { printf '%s\n' "$SGOUT"; gd_die "storage group $SG not found on array $T_ID"; }
  # VERIFY in first dry-run on your version: "Symmetrix ID : <sid>"
  SIDLINE="$(grep -Ei '^[[:space:]]*Symmetrix ID[[:space:]]*:' <<<"$SGOUT" | head -n1 || true)"
  if [ -n "$SIDLINE" ]; then
    [[ "$SIDLINE" =~ $T_ID ]] || { printf '%s\n' "$SIDLINE"; gd_die "the output is not from array $T_ID"; }
  fi

  # Parent SG check.
  # VERIFY in first dry-run on your version: "Number of Storage Groups : N" and
  #   "Storage Group Names : child1 (IsChild) ..." on a parent, "... (IsParent)" on a child
  NSGLINE="$(grep -Ei '^[[:space:]]*Number of Storage Groups[[:space:]]*:' <<<"$SGOUT" | head -n1 || true)"
  NAMESLINE="$(grep -Ei '^[[:space:]]*Storage Group Names[[:space:]]*:' <<<"$SGOUT" | head -n1 || true)"
  [ -n "$NSGLINE" ] || { printf '%s\n' "$SGOUT"; gd_die "cannot read 'Number of Storage Groups' for $SG; not changing anything"; }
  NSG="$(sed -n 's/.*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' <<<"$NSGLINE")"
  [ -n "$NSG" ] || { printf '%s\n' "$NSGLINE"; gd_die "cannot read the number of related storage groups of $SG"; }
  if [[ "${NAMESLINE,,}" == *ischild* ]]; then
    printf '%s\n' "$NAMESLINE"
    gd_die "storage group $SG is a parent SG with child SGs; pick a plain (or child) lab SG, one object only"
  fi
  if [ "$NSG" -gt 0 ]; then
    # every related SG must be marked as this SG's parent; anything else is refused
    REL="$(sed 's/^[^:]*://' <<<"$NAMESLINE")"
    NPAR="$({ grep -oi 'isparent' <<<"$REL" || true; } | wc -l | xargs)"
    [ "$NPAR" -eq "$NSG" ] || { printf '%s\n%s\n' "$NSGLINE" "$NAMESLINE"; gd_die "storage group $SG has related SGs that are not marked as its parent; refused (one object only)"; }
    gd_info "storage group $SG is a child SG of: $(xargs <<<"$REL"). Only $SG is changed, never its parent."
  fi

  # Host I/O limit check
  gd_pmax_hostio "$SGOUT" || { printf '%s\n' "$SGOUT"; gd_die "cannot find the Host I/O Limit lines for $SG; not changing anything"; }
  printf '%s' "$PM_HIOL_LINES" | sed 's/^/  | /'
  [ "$PM_IOPS" = NOLIMIT ] && [ "$PM_BW" = NOLIMIT ] \
    || gd_die "storage group $SG already has a host I/O limit (IOPS '$PM_IOPS', MB/s '$PM_BW') or it cannot be read; pick a lab SG without one"

  # VERIFY in first dry-run on your version: "Number of Devices : N"
  NDEV="$(sed -n 's/^[[:space:]]*Number of Devices[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' <<<"$SGOUT" | head -n1)"
  [ "${NDEV:-1}" != "0" ] || gd_info "note: $SG has no devices, so the trainee will see no symptom"
  gd_info "storage group $SG exists on $T_ID, has no host I/O limit and is not a parent SG"
fi

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put sid "$T_ID"
gd_state_put sg "$SG"
gd_state_put iops-before "NOLIMIT"
gd_state_put bw-before "NOLIMIT"
gd_state_put iops-set "$IOPS"
gd_snapshot sg-before "symsg -sid $T_ID show $SG"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version. symsg may ask "Are you sure (y/[n])?": read what it
#   shows and answer y. The script sends no -noprompt. Over ssh, if no question shows, set
#   GD_SSH="ssh -t" for this run.
gd_change "symsg -sid $T_ID -sg $SG set -iops_max $IOPS"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
if [ "$APPLY" -eq 1 ]; then
  AFTER="$(gd_read "symsg -sid $T_ID show $SG" | tr -d '\r' || true)"
  if gd_pmax_hostio "$AFTER"; then
    printf '%s' "$PM_HIOL_LINES" | sed 's/^/  | /'
    [ "$PM_IOPS" = "$IOPS" ] && gd_info "host I/O limit of $SG is now $IOPS IOPS" \
      || gd_info "WARNING: read back IOPS limit '$PM_IOPS', expected $IOPS. Check by hand."
  else
    gd_info "WARNING: could not read the host I/O limit back. Check by hand."
  fi
else
  gd_read "symsg -sid $T_ID show $SG"
  echo "  [dry-run] check : the Host I/O Limit IO/Sec line must now show $IOPS"
fi

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --sg $SG"

#!/usr/bin/env bash
# GameDay 11-pmax-sg-host-io-limit / restore.sh
# Environment: PowerMax (Solutions Enabler symcli, local or over ssh)
# Puts the saved host I/O limit back on the one storage group (NOLIMIT = no limit).
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 11-pmax-sg-host-io-limit (restore)
  Environment: PowerMax (Solutions Enabler symcli, local or over ssh)
  If the storage group still has the IOPS limit break.sh set, sets it back to the value
  break.sh saved (NOLIMIT, no host I/O limit) and reads it again. If the trainee already
  removed the limit, nothing is sent. If someone set another value, nothing is touched
  and the state stays open. Touches that one storage group only.

  Before you run it: Solutions Enabler must see the LAB array where symcli runs. The
  script never asks for, stores or passes a password.

Required options (the same values as break.sh):
  --sg NAME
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
gd_parse "$@"
gd_need sg
SG="${OPT[sg]}"

gd_target pmax
gd_pmax_sg "$SG"
gd_begin "11-pmax-sg-host-io-limit" "Put the saved host I/O limit back on storage group $SG (array $T_ID)" "one storage group, $SG on array $T_ID"

st_check sg "$SG"
st_check sid "$T_ID"
OLD="$(st_get iops-before)" SET="$(st_get iops-set)"
if ! is_ph "$OLD"; then
  [ -n "$OLD" ] || OLD=NOLIMIT
  gd_match "$OLD" '^(NOLIMIT|[0-9]{3,7})$' "saved iops-before"
  [ -n "$SET" ] || gd_die "the state file has no iops-set: break.sh stopped before the change. Check $SG by hand, then move $(gd_statefile) to $GD_STATE/done/."
  gd_match "$SET" '^[0-9]{3,7}$' "saved iops-set"
fi

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
rd_cap SGOUT "<storage-group-details>" "symsg -sid $T_ID show $SG"
guard_note "change $SG only if its IOPS limit is still the value break.sh set; skip it if the trainee already removed it"
guard_note "touch nothing, and keep the state, if the limit is now some other value"
CUR="$SET"
if [ "$APPLY" -eq 1 ]; then
  # VERIFY in first dry-run on your version: the first line reads "Name: <sg>"
  grep -Eq "^[[:space:]]*Name[[:space:]]*:[[:space:]]*${SG}[[:space:]]*\$" <<<"$SGOUT" \
    || { printf '%s\n' "$SGOUT"; gd_die "storage group $SG not found on array $T_ID"; }
  gd_pmax_hostio "$SGOUT" || { printf '%s\n' "$SGOUT"; gd_die "cannot find the Host I/O Limit lines for $SG; check by hand"; }
  printf '%s' "$PM_HIOL_LINES" | sed 's/^/  | /'
  CUR="$PM_IOPS"
  gd_info "IOPS limit of $SG now: $CUR (break.sh set $SET, saved before: $OLD)"
fi

# ---- change -------------------------------------------------------------------------
echo "--- Change"
if [ "$CUR" = "$SET" ]; then
  [ "$APPLY" -eq 1 ] || echo "  (dry run: <saved-iops-before> is NOLIMIT, what break.sh saved; <saved-iops-set> is the value break set)"
  # VERIFY in first dry-run on your version: NOLIMIT removes the IOPS limit
  # (some versions ask "Are you sure (y/[n])?": answer y)
  gd_change_try "symsg -sid $T_ID -sg $SG set -iops_max $OLD"
elif [ "$CUR" = "$OLD" ]; then
  gd_info "storage group $SG already has IOPS limit '$OLD' again (the trainee fixed it). No change sent."
else
  gd_die "storage group $SG now has IOPS limit '$CUR', not $SET. Someone changed it: touching nothing, state kept. Fix by hand, then run restore.sh again."
fi

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
if [ "$APPLY" -eq 1 ]; then
  AFTER="$(gd_read "symsg -sid $T_ID show $SG" | tr -d '\r' || true)"
  gd_pmax_hostio "$AFTER" || { printf '%s\n' "$AFTER"; gd_die "cannot read the host I/O limit back; check by hand. State kept."; }
  printf '%s' "$PM_HIOL_LINES" | sed 's/^/  | /'
  [ "$PM_IOPS" = "$OLD" ] || gd_die "IOPS limit of $SG reads '$PM_IOPS', expected '$OLD'. State kept: check by hand and run restore.sh again."
  gd_info "IOPS limit of $SG is '$OLD' again"
else
  gd_read "symsg -sid $T_ID show $SG"
  echo "  [dry-run] check : the Host I/O Limit lines must show no limit (None / NOLIMIT); else the state stays open"
fi
echo "Mentor should see: in Unisphere, Storage Groups > $SG > Host I/O Limit not set,"
echo "  and the latency of the lab datastore on $SG back in line with the other datastores."

gd_state_done
end_restore

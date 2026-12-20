#!/usr/bin/env bash
# GameDay 11-pmax-sg-host-io-limit / restore.sh
# Environment: PowerMax (Unisphere for PowerMax REST over curl)
# Takes the host I/O limit off the one GameDay storage group again (NOLIMIT = no limit),
# only if it is still the value break.sh set. The PowerMax is a production array: nothing
# else is touched.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 11-pmax-sg-host-io-limit (restore)
  Environment: PowerMax (Unisphere for PowerMax REST over curl)
  If the GameDay storage group still has the IOPS limit break.sh set (MB/s NOLIMIT), sets it
  back to what break.sh saved (NOLIMIT, no host I/O limit) and reads it again:
    PUT .../storagegroup/NAME setHostIOLimitsParam {io_sec: NOLIMIT, mb_sec: NOLIMIT}
  If the trainee already removed the limit, nothing is sent. If someone set another value,
  nothing is touched and the state stays open. Touches that one storage group only.

  Before you run it: as for break.sh (Unisphere URL in lab-targets.conf, curl and python3,
  password from GD_PMAX_PASSWORD or asked, never stored).

Required options (the same values as break.sh):
  --sg NAME
  (--iops is not needed; it is accepted and ignored)
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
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
gd_begin "11-pmax-sg-host-io-limit" "Take the host I/O limit off GameDay storage group $SG again (production array $T_ID)" "one GameDay storage group, $SG on array $T_ID"

st_check sg "$SG"
st_check sid "$T_ID"
OLD="$(st_get iops-before)" SET="$(st_get iops-set)"
if ! is_ph "$OLD"; then
  [ -n "$OLD" ] || OLD=NOLIMIT
  [ "$OLD" = NOLIMIT ] || gd_die "saved iops-before is '$OLD'; break.sh only breaks an SG without a limit. Check $SG by hand."
  [ -n "$SET" ] || gd_die "the state file has no iops-set: break.sh stopped before the change. Check $SG by hand, then move $(gd_statefile) to $GD_STATE/done/."
  gd_match "$SET" '^[0-9]{3,7}$' "saved iops-set"
fi

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
guard_note "change $SG only if its limit is still what break.sh set (IOPS <saved-iops-set>, MB/s NOLIMIT)"
guard_note "skip if $SG already has no host I/O limit (the trainee fixed it)"
guard_note "touch nothing, and keep the state, if the limit is now some other value"
CUR="$SET" CURMB=NOLIMIT
if [ "$APPLY" -eq 1 ]; then
  gd_pmax_sg_read "$SG" S
  CUR="$S_io" CURMB="${S_mb^^}"
  gd_info "host I/O limit of $SG now: $CUR IOPS, $CURMB MB/s (break.sh set $SET IOPS, saved before: $OLD)"
else
  gd_pmax_get "/storagegroup/$SG"
fi

# ---- change -------------------------------------------------------------------------
echo "--- Change"
if [ "${CUR^^}" = NOLIMIT ] && [ "$CURMB" = NOLIMIT ]; then
  gd_info "storage group $SG has no host I/O limit any more (the trainee fixed it). No change sent."
elif [ "$CUR" = "$SET" ] && [ "$CURMB" = NOLIMIT ]; then
  # VERIFY in first dry-run on your version: NOLIMIT in both fields takes the limit off
  BODY='{"editStorageGroupActionParam":{"setHostIOLimitsParam":{"host_io_limit_io_sec":"NOLIMIT","host_io_limit_mb_sec":"NOLIMIT","dynamicDistribution":"Never"}}}'
  gd_pmax_put "/storagegroup/$SG" "$BODY" || gd_die "the PUT on $SG failed; read the error above. State kept: fix in Unisphere or run restore.sh again."
else
  gd_die "storage group $SG now has $CUR IOPS and $CURMB MB/s, not what break.sh set ($SET IOPS, NOLIMIT). Someone changed it: touching nothing, state kept. Fix by hand, then run restore.sh again."
fi

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
if [ "$APPLY" -eq 1 ]; then
  gd_pmax_sg_read "$SG" A
  [ "${A_io^^}" = NOLIMIT ] && [ "${A_mb^^}" = NOLIMIT ] \
    || gd_die "host I/O limit of $SG reads $A_io IOPS, $A_mb MB/s, expected none. State kept: take it off in Unisphere (Storage Groups > $SG > Set Host I/O Limits) and run restore.sh again."
  gd_info "storage group $SG has no host I/O limit again"
else
  gd_pmax_get "/storagegroup/$SG"
  echo "  [dry-run] check : hostIOLimit must be absent or NOLIMIT for both io_sec and mb_sec; else the state stays open"
fi
echo "Mentor should see: in Unisphere, Storage Groups > $SG > Host I/O Limit not set,"
echo "  and the latency of the lab datastore on $SG back in line with the other datastores."

gd_state_done
end_restore

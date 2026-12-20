#!/usr/bin/env bash
# GameDay 11-pmax-sg-host-io-limit / break.sh
# Environment: PowerMax (Unisphere for PowerMax REST over curl)
# Sets a low host I/O limit (IOPS) on ONE dedicated GameDay storage group of the lab test
# cluster, a storage group that had no host I/O limit.
# The PowerMax is a PRODUCTION array, not a lab array: it must never be broken. This script
# touches that one GameDay SG only, and refuses an SG that a non-lab host could see.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 11-pmax-sg-host-io-limit (break)
  Environment: PowerMax (Unisphere for PowerMax REST over curl)
  The PowerMax is a PRODUCTION array. This scenario touches one dedicated GameDay storage
  group of the lab test cluster and nothing else: no other SG (not its parent), no port,
  no director, nothing array-wide.
  Sets a host I/O limit of N IOPS (MB/s stays NOLIMIT) on that storage group:
    PUT .../sloprovisioning/symmetrix/SID/storagegroup/NAME
        {"editStorageGroupActionParam": {"setHostIOLimitsParam": {...}}}
  The SID always comes from lab-targets.conf. The previous state (no limit) is saved for restore.
  Refused if:
    - the SG name does not match the target's GameDay SG pattern, or is on the deny list
    - the SG does not exist, has no volumes, or is a parent SG with child SGs
    - the SG already has a host I/O limit (IOPS or MB/s)
    - the SG (or its parent) is in no masking view or in more than one, or the masking view
      name or the parent SG name does not match the same GameDay pattern
      (production guard: the SG must be seen by the lab test cluster's masking view only)

  Before you run it: Unisphere must answer at ADDRESS (https://[user@]host[:port]) from this
  machine, and curl and python3 must be installed. The password comes from GD_PMAX_PASSWORD
  or is asked; it is never stored or put on a command line. GD_PMAX_API sets the REST version
  (default 100), GD_PMAX_CACERT a CA file. TLS is always verified.

Required options:
  --sg NAME         the GameDay storage group (must match the pmax PATTERN, e.g. ^gd_lab_)
  --iops N          host I/O limit in IOPS: a multiple of 100, at least 100 (for example 300)

Example:
  11-pmax-sg-host-io-limit/break.sh --target lab-pmax --sg gd_lab_sg1 --iops 300
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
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
# comma list -> one name per line, without empty entries
names() { tr ',' '\n' <<<"$1" | sed '/^$/d'; }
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
gd_begin "11-pmax-sg-host-io-limit" "Set a host I/O limit of $IOPS IOPS on GameDay storage group $SG (production array $T_ID)" "one GameDay storage group, $SG on array $T_ID"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
guard_note "refuse unless storage group $SG exists on array $T_ID (storageGroupId is $SG)"
guard_note "refuse if $SG is a parent SG (num_of_child_sgs > 0 or child_storage_group set)"
guard_note "refuse if $SG has no volumes (num_of_vols 0: the trainee would see no symptom)"
guard_note "refuse if $SG already has a host I/O limit (io_sec or mb_sec not NOLIMIT)"
guard_note "production guard: a parent SG of $SG must match '$T_PAT' (read it too, for its masking view)"
guard_note "production guard: $SG (with its parent) must be in exactly one masking view, and its name must match '$T_PAT'"
if [ "$APPLY" -eq 1 ]; then
  gd_pmax_sg_read "$SG" S
else
  gd_pmax_get "/storagegroup/$SG"
fi

if [ "$APPLY" -eq 1 ]; then
  if [ "${S_nchild:-0}" != "0" ] || [ -n "$S_child" ]; then
    gd_die "storage group $SG is a parent SG (child SGs: ${S_child:-$S_nchild}); pick the plain GameDay SG, one object only"
  fi
  [ "${S_vols:-0}" != "0" ] || gd_die "storage group $SG has no volumes, so the trainee would see no symptom; pick the GameDay SG with the lab datastore"
  [ "${S_io^^}" = NOLIMIT ] && [ "${S_mb^^}" = NOLIMIT ] \
    || gd_die "storage group $SG already has a host I/O limit ($S_io IOPS, $S_mb MB/s); pick a GameDay SG without one, so restore puts back exactly 'no limit'"

  # Production guard: who can see this SG. A child SG is seen through its parent's masking view.
  MVS="$(names "$S_mv")"
  NPAR="$(names "$S_parent" | wc -l | xargs)"
  [ "$NPAR" -le 1 ] || gd_die "storage group $SG has more than one parent SG ($S_parent); refused"
  if [ "$NPAR" -eq 1 ]; then
    PARENT="$(names "$S_parent")"
    gd_pmax_lab_name "$PARENT" "parent storage group of $SG"
    gd_pmax_sg_read "$PARENT" PS
    MVS="$(printf '%s\n%s\n' "$MVS" "$(names "$PS_mv")")"
    gd_info "storage group $SG is a child of $PARENT. Only $SG is changed, never $PARENT."
  fi
  MVS="$(sed '/^$/d' <<<"$MVS" | sort -u)"
  NMV="$(sed '/^$/d' <<<"$MVS" | wc -l | xargs)"
  [ "$NMV" -ge 1 ] || gd_die "storage group $SG is in no masking view: no lab host sees it, and the guard cannot tell whose it is; refused"
  [ "$NMV" -eq 1 ] || gd_die "storage group $SG is in $NMV masking views ($(xargs <<<"$MVS")): on a production array the GameDay SG must be in the lab test cluster's masking view only; refused"
  gd_pmax_lab_name "$MVS" "masking view of $SG"
  gd_info "storage group $SG exists on $T_ID, has $S_vols volumes, no host I/O limit, is not a parent SG, and is seen only through masking view $MVS"
fi

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put sid "$T_ID"
gd_state_put sg "$SG"
gd_state_put iops-before "NOLIMIT"
gd_state_put bw-before "NOLIMIT"
gd_state_put iops-set "$IOPS"
if [ "$APPLY" -eq 1 ]; then
  gd_pmax_get "/storagegroup/$SG" > "$GD_STATE/11-pmax-sg-host-io-limit__${TARGET}.sg-before.json" || true
fi

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version: the body of the storage group PUT (the same as the
#   web system's PowerMax driver); dynamicDistribution "Never" keeps the limit per port
BODY="{\"editStorageGroupActionParam\":{\"setHostIOLimitsParam\":{\"host_io_limit_io_sec\":\"$IOPS\",\"host_io_limit_mb_sec\":\"NOLIMIT\",\"dynamicDistribution\":\"Never\"}}}"
gd_pmax_put "/storagegroup/$SG" "$BODY" || gd_die "the PUT on $SG failed; read the error above. State kept: run restore.sh to check and undo."
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
if [ "$APPLY" -eq 1 ]; then
  gd_pmax_sg_read "$SG" A
  if [ "$A_io" = "$IOPS" ] && [ "${A_mb^^}" = NOLIMIT ]; then
    gd_info "host I/O limit of $SG is now $IOPS IOPS, MB/s NOLIMIT"
  else
    gd_info "WARNING: read back $A_io IOPS, $A_mb MB/s; expected $IOPS IOPS, NOLIMIT. Check in Unisphere."
  fi
else
  gd_pmax_get "/storagegroup/$SG"
  echo "  [dry-run] check : hostIOLimit.host_io_limit_io_sec must now be $IOPS, host_io_limit_mb_sec NOLIMIT"
fi

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --sg $SG"

#!/usr/bin/env bash
# GameDay 03-ontap-fc-lif-down / break.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Sets one FC (fcp or fc-nvme) LIF of a LAB ONTAP cluster administratively down.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 03-ontap-fc-lif-down (break)
  Environment: NetApp ONTAP (cluster shell over ssh)
  Sets one FC LIF (data protocol fcp or fc-nvme) to status-admin down on a LAB ONTAP
  cluster. The LIF must be admin up now.

Required options:
  --vserver SVM     the SVM that owns the LIF
  --lif LIF         the LIF name

Example:
  03-ontap-fc-lif-down/break.sh --target lab-ontap --vserver lab_svm1 --lif lab_fc_lif1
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
gd_parse "$@"
gd_need vserver lif
SVM="${OPT[vserver]}" LIF="${OPT[lif]}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$LIF" '^[A-Za-z0-9_.-]{1,64}$' "--lif"

gd_target ontap
gd_begin "03-ontap-fc-lif-down" "Set FC LIF $LIF of SVM $SVM to status-admin down" "one FC LIF, $LIF in SVM $SVM"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version
rd_cap LIFOUT "<lif-fields>" "network interface show -vserver $SVM -lif $LIF -fields data-protocol,status-admin"
guard_note "refuse unless LIF $LIF exists, its data-protocol is fcp or fc-nvme, and status-admin is up"

PROTO="<data-protocol>"
if [ "$APPLY" -eq 1 ]; then
  ROW="$(awk -v s="$SVM" -v l="$LIF" '$1==s && $2==l {print $3, $4; exit}' <<<"$LIFOUT")"
  [ -n "$ROW" ] || { printf '%s\n' "$LIFOUT"; gd_die "LIF $LIF not found in SVM $SVM"; }
  read -r PROTO STATUS <<<"$ROW"
  case "$PROTO" in
    fcp|fc-nvme) ;;
    *) gd_die "LIF $LIF has data-protocol '$PROTO'; only fcp or fc-nvme LIFs are allowed" ;;
  esac
  [ "$STATUS" = "up" ] || gd_die "LIF $LIF has status-admin '$STATUS', expected up"
  gd_info "LIF $LIF: data-protocol $PROTO, status-admin up"
fi

# Who is logged in through the LIF now, for the debrief (fcp LIFs).
if [ "$APPLY" -eq 0 ] || [ "$PROTO" = "fcp" ]; then
  [ "$APPLY" -eq 1 ] || echo "  (dry run: the next read runs only for fcp LIFs)"
  # VERIFY in first dry-run on your version
  gd_snapshot initiators-before "vserver fcp initiator show -vserver $SVM -lif $LIF"
fi

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put vserver "$SVM"
gd_state_put lif "$LIF"
gd_state_put data-protocol "$PROTO"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version
gd_change "network interface modify -vserver $SVM -lif $LIF -status-admin down"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "network interface show -vserver $SVM -lif $LIF -fields status-admin,status-oper"

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vserver $SVM --lif $LIF"

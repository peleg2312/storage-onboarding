#!/usr/bin/env bash
# GameDay 02-mds-port-shut / break.sh
# Environment: Cisco MDS (NX-OS CLI over ssh)
# Shuts down one F port (a host or storage port) on a LAB Cisco MDS switch.
# Changes the running config only. Nothing is saved: no 'copy running-config startup-config'
# (lab rule). The manual fix and restore.sh also touch the running config only.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 02-mds-port-shut (break)
  Environment: Cisco MDS (NX-OS CLI over ssh)
  Shuts down one F port on a LAB MDS switch. E, TE, NP ports and port-channel
  members are refused. Running config only: nothing is saved to startup-config.

Required options:
  --interface fcX/Y    the FC interface, for example fc1/5

Example:
  02-mds-port-shut/break.sh --target lab-mds-b --interface fc1/5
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
gd_need interface
IFACE="${OPT[interface]}"
gd_match "$IFACE" '^fc[0-9]{1,2}/[0-9]{1,3}$' "--interface"

gd_target mds
gd_begin "02-mds-port-shut" "Shut down F port $IFACE" "one F port, $IFACE"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version: 'Port mode is F', 'Port description is', 'Belongs to port-channel'
rd_cap IFOUT "<show-interface-output>" "show interface $IFACE"
guard_note "refuse unless 'show interface $IFACE' shows 'Port mode is F'"
guard_note "refuse E, TE, NP, port-channel members, and ports that are already administratively down"

DESC="<current-description>"
if [ "$APPLY" -eq 1 ]; then
  grep -Fq "$IFACE is " <<<"$IFOUT" || { printf '%s\n' "$IFOUT"; gd_die "interface $IFACE not found"; }
  grep -Fiq "administratively down" <<<"$IFOUT" && gd_die "$IFACE is already administratively down"
  grep -Eiq 'belongs to port-channel|port-channel[[:space:]]*[0-9]+ member' <<<"$IFOUT" \
    && gd_die "$IFACE is a port-channel member; refused"
  PMODE="$(sed -n 's/.*Port mode is \([A-Za-z]*\).*/\1/p' <<<"$IFOUT" | head -n1)"
  if [ "$PMODE" != "F" ]; then
    printf '%s\n' "$IFOUT" | head -n 12
    gd_die "$IFACE port mode is '${PMODE:-unknown}'. Only F ports are allowed (E, TE, NP and others are refused)."
  fi
  DESC="$(sed -n 's/^[[:space:]]*Port description is[[:space:]]*//p' <<<"$IFOUT" | head -n1)"
  [ -n "$DESC" ] || DESC="(none)"
  gd_info "$IFACE is an F port, description: $DESC"
fi

# Who is logged in on the port now, for the debrief.
# VERIFY in first dry-run on your version
gd_snapshot flogi-before "show flogi database interface $IFACE"

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put interface "$IFACE"
gd_state_put description "$DESC"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version: NX-OS runs ' ; '-separated commands in one ssh session
gd_change "configure terminal ; interface $IFACE ; shutdown ; end"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
# VERIFY in first dry-run on your version
gd_read "show interface $IFACE brief"

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --interface $IFACE"

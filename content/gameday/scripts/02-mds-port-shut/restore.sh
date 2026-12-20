#!/usr/bin/env bash
# GameDay 02-mds-port-shut / restore.sh
# Environment: Cisco MDS (NX-OS CLI over ssh)
# Brings the F port back up (no shutdown).
# Changes the running config only. Nothing is saved: no 'copy running-config startup-config'
# (lab rule). The manual fix and restore.sh also touch the running config only.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 02-mds-port-shut (restore)
  Environment: Cisco MDS (NX-OS CLI over ssh)
  Runs 'no shutdown' on the port that break.sh shut down.
  Running config only: nothing is saved to startup-config.

Required options (the same values as break.sh):
  --interface fcX/Y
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
gd_need interface
IFACE="${OPT[interface]}"
gd_match "$IFACE" '^fc[0-9]{1,2}/[0-9]{1,3}$' "--interface"

gd_target mds
gd_begin "02-mds-port-shut" "Bring port $IFACE back up (no shutdown)" "one F port, $IFACE"

st_check interface "$IFACE"
DESC="$(st_get description)"

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version
rd_cap IFOUT "<show-interface-output>" "show interface $IFACE"
guard_note "refuse if $IFACE is now a port-channel member; note it if the trainee already brought it up"
if [ "$APPLY" -eq 1 ]; then
  grep -Fq "$IFACE is " <<<"$IFOUT" || { printf '%s\n' "$IFOUT"; gd_die "interface $IFACE not found"; }
  grep -Eiq 'belongs to port-channel' <<<"$IFOUT" && gd_die "$IFACE is now a port-channel member; check by hand"
  grep -Fiq "administratively down" <<<"$IFOUT" \
    || gd_info "$IFACE is not administratively down (the trainee may have fixed it). 'no shutdown' is still sent; it changes nothing then."
fi

# ---- change -------------------------------------------------------------------------
echo "--- Change"
# VERIFY in first dry-run on your version
gd_change_try "configure terminal ; interface $IFACE ; no shutdown ; end"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
# VERIFY in first dry-run on your version
gd_read "show interface $IFACE" || echo "  (read failed; check by hand)"
# VERIFY in first dry-run on your version
gd_read "show flogi database interface $IFACE" || echo "  (read failed; check by hand)"
echo "Mentor should see: '$IFACE is up', 'Port mode is F', description '$DESC',"
echo "  and the same pWWN(s) in the FLOGI database as in state/*flogi-before.txt."
echo "  (Right after 'no shutdown' the port may need a few seconds to log in; read again if empty.)"

gd_state_done
end_restore

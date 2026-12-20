#!/usr/bin/env bash
# GameDay 01-mds-zone-member / break.sh
# Environment: Cisco MDS (NX-OS CLI over ssh)
# Removes one member from a zone on a LAB Cisco MDS switch and activates the zoneset,
# so the host loses its paths through this fabric.
# Changes the running config only. Nothing is saved: no 'copy running-config startup-config'
# (lab rule). The manual fix and restore.sh also touch the running config only.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 01-mds-zone-member (break)
  Environment: Cisco MDS (NX-OS CLI over ssh)
  Removes one member (fcalias, pwwn or device-alias) from a zone on a LAB Cisco MDS switch,
  then activates the zoneset (and commits, when the VSAN uses enhanced zoning).
  Running config only: nothing is saved to startup-config.

Required options:
  --vsan N                          VSAN number (1-4094)
  --zone NAME                       zone name
  --member-type fcalias|pwwn|device-alias   how the member is written in the zone
                                    (smart zoning: fcalias, with its init/target role)
  --member VALUE                    the fcalias name, the pWWN (aa:bb:cc:dd:ee:ff:00:11)
                                    or the device-alias name
Optional:
  --zoneset NAME                    zoneset to activate (default: the active zoneset of the
                                    VSAN; if given, it must be the active one)

Example:
  01-mds-zone-member/break.sh --target lab-mds-b --vsan 20 --zone z_lab_host1 \
      --member-type fcalias --member lab_esx03_hba2
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
# rd_cap VAR PLACEHOLDER "command": run a read-only command and keep its output in VAR.
# Dry run: the command is only printed and VAR gets the visible placeholder.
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
# guard_note TEXT: in a dry run, show the check that --apply will make
guard_note() { [ "$APPLY" -eq 1 ] || echo "  [dry-run] guard : $*"; }
# end_break UNDO-COMMAND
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

# member_line MTYPE MEMBER: print the role of the member in 'show zone name' output on stdin
# ("init", "target", "both", or "-" when the zone has no roles); exit 1 if the member is not there.
# Lines look like "pwwn X [init]", "device-alias X [init]" or "fcalias name X vsan N [init]".
# VERIFY in first dry-run on your version: the layout of smart-zone member lines.
member_line() {
  awk -v t="$1" -v m="$2" '
    tolower($1)==t { n = ($2=="name") ? $3 : $2
      if (tolower(n)==tolower(m)) { r = tolower($NF); if (r!="init" && r!="target" && r!="both") r="-"; print r; f=1; exit } }
    END { exit !f }'
}

# ---- options ------------------------------------------------------------------------
gd_parse "$@"
gd_need vsan zone member-type member
VSAN="${OPT[vsan]}" ZONE="${OPT[zone]}" MTYPE="${OPT[member-type]}" MEMBER="${OPT[member]}"
ZONESET="${OPT[zoneset]:-}"
NAME_RE='^[A-Za-z0-9_.-]{1,64}$'
gd_match "$VSAN" '^[0-9]{1,4}$' "--vsan"
VSAN=$((10#$VSAN))
[ "$VSAN" -ge 1 ] && [ "$VSAN" -le 4094 ] || gd_die "--vsan must be 1-4094"
gd_match "$ZONE" "$NAME_RE" "--zone"
case "$MTYPE" in
  pwwn)         gd_match "$MEMBER" '^([0-9A-Fa-f]{2}:){7}[0-9A-Fa-f]{2}$' "--member (pwwn)"; MEMBER="${MEMBER,,}" ;;
  device-alias|fcalias) gd_match "$MEMBER" "$NAME_RE" "--member ($MTYPE)" ;;
  *)            gd_die "--member-type must be fcalias, pwwn or device-alias" ;;
esac
[ -z "$ZONESET" ] || gd_match "$ZONESET" "$NAME_RE" "--zoneset"

gd_target mds
gd_begin "01-mds-zone-member" "Remove $MTYPE $MEMBER from zone $ZONE (VSAN $VSAN) and activate the zoneset" "one member ($MTYPE $MEMBER) of zone $ZONE, VSAN $VSAN"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version: 'show zone status' layout (mode:, session: lines)
rd_cap ZSTATUS "<zone-status>" "show zone status vsan $VSAN"
# VERIFY in first dry-run on your version
rd_cap ZONEOUT "<zone-members>" "show zone name $ZONE vsan $VSAN"
# VERIFY in first dry-run on your version
rd_cap ACTIVE "<active-zoneset>" "show zoneset active vsan $VSAN"
guard_note "refuse if 'show zone status' shows a session other than 'none' (someone else is editing zoning)"
guard_note "refuse unless zone $ZONE exists in VSAN $VSAN and lists $MTYPE $MEMBER"
guard_note "refuse unless zone $ZONE is in the active zoneset (and --zoneset, if given, is the active one)"

MODE="<basic-or-enhanced>" ROLE="<init-or-target>"
if [ "$APPLY" -eq 1 ]; then
  if grep -Eiq 'mode:[[:space:]]*enhanced' <<<"$ZSTATUS"; then MODE=enhanced; else MODE=basic; fi
  SESSION="$(sed -n 's/.*[Ss]ession:[[:space:]]*\([^[:space:]]*\).*/\1/p' <<<"$ZSTATUS" | head -n1)"
  if [ -n "$SESSION" ] && [ "${SESSION,,}" != "none" ]; then
    printf '%s\n' "$ZSTATUS"
    gd_die "a zoning session is open in VSAN $VSAN (session: $SESSION). Someone else is editing; try later."
  fi
  grep -Fq "zone name $ZONE vsan $VSAN" <<<"$ZONEOUT" || { printf '%s\n' "$ZONEOUT"; gd_die "zone $ZONE does not exist in VSAN $VSAN"; }
  ROLE="$(member_line "$MTYPE" "$MEMBER" <<<"$ZONEOUT")" \
    || { printf '%s\n' "$ZONEOUT"; gd_die "zone $ZONE has no member '$MTYPE $MEMBER'"; }
  ACTIVE_ZS="$(sed -n 's/^[[:space:]]*zoneset name \([^[:space:]]*\) vsan .*/\1/p' <<<"$ACTIVE" | head -n1)"
  [ -n "$ACTIVE_ZS" ] || gd_die "no active zoneset in VSAN $VSAN"
  gd_match "$ACTIVE_ZS" "$NAME_RE" "active zoneset name"
  if [ -z "$ZONESET" ]; then
    ZONESET="$ACTIVE_ZS"
  elif [ "$ZONESET" != "$ACTIVE_ZS" ]; then
    gd_die "--zoneset $ZONESET is not the active zoneset ($ACTIVE_ZS). Activating another zoneset would change much more than this scenario."
  fi
  grep -Fq "zone name $ZONE vsan $VSAN" <<<"$ACTIVE" \
    || gd_die "zone $ZONE is not in the active zoneset $ZONESET, so removing a member would change nothing the trainee can see"
  gd_info "zoning mode: $MODE, active zoneset: $ZONESET, member found in zone (smart-zoning role: $ROLE)"
fi
[ -n "$ZONESET" ] || ZONESET="<active-zoneset-name>"

# Keep the zone as it was, for the debrief.
gd_snapshot zone-before "show zone name $ZONE vsan $VSAN"

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put vsan "$VSAN"
gd_state_put zone "$ZONE"
gd_state_put member-type "$MTYPE"
gd_state_put member "$MEMBER"
gd_state_put role "$ROLE"
gd_state_put zoneset "$ZONESET"
gd_state_put mode "$MODE"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
CMD="configure terminal ; zone name $ZONE vsan $VSAN ; no member $MTYPE $MEMBER ; exit ; zoneset activate name $ZONESET vsan $VSAN"
[ "$MODE" = basic ] || CMD="$CMD ; zone commit vsan $VSAN"
CMD="$CMD ; end"
[ "$APPLY" -eq 1 ] || echo "  (dry run: 'zone commit vsan $VSAN' is sent only when the VSAN uses enhanced zoning)"
GD_CHANGING=1
# VERIFY in first dry-run on your version: NX-OS runs ' ; '-separated commands in one ssh session,
# and 'zoneset activate' / 'zone commit' do not ask for confirmation.
gd_change "$CMD"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "show zone name $ZONE vsan $VSAN"
gd_read "show zone status vsan $VSAN"

UNDO="$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vsan $VSAN --zone $ZONE --member-type $MTYPE --member $MEMBER"
[ -z "${OPT[zoneset]:-}" ] || UNDO="$UNDO --zoneset $ZONESET"
end_break "$UNDO"

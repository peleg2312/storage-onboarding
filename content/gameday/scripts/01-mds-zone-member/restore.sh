#!/usr/bin/env bash
# GameDay 01-mds-zone-member / restore.sh
# Environment: Cisco MDS (NX-OS CLI over ssh)
# Puts the removed member back into the zone and activates the zoneset again.
# Changes the running config only. Nothing is saved: no 'copy running-config startup-config'
# (lab rule). The manual fix and restore.sh also touch the running config only.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 01-mds-zone-member (restore)
  Environment: Cisco MDS (NX-OS CLI over ssh)
  Adds the member back to the zone, then activates the zoneset saved by break.sh
  (and commits, when the VSAN uses enhanced zoning).
  Running config only: nothing is saved to startup-config.

Required options (the same values as break.sh):
  --vsan N  --zone NAME  --member-type fcalias|pwwn|device-alias  --member VALUE
  (the smart-zoning role init/target is taken from what break.sh saved)
Optional:
  --zoneset NAME     default: the zoneset saved by break.sh (must match it if given)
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
# st_get KEY: value saved by break.sh; in a dry run without a state file, a placeholder
st_get() {
  if [ "$APPLY" -eq 1 ] || [ -f "$(gd_statefile)" ]; then gd_state_get "$1"; else echo "<saved-$1>"; fi
}
is_ph() { case "$1" in "<"*">") return 0 ;; esac; return 1; }
# st_check KEY VALUE: refuse if break.sh saved a different value
st_check() {
  local s; s="$(st_get "$1")"
  is_ph "$s" || [ "$s" = "$2" ] || gd_die "--$1 is '$2' but break.sh saved '$s' for $TARGET"
}
end_restore() {
  echo
  if [ "$APPLY" -eq 1 ]; then echo "Restored. Check the output above."
  else echo "DRY RUN only: nothing changed. With --apply this ends with: Restored. Check the output above."; fi
}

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
gd_begin "01-mds-zone-member" "Add $MTYPE $MEMBER back to zone $ZONE (VSAN $VSAN) and activate the zoneset" "one member ($MTYPE $MEMBER) of zone $ZONE, VSAN $VSAN"

# ---- saved state --------------------------------------------------------------------
st_check vsan "$VSAN"
st_check zone "$ZONE"
st_check member-type "$MTYPE"
st_check member "$MEMBER"
# smart zoning: put the member back with the role it had (init or target)
ROLE="$(st_get role 2>/dev/null || echo -)"
case "$ROLE" in init|target|both) ROLE_ARG=" $ROLE" ;; "<"*">") ROLE_ARG=" <saved-role>" ;; *) ROLE_ARG="" ;; esac
SAVED_ZS="$(st_get zoneset)"
if [ -z "$ZONESET" ]; then
  ZONESET="$SAVED_ZS"
elif ! is_ph "$SAVED_ZS" && [ "$ZONESET" != "$SAVED_ZS" ]; then
  gd_die "--zoneset $ZONESET differs from the zoneset saved by break.sh ($SAVED_ZS)"
fi
is_ph "$ZONESET" || gd_match "$ZONESET" "$NAME_RE" "saved zoneset"

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version
rd_cap ZSTATUS "<zone-status>" "show zone status vsan $VSAN"
# VERIFY in first dry-run on your version
rd_cap ZONEOUT "<zone-members>" "show zone name $ZONE vsan $VSAN"
# VERIFY in first dry-run on your version
rd_cap ACTIVE "<active-zoneset>" "show zoneset active vsan $VSAN"
guard_note "refuse if 'show zone status' shows a session other than 'none' (someone else is editing zoning)"
guard_note "skip the member line if the trainee already put it back; skip everything if it is also active"

MODE="<basic-or-enhanced>" IN_ZONE=0 IN_ACTIVE=0
if [ "$APPLY" -eq 1 ]; then
  if grep -Eiq 'mode:[[:space:]]*enhanced' <<<"$ZSTATUS"; then MODE=enhanced; else MODE=basic; fi
  SESSION="$(sed -n 's/.*[Ss]ession:[[:space:]]*\([^[:space:]]*\).*/\1/p' <<<"$ZSTATUS" | head -n1)"
  if [ -n "$SESSION" ] && [ "${SESSION,,}" != "none" ]; then
    printf '%s\n' "$ZSTATUS"
    gd_die "a zoning session is open in VSAN $VSAN (session: $SESSION). Ask who is editing, then run restore again."
  fi
  grep -Fq "zone name $ZONE vsan $VSAN" <<<"$ZONEOUT" || { printf '%s\n' "$ZONEOUT"; gd_die "zone $ZONE does not exist in VSAN $VSAN any more; fix by hand"; }
  if member_line "$MTYPE" "$MEMBER" <<<"$ZONEOUT" >/dev/null; then IN_ZONE=1; fi
  # Inside the active zoneset, look only at the lines of this zone.
  if awk -v z="zone name $ZONE vsan $VSAN" -v m="$( [ "$MTYPE" = fcalias ] && echo "$MEMBER" || echo "$MTYPE $MEMBER" )" '
       index($0, "zone name ") { inz = (index($0, z) > 0); next }
       inz && index(tolower($0), tolower(m)) { f = 1 }
       END { exit !f }' <<<"$ACTIVE"; then IN_ACTIVE=1; fi
  gd_info "zoning mode: $MODE, member in zone: $IN_ZONE, member in active zoneset: $IN_ACTIVE"
fi

# ---- change -------------------------------------------------------------------------
echo "--- Change"
if [ "$APPLY" -eq 1 ] && [ "$IN_ZONE" -eq 1 ] && [ "$IN_ACTIVE" -eq 1 ]; then
  gd_info "the member is already back in the zone and in the active zoneset (the trainee fixed it). No change sent."
else
  CMD="configure terminal"
  [ "$IN_ZONE" -eq 1 ] || CMD="$CMD ; zone name $ZONE vsan $VSAN ; member $MTYPE $MEMBER$ROLE_ARG ; exit"
  CMD="$CMD ; zoneset activate name $ZONESET vsan $VSAN"
  [ "$MODE" = basic ] || CMD="$CMD ; zone commit vsan $VSAN"
  CMD="$CMD ; end"
  [ "$APPLY" -eq 1 ] || echo "  (dry run: 'zone commit vsan $VSAN' is sent only when the VSAN uses enhanced zoning)"
  # VERIFY in first dry-run on your version: one ssh session, ' ; '-separated, no confirmation prompt
  gd_change_try "$CMD"
fi

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "show zone name $ZONE vsan $VSAN" || echo "  (read failed; check by hand)"
gd_read "show zoneset active vsan $VSAN" || echo "  (read failed; check by hand)"
echo "Mentor should see: '$MTYPE $MEMBER$ROLE_ARG' in zone $ZONE, and the zone in active zoneset $ZONESET"
echo "  with the member marked '*' once the port is logged in. Compare with state/*zone-before.txt."
echo "  In vCenter (Host > Configure > Storage Devices > Paths) the paths through this fabric come back; Rescan Storage if needed."

gd_state_done
end_restore

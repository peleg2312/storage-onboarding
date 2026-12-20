#!/usr/bin/env bash
# SAN GameDay: shared library for the break/restore scripts.
#
# Environments: Cisco MDS (ssh), NetApp ONTAP (ssh), PowerFlex (scli), OpenShift (oc),
# vCenter (VMware PowerCLI run by pwsh, vCenter only, never an ESXi host),
# PowerMax (Unisphere for PowerMax REST, with curl; python3 reads the JSON answers).
# The PowerMax is a PRODUCTION array, not a lab array: the pmax scenario only ever touches one
# dedicated GameDay storage group of the lab test cluster (name and masking view checked).
#
# Safety model
#   1. Lab only: --target must name a line in lab-targets.conf, and the kind must match.
#   2. A deny list (prod-deny.conf) is checked first: any target name, address or identity
#      that contains a line there is refused, whatever lab-targets.conf says. Object names
#      (VM names, OpenShift namespaces, PowerMax storage groups) are checked against it too.
#   3. Dry run by default: without --apply the script only prints the commands it would
#      run, and connects to nothing.
#   4. With --apply: an interactive terminal is required, the script reads the system's
#      own name and refuses if it is not the identity written in lab-targets.conf
#      (MDS switchname, ONTAP cluster name, PowerFlex cluster name, the API URL that oc is
#      logged in to, for vCenter $global:DefaultVIServer.Name inside the PowerCLI
#      session, for PowerMax the symmetrixId Unisphere returns for the 12-digit SID),
#      then asks you to type the target name.
#   5. Each scenario touches ONE named object (a zone member, a port, a LIF, a volume, a
#      PVC, a VM disk, a VM snapshot, a storage group) and refuses anything wider.
#   6. break.sh saves what restore.sh needs under state/. A second break on the same
#      scenario and target is refused until restore.sh has run.
#   7. Everything that runs with --apply is logged to gameday.log.
#
# Scripts in this folder only change lab systems. Never point lab-targets.conf at production.

set -euo pipefail

GD_HOME="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GD_CONF="${GD_CONF:-$GD_HOME/lab-targets.conf}"
GD_DENY="${GD_DENY:-$GD_HOME/prod-deny.conf}"
GD_STATE="${GD_STATE:-$GD_HOME/state}"
GD_LOG="${GD_LOG:-$GD_HOME/gameday.log}"
GD_SSH="${GD_SSH:-ssh -o BatchMode=no -o ConnectTimeout=10}"
GD_PWSH="${GD_PWSH:-pwsh}"

APPLY=0
TARGET=""
SCEN=""
T_KIND="" T_ADDR="" T_ID="" T_PAT=""
declare -A OPT=()

gd_die()  { echo "GAMEDAY STOP: $*" >&2; exit 1; }
gd_info() { echo "GAMEDAY: $*"; }
gd_log()  { [ "$APPLY" -eq 1 ] && printf '%s %s %s %s\n' "$(date '+%F %T')" "${USER:-?}" "$TARGET" "$*" >> "$GD_LOG" || true; }

gd_usage_common() {
  cat <<'U'
Common options:
  --target NAME   lab system from lab-targets.conf (required)
  --apply         really run the commands (default: dry run, prints only)
  --dry-run       print only (the default)
U
}

# gd_parse "$@" : fills TARGET, APPLY and OPT[key]=value for every --key value
gd_parse() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --apply)   APPLY=1; shift ;;
      --dry-run) APPLY=0; shift ;;
      --target)  [ $# -ge 2 ] || gd_die "--target needs a value"; TARGET="$2"; shift 2 ;;
      -h|--help) usage; exit 0 ;;
      --*)       [ $# -ge 2 ] || gd_die "$1 needs a value"; OPT["${1#--}"]="$2"; shift 2 ;;
      *)         gd_die "unknown argument: $1" ;;
    esac
  done
  [ -n "$TARGET" ] || { usage; gd_die "--target is required"; }
}

gd_need() { local k; for k in "$@"; do [ -n "${OPT[$k]:-}" ] || gd_die "--$k is required"; done; }

# gd_match VALUE REGEX NAME : refuse values with an unexpected shape
gd_match() { [[ "$1" =~ $2 ]] || gd_die "$3 has an unexpected format: '$1'"; }

# gd_deny_value VALUE WHAT : refuse a value that contains any prod-deny.conf entry
gd_deny_value() {
  local line
  [ -f "$GD_DENY" ] || return 0
  while read -r line; do
    line="${line%%#*}"; line="$(echo "$line" | xargs)"; [ -n "$line" ] || continue
    case "$1" in *"$line"*) gd_die "$2 '$1' matches deny list entry '$line'";; esac
  done < "$GD_DENY"
}

# gd_env_name KIND : the environment in words
gd_env_name() {
  case "$1" in
    mds)   echo "Cisco MDS (NX-OS CLI over ssh)" ;;
    ontap) echo "NetApp ONTAP (cluster shell over ssh)" ;;
    pflex) echo "PowerFlex (scli)" ;;
    ocp)   echo "OpenShift (oc)" ;;
    vc)    echo "vCenter (VMware PowerCLI in pwsh, vCenter only, never ESXi)" ;;
    pmax)  echo "PowerMax (Unisphere for PowerMax REST over curl; production array, GameDay SG only)" ;;
    *)     echo "$1" ;;
  esac
}

# gd_target KIND : load the target line and run all lab checks
# lab-targets.conf line: NAME KIND ADDRESS IDENTITY [PATTERN]
#   PATTERN: kind vc   -> required, bash regex every VM name must match (lab VMs only)
#            kind pmax -> REQUIRED, bash regex every storage group name must match (the GameDay SG only;
#                         its masking view and parent SG must match it too)
#            kind ocp  -> optional, bash regex every namespace must match
#   ADDRESS:  kind pmax -> the Unisphere base URL, https://[user@]host[:port] (no password, ever)
#   IDENTITY: kind pmax -> the array's 12-digit SID (Symmetrix ID)
gd_target() {
  local want="$1" line name kind addr id pat
  [ -f "$GD_CONF" ] || gd_die "no $GD_CONF. Copy lab-targets.example.conf and list your LAB systems only."
  gd_deny_value "$TARGET" "target"
  line="$(grep -v '^[[:space:]]*#' "$GD_CONF" | awk -v t="$TARGET" '$1==t' | head -n1 || true)"
  [ -n "$line" ] || gd_die "target '$TARGET' is not in $GD_CONF"
  read -r name kind addr id pat <<<"$line"
  [ "$kind" = "$want" ] || gd_die "target '$TARGET' is kind '$kind', this scenario needs '$want'"
  [ -n "$addr" ] && [ -n "$id" ] || gd_die "line for '$TARGET' needs: NAME KIND ADDRESS IDENTITY"
  gd_deny_value "$addr" "address of '$TARGET'"
  gd_deny_value "$id" "identity of '$TARGET'"
  if [ "$kind" = vc ]; then
    [ -n "${pat:-}" ] || gd_die "line for vc target '$TARGET' needs a 5th field: the regex lab VM names must match (for example ^gd-lab-)"
    [ "$pat" != ".*" ] && [ "$pat" != "^.*" ] && [ "$pat" != "." ] || gd_die "the VM name pattern of '$TARGET' matches every VM; write one that matches lab VMs only"
  fi
  if [ "$kind" = pmax ]; then
    [[ "$id" =~ ^[0-9]{12}$ ]] || gd_die "IDENTITY of pmax target '$TARGET' must be the array's full 12-digit SID, not '$id'"
    [ -n "${pat:-}" ] || gd_die "line for pmax target '$TARGET' needs a 5th field: the regex lab storage group names must match (for example ^gd_lab_)"
    [ "$pat" != ".*" ] && [ "$pat" != "^.*" ] && [ "$pat" != "." ] || gd_die "the storage group pattern of '$TARGET' matches every storage group; write one that matches the GameDay SG only"
    [[ "$addr" =~ ^https://([A-Za-z0-9_.-]+@)?[A-Za-z0-9.-]+(:[0-9]{1,5})?/?$ ]] \
      || gd_die "ADDRESS of pmax target '$TARGET' must be the Unisphere URL https://[user@]host[:port], not '$addr'"
  fi
  T_KIND="$kind" T_ADDR="$addr" T_ID="$id" T_PAT="${pat:-}"
}

# gd_exec "command" : run one command on the target (no dry-run logic here)
gd_exec() {
  case "$T_KIND" in
    mds|ontap) $GD_SSH "$T_ADDR" "$1" ;;
    pflex) if [ "$T_ADDR" = "local" ]; then bash -c "$1"; else $GD_SSH "$T_ADDR" "$1"; fi ;;
    pmax) gd_die "kind pmax runs through gd_pmax_get / gd_pmax_put (Unisphere REST), not gd_exec" ;;
    ocp) bash -c "$1" ;;
    vc) gd_die "kind vc runs through gd_pwsh, not gd_exec" ;;
    *) gd_die "unknown kind $T_KIND" ;;
  esac
}

# gd_read "command" : a read-only command. Dry run: printed only.
gd_read() {
  if [ "$APPLY" -eq 0 ]; then echo "  [dry-run] read : $1"; return 0; fi
  gd_log "READ $1"; gd_exec "$1"
}

# gd_change "command" : a change. Dry run: printed only. Apply: logged, run, stop on error.
gd_change() {
  if [ "$APPLY" -eq 0 ]; then echo "  [dry-run] change: $1"; return 0; fi
  gd_log "CHANGE $1"; echo "  >> $1"; gd_exec "$1"
}

# gd_change_try "command" : like gd_change but goes on after an error (used by restore)
gd_change_try() {
  if [ "$APPLY" -eq 0 ]; then echo "  [dry-run] change: $1"; return 0; fi
  gd_log "CHANGE(try) $1"; echo "  >> $1"; gd_exec "$1" || echo "  (command failed; it may already be in the wanted state, check below)"
}

# gd_identity : read the system's own name and compare with lab-targets.conf
gd_identity() {
  local got=""
  case "$T_KIND" in
    mds)   got="$(gd_exec 'show switchname' | tr -d '\r' | xargs)" ;;
    ontap) got="$(gd_exec 'cluster identity show -fields name' | tr -d '\r' | awk 'NF==1{print $1}' | tail -n1)" ;;
    pflex) got="$(gd_exec 'scli --query_cluster' | tr -d '\r' | sed -n 's/.*Name: *\([^ ,]*\).*/\1/p' | head -n1)" ;;
    ocp)   got="$(oc whoami --show-server 2>/dev/null || true)"; [ "$got" = "$T_ADDR" ] || gd_die "oc is logged in to '$got', not $T_ADDR"; got="$T_ID" ;;
    vc)    command -v "$GD_PWSH" >/dev/null 2>&1 || gd_die "$GD_PWSH (PowerShell 7) is not installed on this machine"
           gd_info "vCenter identity is checked inside the PowerCLI session, before any change:"
           gd_info "  \$global:DefaultVIServer.Name must be '$T_ID' and the server must be a vCenter"
           return 0 ;;
    pmax)  gd_pmax_login
           local body
           body="$(gd_pmax_get "")" || gd_die "identity check failed: GET $(gd_pmax_url "") did not answer for array $T_ID"
           got="$(gd_pmax_json symmetrix <<<"$body" | sed -n 's/^sid=//p')" ;;
  esac
  [ "$got" = "$T_ID" ] || gd_die "identity check failed: system says '$got', lab-targets.conf says '$T_ID'"
  gd_info "identity check passed: $T_KIND '$got'"
}

# gd_begin SCENARIO TITLE [OBJECT] : print the plan header; with --apply confirm and check identity
gd_begin() {
  SCEN="$1"
  echo "=== GameDay $1 on $TARGET ($T_KIND $T_ADDR) ==="
  echo "    Environment : $(gd_env_name "$T_KIND")"
  [ -z "${3:-}" ] || echo "    Touches only: $3"
  echo "    $2"
  if [ "$APPLY" -eq 0 ]; then
    echo "    DRY RUN: nothing will connect or change. Add --apply to run."
    return 0
  fi
  [ -t 0 ] || gd_die "--apply needs an interactive terminal"
  gd_identity
  local ans
  read -r -p "Type the target name ($TARGET) to apply: " ans
  [ "$ans" = "$TARGET" ] || gd_die "confirmation did not match, nothing changed"
  mkdir -p "$GD_STATE"
}

gd_statefile() { echo "$GD_STATE/${SCEN}__${TARGET}.state"; }

# gd_state_new : break refuses if a previous break was not restored
gd_state_new() {
  [ "$APPLY" -eq 1 ] || return 0
  local f; f="$(gd_statefile)"
  [ ! -e "$f" ] || gd_die "$f exists: this fault is already active. Run restore.sh first."
  : > "$f"
}
gd_state_put() { [ "$APPLY" -eq 1 ] || return 0; printf '%s=%s\n' "$1" "$2" >> "$(gd_statefile)"; }
# gd_state_get KEY : read a value without sourcing the file
gd_state_get() {
  local f; f="$(gd_statefile)"
  [ -f "$f" ] || gd_die "no saved state $f. Was break.sh run with --apply on this target?"
  grep -m1 "^$1=" "$f" | cut -d= -f2- || true
}
gd_state_done() {
  [ "$APPLY" -eq 1 ] || return 0
  local f; f="$(gd_statefile)"; mkdir -p "$GD_STATE/done"
  mv "$f" "$GD_STATE/done/$(basename "$f").$(date +%Y%m%d-%H%M%S)"
}
# gd_snapshot NAME "command" : keep a read-only output next to the state, for the debrief
gd_snapshot() {
  if [ "$APPLY" -eq 0 ]; then echo "  [dry-run] read : $2"; return 0; fi
  gd_log "READ $2"; gd_exec "$2" | tee "$GD_STATE/${SCEN}__${TARGET}.$1.txt"
}

# ---- OpenShift (kind ocp) -------------------------------------------------------------
# gd_ocp_namespace NS : the lab namespace guard. The namespace must be a plain name, must
# not look like a system or production namespace, must match the target's optional
# PATTERN, and (checked with --apply) must carry the label gameday=true.
gd_ocp_namespace() {
  local ns="$1" lbl
  gd_match "$ns" '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' "--namespace"
  case "$ns" in
    default|kube-*|openshift*) gd_die "namespace '$ns' is a system namespace; use the dedicated GameDay lab namespace" ;;
  esac
  case "$ns" in
    *prod*|*prd*) gd_die "namespace '$ns' looks like a production name; refused" ;;
  esac
  gd_deny_value "$ns" "namespace"
  if [ -n "$T_PAT" ]; then
    [[ "$ns" =~ $T_PAT ]] || gd_die "namespace '$ns' does not match the lab pattern '$T_PAT' of $TARGET"
  fi
  if [ "$APPLY" -eq 1 ]; then
    # VERIFY in first dry-run on your version: your oc user may read this namespace object
    lbl="$(gd_read "oc get namespace $ns -o jsonpath='{.metadata.labels.gameday}'" | tr -d '\r')" \
      || gd_die "cannot read namespace $ns"
    [ "$lbl" = "true" ] || gd_die "namespace '$ns' has no label gameday=true. Create the lab namespace and label it once: oc label namespace $ns gameday=true"
    gd_info "namespace $ns carries gameday=true"
  else
    echo "  [dry-run] guard : refuse unless namespace $ns carries the label gameday=true"
  fi
}

# ---- vCenter (kind vc) ----------------------------------------------------------------
# gd_vc_vm NAME : a lab VM name: plain characters only, matches the target's PATTERN,
# not on the deny list. PowerCLI checks again inside the session.
gd_vc_vm() {
  gd_match "$1" '^[A-Za-z0-9_.-]{1,80}$' "--vm (plain lab VM names only: letters, digits, _ . -)"
  [[ "$1" =~ $T_PAT ]] || gd_die "VM '$1' does not match the lab VM pattern '$T_PAT' of $TARGET"
  gd_deny_value "$1" "VM"
}

# gd_pwsh SCRIPT.ps1 ARGS... : run one PowerCLI script in one pwsh session (connect,
# identity check, work, disconnect). Dry run: printed only, nothing starts.
# The script gets -Server, -ExpectName and -VMPattern from lab-targets.conf, and -Apply.
gd_pwsh() {
  local ps1="$1"; shift
  local cmd=("$GD_PWSH" -NoLogo -NoProfile -File "$ps1" -Server "$T_ADDR" -ExpectName "$T_ID" -VMPattern "$T_PAT" "$@" -Apply)
  if [ "$APPLY" -eq 0 ]; then
    printf '  [dry-run] pwsh  :'; printf ' %q' "${cmd[@]}"; echo
    return 0
  fi
  gd_log "PWSH $(printf '%q ' "${cmd[@]}")"
  "${cmd[@]}"
}

# ---- PowerMax (kind pmax) -------------------------------------------------------------
# gd_pmax_sg NAME : a GameDay storage group name: plain characters only, matches the target's
# REQUIRED PATTERN, not on the deny list. The array's SID always comes from lab-targets.conf.
# The array is production: break.sh also checks the SG's masking view and parent (gd_pmax_lab_name).
gd_pmax_sg() {
  gd_match "$1" '^[A-Za-z0-9_-]{1,64}$' "--sg (plain storage group names only: letters, digits, _ -)"
  [[ "$1" =~ $T_PAT ]] || gd_die "storage group '$1' does not match the GameDay SG pattern '$T_PAT' of $TARGET"
  gd_deny_value "$1" "storage group"
}

# ---- PowerMax REST (Unisphere for PowerMax, curl) -----------------------------------
# The PowerMax is production. Nothing here is generic: one GET of the array (identity), GETs of
# one storage group (and of its parent, for the guard), one PUT of that storage group.
# Settings (environment):
#   GD_PMAX_API       Unisphere REST version in the URL (default 100 = Unisphere 10.0).
#                     VERIFY in first dry-run on your version: 92 for 9.2, 100 for 10.0, ...
#   GD_PMAX_USER      Unisphere user; default: the user@ part of ADDRESS in lab-targets.conf.
#   GD_PMAX_PASSWORD  its password; if unset the script asks (never stored, never on a command line:
#                     curl reads it from stdin with -K -).
#   GD_PMAX_CACERT    CA file for the Unisphere certificate. TLS is always verified (no -k).
GD_PMAX_API="${GD_PMAX_API:-100}"
GD_CURL="${GD_CURL:-curl}"
PM_USER="" PM_PASS=""

# gd_pmax_url REST : the full URL of REST under the array, for example /storagegroup/NAME
gd_pmax_url() {
  local host="${T_ADDR#https://}"; host="${host#*@}"; host="${host%/}"
  echo "https://$host/univmax/restapi/$GD_PMAX_API/sloprovisioning/symmetrix/$T_ID$1"
}

# gd_pmax_login : Basic auth user and password, from the environment or the target line, asked once
gd_pmax_login() {
  [[ "$GD_PMAX_API" =~ ^[0-9]{2,3}$ ]] || gd_die "GD_PMAX_API must be the Unisphere REST version, for example 100, not '$GD_PMAX_API'"
  command -v "$GD_CURL" >/dev/null 2>&1 || gd_die "$GD_CURL is not installed on this machine"
  command -v python3 >/dev/null 2>&1 || gd_die "python3 is needed to read the Unisphere JSON answers"
  [ -n "$PM_USER" ] && [ -n "$PM_PASS" ] && return 0
  local a="${T_ADDR#https://}"
  PM_USER="${GD_PMAX_USER:-}"
  if [ -z "$PM_USER" ] && [[ "$a" == *@* ]]; then PM_USER="${a%%@*}"; fi
  [ -n "$PM_USER" ] || read -r -p "Unisphere user for $TARGET: " PM_USER
  PM_PASS="${GD_PMAX_PASSWORD:-}"
  if [ -z "$PM_PASS" ]; then read -r -s -p "Unisphere password for $PM_USER: " PM_PASS; echo; fi
  [ -n "$PM_USER" ] && [ -n "$PM_PASS" ] || gd_die "no Unisphere user or password"
}

# gd_pmax_call METHOD URL [JSON] : one REST call. Prints the body; returns 1 on HTTP >= 300.
# The password goes to curl on stdin (-K -), so it never shows in ps or in the log.
gd_pmax_call() {
  local m="$1" url="$2" body="${3:-}" out code u p
  local -a args=(-sS -K - -X "$m" -H 'Accept: application/json' --connect-timeout 10 --max-time 120 -w '\n%{http_code}')
  [ -z "${GD_PMAX_CACERT:-}" ] || args+=(--cacert "$GD_PMAX_CACERT")
  [ -z "$body" ] || args+=(-H 'Content-Type: application/json' --data-binary "$body")
  u="${PM_USER//\\/\\\\}"; u="${u//\"/\\\"}"; p="${PM_PASS//\\/\\\\}"; p="${p//\"/\\\"}"
  out="$(printf 'user = "%s:%s"\n' "$u" "$p" | "$GD_CURL" "${args[@]}" "$url")" || { echo "curl $m $url failed" >&2; return 1; }
  code="${out##*$'\n'}"; out="${out%$'\n'*}"
  [ "$code" = "$out" ] && out=""
  if ! [[ "$code" =~ ^2[0-9][0-9]$ ]]; then
    printf 'HTTP %s from %s %s: %s\n' "$code" "$m" "$url" "${out:0:600}" >&2
    return 1
  fi
  printf '%s\n' "$out"
}

# gd_pmax_get REST : a read. Dry run: printed only.
gd_pmax_get() {
  local url; url="$(gd_pmax_url "$1")"
  if [ "$APPLY" -eq 0 ]; then echo "  [dry-run] read  : curl GET $url"; return 0; fi
  gd_log "READ GET $url"; gd_pmax_call GET "$url"
}

# gd_pmax_put REST JSON : a change. Dry run: printed only. Apply: logged, run, non-zero on error.
gd_pmax_put() {
  local url; url="$(gd_pmax_url "$1")"
  if [ "$APPLY" -eq 0 ]; then echo "  [dry-run] change: curl PUT $url $2"; return 0; fi
  gd_log "CHANGE PUT $url $2"; echo "  >> PUT $url $2"
  gd_pmax_call PUT "$url" "$2" >/dev/null
}

# gd_pmax_json KIND : read one Unisphere JSON answer on stdin, print plain key=value lines.
#   KIND symmetrix    -> sid=
#   KIND storagegroup -> id= vols= nchild= child= parent= mv= io= mb=   (lists comma separated)
# io/mb are NOLIMIT when there is no host I/O limit, as in _hiol() of the Python runner.
# Values are reduced to [A-Za-z0-9_.,-] so nothing odd reaches bash.
gd_pmax_json() {
  python3 -I -c '
import json, re, sys
kind = sys.argv[1]
try:
    d = json.load(sys.stdin)
except ValueError:
    print("error=not-json"); sys.exit(0)
clean = lambda v: re.sub(r"[^A-Za-z0-9_.,-]", "?", str(v))
def lst(v):
    if v in (None, ""):
        return []
    return [str(x.get("storageGroupId", x) if isinstance(x, dict) else x) for x in (v if isinstance(v, list) else [v])]
if not isinstance(d, dict):
    print("error=not-an-object"); sys.exit(0)
if kind == "symmetrix":
    print("sid=" + clean(d.get("symmetrixId", "")))
    sys.exit(0)
# VERIFY in first dry-run on your version: these field names of GET .../storagegroup/NAME
#   (storageGroupId, num_of_vols, num_of_child_sgs, child_storage_group, parent_storage_group,
#   maskingview, hostIOLimit.host_io_limit_io_sec / host_io_limit_mb_sec)
h = d.get("hostIOLimit") or {}
print("id=" + clean(d.get("storageGroupId", "")))
print("vols=" + clean(d.get("num_of_vols") or 0))
print("nchild=" + clean(d.get("num_of_child_sgs") or 0))
print("child=" + clean(",".join(lst(d.get("child_storage_group")))))
print("parent=" + clean(",".join(lst(d.get("parent_storage_group")))))
print("mv=" + clean(",".join(lst(d.get("maskingview")))))
print("io=" + clean(h.get("host_io_limit_io_sec") or "NOLIMIT"))
print("mb=" + clean(h.get("host_io_limit_mb_sec") or "NOLIMIT"))
' "$1"
}

# gd_pmax_sg_read NAME PREFIX : GET one storage group and set PREFIX_id, PREFIX_vols, PREFIX_nchild,
# PREFIX_child, PREFIX_parent, PREFIX_mv, PREFIX_io, PREFIX_mb. Apply only. Stops when the SG
# is missing or the answer is not that SG.
gd_pmax_sg_read() {
  local name="$1" pre="$2" body k v
  body="$(gd_pmax_get "/storagegroup/$name")" || gd_die "cannot read storage group $name on array $T_ID (missing? no rights?)"
  for k in id vols nchild child parent mv io mb; do printf -v "${pre}_$k" '%s' ""; done
  while IFS='=' read -r k v; do
    case "$k" in
      error) gd_die "the answer for storage group $name is not JSON ($v); not changing anything" ;;
      id|vols|nchild|child|parent|mv|io|mb) printf -v "${pre}_$k" '%s' "$v" ;;
    esac
  done < <(gd_pmax_json storagegroup <<<"$body")
  v="${pre}_id"
  [ "${!v}" = "$name" ] || gd_die "the answer for $name does not look like that storage group (storageGroupId '${!v}'); not changing anything"
}

# gd_pmax_lab_name NAME WHAT : a related name (parent SG, masking view) must match the same lab
# PATTERN as the storage group, and not be on the deny list. The PowerMax is production.
gd_pmax_lab_name() {
  [[ "$1" =~ ^[A-Za-z0-9_.-]{1,64}$ ]] || gd_die "$2 '$1' has an unexpected format; refused"
  [[ "$1" =~ $T_PAT ]] || gd_die "$2 '$1' does not match the GameDay pattern '$T_PAT' of $TARGET: it may expose the SG to a non-lab host; refused"
  gd_deny_value "$1" "$2"
}

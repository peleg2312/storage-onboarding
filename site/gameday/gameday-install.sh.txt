#!/usr/bin/env bash
# SAN GameDay installer: unpacks the GameDay scripts into ./gameday
# Usage: bash gameday-install.sh.txt   (in an empty folder on the lab jump host)
# The .txt ending is only for the download; bash runs the file as it is.
# It only writes files under ./gameday. It runs no break or restore script and
# connects to nothing.
set -euo pipefail
[ ! -e gameday ] || { echo "./gameday already exists, move it away first" >&2; exit 1; }
mkdir -p gameday
cat > 'gameday/lib.sh' <<'GDEOF_00'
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
GDEOF_00
chmod +x 'gameday/lib.sh'
cat > 'gameday/lib-vc.ps1' <<'GDEOF_01'
# SAN GameDay: shared PowerCLI helpers for the vCenter scenarios (09, 10).
# Environment: vCenter, through VMware PowerCLI in pwsh. Never connects to an ESXi host.
#
# The scenario .ps1 files dot-source this file. break.sh / restore.sh start them through
# lib.sh (gd_pwsh) only with --apply, after the bash checks passed (lab-targets.conf,
# prod-deny.conf, VM name pattern, interactive terminal, typed target name).
# Do not run the .ps1 files by hand.
#
# Identity check (Gd-Connect): after Connect-VIServer, $global:DefaultVIServer.Name must
# equal the IDENTITY of the target line in lab-targets.conf, and the server must be a
# vCenter. Otherwise the script disconnects and stops before any read of a VM.
# No password is stored: Get-Credential asks for the lab account every run.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Gd-Info([string]$Message) { Write-Host "GAMEDAY: $Message" }

function Gd-Disconnect {
  $v = Get-Variable -Name DefaultVIServer -Scope Global -ErrorAction SilentlyContinue
  if ($v -and $v.Value) {
    Disconnect-VIServer -Server $v.Value -Force -Confirm:$false -ErrorAction SilentlyContinue | Out-Null
  }
}

function Gd-Exit([int]$Code) {
  Gd-Disconnect
  exit $Code
}

function Gd-Die([string]$Message) {
  Write-Host "GAMEDAY STOP: $Message"
  Gd-Exit 1
}

function Gd-RequireApply([bool]$Apply) {
  if (-not $Apply) {
    Write-Host "Run this through break.sh / restore.sh. They add -Apply only after the lab checks."
    exit 1
  }
}

function Gd-Connect([string]$Server, [string]$ExpectName) {
  if (-not (Get-Module -ListAvailable -Name VMware.VimAutomation.Core)) {
    Gd-Die "VMware PowerCLI (module VMware.VimAutomation.Core) is not installed for pwsh on this machine"
  }
  Import-Module VMware.VimAutomation.Core -ErrorAction Stop | Out-Null
  # Certificate handling follows your own PowerCLI configuration (Get-PowerCLIConfiguration).
  # This script does not change it.
  $cred = Get-Credential -Message "Lab vCenter account for $Server (used for this run only, not stored)"
  if (-not $cred) { Gd-Die "no credentials given" }
  try {
    $null = Connect-VIServer -Server $Server -Credential $cred -ErrorAction Stop
  } catch {
    Gd-Die "cannot connect to $Server : $($_.Exception.Message)"
  }
  $name = "$($global:DefaultVIServer.Name)"
  if ($name -cne $ExpectName) {
    Gd-Die "identity check failed: `$global:DefaultVIServer.Name is '$name', lab-targets.conf says '$ExpectName'"
  }
  # VERIFY in first dry-run on your version: ProductLine is 'vpx' for vCenter, 'embeddedEsx' for an ESXi host
  $line = "$($global:DefaultVIServer.ProductLine)"
  if ($line -cne 'vpx') {
    Gd-Die "$Server is not a vCenter (ProductLine '$line'). GameDay talks to vCenter only, never to an ESXi host."
  }
  Gd-Info "identity check passed: vCenter '$name'"
}

# Gd-LabVM NAME PATTERN [-NeedPoweredOn] : exactly one VM with that exact name, matching the
# lab pattern, not a template; with -NeedPoweredOn it must be running.
function Gd-LabVM([string]$Name, [string]$Pattern, [switch]$NeedPoweredOn) {
  if (-not $Pattern) { Gd-Die "no lab VM pattern given" }
  if ($Name -cnotmatch $Pattern) { Gd-Die "VM '$Name' does not match the lab VM pattern '$Pattern'" }
  $found = @(Get-VM -Name $Name -ErrorAction SilentlyContinue | Where-Object { $_.Name -ceq $Name })
  if ($found.Count -eq 0) { Gd-Die "no VM named '$Name' in this vCenter" }
  if ($found.Count -gt 1) { Gd-Die "$($found.Count) VMs are named '$Name'; give the lab VM a unique name" }
  $vm = $found[0]
  if ($vm.ExtensionData.Config.Template) { Gd-Die "'$Name' is a template; refused" }
  if ($NeedPoweredOn -and "$($vm.PowerState)" -ne 'PoweredOn') {
    Gd-Die "VM '$Name' is $($vm.PowerState). Power it on first, so the trainee can see the effect."
  }
  return $vm
}

# Gd-StatePut FILE KEY VALUE : append one key=value line to the state file break.sh created
function Gd-StatePut([string]$File, [string]$Key, [string]$Value) {
  if ($Value -match "[`r`n]") { Gd-Die "state value for $Key has a line break" }
  Add-Content -LiteralPath $File -Value "$Key=$Value"
}
GDEOF_01
cat > 'gameday/lab-targets.example.conf' <<'GDEOF_02'
# GameDay lab targets. Copy to lab-targets.conf and list LAB systems only.
# One line per system:   NAME   KIND   ADDRESS   IDENTITY   [PATTERN]
#   KIND      mds | ontap | pflex | ocp | vc | pmax
#   ADDRESS   mds/ontap: user@host for ssh
#             pflex: "local" when you run on the MDM, or user@host
#             ocp  : the API URL that `oc whoami --show-server` prints
#             vc   : the vCenter address you pass to Connect-VIServer (a vCenter, never an ESXi host)
#             pmax : the Unisphere for PowerMax URL, https://[user@]host[:port] (REST over curl; the
#                    password comes from GD_PMAX_PASSWORD or is asked, never written here).
#                    The PowerMax is a PRODUCTION array, not a lab array: scenario 11 only touches the
#                    dedicated GameDay storage group of the lab test cluster, never anything else.
#   IDENTITY  the name the system reports about itself, checked before every --apply:
#             mds: show switchname | ontap: cluster name | pflex: cluster name in scli --query_cluster
#             ocp: any label | vc: what $global:DefaultVIServer.Name shows after Connect-VIServer
#             pmax: the array's full 12-digit SID; Unisphere must return it as symmetrixId
#   PATTERN   vc : REQUIRED. A regex every VM name must match (lab VMs only), for example ^gd-lab-
#                  Keep it simple (letters, ^, -, |, ( )): bash and PowerShell both read it.
#             pmax: REQUIRED. A regex every storage group name must match: the dedicated GameDay SG only,
#                   for example ^gd_lab_ . Its masking view (and a parent SG, if any) must match it too,
#                   and the SG must be in exactly one masking view, or break.sh refuses.
#             ocp: optional. A regex every GameDay namespace must match, for example ^gd-
#             No spaces in any field.
#
# lab-mds       mds    admin@10.0.0.11                    lab-mds
# lab-ontap     ontap  admin@10.0.0.21                    labcluster01
# lab-pflex     pflex  local                              lab-pflex
# lab-ocp       ocp    https://api.lab-ocp.lab.local:6443 lab-ocp              ^gd-
# lab-vc        vc     lab-vc01.lab.local                 lab-vc01.lab.local   ^gd-lab-
# lab-pmax      pmax   https://gdadmin@unisphere01.lab.local:8443 000197900123 ^gd_lab_
GDEOF_02
cat > 'gameday/prod-deny.example.conf' <<'GDEOF_03'
# Copy to prod-deny.conf. Any target whose NAME, ADDRESS or IDENTITY contains one of
# these strings is refused, even if it is listed in lab-targets.conf. The same check
# runs on VM names (vCenter scenarios), namespace names (OpenShift scenarios) and
# storage group names (PowerMax scenarios).
# Put production switch names, cluster names, vCenter names, VM name prefixes,
# API hostnames, production SG name prefixes and the SIDs of PowerMax arrays GameDay must never
# touch. The PowerMax that holds the dedicated GameDay SG is production too: do not list its SID
# (the pmax line would be refused); its guard is the SG / masking view PATTERN in lab-targets.conf.
# Parts of names are enough.
# prd-
# core-mds
# api.prod-ocp
# vc-prod
GDEOF_03
cat > 'gameday/README.md' <<'GDEOF_04'
# SAN GameDay scripts

GameDay is a hands-on drill for the storage team. A mentor injects one known fault into
**one named object of a lab system** with `break.sh`. The trainee gets only the symptoms
(from the GameDay page of the onboarding site), finds the cause and fixes it by hand.
At the end the mentor runs `restore.sh`: it puts back exactly what `break.sh` changed, or
notices that the trainee already fixed it and only closes the saved state.

There are 11 scenarios, in six environments: Cisco MDS, NetApp ONTAP, PowerFlex,
OpenShift, vCenter and PowerMax.

> **The PowerMax is a production array, not a lab array. It must never be broken.**
> Scenario 11 touches only one dedicated GameDay storage group of the lab test cluster,
> through Unisphere for PowerMax REST (no Solutions Enabler), and refuses any SG that a
> non-lab host could see.

> **The scripts were written without being run on any system.**
> **Always run a dry run first and compare every command with your version's documentation.**
> Every vendor command or PowerCLI cmdlet whose syntax may differ between versions is
> marked `# VERIFY in first dry-run on your version`.

The theoretical GameDay (cases played in SANset's **Game days** page, Simulated mode) needs
no scripts. See the GameDay page of the onboarding site.

## Scenarios

Values below are fake examples. Run from this folder. Add `--apply` to make the change.

| # | Environment | The one object it touches | What break.sh does |
|---|---|---|---|
| 01-mds-zone-member | Cisco MDS (ssh) | one member of one zone, in one VSAN (smart zoning: the host fcalias) | removes the member from the zone, activates the active zoneset (`zone commit` with enhanced zoning); restore puts it back with the same init/target role |
| 02-mds-port-shut | Cisco MDS (ssh) | one F port | `shutdown` on the port (E, TE, NP and port-channel members refused) |
| 03-ontap-fc-lif-down | NetApp ONTAP (ssh) | one FC LIF (fcp or fc-nvme) | `status-admin down` |
| 04-ontap-qos-throttle | NetApp ONTAP (ssh) | one volume | creates QoS policy group `gd_throttle` (max N IOPS) and assigns it to the volume |
| 05-ontap-nvme-hostnqn | NetApp ONTAP (ssh) | one host NQN entry of one NVMe subsystem | removes the host NQN; with `--decoy yes` also adds `<NQN>-gd-wrong` |
| 06-pflex-sdc-iops-limit | PowerFlex (scli) | one volume-to-SDC mapping | sets an IOPS limit on that mapping |
| 07-ocp-pvc-wrong-sc | OpenShift (oc) | one new PVC in the GameDay lab namespace | creates a PVC whose StorageClass name has a typo (stays Pending) |
| 08-ocp-pvc-access-mode | OpenShift (oc) | one new PVC in the GameDay lab namespace | creates a PVC asking a block class for ReadWriteMany (or ReadOnlyMany) with volumeMode Filesystem |
| 09-vc-vm-disk-iops-limit | vCenter (PowerCLI in pwsh) | one virtual disk of one lab VM | sets "Limit - IOPs" on that disk |
| 10-vc-vm-leftover-snapshot | vCenter (PowerCLI in pwsh) | one snapshot of one lab VM | takes a snapshot named `gd-...` and leaves it |
| 11-pmax-sg-host-io-limit | PowerMax (Unisphere REST, curl; production array) | the one dedicated GameDay storage group of the lab test cluster | sets a host I/O limit of N IOPS on the SG (`PUT .../storagegroup/NAME` with `setHostIOLimitsParam`, MB/s stays `NOLIMIT`) |

Command lines (break, then the matching restore):

```
01-mds-zone-member/break.sh   --target lab-mds --vsan 20 --zone z_lab_host1 --member-type fcalias --member lab_host1_hba2
01-mds-zone-member/restore.sh --target lab-mds --vsan 20 --zone z_lab_host1 --member-type fcalias --member lab_host1_hba2

02-mds-port-shut/break.sh     --target lab-mds --interface fc1/5
02-mds-port-shut/restore.sh   --target lab-mds --interface fc1/5

03-ontap-fc-lif-down/break.sh   --target lab-ontap --vserver lab_svm1 --lif lab_fc_lif1
03-ontap-fc-lif-down/restore.sh --target lab-ontap --vserver lab_svm1 --lif lab_fc_lif1

04-ontap-qos-throttle/break.sh   --target lab-ontap --vserver lab_svm1 --volume lab_vol1 --iops 100
04-ontap-qos-throttle/restore.sh --target lab-ontap --vserver lab_svm1 --volume lab_vol1

05-ontap-nvme-hostnqn/break.sh   --target lab-ontap --vserver lab_svm1 --subsystem lab_sub1 --host-nqn nqn.2014-08.org.nvmexpress:uuid:00000000-0000-0000-0000-000000000001 [--decoy yes]
05-ontap-nvme-hostnqn/restore.sh --target lab-ontap --vserver lab_svm1 --subsystem lab_sub1 --host-nqn nqn.2014-08.org.nvmexpress:uuid:00000000-0000-0000-0000-000000000001

06-pflex-sdc-iops-limit/break.sh   --target lab-pflex --volume lab_vol1 --sdc-ip 10.0.0.41 --iops 50
06-pflex-sdc-iops-limit/restore.sh --target lab-pflex --volume lab_vol1 --sdc-ip 10.0.0.41

07-ocp-pvc-wrong-sc/break.sh   --target lab-ocp --namespace gd-lab --storageclass gd-powerflex-immediate
07-ocp-pvc-wrong-sc/restore.sh --target lab-ocp --namespace gd-lab

08-ocp-pvc-access-mode/break.sh   --target lab-ocp --namespace gd-lab --storageclass gd-powerflex-immediate [--access-mode ReadOnlyMany]
08-ocp-pvc-access-mode/restore.sh --target lab-ocp --namespace gd-lab

09-vc-vm-disk-iops-limit/break.sh   --target lab-vc --vm gd-lab-app01 --disk "Hard disk 2" --iops 100
09-vc-vm-disk-iops-limit/restore.sh --target lab-vc --vm gd-lab-app01 --disk "Hard disk 2"

10-vc-vm-leftover-snapshot/break.sh   --target lab-vc --vm gd-lab-db01 --snapshot gd-backup-0412
10-vc-vm-leftover-snapshot/restore.sh --target lab-vc --vm gd-lab-db01 --snapshot gd-backup-0412

11-pmax-sg-host-io-limit/break.sh   --target lab-pmax --sg gd_lab_sg1 --iops 300
11-pmax-sg-host-io-limit/restore.sh --target lab-pmax --sg gd_lab_sg1
```

Each `break.sh` ends by printing the exact restore command line for that run.
`restore.sh` checks that its options match what `break.sh` saved, puts the old value back,
runs a read-only check and prints what the mentor should see.

Scenario notes:

- 01 and 02 change the running config only and never save it (no `copy running-config startup-config`,
  lab rule). The manual fix and `restore.sh` touch the running config only, too.
- 01 refuses if another zoning session is open in the VSAN, or if `--zoneset` is not the active zoneset.
- 02 refuses anything that is not an F port.
- 03 refuses LIFs whose data protocol is not fcp or fc-nvme, and LIFs that are not admin up.
- 04 refuses if `gd_throttle` exists, if the volume already has a QoS policy (fixed or adaptive),
  if any LUN in it has its own policy, or if it looks like a root volume.
- 05: the decoy NQN always ends in `-gd-wrong`, so it can never be a real neighbour host's NQN.
  Restore removes the decoy only if break added it.
- 06: log in with `scli --login` yourself first. The script never handles a password.
  Restore assumes `--limit_iops 0` means "no limit" (marked VERIFY). On the first run: read
  `scli --query_sdc_volume_limits` on the chosen mapping by hand before break (note how "no limit" looks),
  check in your version's scli CLI reference that 0 removes the limit, and read the same command again
  after the first restore: it must show what you noted.
- 07 and 08 create PVCs only, labeled `gameday=true` and `gameday-scenario=<scenario>`, only in a
  namespace labeled `gameday=true`. Restore deletes only PVCs with both labels in that namespace.
  08 refuses StorageClasses with `volumeBindingMode: WaitForFirstConsumer` (and a missing class). The usual
  PowerFlex class is WaitForFirstConsumer, so create once a lab-only copy with `volumeBindingMode: Immediate`,
  named `gd-...` (Setup step 5). Use it for 07 too, so the fixed PVC turns Bound at once. The script cannot ask a
  CSI driver which access modes it supports: check the driver's documentation, and if the PVC turns
  Bound, restore and pick another class.
- 09 refuses RDM disks and disks that already have an IOPS limit. Restore works on the same VM (by id)
  and the same disk (by device key). If someone set a third value, it touches nothing and keeps the state.
- 10 refuses VMs that already have a snapshot, need consolidation, or sit on a datastore under 15% free.
  Restore deletes only the snapshot it made (by VM id, name and snapshot id), never with
  `-RemoveChildren`. Do not leave the snapshot for days: it grows with every write.
- 11 runs against a **production** PowerMax, so it changes one dedicated GameDay storage group of
  the lab test cluster and nothing else: never another SG (not even its parent), a port, a director
  or anything array-wide. It talks to Unisphere for PowerMax REST with curl (no Solutions Enabler,
  no symcli); python3 reads the JSON answers. The SID in every URL comes from `lab-targets.conf`.
  `--iops` must be a multiple of 100, at least 100. It refuses an SG whose name does not match the
  `pmax` line's PATTERN or is on the deny list, an SG that does not exist, has no volumes, already
  has a host I/O limit (IOPS or MB/s), or is a parent SG with child SGs. Production guard: the SG
  (together with its parent SG, when it is a child) must be in exactly one masking view, and the
  masking view name and the parent SG name must match the same PATTERN; an SG in no masking view, in
  two, or in one with another name is refused. A child SG is allowed; only the child is changed.
  Restore sets `NOLIMIT` for IOPS and MB/s (what break saved) only if the SG still has the value
  break set; if the trainee already removed it, nothing is sent; if someone set a third value, it
  touches nothing and keeps the state. The JSON field names (`maskingview`, `parent_storage_group`,
  `hostIOLimit`, ...), the REST version and the PUT body are marked VERIFY: run one dry run, then
  read `GET .../storagegroup/NAME` in your Unisphere's REST API docs or Swagger page and compare.
  Use the SG that holds the devices of one lab datastore only, so the symptom shows on one lab
  datastore while everything else on the array stays normal.

## Several trainees at once

The mentor runs one break per trainee, each with its own scenario and object.

- State is kept per scenario and target. Different scenarios on one target run side by side;
  the same scenario twice at once needs two different targets (two lines in lab-targets.conf
  that point to different switches).
- Give each trainee different hosts, volumes, datastores and VMs, so one trainee's symptom does
  not show on another's screens. 03 affects every host of the SVM: run it on an SVM no other
  trainee uses. OpenShift: one labeled namespace per trainee.
- Never break both fabrics of the same host (01 or 02 on fabric A and on fabric B): the host
  would lose all paths.
- Keep a table: trainee, scenario, target, object, break line, restore line (each break prints
  its exact restore line at the end).

## Safety model

| Layer | What it does |
|---|---|
| `lab-targets.conf` | `--target` must name a line here, and its kind (`mds`, `ontap`, `pflex`, `ocp`, `vc`, `pmax`) must match the scenario. List lab systems only. A `vc` line must also carry a regex every VM name must match, and a `pmax` line one every storage group name must match (for example `^gd_lab_`; on the production PowerMax this regex, with the masking view check, is what keeps scenario 11 on the GameDay SG); an `ocp` line may carry one for namespaces. |
| `prod-deny.conf` | Checked first. A target whose name, address or identity contains any string in this file is refused, whatever `lab-targets.conf` says. VM names, namespace names and storage group names are checked against it too. |
| Dry run by default | Without `--apply` the script connects to nothing and only prints the plan: reads, guards, changes, verification. For vCenter it prints the `pwsh` command line and the cmdlets; pwsh is not started. |
| `--apply` | Needs an interactive terminal. Reads the system's own name and refuses if it differs from `lab-targets.conf`: MDS `show switchname`, ONTAP cluster name, PowerFlex cluster name, the API URL `oc` is logged in to, for vCenter `$global:DefaultVIServer.Name` inside the PowerCLI session (and the server must be a vCenter, not an ESXi host), or for PowerMax the 12-digit SID, which Unisphere must return as `symmetrixId` for `GET .../sloprovisioning/symmetrix/SID`. Then asks you to type the target name. |
| One object | Each scenario asks for the exact object (one zone member, one port, one LIF, one volume, one subsystem entry, one SDC mapping, one PVC, one VM disk, one VM snapshot, one storage group) and refuses anything wider. Nothing scales a cluster-wide component or touches a whole array, fabric or vCenter. |
| Guards | Before changing, each script checks the object is what it expects (port mode F, zone contains the member, volume has no QoS, namespace labeled `gameday=true` and not a system or production name, VM powered on and not a template, GameDay storage group without a host I/O limit, not a parent SG, in one masking view whose name matches the pattern, ...) and refuses otherwise. |
| One fault at a time | `break.sh` writes `state/<scenario>__<target>.state` before the change. A second break on the same scenario and target is refused until `restore.sh` has run. Different scenarios on one target can run at once; the same scenario twice at once needs two targets. |
| `state/` | Saved old values, plus "before" snapshots for the debrief. After restore, the state file moves to `state/done/`. |
| `gameday.log` | Every read and change made with `--apply` is logged with time, user and target. |

Option values are checked against strict patterns (WWN, fcX/Y, names `[A-Za-z0-9_.-]`, NQN,
IPv4, integers, Kubernetes names, `Hard disk N`, `gd-` snapshot names), so nothing unexpected
reaches a remote command line.

No script contains or stores a password. ssh asks you as usual; for PowerFlex run
`scli --login` yourself first; for OpenShift log in with `oc login` first; for vCenter
pwsh asks for the lab account each run (`Get-Credential`); for PowerMax the script asks for the
Unisphere password (or reads `GD_PMAX_PASSWORD`) and hands it to curl on stdin, never on a
command line; the user is the `user@` part of ADDRESS or `GD_PMAX_USER`.

VMware work goes through vCenter only. No script connects to an ESXi host or uses esxcli.

## Setup

0. Unpack: `bash gameday-install.sh.txt` in an empty folder on the lab jump host. It only
   writes files under `./gameday`.
1. `cp lab-targets.example.conf lab-targets.conf` and add one line per **lab** system:
   `NAME KIND ADDRESS IDENTITY [PATTERN]` (see the comments in the example file).
2. `cp prod-deny.example.conf prod-deny.conf` and list production switch names, cluster
   names, vCenter names, VM name prefixes and API hostnames (parts of names are enough).
3. Make sure the scripts can reach the lab systems: ssh to MDS and ONTAP (and PowerFlex
   when ADDRESS is not `local`); `oc` logged in for OpenShift; `pwsh` with VMware PowerCLI
   (module `VMware.VimAutomation.Core`) for vCenter. Certificate handling follows your own
   PowerCLI configuration; the scripts do not change it. PowerMax: see step 7.
   Tip: an ssh key, or `GD_SSH="ssh -o ControlMaster=auto -o ControlPath=~/.ssh/gd-%r@%h -o ControlPersist=5m"`,
   saves typing the password for every read.
4. OpenShift, once: create the GameDay lab namespace and label it, for example
   `oc new-project gd-lab` and `oc label namespace gd-lab gameday=true`. With several trainees at
   once, one namespace each (`gd-lab-1`, `gd-lab-2`, ...), each labeled.
5. OpenShift, once (lab cluster only, needs cluster-admin): a StorageClass with
   `volumeBindingMode: Immediate` for 07 and 08. Copy the lab PowerFlex class (`oc get storageclass NAME -o yaml`),
   keep provisioner, parameters and allowedTopologies, name it `gd-powerflex-immediate`, set
   `volumeBindingMode: Immediate` and `reclaimPolicy: Delete`, drop the default-class annotation, uid,
   resourceVersion and creationTimestamp, then `oc apply -f`. Remove it with `oc delete storageclass
   gd-powerflex-immediate` when no PVC uses it any more.
6. vCenter: give the lab VMs names that match the PATTERN of the `vc` line (for example
   `gd-lab-app01`), unique in the vCenter.
7. PowerMax, once:
   - The PowerMax is **production**. GameDay uses one dedicated storage group of the lab test
     cluster only (for example `gd_lab_sg1`), holding the devices of one lab datastore, with no host I/O
     limit, not a parent SG, and in exactly one masking view: the lab test cluster's, named to match the
     same PATTERN (for example `gd_lab_mv1`). Its parent SG, if it is a child, must match it too.
   - ADDRESS is the Unisphere URL, `https://[user@]host[:port]`. This machine needs curl and python3
     and must reach Unisphere. TLS is verified; give a CA file with `GD_PMAX_CACERT` if needed.
     `GD_PMAX_API` is the REST version in the URL (default `100`). `GET .../symmetrix/SID` must return
     the SID; that is the identity check before every `--apply`.
   - If you can, a Unisphere user whose rights are limited to the GameDay storage group (a role scoped
     to that SG), so a mistake cannot reach anything else on the array.
   - Put production SG name prefixes in `prod-deny.conf`, but not the SID of this array (the target
     would be refused).
8. Run each scenario once as a dry run and compare every printed command with the
   documentation of your versions.

## Files

- `lib.sh`: shared bash library (targets, deny list, dry run, identity check, state, log,
  OpenShift namespace guard, vCenter VM name guard, the pwsh runner, PowerMax Unisphere REST
  helpers (URL, Basic auth, curl, JSON reader) and the GameDay storage group / masking view name guards).
- `lib-vc.ps1`: shared PowerCLI helpers (connect, identity check, lab VM lookup, state lines).
- `NN-name/break.sh`, `NN-name/restore.sh`: one pair per scenario. 09 and 10 also have
  `break.ps1` and `restore.ps1`, started by the .sh files; do not run them by hand.

## Help

Every script prints its options with `--help`.
GDEOF_04
mkdir -p "gameday/01-mds-zone-member"
cat > 'gameday/01-mds-zone-member/break.sh' <<'GDEOF_05'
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
  01-mds-zone-member/break.sh --target lab-mds --vsan 20 --zone z_lab_host1 \
      --member-type fcalias --member lab_host1_hba2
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
GDEOF_05
chmod +x 'gameday/01-mds-zone-member/break.sh'
cat > 'gameday/01-mds-zone-member/restore.sh' <<'GDEOF_06'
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
GDEOF_06
chmod +x 'gameday/01-mds-zone-member/restore.sh'
mkdir -p "gameday/02-mds-port-shut"
cat > 'gameday/02-mds-port-shut/break.sh' <<'GDEOF_07'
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
  02-mds-port-shut/break.sh --target lab-mds --interface fc1/5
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
GDEOF_07
chmod +x 'gameday/02-mds-port-shut/break.sh'
cat > 'gameday/02-mds-port-shut/restore.sh' <<'GDEOF_08'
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
GDEOF_08
chmod +x 'gameday/02-mds-port-shut/restore.sh'
mkdir -p "gameday/03-ontap-fc-lif-down"
cat > 'gameday/03-ontap-fc-lif-down/break.sh' <<'GDEOF_09'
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
GDEOF_09
chmod +x 'gameday/03-ontap-fc-lif-down/break.sh'
cat > 'gameday/03-ontap-fc-lif-down/restore.sh' <<'GDEOF_10'
#!/usr/bin/env bash
# GameDay 03-ontap-fc-lif-down / restore.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Sets the FC LIF back to status-admin up.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 03-ontap-fc-lif-down (restore)
  Environment: NetApp ONTAP (cluster shell over ssh)
  Sets the LIF back to status-admin up.

Required options (the same values as break.sh):
  --vserver SVM  --lif LIF
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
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
gd_need vserver lif
SVM="${OPT[vserver]}" LIF="${OPT[lif]}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$LIF" '^[A-Za-z0-9_.-]{1,64}$' "--lif"

gd_target ontap
gd_begin "03-ontap-fc-lif-down" "Set FC LIF $LIF of SVM $SVM back to status-admin up" "one FC LIF, $LIF in SVM $SVM"

st_check vserver "$SVM"
st_check lif "$LIF"
PROTO="$(st_get data-protocol)"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
# VERIFY in first dry-run on your version
gd_change_try "network interface modify -vserver $SVM -lif $LIF -status-admin up"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "network interface show -vserver $SVM -lif $LIF -fields data-protocol,status-admin,status-oper" || echo "  (read failed; check by hand)"
if is_ph "$PROTO" || [ "$PROTO" = "fcp" ]; then
  # VERIFY in first dry-run on your version
  gd_read "vserver fcp initiator show -vserver $SVM -lif $LIF" || echo "  (read failed; check by hand)"
fi
echo "Mentor should see: status-admin up and status-oper up for $LIF."
if is_ph "$PROTO" || [ "$PROTO" = "fcp" ]; then
  echo "  For fcp: the same initiators as in state/*initiators-before.txt (hosts may need a few seconds to log in)."
else
  echo "  For fc-nvme: the hosts reconnect; check with 'vserver nvme subsystem host show' and in vCenter (Host > Configure > Storage Adapters)."
fi

gd_state_done
end_restore
GDEOF_10
chmod +x 'gameday/03-ontap-fc-lif-down/restore.sh'
mkdir -p "gameday/04-ontap-qos-throttle"
cat > 'gameday/04-ontap-qos-throttle/break.sh' <<'GDEOF_11'
#!/usr/bin/env bash
# GameDay 04-ontap-qos-throttle / break.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Creates QoS policy group gd_throttle with a low IOPS ceiling and puts ONE volume in it.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 04-ontap-qos-throttle (break)
  Environment: NetApp ONTAP (cluster shell over ssh)
  Creates the QoS policy group gd_throttle (max-throughput N iops) on a LAB ONTAP
  cluster and assigns it to one volume. Touches that one volume only.
  Refused if gd_throttle already exists, if the volume already has a QoS policy
  (fixed or adaptive), or if any LUN in the volume has its own QoS policy
  (ONTAP allows a policy on the volume or on its LUNs, not both).

Required options:
  --vserver SVM            the SVM that owns the volume
  --volume VOL             the volume name (not a path)
  --iops N                 IOPS ceiling, 10 or more (for example 100)

Example:
  04-ontap-qos-throttle/break.sh --target lab-ontap --vserver lab_svm1 --volume lab_vol1 --iops 100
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
QPG="gd_throttle"
gd_parse "$@"
gd_need vserver volume iops
SVM="${OPT[vserver]}" VOL="${OPT[volume]}" IOPS="${OPT[iops]}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$VOL" '^[A-Za-z0-9_]{1,203}$' "--volume"
gd_match "$IOPS" '^[0-9]{1,9}$' "--iops"
IOPS=$((10#$IOPS))
[ "$IOPS" -ge 10 ] || gd_die "--iops must be 10 or more"
case "$VOL" in vol0|*_root|root*) gd_die "volume '$VOL' looks like a root volume; refused" ;; esac

gd_target ontap
gd_begin "04-ontap-qos-throttle" "Throttle volume $VOL (SVM $SVM) to $IOPS IOPS with policy group $QPG" "one volume, $VOL in SVM $SVM"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version: field names qos-policy-group, qos-adaptive-policy-group
rd_cap VOLOUT "<volume-qos-fields>" "volume show -vserver $SVM -volume $VOL -fields qos-policy-group,qos-adaptive-policy-group"
# VERIFY in first dry-run on your version (a volume with no LUNs answers "no entries"; that is fine)
LUNCMD="lun show -vserver $SVM -volume $VOL -fields qos-policy-group,qos-adaptive-policy-group"
if [ "$APPLY" -eq 1 ]; then
  LUNOUT="$(gd_read "$LUNCMD" | tr -d '\r' || true)"
else
  gd_read "$LUNCMD"; LUNOUT="<luns-in-volume>"
fi
# VERIFY in first dry-run on your version
rd_cap QOUT "<policy-group-list>" "qos policy-group show -policy-group $QPG"
guard_note "refuse unless volume $VOL exists in SVM $SVM and has no QoS policy (fixed or adaptive)"
guard_note "refuse if any LUN in $VOL has its own QoS policy"
guard_note "refuse if policy group $QPG already exists"

if [ "$APPLY" -eq 1 ]; then
  VROW="$(awk -v s="$SVM" -v v="$VOL" '$1==s && $2==v {print $3, $4; exit}' <<<"$VOLOUT")"
  [ -n "$VROW" ] || { printf '%s\n' "$VOLOUT"; gd_die "volume $VOL not found in SVM $SVM"; }
  read -r VQ VA <<<"$VROW"
  [ "${VQ:--}" = "-" ] && [ "${VA:--}" = "-" ] || gd_die "volume $VOL already has a QoS policy ('$VQ' / '$VA'); pick a volume without one"
  # LUN rows: vserver path qos-policy-group qos-adaptive-policy-group
  if awk -v s="$SVM" '$1==s && $2 ~ /^\/vol\// && (($3 != "-" && $3 != "") || ($4 != "-" && $4 != "")) {f=1} END {exit !f}' <<<"$LUNOUT"; then
    printf '%s\n' "$LUNOUT"
    gd_die "a LUN in $VOL has its own QoS policy; pick another volume"
  fi
  awk -v q="$QPG" '$1==q {f=1} END {exit !f}' <<<"$QOUT" && gd_die "policy group $QPG already exists. Run restore.sh, or delete it by hand after checking it is unused."
  gd_info "volume $VOL has no QoS policy, no LUN in it has one"
fi

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put vserver "$SVM"
gd_state_put volume "$VOL"
gd_state_put qos-policy-group "none"
gd_state_put iops "$IOPS"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version
gd_change "qos policy-group create -policy-group $QPG -vserver $SVM -max-throughput ${IOPS}iops"
# VERIFY in first dry-run on your version
gd_change "volume modify -vserver $SVM -volume $VOL -qos-policy-group $QPG"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "volume show -vserver $SVM -volume $VOL -fields qos-policy-group"
gd_read "qos policy-group show -policy-group $QPG"

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vserver $SVM --volume $VOL"
GDEOF_11
chmod +x 'gameday/04-ontap-qos-throttle/break.sh'
cat > 'gameday/04-ontap-qos-throttle/restore.sh' <<'GDEOF_12'
#!/usr/bin/env bash
# GameDay 04-ontap-qos-throttle / restore.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Takes gd_throttle off the volume (back to no policy) and deletes gd_throttle.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 04-ontap-qos-throttle (restore)
  Environment: NetApp ONTAP (cluster shell over ssh)
  If the volume still uses gd_throttle, sets its qos-policy-group back to none (what
  break.sh saved). Then deletes the policy group gd_throttle when nothing uses it.
  If the volume now has another policy, nothing is changed on it: check by hand.

Required options (the same values as break.sh):
  --vserver SVM  --volume VOL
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
QPG="gd_throttle"
gd_parse "$@"
gd_need vserver volume
SVM="${OPT[vserver]}" VOL="${OPT[volume]}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$VOL" '^[A-Za-z0-9_]{1,203}$' "--volume"

gd_target ontap
gd_begin "04-ontap-qos-throttle" "Take $QPG off volume $VOL (SVM $SVM) and delete $QPG" "one volume, $VOL in SVM $SVM"

st_check vserver "$SVM"
st_check volume "$VOL"
SAVED="$(st_get qos-policy-group)"
if ! is_ph "$SAVED"; then
  [ -n "$SAVED" ] || SAVED="none"
  gd_match "$SAVED" '^[A-Za-z0-9_.-]{1,64}$' "saved qos-policy-group"
  [ "$SAVED" != "$QPG" ] || SAVED="none"
fi

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version
rd_cap VOLOUT "<volume-qos-fields>" "volume show -vserver $SVM -volume $VOL -fields qos-policy-group"
guard_note "change the volume only if it still uses $QPG; skip it if the trainee already removed it"
CURQ="$QPG"
if [ "$APPLY" -eq 1 ]; then
  CURQ="$(awk -v s="$SVM" -v v="$VOL" '$1==s && $2==v {print $3; exit}' <<<"$VOLOUT")"
  [ -n "$CURQ" ] || { printf '%s\n' "$VOLOUT"; gd_die "volume $VOL not found in SVM $SVM"; }
  gd_info "volume $VOL qos-policy-group now: $CURQ"
fi

# ---- change -------------------------------------------------------------------------
echo "--- Change"
if [ "$CURQ" = "$QPG" ]; then
  [ "$APPLY" -eq 1 ] || echo "  (dry run: <saved-qos-policy-group> is 'none', what break.sh saved)"
  # VERIFY in first dry-run on your version ('none' removes the policy from the volume)
  gd_change_try "volume modify -vserver $SVM -volume $VOL -qos-policy-group $SAVED"
elif [ "$CURQ" = "-" ] || [ "$CURQ" = "none" ]; then
  gd_info "volume $VOL has no policy any more (the trainee fixed it). No change on the volume."
else
  gd_info "volume $VOL now uses policy '$CURQ', not $QPG. Not touching it: someone changed it, check by hand."
fi
# VERIFY in first dry-run on your version (fails, and changes nothing, while a workload still uses it)
gd_change_try "qos policy-group delete -policy-group $QPG"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "volume show -vserver $SVM -volume $VOL -fields qos-policy-group" || echo "  (read failed; check by hand)"
gd_read "qos policy-group show -policy-group $QPG" || echo "  (read failed; check by hand)"
echo "Mentor should see: qos-policy-group '-' on volume $VOL,"
echo "  and 'There are no entries matching your query.' for $QPG. Host latency returns to normal."

gd_state_done
end_restore
GDEOF_12
chmod +x 'gameday/04-ontap-qos-throttle/restore.sh'
mkdir -p "gameday/05-ontap-nvme-hostnqn"
cat > 'gameday/05-ontap-nvme-hostnqn/break.sh' <<'GDEOF_13'
#!/usr/bin/env bash
# GameDay 05-ontap-nvme-hostnqn / break.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Removes ONE host NQN from ONE NVMe subsystem of a LAB ONTAP cluster, so that host
# loses its namespaces. Optionally adds a clearly fake decoy NQN (<NQN>-gd-wrong).
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 05-ontap-nvme-hostnqn (break)
  Environment: NetApp ONTAP (cluster shell over ssh)
  Removes one host NQN from one NVMe subsystem. Touches that one subsystem entry only.
  With --decoy yes it also adds "<the same NQN>-gd-wrong", so the subsystem shows an
  NQN that only looks right. The suffix is fake on purpose: it can never be the real
  NQN of a neighbour host.

Required options:
  --vserver SVM         the SVM that owns the subsystem
  --subsystem SUB       NVMe subsystem name
  --host-nqn NQN        the host NQN now in the subsystem (nqn.YYYY-MM.domain:...)
Optional:
  --decoy yes|no        add the fake decoy NQN (default: no)

Example:
  05-ontap-nvme-hostnqn/break.sh --target lab-ontap --vserver lab_svm1 --subsystem lab_sub1 \
      --host-nqn nqn.2014-08.org.nvmexpress:uuid:00000000-0000-0000-0000-000000000001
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
# has_nqn TEXT NQN: true when a field of TEXT is exactly NQN
has_nqn() { awk -v q="$2" '{for (i = 1; i <= NF; i++) if ($i == q) f = 1} END {exit !f}' <<<"$1"; }
GD_CHANGING=0
trap 'rc=$?; if [ "$rc" -ne 0 ] && [ "$GD_CHANGING" -eq 1 ]; then echo "GAMEDAY: break.sh stopped part-way (exit $rc). Saved state is kept: run restore.sh with the same options to undo." >&2; fi' EXIT

# ---- options ------------------------------------------------------------------------
gd_parse "$@"
gd_need vserver subsystem host-nqn
SVM="${OPT[vserver]}" SUB="${OPT[subsystem]}" NQN="${OPT[host-nqn]}" DECOY="${OPT[decoy]:-no}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$SUB" '^[A-Za-z0-9_.-]{1,96}$' "--subsystem"
gd_match "$NQN" '^nqn\.[0-9]{4}-[0-9]{2}\.[A-Za-z0-9.-]+(:[A-Za-z0-9._:-]+)?$' "--host-nqn"
case "$NQN" in *-gd-wrong) gd_die "--host-nqn is a GameDay decoy, not a real host NQN" ;; esac
case "$DECOY" in yes|no) ;; *) gd_die "--decoy must be yes or no" ;; esac
WRONG="${NQN}-gd-wrong"
[ "${#WRONG}" -le 223 ] || gd_die "--host-nqn is too long to add the decoy suffix (max 223 characters in all)"

gd_target ontap
gd_begin "05-ontap-nvme-hostnqn" "Remove host NQN from subsystem $SUB (SVM $SVM)$( [ "$DECOY" = yes ] && echo ", add decoy $WRONG")" "one host entry of subsystem $SUB in SVM $SVM"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version: field name host-nqn
rd_cap HOSTS "<subsystem-hosts>" "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB -fields host-nqn"
guard_note "refuse unless $NQN is a host of subsystem $SUB"
guard_note "with --decoy yes: refuse if $WRONG is already there"
if [ "$APPLY" -eq 1 ]; then
  has_nqn "$HOSTS" "$NQN" || { printf '%s\n' "$HOSTS"; gd_die "$NQN is not a host of subsystem $SUB in SVM $SVM"; }
  if [ "$DECOY" = yes ] && has_nqn "$HOSTS" "$WRONG"; then gd_die "the decoy $WRONG is already in subsystem $SUB; clean it up first"; fi
  gd_info "host NQN found in subsystem $SUB"
fi

gd_snapshot hosts-before "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB"

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put vserver "$SVM"
gd_state_put subsystem "$SUB"
gd_state_put host-nqn "$NQN"
gd_state_put decoy "$DECOY"
gd_state_put decoy-nqn "$WRONG"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version
gd_change "vserver nvme subsystem host remove -vserver $SVM -subsystem $SUB -host-nqn $NQN"
if [ "$DECOY" = yes ]; then
  # VERIFY in first dry-run on your version
  gd_change "vserver nvme subsystem host add -vserver $SVM -subsystem $SUB -host-nqn $WRONG"
fi
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB"

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vserver $SVM --subsystem $SUB --host-nqn $NQN"
GDEOF_13
chmod +x 'gameday/05-ontap-nvme-hostnqn/break.sh'
cat > 'gameday/05-ontap-nvme-hostnqn/restore.sh' <<'GDEOF_14'
#!/usr/bin/env bash
# GameDay 05-ontap-nvme-hostnqn / restore.sh
# Environment: NetApp ONTAP (cluster shell over ssh)
# Adds the host NQN back to the NVMe subsystem and removes the decoy, if break.sh added one.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 05-ontap-nvme-hostnqn (restore)
  Environment: NetApp ONTAP (cluster shell over ssh)
  Adds the correct host NQN back when it is missing, and removes "<NQN>-gd-wrong" only
  when break.sh added it and it is still there. Nothing else in the subsystem changes.

Required options (the same values as break.sh):
  --vserver SVM  --subsystem SUB  --host-nqn NQN   (the correct NQN)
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
has_nqn() { awk -v q="$2" '{for (i = 1; i <= NF; i++) if ($i == q) f = 1} END {exit !f}' <<<"$1"; }

# ---- options ------------------------------------------------------------------------
gd_parse "$@"
gd_need vserver subsystem host-nqn
SVM="${OPT[vserver]}" SUB="${OPT[subsystem]}" NQN="${OPT[host-nqn]}"
gd_match "$SVM" '^[A-Za-z0-9_.-]{1,64}$' "--vserver"
gd_match "$SUB" '^[A-Za-z0-9_.-]{1,96}$' "--subsystem"
gd_match "$NQN" '^nqn\.[0-9]{4}-[0-9]{2}\.[A-Za-z0-9.-]+(:[A-Za-z0-9._:-]+)?$' "--host-nqn"
WRONG="${NQN}-gd-wrong"

gd_target ontap
gd_begin "05-ontap-nvme-hostnqn" "Put host NQN back in subsystem $SUB (SVM $SVM)" "one host entry of subsystem $SUB in SVM $SVM"

st_check vserver "$SVM"
st_check subsystem "$SUB"
st_check host-nqn "$NQN"
st_check decoy-nqn "$WRONG"
DECOY="$(st_get decoy)"

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version
rd_cap HOSTS "<subsystem-hosts>" "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB -fields host-nqn"
guard_note "add $NQN only if it is missing; remove $WRONG only if break.sh added it and it is there"
HAS_WRONG=1 HAS_RIGHT=0
if [ "$APPLY" -eq 1 ]; then
  if ! has_nqn "$HOSTS" "$WRONG"; then HAS_WRONG=0; fi
  if has_nqn "$HOSTS" "$NQN"; then HAS_RIGHT=1; fi
fi
[ "$DECOY" != "no" ] || HAS_WRONG=0

# ---- change -------------------------------------------------------------------------
echo "--- Change"
if [ "$HAS_RIGHT" -eq 0 ]; then
  # VERIFY in first dry-run on your version
  gd_change_try "vserver nvme subsystem host add -vserver $SVM -subsystem $SUB -host-nqn $NQN"
else
  gd_info "correct NQN is already in the subsystem (the trainee added it)"
fi
if [ "$HAS_WRONG" -eq 1 ]; then
  [ "$APPLY" -eq 1 ] || echo "  (dry run: sent only when break.sh added the decoy and it is still there)"
  # VERIFY in first dry-run on your version
  gd_change_try "vserver nvme subsystem host remove -vserver $SVM -subsystem $SUB -host-nqn $WRONG"
elif [ "$DECOY" = "yes" ]; then
  gd_info "decoy NQN is not in the subsystem any more (the trainee removed it)"
fi

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "vserver nvme subsystem host show -vserver $SVM -subsystem $SUB" || echo "  (read failed; check by hand)"
echo "Mentor should see: $NQN listed for subsystem $SUB and no '-gd-wrong' entry"
echo "  (compare with state/*hosts-before.txt). In vCenter, Rescan Storage on the host, then"
echo "  Host > Configure > Storage Adapters (the NVMe adapter) shows its namespaces again."

gd_state_done
end_restore
GDEOF_14
chmod +x 'gameday/05-ontap-nvme-hostnqn/restore.sh'
mkdir -p "gameday/06-pflex-sdc-iops-limit"
cat > 'gameday/06-pflex-sdc-iops-limit/break.sh' <<'GDEOF_15'
#!/usr/bin/env bash
# GameDay 06-pflex-sdc-iops-limit / break.sh
# Environment: PowerFlex (scli on the MDM or over ssh)
# Sets a low per-SDC IOPS limit on one PowerFlex volume mapping in a LAB system.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 06-pflex-sdc-iops-limit (break)
  Environment: PowerFlex (scli on the MDM or over ssh)
  Sets an IOPS limit on the mapping of one volume to one SDC in a LAB PowerFlex system
  (scli --set_sdc_volume_limits). The current limit is saved for restore.

  Before you run it: log in yourself with 'scli --login' on the machine where scli runs
  (this machine when ADDRESS is "local", otherwise the ssh host in lab-targets.conf).
  The script never asks for, stores or passes a password, and uses no --mdm_ip.

Required options:
  --volume NAME     volume name
  --sdc-ip IP       IP address of the SDC the volume is mapped to
  --iops N          IOPS limit, larger than 10 (for example 50)

Example:
  06-pflex-sdc-iops-limit/break.sh --target lab-pflex --volume lab_vol1 --sdc-ip 10.0.0.41 --iops 50
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
rd_cap() {
  local _o
  if [ "$APPLY" -eq 1 ]; then
    _o="$(gd_read "$3")" || gd_die "read-only command failed: $3 (did you run 'scli --login'?)"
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
gd_need volume sdc-ip iops
VOL="${OPT[volume]}" IP="${OPT[sdc-ip]}" IOPS="${OPT[iops]}"
gd_match "$VOL" '^[A-Za-z0-9_.-]{1,31}$' "--volume"
gd_match "$IP" '^([0-9]{1,3}\.){3}[0-9]{1,3}$' "--sdc-ip"
IFS=. read -r o1 o2 o3 o4 <<<"$IP"
for o in "$o1" "$o2" "$o3" "$o4"; do [ $((10#$o)) -le 255 ] || gd_die "--sdc-ip has an octet above 255"; done
gd_match "$IOPS" '^[0-9]{1,9}$' "--iops"
IOPS=$((10#$IOPS))
# VERIFY in first dry-run on your version: PowerFlex rejects IOPS limits of 10 or lower
[ "$IOPS" -gt 10 ] || gd_die "--iops must be larger than 10"

gd_target pflex
gd_begin "06-pflex-sdc-iops-limit" "Limit volume $VOL on SDC $IP to $IOPS IOPS" "one volume mapping: volume $VOL on SDC $IP"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
# VERIFY in first dry-run on your version: mapped SDCs are listed with 'IP: a.b.c.d'
rd_cap VOLOUT "<volume-details>" "scli --query_volume --volume_name $VOL"
# VERIFY in first dry-run on your version: command name and the IOPS line of its output
rd_cap LIMOUT "<sdc-volume-limit>" "scli --query_sdc_volume_limits --volume_name $VOL --sdc_ip $IP"
guard_note "refuse unless volume $VOL is mapped to the SDC with IP $IP and its current IOPS limit can be read"

CUR="<current-iops-limit>"
if [ "$APPLY" -eq 1 ]; then
  grep -Fq "$VOL" <<<"$VOLOUT" || { printf '%s\n' "$VOLOUT"; gd_die "volume $VOL not found"; }
  IPRE="${IP//./\\.}"
  grep -Eq "IP:[[:space:]]*${IPRE}([^0-9]|\$)" <<<"$VOLOUT" \
    || { printf '%s\n' "$VOLOUT"; gd_die "volume $VOL is not mapped to an SDC with IP $IP"; }
  LINE="$(grep -i 'iops' <<<"$LIMOUT" | head -n1 || true)"
  LOW="${LINE,,}"
  if [[ "$LOW" =~ iops[^0-9a-z]*(limit)?[^0-9a-z]*unlimited ]]; then
    CUR=0
  elif [[ "$LOW" =~ iops[^0-9]*([0-9]+) ]]; then
    CUR="${BASH_REMATCH[1]}"
  elif [[ "$LOW" =~ ([0-9]+)[[:space:]]*iops ]]; then
    CUR="${BASH_REMATCH[1]}"
  else
    printf '%s\n' "$LIMOUT"
    gd_die "cannot read the current IOPS limit; not changing anything"
  fi
  gd_info "current IOPS limit for $VOL on $IP: $CUR (0 = unlimited)"
  [ "$CUR" != "$IOPS" ] || gd_die "the limit is already $IOPS; pick another value"
fi

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put volume "$VOL"
gd_state_put sdc-ip "$IP"
gd_state_put limit_iops "$CUR"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
GD_CHANGING=1
# VERIFY in first dry-run on your version
gd_change "scli --set_sdc_volume_limits --volume_name $VOL --sdc_ip $IP --limit_iops $IOPS"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "scli --query_sdc_volume_limits --volume_name $VOL --sdc_ip $IP"

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --volume $VOL --sdc-ip $IP"
GDEOF_15
chmod +x 'gameday/06-pflex-sdc-iops-limit/break.sh'
cat > 'gameday/06-pflex-sdc-iops-limit/restore.sh' <<'GDEOF_16'
#!/usr/bin/env bash
# GameDay 06-pflex-sdc-iops-limit / restore.sh
# Environment: PowerFlex (scli on the MDM or over ssh)
# Puts the saved per-SDC IOPS limit back (0 = unlimited).
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 06-pflex-sdc-iops-limit (restore)
  Environment: PowerFlex (scli on the MDM or over ssh)
  Sets the IOPS limit of the volume on that SDC back to the value saved by break.sh
  (0, unlimited, when nothing was saved).

  Before you run it: log in yourself with 'scli --login' where scli runs. The script
  never asks for, stores or passes a password.

Required options (the same values as break.sh):
  --volume NAME  --sdc-ip IP
  (--iops is not needed; it is accepted and ignored)
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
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
gd_need volume sdc-ip
VOL="${OPT[volume]}" IP="${OPT[sdc-ip]}"
gd_match "$VOL" '^[A-Za-z0-9_.-]{1,31}$' "--volume"
gd_match "$IP" '^([0-9]{1,3}\.){3}[0-9]{1,3}$' "--sdc-ip"
IFS=. read -r o1 o2 o3 o4 <<<"$IP"
for o in "$o1" "$o2" "$o3" "$o4"; do [ $((10#$o)) -le 255 ] || gd_die "--sdc-ip has an octet above 255"; done

gd_target pflex
gd_begin "06-pflex-sdc-iops-limit" "Put the saved IOPS limit back for volume $VOL on SDC $IP" "one volume mapping: volume $VOL on SDC $IP"

st_check volume "$VOL"
st_check sdc-ip "$IP"
SAVED="$(st_get limit_iops)"
if ! is_ph "$SAVED"; then
  [ -n "$SAVED" ] || SAVED=0
  gd_match "$SAVED" '^[0-9]{1,9}$' "saved IOPS limit"
fi

# ---- change -------------------------------------------------------------------------
echo "--- Change"
[ "$APPLY" -eq 1 ] || echo "  (dry run: <saved-limit_iops> is the saved number; 0 means unlimited)"
# VERIFY in first dry-run on your version (0 = unlimited)
gd_change_try "scli --set_sdc_volume_limits --volume_name $VOL --sdc_ip $IP --limit_iops $SAVED"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
# VERIFY in first dry-run on your version
gd_read "scli --query_sdc_volume_limits --volume_name $VOL --sdc_ip $IP" || echo "  (read failed; check by hand)"
echo "Mentor should see: IOPS limit $SAVED for $VOL on SDC $IP (0 shows as unlimited)."
echo "  Host latency on the volume returns to normal within a minute."

gd_state_done
end_restore
GDEOF_16
chmod +x 'gameday/06-pflex-sdc-iops-limit/restore.sh'
mkdir -p "gameday/07-ocp-pvc-wrong-sc"
cat > 'gameday/07-ocp-pvc-wrong-sc/break.sh' <<'GDEOF_17'
#!/usr/bin/env bash
# GameDay 07-ocp-pvc-wrong-sc / break.sh
# Environment: OpenShift (oc)
# Creates ONE PVC in the dedicated GameDay lab namespace whose StorageClass name has a
# typo, so the PVC stays Pending. Creates nothing else and touches nothing cluster-wide.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 07-ocp-pvc-wrong-sc (break)
  Environment: OpenShift (oc)
  Creates one PVC, labeled gameday=true and gameday-scenario=07-ocp-pvc-wrong-sc, in the
  GameDay lab namespace. Its storageClassName is a misspelled copy of a real
  StorageClass, so no volume is ever made and the PVC stays Pending.
  The namespace must carry the label gameday=true and must not look like a system or
  production namespace. Log in with 'oc login' first.
  Use a class with volumeBindingMode Immediate (for example the lab-only
  gd-powerflex-immediate from the GameDay page), so the PVC the trainee fixes turns
  Bound at once. With a WaitForFirstConsumer class it stays Pending until a pod uses it.

Required options:
  --namespace NS        the GameDay lab namespace (labeled gameday=true)
  --storageclass SC     a real StorageClass; the script misspells its name
Optional:
  --pvc NAME            PVC name (default: gd-app-data)
  --size SIZE           requested size (default: 1Gi)
  --wrong-sc NAME       the misspelled name to use (default: two letters of SC swapped)

Example:
  07-ocp-pvc-wrong-sc/break.sh --target lab-ocp --namespace gd-lab --storageclass gd-powerflex-immediate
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
# misspell NAME: swap the two letters in the middle; if they are equal, drop one
misspell() {
  local n="$1" i a b
  i=$(( ${#n} / 2 - 1 ))
  [ "$i" -ge 1 ] || i=1
  a="${n:$i:1}" b="${n:$((i + 1)):1}"
  if [ "$a" != "$b" ] && [ "$a" != "-" ] && [ "$b" != "-" ]; then
    echo "${n:0:$i}$b$a${n:$((i + 2))}"
  else
    echo "${n:0:$i}${n:$((i + 1))}"
  fi
}
GD_CHANGING=0
trap 'rc=$?; if [ "$rc" -ne 0 ] && [ "$GD_CHANGING" -eq 1 ]; then echo "GAMEDAY: break.sh stopped part-way (exit $rc). Saved state is kept: run restore.sh with the same options to undo." >&2; fi' EXIT

# ---- options ------------------------------------------------------------------------
SCN="07-ocp-pvc-wrong-sc"
gd_parse "$@"
gd_need namespace storageclass
NS="${OPT[namespace]}" SC="${OPT[storageclass]}"
PVC="${OPT[pvc]:-gd-app-data}" SIZE="${OPT[size]:-1Gi}"
DNS_RE='^[a-z0-9]([a-z0-9.-]{0,61}[a-z0-9])?$'
gd_match "$SC" "$DNS_RE" "--storageclass"
[ "${#SC}" -ge 4 ] || gd_die "--storageclass name is too short to misspell"
gd_match "$PVC" '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' "--pvc"
gd_match "$SIZE" '^[0-9]{1,4}(Mi|Gi)$' "--size"
WRONG="${OPT[wrong-sc]:-$(misspell "$SC")}"
gd_match "$WRONG" "$DNS_RE" "--wrong-sc"
[ "$WRONG" != "$SC" ] || gd_die "the misspelled name equals the real one; pass --wrong-sc"

gd_target ocp
gd_begin "$SCN" "Create PVC $PVC in namespace $NS with storageClassName '$WRONG' (real class: $SC)" "one new PVC, $NS/$PVC"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."
gd_ocp_namespace "$NS"

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
rd_cap SCLIST "<storageclass-names>" "oc get storageclass -o name"
rd_cap PVCLIST "<pvc-names-in-namespace>" "oc -n $NS get pvc -o name"
guard_note "refuse unless StorageClass $SC exists and '$WRONG' does not"
guard_note "refuse if PVC $PVC already exists in $NS"
if [ "$APPLY" -eq 1 ]; then
  grep -qx "storageclass.storage.k8s.io/$SC" <<<"$SCLIST" || { printf '%s\n' "$SCLIST"; gd_die "StorageClass $SC does not exist"; }
  grep -qx "storageclass.storage.k8s.io/$WRONG" <<<"$SCLIST" && gd_die "a StorageClass named '$WRONG' really exists; pass another --wrong-sc"
  grep -qx "persistentvolumeclaim/$PVC" <<<"$PVCLIST" && gd_die "PVC $PVC already exists in $NS; pick another --pvc"
  gd_info "StorageClass $SC exists, '$WRONG' does not, PVC name $PVC is free"
fi

YAML="apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: $PVC
  namespace: $NS
  labels:
    gameday: \"true\"
    gameday-scenario: $SCN
spec:
  accessModes:
  - ReadWriteOnce
  resources:
    requests:
      storage: $SIZE
  storageClassName: $WRONG"

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put namespace "$NS"
gd_state_put pvc "$PVC"
gd_state_put storageclass "$SC"
gd_state_put wrong-sc "$WRONG"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
FILE="$GD_STATE/${SCN}__${TARGET}.pvc.yaml"
if [ "$APPLY" -eq 0 ]; then
  echo "  [dry-run] this YAML would be written to $FILE:"
  printf '%s\n' "$YAML" | sed 's/^/      /'
else
  printf '%s\n' "$YAML" > "$FILE"
fi
GD_CHANGING=1
gd_change "oc -n $NS create -f $FILE"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "oc -n $NS get pvc $PVC"

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --namespace $NS"
GDEOF_17
chmod +x 'gameday/07-ocp-pvc-wrong-sc/break.sh'
cat > 'gameday/07-ocp-pvc-wrong-sc/restore.sh' <<'GDEOF_18'
#!/usr/bin/env bash
# GameDay 07-ocp-pvc-wrong-sc / restore.sh
# Environment: OpenShift (oc)
# Deletes the PVCs this scenario labeled in the GameDay lab namespace. Nothing else.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 07-ocp-pvc-wrong-sc (restore)
  Environment: OpenShift (oc)
  Deletes, in the lab namespace only, the PVCs labeled
  gameday=true,gameday-scenario=07-ocp-pvc-wrong-sc. A PVC the trainee created
  without these labels stays. Log in with 'oc login' first.

Required options (the same values as break.sh):
  --namespace NS
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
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
SCN="07-ocp-pvc-wrong-sc"
SEL="gameday=true,gameday-scenario=$SCN"
gd_parse "$@"
gd_need namespace
NS="${OPT[namespace]}"

gd_target ocp
gd_begin "$SCN" "Delete the PVCs labeled $SEL in namespace $NS" "PVCs labeled $SEL in $NS"
gd_ocp_namespace "$NS"
st_check namespace "$NS"
PVC="$(st_get pvc)"

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
gd_read "oc -n $NS get pvc -l $SEL -o wide" || echo "  (read failed; check by hand)"
echo "  (these are the only objects the next command deletes; the PVC break.sh made was '$PVC')"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
gd_change_try "oc -n $NS delete pvc -l $SEL --ignore-not-found"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "oc -n $NS get pvc -l $SEL" || echo "  (read failed; check by hand)"
gd_read "oc -n $NS get pvc" || echo "  (read failed; check by hand)"
echo "Mentor should see: 'No resources found' for the labeled PVCs. Any PVC the trainee made"
echo "  without the labels is still listed: delete it by hand when the drill is over."

gd_state_done
end_restore
GDEOF_18
chmod +x 'gameday/07-ocp-pvc-wrong-sc/restore.sh'
mkdir -p "gameday/08-ocp-pvc-access-mode"
cat > 'gameday/08-ocp-pvc-access-mode/break.sh' <<'GDEOF_19'
#!/usr/bin/env bash
# GameDay 08-ocp-pvc-access-mode / break.sh
# Environment: OpenShift (oc)
# Creates ONE PVC in the dedicated GameDay lab namespace that asks a block StorageClass
# for an access mode it cannot give (ReadWriteMany on a filesystem volume), so the
# PVC stays Pending with a provisioning error. Touches nothing cluster-wide.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 08-ocp-pvc-access-mode (break)
  Environment: OpenShift (oc)
  Creates one PVC, labeled gameday=true and gameday-scenario=08-ocp-pvc-access-mode, in
  the GameDay lab namespace, with volumeMode Filesystem and an access mode that a
  block (SAN) StorageClass cannot give: ReadWriteMany (default) or ReadOnlyMany.
  The mentor picks a StorageClass whose CSI driver refuses that mode (for example a
  PowerFlex CSI or Trident ontap-san class). The class must have volumeBindingMode
  Immediate. Classes with WaitForFirstConsumer are refused: the PVC would only wait,
  with no error to find. The usual PowerFlex class is WaitForFirstConsumer, so create
  once a lab-only copy with Immediate binding, named gd-... (YAML on the GameDay page,
  setup step 5, for example gd-powerflex-immediate).
  Log in with 'oc login' first.

Required options:
  --namespace NS        the GameDay lab namespace (labeled gameday=true)
  --storageclass SC     an existing block StorageClass
Optional:
  --access-mode MODE    ReadWriteMany (default) or ReadOnlyMany
  --pvc NAME            PVC name (default: gd-shared-data)
  --size SIZE           requested size (default: 1Gi)

Example:
  08-ocp-pvc-access-mode/break.sh --target lab-ocp --namespace gd-lab --storageclass gd-powerflex-immediate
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
SCN="08-ocp-pvc-access-mode"
gd_parse "$@"
gd_need namespace storageclass
NS="${OPT[namespace]}" SC="${OPT[storageclass]}"
MODE="${OPT[access-mode]:-ReadWriteMany}" PVC="${OPT[pvc]:-gd-shared-data}" SIZE="${OPT[size]:-1Gi}"
gd_match "$SC" '^[a-z0-9]([a-z0-9.-]{0,61}[a-z0-9])?$' "--storageclass"
gd_match "$PVC" '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' "--pvc"
gd_match "$SIZE" '^[0-9]{1,4}(Mi|Gi)$' "--size"
case "$MODE" in ReadWriteMany|ReadOnlyMany) ;; *) gd_die "--access-mode must be ReadWriteMany or ReadOnlyMany" ;; esac

gd_target ocp
gd_begin "$SCN" "Create PVC $PVC in namespace $NS: class $SC, mode $MODE, volumeMode Filesystem" "one new PVC, $NS/$PVC"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."
gd_ocp_namespace "$NS"

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
rd_cap SCINFO "<provisioner> <volumeBindingMode>" "oc get storageclass $SC -o jsonpath='{.provisioner} {.volumeBindingMode}'"
rd_cap PVCLIST "<pvc-names-in-namespace>" "oc -n $NS get pvc -o name"
guard_note "refuse unless StorageClass $SC exists and its volumeBindingMode is Immediate (not WaitForFirstConsumer)"
guard_note "refuse if PVC $PVC already exists in $NS"
echo "  NOTE: the script cannot ask a CSI driver which access modes it supports. Check in the"
echo "        driver's documentation that $SC refuses $MODE with volumeMode Filesystem."
if [ "$APPLY" -eq 1 ]; then
  read -r PROV BIND <<<"$SCINFO"
  [ -n "${PROV:-}" ] || gd_die "StorageClass $SC not found. Create the lab-only Immediate class first (GameDay page, setup step 5, for example gd-powerflex-immediate)."
  [ "${BIND:-Immediate}" = "Immediate" ] || gd_die "StorageClass $SC has volumeBindingMode '$BIND': the PVC would only wait for a pod, with no error to find. Use a class with volumeBindingMode Immediate: create the lab-only copy gd-powerflex-immediate once (GameDay page, setup step 5) and pass it with --storageclass."
  grep -qx "persistentvolumeclaim/$PVC" <<<"$PVCLIST" && gd_die "PVC $PVC already exists in $NS; pick another --pvc"
  gd_info "StorageClass $SC: provisioner $PROV, binding Immediate"
fi

YAML="apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: $PVC
  namespace: $NS
  labels:
    gameday: \"true\"
    gameday-scenario: $SCN
spec:
  accessModes:
  - $MODE
  volumeMode: Filesystem
  resources:
    requests:
      storage: $SIZE
  storageClassName: $SC"

# ---- save state ---------------------------------------------------------------------
gd_state_new
gd_state_put namespace "$NS"
gd_state_put pvc "$PVC"
gd_state_put storageclass "$SC"
gd_state_put access-mode "$MODE"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
FILE="$GD_STATE/${SCN}__${TARGET}.pvc.yaml"
if [ "$APPLY" -eq 0 ]; then
  echo "  [dry-run] this YAML would be written to $FILE:"
  printf '%s\n' "$YAML" | sed 's/^/      /'
else
  printf '%s\n' "$YAML" > "$FILE"
fi
GD_CHANGING=1
gd_change "oc -n $NS create -f $FILE"
GD_CHANGING=0

# ---- after --------------------------------------------------------------------------
echo "--- After (read-only)"
gd_read "oc -n $NS get pvc $PVC"
echo "Within a minute 'oc -n $NS describe pvc $PVC' should show a ProvisioningFailed event."
echo "  If the PVC turns Bound instead, this class does give $MODE: restore, and pick another class."

end_break "$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --namespace $NS"
GDEOF_19
chmod +x 'gameday/08-ocp-pvc-access-mode/break.sh'
cat > 'gameday/08-ocp-pvc-access-mode/restore.sh' <<'GDEOF_20'
#!/usr/bin/env bash
# GameDay 08-ocp-pvc-access-mode / restore.sh
# Environment: OpenShift (oc)
# Deletes the PVCs this scenario labeled in the GameDay lab namespace. Nothing else.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"

usage() {
  cat <<'U'
Scenario 08-ocp-pvc-access-mode (restore)
  Environment: OpenShift (oc)
  Deletes, in the lab namespace only, the PVCs labeled
  gameday=true,gameday-scenario=08-ocp-pvc-access-mode. A PVC the trainee created
  without these labels stays. Log in with 'oc login' first.

Required options (the same values as break.sh):
  --namespace NS
U
  gd_usage_common
}

# ---- local helpers ----------------------------------------------------------------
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
SCN="08-ocp-pvc-access-mode"
SEL="gameday=true,gameday-scenario=$SCN"
gd_parse "$@"
gd_need namespace
NS="${OPT[namespace]}"

gd_target ocp
gd_begin "$SCN" "Delete the PVCs labeled $SEL in namespace $NS" "PVCs labeled $SEL in $NS"
gd_ocp_namespace "$NS"
st_check namespace "$NS"
PVC="$(st_get pvc)"

# ---- checks (read-only) -------------------------------------------------------------
echo "--- Checks (read-only)"
gd_read "oc -n $NS get pvc -l $SEL -o wide" || echo "  (read failed; check by hand)"
echo "  (these are the only objects the next command deletes; the PVC break.sh made was '$PVC')"

# ---- change -------------------------------------------------------------------------
echo "--- Change"
gd_change_try "oc -n $NS delete pvc -l $SEL --ignore-not-found"

# ---- verify -------------------------------------------------------------------------
echo "--- Verify (read-only)"
gd_read "oc -n $NS get pvc -l $SEL" || echo "  (read failed; check by hand)"
gd_read "oc -n $NS get pvc" || echo "  (read failed; check by hand)"
echo "Mentor should see: 'No resources found' for the labeled PVCs. Any PVC the trainee made"
echo "  without the labels is still listed: delete it by hand when the drill is over."

gd_state_done
end_restore
GDEOF_20
chmod +x 'gameday/08-ocp-pvc-access-mode/restore.sh'
mkdir -p "gameday/09-vc-vm-disk-iops-limit"
cat > 'gameday/09-vc-vm-disk-iops-limit/break.sh' <<'GDEOF_21'
#!/usr/bin/env bash
# GameDay 09-vc-vm-disk-iops-limit / break.sh
# Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
# Sets an IOPS limit on ONE virtual disk of ONE lab VM. The PowerCLI work is in break.ps1.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'U'
Scenario 09-vc-vm-disk-iops-limit (break)
  Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
  Sets "Limit - IOPs" on one virtual disk of one lab VM. Touches that one disk only.
  The VM name must match the lab VM pattern of the target line in lab-targets.conf.
  Refused: templates, powered-off VMs, VMs whose name is not unique, RDM disks, and
  disks that already have an IOPS limit (restore puts back exactly "unlimited").
  Needs pwsh with VMware PowerCLI on this machine. pwsh asks for the lab vCenter
  account each run; nothing is stored.

Required options:
  --vm NAME           the lab VM (plain name: letters, digits, _ . -)
  --disk "Hard disk N"  the virtual disk, as vCenter names it (quote it: it has spaces)
  --iops N            the IOPS limit, 16 to 100000 (for example 100)

Example:
  09-vc-vm-disk-iops-limit/break.sh --target lab-vc --vm gd-lab-app01 --disk "Hard disk 2" --iops 100
U
  gd_usage_common
}

# ---- options ------------------------------------------------------------------------
SCN="09-vc-vm-disk-iops-limit"
gd_parse "$@"
gd_need vm disk iops
VM="${OPT[vm]}" DISK="${OPT[disk]}" IOPS="${OPT[iops]}"
gd_match "$DISK" '^Hard disk [0-9]{1,2}$' "--disk (for example \"Hard disk 2\")"
gd_match "$IOPS" '^[0-9]{1,6}$' "--iops"
IOPS=$((10#$IOPS))
# VERIFY in first dry-run on your version: the smallest IOPS limit vCenter accepts
[ "$IOPS" -ge 16 ] && [ "$IOPS" -le 100000 ] || gd_die "--iops must be 16 to 100000"

gd_target vc
gd_vc_vm "$VM"
gd_begin "$SCN" "Set an IOPS limit of $IOPS on '$DISK' of VM $VM" "one virtual disk, '$DISK' of VM $VM"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- plan ---------------------------------------------------------------------------
echo "--- Plan (one PowerCLI session, in break.ps1)"
echo "  connect     : Connect-VIServer $T_ADDR (asks for the lab account), then check"
echo "                \$global:DefaultVIServer.Name = '$T_ID' and that it is a vCenter"
echo "  read        : Get-VM -Name $VM (exactly one, matches '$T_PAT', not a template, powered on)"
echo "  read        : Get-HardDisk -VM $VM -> '$DISK' (a normal VMDK, not an RDM)"
echo "  read        : Get-VMResourceConfiguration -VM $VM -> current IOPS limit (must be -1, unlimited)"
echo "  save        : vm-id, disk-key, old-limit, set-limit -> $(gd_statefile)"
echo "  change      : Set-VMResourceConfiguration -Disk '$DISK' -DiskLimitIOPerSecond $IOPS"
echo "  read        : the limit again, must be $IOPS"

# ---- save state, run ----------------------------------------------------------------
gd_state_new
gd_state_put vm "$VM"
gd_state_put disk "$DISK"
gd_state_put iops "$IOPS"

echo "--- Run"
if ! gd_pwsh "$HERE/break.ps1" -VMName "$VM" -DiskName "$DISK" -Iops "$IOPS" -StateFile "$(gd_statefile)"; then
  if [ "$APPLY" -eq 1 ] && ! grep -q '^change-started=yes' "$(gd_statefile)"; then
    rm -f "$(gd_statefile)"
    gd_die "break.ps1 stopped before any change. Nothing changed; no state kept."
  fi
  gd_die "break.ps1 stopped after it started the change. Saved state is kept: run restore.sh with the same options."
fi

UNDO="$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vm $VM --disk \"$DISK\""
echo
if [ "$APPLY" -eq 1 ]; then
  echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $UNDO"
else
  echo "DRY RUN only: nothing changed, no fault is active. With --apply this ends with:"
  echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $UNDO"
fi
GDEOF_21
chmod +x 'gameday/09-vc-vm-disk-iops-limit/break.sh'
cat > 'gameday/09-vc-vm-disk-iops-limit/restore.sh' <<'GDEOF_22'
#!/usr/bin/env bash
# GameDay 09-vc-vm-disk-iops-limit / restore.sh
# Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
# Puts back the IOPS limit break.sh saved (unlimited), on the same VM and disk.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'U'
Scenario 09-vc-vm-disk-iops-limit (restore)
  Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
  Sets the disk's IOPS limit back to the value break.sh saved (-1, unlimited), on the
  same VM (by id) and the same disk (by device key). If the trainee already fixed it,
  nothing is sent. If someone set another value, nothing is touched and the state
  stays open.

Required options (the same values as break.sh):
  --vm NAME  --disk "Hard disk N"
  (--iops is not needed; it is accepted and ignored)
U
  gd_usage_common
}

st_get() {
  if [ "$APPLY" -eq 1 ] || [ -f "$(gd_statefile)" ]; then gd_state_get "$1"; else echo "<saved-$1>"; fi
}
is_ph() { case "$1" in "<"*">") return 0 ;; esac; return 1; }
st_check() {
  local s; s="$(st_get "$1")"
  is_ph "$s" || [ "$s" = "$2" ] || gd_die "--$1 is '$2' but break.sh saved '$s' for $TARGET"
}

# ---- options ------------------------------------------------------------------------
SCN="09-vc-vm-disk-iops-limit"
gd_parse "$@"
gd_need vm disk
VM="${OPT[vm]}" DISK="${OPT[disk]}"
gd_match "$DISK" '^Hard disk [0-9]{1,2}$' "--disk (for example \"Hard disk 2\")"

gd_target vc
gd_vc_vm "$VM"
gd_begin "$SCN" "Put the saved IOPS limit back on '$DISK' of VM $VM" "one virtual disk, '$DISK' of VM $VM"

st_check vm "$VM"
st_check disk "$DISK"
VMID="$(st_get vm-id)" KEY="$(st_get disk-key)" OLD="$(st_get old-limit)" SET="$(st_get set-limit)"
if [ "$APPLY" -eq 1 ]; then
  [ -n "$VMID" ] && [ -n "$KEY" ] && [ -n "$OLD" ] && [ -n "$SET" ] \
    || gd_die "the state file has no vm-id/disk-key/old-limit/set-limit: break.ps1 stopped before the change. Check the disk by hand, then move $(gd_statefile) to $GD_STATE/done/."
  gd_match "$KEY" '^[0-9]{1,6}$' "saved disk-key"
  gd_match "$OLD" '^-?[0-9]{1,9}$' "saved old-limit"
  gd_match "$SET" '^[0-9]{1,9}$' "saved set-limit"
fi

# ---- plan ---------------------------------------------------------------------------
echo "--- Plan (one PowerCLI session, in restore.ps1)"
echo "  connect     : Connect-VIServer $T_ADDR, identity check '$T_ID', must be a vCenter"
echo "  read        : the VM by name, its id must be $VMID; the disk with device key $KEY"
echo "  change      : only if the limit is still $SET -> Set-VMResourceConfiguration -DiskLimitIOPerSecond $OLD"
echo "  read        : the limit again, must be $OLD"

echo "--- Run"
rc=0
gd_pwsh "$HERE/restore.ps1" -VMName "$VM" -DiskName "$DISK" -VMId "$VMID" -DiskKey "$KEY" -OldLimit "$OLD" -SetLimit "$SET" || rc=$?
if [ "$rc" -eq 3 ]; then
  gd_die "the limit was changed by someone else. State kept: fix by hand, then run restore.sh again."
elif [ "$rc" -ne 0 ]; then
  gd_die "restore.ps1 failed (exit $rc). State kept: check the disk by hand and run restore.sh again."
fi

echo "Mentor should see: in vCenter, VM $VM > Edit Settings > $DISK > Limit - IOPs = Unlimited,"
echo "  and the disk's IOPS in VM > Monitor > Performance no longer flat at the limit."
gd_state_done
echo
if [ "$APPLY" -eq 1 ]; then echo "Restored. Check the output above."
else echo "DRY RUN only: nothing changed. With --apply this ends with: Restored. Check the output above."; fi
GDEOF_22
chmod +x 'gameday/09-vc-vm-disk-iops-limit/restore.sh'
cat > 'gameday/09-vc-vm-disk-iops-limit/break.ps1' <<'GDEOF_23'
# GameDay 09-vc-vm-disk-iops-limit / break.ps1
# Environment: vCenter, VMware PowerCLI in pwsh. Never connects to an ESXi host.
# Started by break.sh with --apply, after its lab checks. Sets an IOPS limit on ONE
# virtual disk of ONE lab VM. Saves what restore.ps1 needs in the state file first.
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$ExpectName,
  [Parameter(Mandatory)][string]$VMPattern,
  [Parameter(Mandatory)][string]$VMName,
  [Parameter(Mandatory)][string]$DiskName,
  [Parameter(Mandatory)][int]$Iops,
  [Parameter(Mandatory)][string]$StateFile,
  [switch]$Apply
)
. (Join-Path $PSScriptRoot '..' 'lib-vc.ps1')
Gd-RequireApply $Apply.IsPresent

if ($DiskName -cnotmatch '^Hard disk [0-9]{1,2}$') { Gd-Die "-DiskName must look like 'Hard disk 2'" }
if ($Iops -lt 16 -or $Iops -gt 100000) { Gd-Die "-Iops must be 16 to 100000" }
if (-not (Test-Path -LiteralPath $StateFile)) { Gd-Die "state file $StateFile is missing; run this through break.sh" }

Gd-Connect $Server $ExpectName

# ---- checks (read-only) -------------------------------------------------------------
Write-Host "--- Checks (read-only)"
$vm = Gd-LabVM $VMName $VMPattern -NeedPoweredOn
$disks = @(Get-HardDisk -VM $vm | Where-Object { $_.Name -ceq $DiskName })
if ($disks.Count -ne 1) { Gd-Die "VM '$VMName' has no single disk named '$DiskName'" }
$disk = $disks[0]
# VERIFY in first dry-run on your version: DiskType is 'Flat' for a normal VMDK ('RawPhysical' / 'RawVirtual' for an RDM)
if ("$($disk.DiskType)" -ne 'Flat') {
  Gd-Die "'$DiskName' is a $($disk.DiskType) disk. Only a normal virtual disk (Flat) is allowed."
}
# VERIFY in first dry-run on your version: DiskResourceConfiguration, Key and DiskLimitIOPerSecond (-1 = unlimited)
$rc = Get-VMResourceConfiguration -VM $vm
$dr = @($rc.DiskResourceConfiguration | Where-Object { $_.Key -eq $disk.ExtensionData.Key })
if ($dr.Count -ne 1) { Gd-Die "cannot read the IOPS limit of '$DiskName'" }
$old = [long]$dr[0].DiskLimitIOPerSecond
Gd-Info "VM $($vm.Name) ($($vm.Id)), $DiskName = $($disk.Filename), IOPS limit now: $old (-1 = unlimited)"
if ($old -ne -1) {
  Gd-Die "'$DiskName' already has an IOPS limit ($old). Pick a disk with no limit, so restore puts back exactly 'unlimited'."
}

# ---- save state, then change --------------------------------------------------------
Gd-StatePut $StateFile 'vm-id' "$($vm.Id)"
Gd-StatePut $StateFile 'disk-key' "$($disk.ExtensionData.Key)"
Gd-StatePut $StateFile 'old-limit' "$old"
Gd-StatePut $StateFile 'set-limit' "$Iops"
Gd-StatePut $StateFile 'change-started' 'yes'

Write-Host "--- Change"
Write-Host "  >> Set-VMResourceConfiguration -Configuration <$($vm.Name)> -Disk '$DiskName' -DiskLimitIOPerSecond $Iops"
# VERIFY in first dry-run on your version
$null = Set-VMResourceConfiguration -Configuration $rc -Disk $disk -DiskLimitIOPerSecond $Iops -Confirm:$false

# ---- after (read-only) --------------------------------------------------------------
Write-Host "--- After (read-only)"
$rc2 = Get-VMResourceConfiguration -VM $vm
$now = @($rc2.DiskResourceConfiguration | Where-Object { $_.Key -eq $disk.ExtensionData.Key })[0].DiskLimitIOPerSecond
Gd-Info "IOPS limit of '$DiskName' on $($vm.Name) is now $now"
if ([long]$now -ne $Iops) { Gd-Die "the limit reads $now, expected $Iops. Run restore.sh and check by hand." }
Gd-Exit 0
GDEOF_23
cat > 'gameday/09-vc-vm-disk-iops-limit/restore.ps1' <<'GDEOF_24'
# GameDay 09-vc-vm-disk-iops-limit / restore.ps1
# Environment: vCenter, VMware PowerCLI in pwsh. Never connects to an ESXi host.
# Started by restore.sh with --apply. Puts back the IOPS limit that break.ps1 saved, on
# the same VM (by id) and the same disk (by device key). Exit 3: the limit was changed
# by someone else; nothing is touched and the state stays open.
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$ExpectName,
  [Parameter(Mandatory)][string]$VMPattern,
  [Parameter(Mandatory)][string]$VMName,
  [Parameter(Mandatory)][string]$DiskName,
  [Parameter(Mandatory)][string]$VMId,
  [Parameter(Mandatory)][int]$DiskKey,
  [Parameter(Mandatory)][long]$OldLimit,
  [Parameter(Mandatory)][long]$SetLimit,
  [switch]$Apply
)
. (Join-Path $PSScriptRoot '..' 'lib-vc.ps1')
Gd-RequireApply $Apply.IsPresent

Gd-Connect $Server $ExpectName

# ---- checks (read-only) -------------------------------------------------------------
Write-Host "--- Checks (read-only)"
$vm = Gd-LabVM $VMName $VMPattern
if ("$($vm.Id)" -cne $VMId) { Gd-Die "VM '$VMName' has id $($vm.Id), but break.ps1 changed $VMId. Not touching it." }
$disks = @(Get-HardDisk -VM $vm | Where-Object { $_.ExtensionData.Key -eq $DiskKey })
if ($disks.Count -ne 1) { Gd-Die "the disk break.ps1 changed (device key $DiskKey) is not on $VMName any more; check by hand" }
$disk = $disks[0]
if ($disk.Name -cne $DiskName) { Gd-Info "note: the disk with key $DiskKey is now named '$($disk.Name)'" }
# VERIFY in first dry-run on your version
$rc = Get-VMResourceConfiguration -VM $vm
$dr = @($rc.DiskResourceConfiguration | Where-Object { $_.Key -eq $DiskKey })
if ($dr.Count -ne 1) { Gd-Die "cannot read the IOPS limit of the disk with key $DiskKey; check by hand" }
$cur = [long]$dr[0].DiskLimitIOPerSecond
Gd-Info "IOPS limit of '$($disk.Name)' now: $cur (saved before break: $OldLimit, set by break: $SetLimit)"

# ---- change -------------------------------------------------------------------------
Write-Host "--- Change"
if ($cur -eq $OldLimit) {
  Gd-Info "the limit is already back to $OldLimit (the trainee fixed it). No change sent."
  Gd-Exit 0
}
if ($cur -ne $SetLimit) {
  Gd-Info "the limit is $cur: neither the saved value nor what break set. Someone changed it. Not touching it."
  Gd-Info "Set it by hand in vCenter (VM > Edit Settings > $($disk.Name) > Limit - IOPs), then run restore.sh again to close the state."
  Gd-Exit 3
}
Write-Host "  >> Set-VMResourceConfiguration -Configuration <$($vm.Name)> -Disk '$($disk.Name)' -DiskLimitIOPerSecond $OldLimit"
# VERIFY in first dry-run on your version (-1 = unlimited)
$null = Set-VMResourceConfiguration -Configuration $rc -Disk $disk -DiskLimitIOPerSecond $OldLimit -Confirm:$false

# ---- verify (read-only) -------------------------------------------------------------
Write-Host "--- Verify (read-only)"
$rc2 = Get-VMResourceConfiguration -VM $vm
$now = [long]@($rc2.DiskResourceConfiguration | Where-Object { $_.Key -eq $DiskKey })[0].DiskLimitIOPerSecond
Gd-Info "IOPS limit of '$($disk.Name)' is now $now"
if ($now -ne $OldLimit) { Gd-Die "the limit reads $now, expected $OldLimit. Check by hand." }
Gd-Exit 0
GDEOF_24
mkdir -p "gameday/10-vc-vm-leftover-snapshot"
cat > 'gameday/10-vc-vm-leftover-snapshot/break.sh' <<'GDEOF_25'
#!/usr/bin/env bash
# GameDay 10-vc-vm-leftover-snapshot / break.sh
# Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
# Takes ONE snapshot of ONE lab VM and leaves it, like a backup job that forgot to clean
# up. The PowerCLI work is in break.ps1.
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'U'
Scenario 10-vc-vm-leftover-snapshot (break)
  Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
  Takes one snapshot (no memory, no quiesce) of one lab VM and leaves it in place.
  The snapshot name must start with gd-. The VM name must match the lab VM pattern of
  the target line in lab-targets.conf.
  Refused: templates, powered-off VMs, VMs whose name is not unique, VMs that already
  have a snapshot or need consolidation, and VMs on a datastore under 15% free.
  Needs pwsh with VMware PowerCLI on this machine. pwsh asks for the lab vCenter
  account each run; nothing is stored.
  Do not leave it for days: the snapshot file grows with every write of the VM.

Required options:
  --vm NAME           the lab VM (plain name: letters, digits, _ . -)
  --snapshot gd-NAME  the snapshot name, must start with gd-

Example:
  10-vc-vm-leftover-snapshot/break.sh --target lab-vc --vm gd-lab-db01 --snapshot gd-backup-0412
U
  gd_usage_common
}

# ---- options ------------------------------------------------------------------------
SCN="10-vc-vm-leftover-snapshot"
gd_parse "$@"
gd_need vm snapshot
VM="${OPT[vm]}" SNAP="${OPT[snapshot]}"
gd_match "$SNAP" '^gd-[A-Za-z0-9_.-]{1,60}$' "--snapshot (must start with gd-)"

gd_target vc
gd_vc_vm "$VM"
gd_begin "$SCN" "Take snapshot $SNAP of VM $VM and leave it" "one VM snapshot, $SNAP on VM $VM"
[ "$APPLY" -eq 0 ] || [ ! -e "$(gd_statefile)" ] || gd_die "this fault is already active on $TARGET ($(gd_statefile)). Run restore.sh first."

# ---- plan ---------------------------------------------------------------------------
echo "--- Plan (one PowerCLI session, in break.ps1)"
echo "  connect     : Connect-VIServer $T_ADDR (asks for the lab account), then check"
echo "                \$global:DefaultVIServer.Name = '$T_ID' and that it is a vCenter"
echo "  read        : Get-VM -Name $VM (exactly one, matches '$T_PAT', not a template, powered on)"
echo "  read        : Get-Snapshot -VM $VM (must be none), consolidation not needed"
echo "  read        : Get-Datastore -RelatedObject $VM (each 15% free or more)"
echo "  save        : vm-id, then snapshot-id -> $(gd_statefile)"
echo "  change      : New-Snapshot -VM $VM -Name $SNAP -Memory:\$false -Quiesce:\$false"
echo "  read        : Get-Snapshot -VM $VM (the new one shows)"

# ---- save state, run ----------------------------------------------------------------
gd_state_new
gd_state_put vm "$VM"
gd_state_put snapshot "$SNAP"

echo "--- Run"
if ! gd_pwsh "$HERE/break.ps1" -VMName "$VM" -SnapshotName "$SNAP" -StateFile "$(gd_statefile)"; then
  if [ "$APPLY" -eq 1 ] && ! grep -q '^change-started=yes' "$(gd_statefile)"; then
    rm -f "$(gd_statefile)"
    gd_die "break.ps1 stopped before any change. Nothing changed; no state kept."
  fi
  gd_die "break.ps1 stopped after it started the change. Saved state is kept: run restore.sh with the same options."
fi

UNDO="$(dirname "${BASH_SOURCE[0]}")/restore.sh --target $TARGET --vm $VM --snapshot $SNAP"
echo
if [ "$APPLY" -eq 1 ]; then
  echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $UNDO"
else
  echo "DRY RUN only: nothing changed, no fault is active. With --apply this ends with:"
  echo "Fault is active. Give the trainee the symptoms from the GameDay page. Undo with: $UNDO"
fi
GDEOF_25
chmod +x 'gameday/10-vc-vm-leftover-snapshot/break.sh'
cat > 'gameday/10-vc-vm-leftover-snapshot/restore.sh' <<'GDEOF_26'
#!/usr/bin/env bash
# GameDay 10-vc-vm-leftover-snapshot / restore.sh
# Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
# Deletes exactly the snapshot break.sh made (same VM id, name and snapshot id).
set -euo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lib.sh"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

usage() {
  cat <<'U'
Scenario 10-vc-vm-leftover-snapshot (restore)
  Environment: vCenter (VMware PowerCLI in pwsh, vCenter only, never an ESXi host)
  Deletes the one snapshot break.sh made, checked by VM id, name and snapshot id. The
  VM keeps its current data (vCenter merges the snapshot into the disk). If the trainee
  already deleted it, nothing is sent. If newer snapshots hang under it, it stops.

Required options (the same values as break.sh):
  --vm NAME  --snapshot gd-NAME
U
  gd_usage_common
}

st_get() {
  if [ "$APPLY" -eq 1 ] || [ -f "$(gd_statefile)" ]; then gd_state_get "$1"; else echo "<saved-$1>"; fi
}
is_ph() { case "$1" in "<"*">") return 0 ;; esac; return 1; }
st_check() {
  local s; s="$(st_get "$1")"
  is_ph "$s" || [ "$s" = "$2" ] || gd_die "--$1 is '$2' but break.sh saved '$s' for $TARGET"
}

# ---- options ------------------------------------------------------------------------
SCN="10-vc-vm-leftover-snapshot"
gd_parse "$@"
gd_need vm snapshot
VM="${OPT[vm]}" SNAP="${OPT[snapshot]}"
gd_match "$SNAP" '^gd-[A-Za-z0-9_.-]{1,60}$' "--snapshot (must start with gd-)"

gd_target vc
gd_vc_vm "$VM"
gd_begin "$SCN" "Delete snapshot $SNAP of VM $VM (the one break.sh made)" "one VM snapshot, $SNAP on VM $VM"

st_check vm "$VM"
st_check snapshot "$SNAP"
VMID="$(st_get vm-id)" SNAPID="$(st_get snapshot-id)"
if [ "$APPLY" -eq 1 ]; then
  [ -n "$VMID" ] || gd_die "the state file has no vm-id: break.ps1 stopped before the change. Check the VM by hand, then move $(gd_statefile) to $GD_STATE/done/."
  [ -n "$SNAPID" ] || { gd_info "no snapshot id was saved; the snapshot is matched by name only"; SNAPID="none"; }
  gd_match "$SNAPID" '^[A-Za-z0-9_./:-]{1,120}$' "saved snapshot-id"
fi

# ---- plan ---------------------------------------------------------------------------
echo "--- Plan (one PowerCLI session, in restore.ps1)"
echo "  connect     : Connect-VIServer $T_ADDR, identity check '$T_ID', must be a vCenter"
echo "  read        : the VM by name, its id must be $VMID; snapshot $SNAP, its id must be $SNAPID"
echo "  change      : Remove-Snapshot $SNAP (only that one, no -RemoveChildren)"
echo "  read        : the snapshot is gone; is consolidation needed?"

echo "--- Run"
gd_pwsh "$HERE/restore.ps1" -VMName "$VM" -SnapshotName "$SNAP" -VMId "$VMID" -SnapshotId "$SNAPID" \
  || gd_die "restore.ps1 did not finish. State kept: check the VM's snapshots by hand and run restore.sh again."

echo "Mentor should see: in vCenter, VM $VM > Snapshots shows no $SNAP, and the VM's Summary"
echo "  has no 'consolidation is needed' warning. The datastore's used space drops back."
gd_state_done
echo
if [ "$APPLY" -eq 1 ]; then echo "Restored. Check the output above."
else echo "DRY RUN only: nothing changed. With --apply this ends with: Restored. Check the output above."; fi
GDEOF_26
chmod +x 'gameday/10-vc-vm-leftover-snapshot/restore.sh'
cat > 'gameday/10-vc-vm-leftover-snapshot/break.ps1' <<'GDEOF_27'
# GameDay 10-vc-vm-leftover-snapshot / break.ps1
# Environment: vCenter, VMware PowerCLI in pwsh. Never connects to an ESXi host.
# Started by break.sh with --apply, after its lab checks. Takes ONE snapshot (name gd-...,
# no memory, no quiesce) of ONE lab VM that has no snapshots, and saves its id.
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$ExpectName,
  [Parameter(Mandatory)][string]$VMPattern,
  [Parameter(Mandatory)][string]$VMName,
  [Parameter(Mandatory)][string]$SnapshotName,
  [Parameter(Mandatory)][string]$StateFile,
  [switch]$Apply
)
. (Join-Path $PSScriptRoot '..' 'lib-vc.ps1')
Gd-RequireApply $Apply.IsPresent

if ($SnapshotName -cnotmatch '^gd-[A-Za-z0-9_.-]{1,60}$') { Gd-Die "-SnapshotName must start with gd-" }
if (-not (Test-Path -LiteralPath $StateFile)) { Gd-Die "state file $StateFile is missing; run this through break.sh" }

Gd-Connect $Server $ExpectName

# ---- checks (read-only) -------------------------------------------------------------
Write-Host "--- Checks (read-only)"
$vm = Gd-LabVM $VMName $VMPattern -NeedPoweredOn
$snaps = @(Get-Snapshot -VM $vm -ErrorAction SilentlyContinue)
if ($snaps.Count -gt 0) {
  Gd-Die "VM '$VMName' already has $($snaps.Count) snapshot(s). This scenario needs a VM with none, so restore removes exactly one."
}
# VERIFY in first dry-run on your version: Runtime.ConsolidationNeeded
if ($vm.ExtensionData.Runtime.ConsolidationNeeded) { Gd-Die "VM '$VMName' already needs disk consolidation; fix that first" }
foreach ($ds in @(Get-Datastore -RelatedObject $vm)) {
  $pct = if ($ds.CapacityGB -gt 0) { [math]::Round(100 * $ds.FreeSpaceGB / $ds.CapacityGB, 1) } else { 0 }
  Gd-Info "datastore $($ds.Name): $pct% free"
  if ($pct -lt 15) { Gd-Die "datastore $($ds.Name) has only $pct% free. A snapshot grows with every write; pick a VM on a datastore with room." }
}

# ---- save state, then change --------------------------------------------------------
Gd-StatePut $StateFile 'vm-id' "$($vm.Id)"
Gd-StatePut $StateFile 'change-started' 'yes'

Write-Host "--- Change"
Write-Host "  >> New-Snapshot -VM $($vm.Name) -Name $SnapshotName -Memory:`$false -Quiesce:`$false"
# VERIFY in first dry-run on your version
$snap = New-Snapshot -VM $vm -Name $SnapshotName -Memory:$false -Quiesce:$false -Confirm:$false
Gd-StatePut $StateFile 'snapshot-id' "$($snap.Id)"

# ---- after (read-only) --------------------------------------------------------------
Write-Host "--- After (read-only)"
$all = @(Get-Snapshot -VM $vm)
Gd-Info "VM $($vm.Name) now has $($all.Count) snapshot(s): $(($all | ForEach-Object { $_.Name }) -join ', ')"
if (-not ($all | Where-Object { $_.Id -ceq "$($snap.Id)" })) { Gd-Die "the new snapshot does not show; run restore.sh and check by hand" }
Gd-Exit 0
GDEOF_27
cat > 'gameday/10-vc-vm-leftover-snapshot/restore.ps1' <<'GDEOF_28'
# GameDay 10-vc-vm-leftover-snapshot / restore.ps1
# Environment: vCenter, VMware PowerCLI in pwsh. Never connects to an ESXi host.
# Started by restore.sh with --apply. Deletes exactly the snapshot break.ps1 made (same
# VM id, same name, same snapshot id). Deleting a snapshot keeps the VM's current data:
# vCenter merges the delta into the disk. Snapshots taken after it are not touched; if
# there are any, the script stops and the state stays open.
param(
  [Parameter(Mandatory)][string]$Server,
  [Parameter(Mandatory)][string]$ExpectName,
  [Parameter(Mandatory)][string]$VMPattern,
  [Parameter(Mandatory)][string]$VMName,
  [Parameter(Mandatory)][string]$SnapshotName,
  [Parameter(Mandatory)][string]$VMId,
  [string]$SnapshotId = 'none',
  [switch]$Apply
)
. (Join-Path $PSScriptRoot '..' 'lib-vc.ps1')
Gd-RequireApply $Apply.IsPresent

if ($SnapshotName -cnotmatch '^gd-[A-Za-z0-9_.-]{1,60}$') { Gd-Die "-SnapshotName must start with gd-" }

Gd-Connect $Server $ExpectName

# ---- checks (read-only) -------------------------------------------------------------
Write-Host "--- Checks (read-only)"
$vm = Gd-LabVM $VMName $VMPattern
if ("$($vm.Id)" -cne $VMId) { Gd-Die "VM '$VMName' has id $($vm.Id), but break.ps1 changed $VMId. Not touching it." }
$all = @(Get-Snapshot -VM $vm -ErrorAction SilentlyContinue)
$mine = @($all | Where-Object { $_.Name -ceq $SnapshotName })

# ---- change -------------------------------------------------------------------------
Write-Host "--- Change"
if ($mine.Count -eq 0) {
  Gd-Info "snapshot '$SnapshotName' is gone already (the trainee deleted it). No change sent."
} else {
  if ($mine.Count -gt 1) { Gd-Die "$($mine.Count) snapshots are named '$SnapshotName'; delete the right one by hand" }
  $snap = $mine[0]
  if ($SnapshotId -ne 'none' -and "$($snap.Id)" -cne $SnapshotId) {
    Gd-Die "snapshot '$SnapshotName' has id $($snap.Id), not $SnapshotId that break.ps1 made. Not touching it."
  }
  # VERIFY in first dry-run on your version: ParentSnapshotId on PowerCLI snapshot objects
  $children = @($all | Where-Object { "$($_.ParentSnapshotId)" -ceq "$($snap.Id)" })
  if ($children.Count -gt 0) {
    Gd-Die "snapshot '$SnapshotName' has $($children.Count) snapshot(s) taken after it. Handle them by hand, then run restore.sh again."
  }
  Write-Host "  >> Remove-Snapshot -Snapshot $SnapshotName (VM $($vm.Name)), without -RemoveChildren"
  # VERIFY in first dry-run on your version
  Remove-Snapshot -Snapshot $snap -Confirm:$false
}

# ---- verify (read-only) -------------------------------------------------------------
Write-Host "--- Verify (read-only)"
$vm2 = Get-VM -Id $vm.Id
$left = @(Get-Snapshot -VM $vm2 -ErrorAction SilentlyContinue | Where-Object { $_.Name -ceq $SnapshotName })
if ($left.Count -gt 0) { Gd-Die "snapshot '$SnapshotName' is still there; check the vCenter task and try again" }
Gd-Info "snapshot '$SnapshotName' is gone. Snapshots left on the VM: $(@(Get-Snapshot -VM $vm2 -ErrorAction SilentlyContinue).Count)"
Gd-Info "needs consolidation: $($vm2.ExtensionData.Runtime.ConsolidationNeeded)"
if ($vm2.ExtensionData.Runtime.ConsolidationNeeded) {
  Gd-Info "consolidate in vCenter: VM > Snapshots > Consolidate (on the VM's Actions menu)."
}
Gd-Exit 0
GDEOF_28
mkdir -p "gameday/11-pmax-sg-host-io-limit"
cat > 'gameday/11-pmax-sg-host-io-limit/break.sh' <<'GDEOF_29'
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
GDEOF_29
chmod +x 'gameday/11-pmax-sg-host-io-limit/break.sh'
cat > 'gameday/11-pmax-sg-host-io-limit/restore.sh' <<'GDEOF_30'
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
GDEOF_30
chmod +x 'gameday/11-pmax-sg-host-io-limit/restore.sh'
echo "GameDay scripts are in ./gameday. Read gameday/README.md, then copy the two example confs."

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

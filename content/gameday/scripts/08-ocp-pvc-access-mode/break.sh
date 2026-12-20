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

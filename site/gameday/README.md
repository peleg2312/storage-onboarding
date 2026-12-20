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

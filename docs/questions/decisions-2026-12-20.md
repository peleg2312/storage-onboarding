# Peleg's answers to the 80 open questions (2026-12-20 ~18:00) — how they are applied

Raw answers: `answers-2026-12-20.json` (question, what the course assumed, his answer נכון/לא נכון/לא בטוח, his text).
Where a "נכון" answered a "which/what" question, it means the course's current statement is right. Where his answer is unclear, the course stops stating it as fact (neutral wording), and it goes to the follow-up list at the end.

## General / access
- a1 Trainee has write access on the lab arrays (creates SVM/LIFs, SG/masking, PowerFlex volumes). Keep.
- a2 Lab MDS/FI/vCenter are separate gear from production. Keep.
- a3 Trainee has read CLI access to production (ssh MDS/ONTAP, scli, oc) — BUT PowerMax is worked only in the Unisphere UI, not symcli (a31).
- a4 VMware/compute/OpenShift are separate teams and we change nothing in UCS/OpenShift platform — BUT in VMware the storage team itself creates datastores, rescans, mounts/unmounts, detaches devices. Tasks may have the trainee do these in vCenter (lab).
- a5 Unsure whether "real" case files really happened. Drop the claim "(אמיתי)/from a real incident" wording; keep the cases.
- a6 Everything is all-flash SAN (SSD). Drop HDD-as-our-environment statements (general theory may mention HDD).

## Fibre Channel / MDS / UCS
- a7 Production: each fabric has one core director holding all zoning; arrays on it; FI and small MDS in NPV. Keep. LAB: one lab MDS acts as two fabrics, split by VSAN 10 ("fabric A") and VSAN 20 ("fabric B").
- a8/a9 Current model statements and NX-OS 8.2 (old) / 9.4 (new) are right. Keep.
- a10 Production VSAN numbers vary — don't hardcode them (use `<VSAN>`); lab uses VSAN 10 and 20.
- a11 device-alias: they DO create a device-alias for a new host, only for readability (show outputs show names). The fcalias member is the host's pwwn. Zones are 2 fcaliases. Procedure: device-alias (+ device-alias commit) for visibility, fcalias with `member pwwn`, zone with 2 fcaliases (init/target), zoneset, activate, commit.
- a12 Naming conventions: unknown — don't state a convention as fact; examples are examples.
- a13 Enhanced zoning probably only on the new (9.4) switches; old may be basic. Say "on the new switches enhanced zoning; check `show zone status`".
- a14 Port-monitor/DIRL/FPIN: unknown — "if enabled, check with `show ...`".
- a15 SAN Analytics: enabled on the new switches.
- a16 FC speeds 16G and 32G (no 64G).
- a17 FI generation / server models unknown — no specific claims.
- a18 FI → MDS via SAN port-channel (F-port-channel), NPV. Keep.
- a19 No CLI access to FI at all. UCS is seen only read-only in the UCS Central UI. Remove `connect nxos` / FI CLI commands.
- a20 UCS managed via UCS Central (SANset reads it). Keep.
- a21 No boot from SAN. Remove boot-from-SAN content.
- a22 They don't look at WWPN prefixes in UCS. Remove "our WWPNs start with 20:00:00:25:b5" claims.
- a64 NDFC exists. State it (drop "if you have it").
- a65 MDS do NOT send syslog to Splunk (or trainee has no Splunk). Remove Splunk-for-MDS content/steps.
- a74 No "fabric A then B in the same window" / "24h between fabrics in upgrade" rule. Drop those process claims. (Lab work rule "fabric A, verify, then B" for zoning steps may stay as good practice, not as a company rule.)
- a77 checkpoint / copy run start only in really big changes ("שומרים בצד"). Host exposure: never (rule stays).
- a78 In `show zone name`, smart-zoning roles show in brackets: `fcalias name X vsan N [init]`.
- a79 `no member fcalias X` works without the role. Keep.
- a80 In `show zoneset active` the fcalias is expanded to `* fcid … [pwwn …]`.

## VMware
- a23 vSphere Client UI only — no PowerCLI in trainee tasks or answers (GameDay scripts run by the mentor may keep it).
- a24 LAB TOPOLOGY: 2 ESXi hosts. Each has 4 vmhbas. On each host one pair of vmhbas goes to the lab MDS (one switch, VSAN 10 + VSAN 20 as the two "fabrics"), which connects to the lab NetApp. The other pair goes to a pair of production-like MDS switches (real fabric A and B), which connect to PowerMax. Replace the old "cluster esx01/esx02 zoned to 4 PowerMax ports + esx03 with one vmhba per fabric" story.
- a25 vCenter/ESXi version statements right. Keep.
- a26 No Linux VM template in the lab; there is an existing VM to use.
- a27 RDMs mostly Oracle RAC and WSFC/SQL. Keep.
- a28 Datastore naming usually `<esxcluster>_<number>_<storagetype>` but varies — don't build tasks on it.
- a29 SIOC / Storage DRS / datastore clusters are in use. Keep.
- a70 Datastore usage alarm is at 90% (not 75/85 default).

## PowerMax
- a30 Generations: PowerMax 8000 and 8500, plus older VMAX. No 2000/2500.
- a31 Unisphere only (no symcli/Solutions Enabler). Rewrite every symcli step as Unisphere UI steps; mentor answers too.
- a32 In the lab the trainee creates the SG and everything: masking, host/host group (IG), port group, masking view.
- a33 Production structure (IG per host in cascaded IG per cluster; PG, SG, MV per cluster) right. Keep.
- a34 About 10 Unisphere instances, 10.x. Keep.
- a35 SRDF is NOT used. Remove SRDF content and tasks (or reduce to one line "exists, not used here").
- a36 Host I/O Limits on SGs used in production. Keep.
- a37 Naming statements right. Keep.
- a38 SnapVX and data reduction are NOT used on most SGs. Reduce SnapVX to awareness level; no tasks that assume snapshots/data reduction in use.
- a39 TDEVs in fixed standard sizes. Keep.

## NetApp ONTAP
- a40 ONTAP 9.16 in production, 9.19 in the lab.
- a41 AFF only. Drop ASA / ASA r2 / ONTAP Select as "ours" (one line of awareness max).
- a42 Lab cluster node count: unclear — follow-up.
- a43 NVMe/FC to ESXi in production; lab hosts support it. Keep.
- a44 SVMs are not symmetric active-active on 9.19 → ALUA everywhere; don't teach SAA as ours.
- a45/a48 One igroup per ESXi cluster with all hosts' WWPNs.
- a46 ONE SVM for all clusters. Inside it many volumes. Datastores: a volume with 4 LUNs. RDMs: a volume per type (data, rec, arch), each with many LUNs.
- a47 No SnapMirror for SAN volumes (and no active sync). Remove SnapMirror tasks / reduce to awareness.

## PowerFlex
- a49 Versions right. Important for the trainee: differences between Gen1 and Gen2 — performance, capacity, architecture. Strengthen that comparison.
- a50 Lab PowerFlex: 3 physical PowerEdge R650 servers.
- a51 PFMP in lab on 3 MVMs in vCenter from OVA. Keep.
- a52 Production ESXi consume PowerFlex (SDC VIB). Keep.
- a53 No fault sets.
- a54 4 data networks, layer 2, class B subnets on new systems and class C on old. No LACP claims.
- a55 PowerFlex Grafana is fed from the API (not CSM Observability).
- a56 No NVMe/TCP (SDT).
- a57 No restricted SDC mode, no snapshot policies, no replication.

## OpenShift / CSI
- a58 CSI PowerFlex 2.12 and 2.18. Keep.
- a59 CSI installed with Helm (not the CSM operator / OLM).
- a60 Trainee has cluster-admin in the lab cluster. Keep.
- a61 The lab OpenShift's CSI is connected to an operational PowerFlex system — OK because the trainee only touches the OpenShift side. Trainee must not change anything on that PowerFlex; volumes are created only through PVCs.
- a62 Driver namespace is `dell-csi-operator` (not vxflexos).
- a63 No OpenShift Virtualization.

## Monitoring / tools / process
- a66 OCI vs SANset: unclear — follow-up.
- a67/a68 MCP list and shared Grafana statements right. Keep.
- a69 Normal latency on flash: under ~8ms, depends on customer and location.
- a71 No MOP template / change board for every change (incl. host exposure). Remove.
- a72 In practice host exposure is done via קופה ראשית (MDS Builder); trainees do it by CLI to learn.
- a73 Where requests are opened / who approves: course claims are wrong — remove specifics.
- a75 No "30 days without I/O + owner approval + waiting period" LUN-removal process. Remove.
- a76 Claims about who may set QoS/Host I/O Limit and where it's documented: wrong — remove.

## Follow-up questions for Peleg
1. Lab hosts: earlier rule "host החפיפה = esx03" (unzoned, outside the cluster). Now: 2 ESXi with 4 vmhbas each. Is one of them the trainee's host (which name), and is it unzoned at start?
2. a42: is the lab ONTAP cluster one HA pair (2 nodes) or 4 nodes?
3. a66: does OCI exist at all, or does SANset replace it?
4. a8/a17: which MDS models (core/edge) and which FI generation — or leave generic?
5. a12: naming convention for fcalias / zone / zoneset / device-alias?
6. a5: which case files really happened?

## Round 2 (Peleg, 18:37–18:41)
- a81 The lab test cluster ("esxcluster test") has 2 ESXi; the trainee exposes storage to BOTH (the cluster), not one host.
- a82 The trainee also does the zoning of the PowerMax-side vmhbas.
- a83 Lab ESXi are behind UCS FIs. Keep the FI in the path.
- a84 FI generation not critical; keep models generic.
- a85 No fixed naming convention in the course: tell the trainee to check the existing convention and follow it.
- a86 Smart-zoning output formats unconfirmed: keep them marked "check on the switch".
- a87 SnapVX: not used in general; keep as added-value knowledge only. No task and no UI walk-through → remove pmax-data-2.
- a88 GameDay script 11: rewrite against Unisphere REST (no Solutions Enabler). The PowerMax is NOT a lab array: it must never be broken. Only a dedicated GameDay SG of the lab test cluster.
- a89 ONTAP lab = one HA pair (2 nodes).
- a90 PowerFlex lab: 4 data networks with MTU 9000, plus 2 management networks (one management, one iDRAC).
- a91 CSI via plain `helm install`, no fixed release name.
- a92 CSM Resiliency (podmon) not installed, but the trainee learns what it is, what it solves and why.
- a93 The trainee also has `scli` (read) on the operational PowerFlex.
- a94 OCI exists, less used.
- a95 Splunk is used a little for scripts and is being replaced by Elastic, which holds the logs of all CSIs in all OpenShift clusters (via the Logging Operator).
- a96 Real cases: unsure; keep neutral wording.

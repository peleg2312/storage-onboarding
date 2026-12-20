// The real action for each exposure stage, in the course's order (PowerMax 2 and PowerMax 6).
// Each stage: what is done in Unisphere and the same thing in Solutions Enabler (symcli).
// Names follow the course examples: SID 0786, SG_ESX_CL01, PG_CL01, IG_CL01, MV_CL01, device 001FD.
export const CMDS = [
  [
    "MDS (before): each vmhba WWPN is zoned to the 2 FA ports of its fabric · vCenter: Host > Configure > Storage Adapters → WWPNs",
    "symaccess -sid 0786 list logins -wwn 20000025b50a001f      # logged in to 1D:4 and 2D:4?",
  ],
  [
    "Unisphere: Hosts > Hosts > Create Host (esx01, esx02: the 2 WWPNs of each) → Create Host Group IG_CL01",
    "symaccess -sid 0786 create -name IG_esx01 -type initiator -wwn 20000025b50a001f ; ... add -wwn 20000025b50b001f ; symaccess -sid 0786 -name IG_CL01 -type initiator add -ig IG_esx01",
  ],
  [
    "Unisphere: Hosts > Port Groups > Create Port Group PG_CL01 → tick 1D:4, 2D:4 (fabric A) and 1D:5, 2D:5 (fabric B)",
    "symaccess -sid 0786 -type port -name PG_CL01 -dirport 1D:4,2D:4,1D:5,2D:5 create",
  ],
  [
    "Unisphere: Storage > Storage Groups > Create: SG_ESX_CL01 · Storage Resource Pool SRP_1 · Service Level Diamond",
    "symsg -sid 0786 create SG_ESX_CL01 -sl Diamond -srp SRP_1",
  ],
  [
    "Unisphere (same wizard): Volumes 1 · Volume Capacity 2 TB → device 001FD in SG_ESX_CL01",
    "symdev -sid 0786 create -tdev -emulation fba -cap 2048 -captype gb -N 1 -v ; symsg -sid 0786 -sg SG_ESX_CL01 add dev 001FD",
  ],
  [
    "Unisphere (same wizard): Host Group IG_CL01 · Port Group PG_CL01 · Masking View MV_CL01 → Run Now",
    "symaccess -sid 0786 create view -name MV_CL01 -sg SG_ESX_CL01 -pg PG_CL01 -ig IG_CL01 ; symaccess -sid 0786 show view MV_CL01   # HLU",
  ],
  [
    "vCenter: right-click the cluster > Storage > Rescan Storage",
    "→ Storage Devices: EMC SYMMETRIX · naa.60000970000197600786533030314644 · Paths: 4 per host, all Active (I/O)",
  ],
  [
    "vCenter: Rescan Storage on the cluster → EMC SYMMETRIX naa.60000970000197600786533030314644 · Paths: 4 per host, Active (I/O)",
    "New Datastore → VMFS6 → pick the device by its NAA, not by size → DS_CL01_01   (or for a VM: Add New Device > RDM Disk → the same NAA)",
  ],
];

# Checklist photo, 2026-12-28

## Added in 1.16.0
| Line in the photo | Where |
|---|---|
| Why qtree and not volumes, junction path, namespace, CIFS and NFS permissions | NetApp 1, task ontap-nas-1 |
| Snap policy | PowerMax 3 (text and self-check only: SnapVX is not used, answer a87) |
| What the CLI can do, volume and TDEV, TDEV types (gatekeeper) | PowerMax 1, task powermax-19. Knowledge only: the team works in Unisphere (a31) |
| SCM and NAND, disks to directors, where Unisphere runs | PowerMax 0, task pmax-family-9 |
| PowerPath, active/active | PowerMax 5 (text and self-check) |
| MDS name, models, 9718 digits, ISL | MDS 1, task mds-19 (MDS 3) |
| FEC | FC 1, task mds-19 |
| Faulty port | task mds-lab-19: made by hand by the mentor, a port that is up with errors |
| PowerFlex with the DNS fault | task pflex-lab-19, before the install |
| Why each storage type, in which environment | task ontap-lab-19, end of NetApp 7 |
| Time per topic for each trainee | system: target date per topic, mentor only |

## Waiting for Peleg
"PC" in the NetApp list (port-channel?), the team standard (datastore sizes, environments, names), Groupy and Pandora, the DC visit, current NetApp problems and new technologies, a sample SAN STATUS report, the two PowerMax PDFs and the PowerFlex documents.

## Vendor facts
- FEC: optional at 16G, both sides, fixed speed (Cisco MDS 9000 guide); "enabled by default" on a 32G port (Cisco NDFC monitoring white paper output).
- 9706 / 9710 / 9718: 4 / 8 / 16 line cards, 192 / 384 / 768 ports (Cisco MDS series guide).
- SCM drives 750GB and 1.5TB on the 8000, no mixed RAID groups (Dell h16739). The 8500 spec sheet lists NVMe flash only.
- Snapshot policies: 10 minute minimum, up to 4 per SG, three defaults, lowering the count deletes snapshots (Dell h18432).
- Security styles and junction paths: docs.netapp.com.
- Not confirmed from a vendor page here: the exact Unisphere screen that shows the drive type, PowerPath's comparison with the built-in multipathing (Dell's pages were blocked), the Unisphere URL port.

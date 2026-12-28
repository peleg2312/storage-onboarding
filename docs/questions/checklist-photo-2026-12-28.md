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

## Peleg's answers, 12-28 13:08 to 13:11 (added in 1.17.0)
- "pc זה פורט צאנל,  בביקור בdc רואים את השרתים הפיזים שלנו ואיך הדברים יושבים ונראים"
- "בgroup וpnadora מקבלים הרשאות לדברים של הצוות ניטור מייל ולמכונות". Which of the two gives which permission is not known.
- "הבעיות שיש לנו עכשיו זה nvme tcp להכניס לראות איך עובד וגם בעיה של datastore תוכנים מכונה וכזה ואם לעשות או איך qos כי כרגע לא עושים בsan". NVMe/TCP is read as ESXi to NetApp: Trident already uses it in production.
- "עזוב את שני הקישורים pdf תוריד אוצם": the two PowerMax PDFs are dropped.
- "בסביבות רגילות עושים 10tb יש מקומות שפחות שנותים 2, לא datastore נפרד יושבים לא מעט vm על אותו אחד וזה יוצר בעיה ש אחד מספים ופוגע באחרים". Read as: one VM floods the datastore with I/O.

## Waiting for Peleg
Which places get 2TB, the naming convention, a sample SAN STATUS report, the PowerFlex documents, a bad cable or SFP for mds-lab-19.

## Vendor facts
- FEC: optional at 16G, both sides, fixed speed (Cisco MDS 9000 guide); "enabled by default" on a 32G port (Cisco NDFC monitoring white paper output).
- 9706 / 9710 / 9718: 4 / 8 / 16 line cards, 192 / 384 / 768 ports (Cisco MDS series guide).
- SCM drives 750GB and 1.5TB on the 8000, no mixed RAID groups (Dell h16739). The 8500 spec sheet lists NVMe flash only.
- Snapshot policies: 10 minute minimum, up to 4 per SG, three defaults, lowering the count deletes snapshots (Dell h18432).
- Security styles and junction paths: docs.netapp.com.
- Not confirmed from a vendor page here: the exact Unisphere screen that shows the drive type, PowerPath's comparison with the built-in multipathing (Dell's pages were blocked), the Unisphere URL port.
- Port-channel on F ports is for NPV switches and FIs (Cisco MDS interfaces guide 8.x). ONTAP interface groups combine network ports of one node (docs.netapp.com).
- SIOC on a datastore, and shares and reservations in its policies, are deprecated in vSphere 8.0 U3; limits in storage policies stay (VMware blog, 2024-06-25).
- NVMe/TCP: ONTAP 9.10.1 and later, no RDM (NetApp ESXi 8 NVMe host guide). ESXi setup: one port group and VMkernel port per network, one active uplink each, one software adapter per NIC (NetApp virtualization docs).
- RAS white paper: H17064.7, November 2022.

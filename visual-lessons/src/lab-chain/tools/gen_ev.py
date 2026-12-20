import json,sys
NAMES=" מספרים ושמות בשיעור: 4 נתיבים, 2 נתיבים, 0 נתיבים, LUN ID 10, node-01, node-02, naa.600a0980, naa.60000970, device של 10GB, PVC של 5Gi, worker-1, lab-pvc-1, VMFS 6, שלב 0 עד 5, בכוונון 0 או 1."
REV="onboarding-content, 2026-12-19 (export 2026-12-19T17:22Z, 233 tasks)"
SRC=[
 ("course-connect","קורס החפיפה · הכל מתחבר","פרק 71-connect: שתי השרשראות ב-lab, אבן רוזטה 1, יתירות בכשל"),
 ("course-lab","קורס החפיפה · Lab","פרק 73-lab: מה ה-lab צריך לכלול"),
 ("course-journey","קורס החפיפה · מסע הבלוק","פרק 70-journey: מסלולים 1 ו-2, טבלת המזהים"),
 ("course-ucs","קורס החפיפה · UCS ו-Fabric Interconnect","פרק 23-ucs: vHBA לכל fabric, FI במצב NPV"),
 ("course-mds","קורס החפיפה · MDS 3","פרק 21-mds: device-alias, zone, zoneset activate, zone commit"),
 ("course-ontap","קורס החפיפה · NetApp 1","פרק 38-ontap: ALUA, Selective LUN Map"),
 ("course-mds-lab","קורס החפיפה · MDS 5","פרק 24-mds-lab: קלאסטר הבדיקות, סדר העבודה בשני ה-fabrics, ומשימה mds-lab-4"),
 ("course-vmware-ops","קורס החפיפה · VMware 2","פרק 27-vmware-ops: datastore לפי NAA, RDM ו-pRDM"),
 ("course-vmware-lab","קורס החפיפה · VMware 3","פרק 28-vmware-lab ומשימות vmware-lab-1, vmware-lab-3, vmware-lab-6"),
 ("course-ontap-lab","קורס החפיפה · NetApp 7","פרק 44-ontap-lab ומשימות ontap-lab-2, ontap-lab-3, ontap-lab-4"),
 ("course-pmax-lab","קורס החפיפה · PowerMax 6","פרק 35-pmax-lab: שמות האובייקטים, ומשימה pmax-lab-4"),
 ("course-powerflex","קורס החפיפה · PowerFlex 1","פרק 47-powerflex: SDC, SDS ו-MDM"),
 ("course-pflex-lab","קורס החפיפה · PowerFlex 7","פרק 53-pflex-lab: מינימום ל-lab, ומשימות pflex-lab-7, pflex-lab-8, pflex-lab-9"),
 ("course-csi","קורס החפיפה · OpenShift 4 (CSI PowerFlex)","פרק 58-csi: ה-SDC בנוד, ControllerPublish, NodeStage"),
 ("course-ocp-trouble","קורס החפיפה · OpenShift 6","פרק 60-ocp-trouble: עץ ההחלטה ותקלה 2"),
 ("course-ocp-lab","קורס החפיפה · OpenShift 7","פרק 61-ocp-lab ומשימה ocp-lab-3"),
]
def S(id,steps,src,text,basis,passages): return dict(id=id,kind="sourced",steps=steps,sources=list(passages),text=text,basis=basis+NAMES,passages=passages)
def D(id,steps,text,basis): return dict(id=id,kind="derived",steps=steps,text=text,basis=basis+NAMES)
def I(id,steps,text,basis): return dict(id=id,kind="illustrative",steps=steps,text=text,basis=basis+NAMES)
def M(id,steps,when,text,basis,checks,variant=None):
  c=dict(id=id,kind="simulated",steps=steps,when=when,text=text,basis=basis+NAMES,checks=[dict(field=f,eq=v) for f,v in checks])
  if variant: c['variant']=variant
  return c
C=[
 S("three-chains",[0],None,"ב-lab יש שרשרת FC מ-NetApp ושרשרת FC מ-PowerMax דרך MDS ו-UCS FI עד ESXi, וקלאסטר OpenShift עם CSI של PowerFlex.","פרק הכל מתחבר מתאר את שתי שרשראות ה-FC, ופרק Lab מונה את קלאסטר OpenShift עם CSI. לפי עובדות ה-lab, ב-OpenShift של ה-lab יש רק את ה-CSI של PowerFlex.",{"course-connect":"NetAppFC LIF, igroup, LUN","course-lab":"וקלאסטר OpenShift עם CSI"}),
 S("two-fabrics",[0],None,"ל-host יש vHBA אחד לכל fabric, וכל fabric עובר ב-FI וב-MDS משלו.","פרק UCS: vHBA-A תמיד ב-fabric A ו-vHBA-B ב-fabric B.",{"course-ucs":"vHBA-A → תמיד fabric A, עם VSAN של A. vHBA-B → fabric B."}),
 S("ip-direct",[0,7],None,"ב-PowerFlex ה-SDC מדבר ישירות עם ה-SDSים שמחזיקים את ה-volume, בלי switch שאוכף zoning.","פרק PowerFlex 1 ומסע הבלוק.",{"course-powerflex":"ה-SDC מדבר ישירות עם כל ה-SDS שמחזיקים חלקים מה-volume","course-journey":"ב-PowerFlex אין switch \"חכם\" ואין בקר מרכזי"}),
 D("same-order",[0,9],"בכל שרשרת הסדר הוא: אובייקטים במערך, דרך אל ה-host, הרשאה, ה-host רואה את הדיסק, ושימוש בו.","סדר המשימות בפרקי ה-lab: NetApp 7 (SVM ו-LIFs, volume ו-LUN, ואז zoning, igroup, mapping, rescan ו-datastore), PowerMax 6 משימה 4 (zoning, IG, SG, device, MV, rescan, datastore), OpenShift 7 משימה 3 (StorageClass, PVC, pod, VolumeAttachment, מיפוי ל-SDC)."),
 S("ntap-svm",[1],None,"ב-lab יוצרים SVM בשם svm_lab_fc עם ארבעה FC LIFs, אחד לכל node בכל fabric.","NetApp 7 משימה 2.",{"course-ontap-lab":"SVM בשם svm_lab_fc שמדבר רק FC, עם ארבעה FC LIFs: אחד לכל node ב-HA pair בכל fabric"}),
 S("lif-wwpn",[1],None,"ב-NetApp ה-WWPN שייך ל-LIF ולא לפורט הפיזי.","מסע הבלוק, טבלת התחנות של NetApp.",{"course-journey":"ה-WWPN שייך ל-LIF, לא לפורט"}),
 S("ntap-lun",[1],None,"ה-LUN נוצר בתוך volume בשם vol_lab_ds01, thin ועם ostype vmware.","NetApp 7 משימה 3: volume create ו-lun create.",{"course-ontap-lab":"-ostype vmware -space-reserve disabled -space-allocation enabled"}),
 S("npv",[2],None,"ה-FI במצב NPV מעביר logins ולא עושה zoning.","הכל מתחבר, השרשרת ב-lab.",{"course-connect":"NPV: מעבירים logins, בלי zoning"}),
 S("zoning-cmds",[2],None,"ב-MDS מפעילים את ה-zoneset ועושים zone commit.","MDS 3: device-alias, zone, zoneset, activate ו-commit.",{"course-mds":"zoneset activate name ZS_FAB_A vsan 10"}),
 S("fabric-order",[2],None,"עובדים ב-fabric אחד, מאמתים, ורק אז עוברים לשני.","MDS 5, איך עובדים במשימות ה-lab.",{"course-mds-lab":"fabric אחד, אימות, ורק אז השני."}),
 S("zone-members",[2],None,"ב-NetApp נכנסים ל-zone ה-WWPNs של ה-LIFs, וב-PowerMax zone לכל vHBA ופורט של ה-PG באותו fabric.","NetApp 7 משימה 4 ו-PowerMax 6 משימה 4.",{"course-ontap-lab":"ב-zone נכנסים ה-WWPNs של ה-LIFs, לא של הפורט הפיזי.","course-pmax-lab":"zone לכל זוג של vHBA ופורט של PG_LAB_XX באותו fabric (שני zones בכל fabric)"}),
 S("trainee-host",[2],None,"את החשיפה מאפס מתרגלים על שני ה-hosts של קלאסטר הבדיקות, שמתחילים בלי zones.","MDS 5, תיאור קלאסטר הבדיקות.",{"course-mds-lab":"במצב ההתחלה שלו הוא מחוץ לקלאסטר של ה-lab, ב-maintenance mode, בלי zones"}),
 S("initiator-check",[3],None,"לפני ה-igroup בודקים ב-vserver fcp initiator show שה-WWPNs של ה-host מחוברים ל-LIFs.","NetApp 7 משימה 4.",{"course-ontap-lab":"כל WWPN של ה-host צריך להופיע מחובר לשני LIFs"}),
 S("igroup-map",[3],None,"lun map ממפה את ה-LUN ל-igroup עם LUN ID 10.","NetApp 7 משימה 4.",{"course-ontap-lab":"-igroup ig_lab_<host> -lun-id 10"}),
 S("naa-ntap",[3],None,"NAA של LUN ב-NetApp מתחיל ב-600a0980.","מסע הבלוק.",{"course-journey":"LUN בתוך FlexVol, NAA 600a0980"}),
 S("alua-vc",[4],None,"ב-vCenter, בלשונית Paths, הנתיבים ה-optimized מסומנים Active (I/O) והאחרים Active.","NetApp 1.",{"course-ontap":"ב-vCenter, בלשונית Paths של ה-device, הם מסומנים Active (I/O), והאחרים Active."}),
 S("igroup-def",[3],None,"ההרשאה במערך (igroup ו-lun map ב-NetApp) בודקת שה-initiator רשאי לראות את ה-LUN.","מסע הבלוק, תחנה 8.",{"course-journey":"בודק שה-initiator רשאי לראות את ה-LUN"}),
 M("no-rescan",[3],"preset","אחרי ה-igroup וה-lun map, ולפני rescan, ה-host לא רואה נתיבים.","במודל שלב 3: הרשאה בלי rescan.",[("ntapCount",0),("ntapAuth",True)],"healthy"),
 S("sdc-mdm",[8],None,"SDC שלא מצליח לדבר עם ה-MDM לא יכול לקבל מפה חדשה.","PowerFlex 1.",{"course-powerflex":"SDC שלא מצליח לדבר עם MDM לא יכול לקבל מפה חדשה"}),
 M("pflex-stage2",[8],"preset","בשלב הזה יש StorageClass ו-SDC מחובר, ועוד אין PVC ואין pod.","במודל שלב 2 של שרשרת PowerFlex.",[("sdcConnected",True),("podPhase","none")],"healthy"),
 S("alua",[4],None,"נתיבים דרך ה-node שמחזיק את ה-LUN הם Active/Optimized, ודרך השותף Active/Non-optimized.","NetApp 1, ALUA מול symmetric.",{"course-ontap":"נתיבים דרך ה-node שמחזיק את ה-LUN = Active/Optimized. דרך השותף = Active/Non-optimized"}),
 S("ds-by-naa",[3],None,"את ה-device ל-datastore בוחרים לפי ה-NAA, לא לפי גודל.","VMware 2, יצירת datastore. השם ds_lab_ntap01 מ-NetApp 7.",{"course-vmware-ops":"בוחרים את ה-device לפי ה-NAA, לא לפי גודל","course-ontap-lab":"datastore בשם ds_lab_ntap01"}),
 M("ntap-paths",[3],"preset","במצב תקין ל-host יש 4 נתיבים ל-LUN של NetApp, 2 מהם דרך node-01.","2 vHBAs, כל אחד ב-zone עם LIF אחד בכל node ב-fabric שלו: 2 כפול 2. ה-LUN על aggregate של node-01.",[("ntapCount",4),("ntapAO",2)],"healthy"),
 S("rdm",[4],None,"RDM נותן ל-VM LUN שלם, וקובץ mapping קטן על datastore מפנה אליו.","VMware 2.",{"course-vmware-ops":"mapping file של RDM (physical / virtual). קטן, מפנה ל-LUN"}),
 S("prdm-vendor",[4],None,"ב-pRDM ה-guest רואה את ה-LUN כמעט כמו שהוא, כולל ה-vendor.","VMware 2, טבלת pRDM מול vRDM. NETAPP הוא ה-vendor שמופיע ב-Storage Devices (NetApp 7 משימה 4).",{"course-vmware-ops":"את ה-LUN כמעט כמו שהוא (vendor, פקודות SCSI)","course-ontap-lab":"device חדש של NETAPP"}),
 S("linux-vm",[4],None,"במשימת ה-RDM בוחרים VM של Linux ב-lab ומריצים בה lsblk כדי לראות את ה-vendor.","VMware 3 משימה 3.",{"course-vmware-lab":"lsblk -o NAME,SIZE,VENDOR,MODEL"}),
 S("esxi-multipath",[4],None,"ESXi בוחר נתיב מבין הנתיבים ל-device, וה-guest רואה דיסק SCSI.","מסע הבלוק, מסלול 1, תחנות 2 ו-3.",{"course-journey":"בוחר נתיב מבין הנתיבים ל-device (multipathing)"}),
 D("linux-no-hba",[4],"ל-VM של Linux אין HBA ואין multipath משלה: ה-vHBAs שייכים ל-blade, ו-ESXi מחזיק את הנתיבים.","ה-HBA הוא vHBA של ה-blade ב-UCS (מסע הבלוק, תחנה 4), ESXi עושה multipathing (תחנה 3), וה-guest רואה דיסק אחד. עובדת ה-lab מהמשתמש: ה-Linux הוא VM על ESXi, בלי FC HBA ובלי multipath ב-Linux."),
 I("io-follow",[4],"הנקודה הכחולה מראה I/O אחד בדרך מה-VM עד ה-LIF של node-01 ב-fabric A.","המחשה. ESXi שולח I/O בנתיבי AO, ושני נתיבי ה-AO עוברים דרך node-01."),
 S("pmax-pg",[5],None,"PG_LAB_XX כולל 4 פורטים: שני directors, שני fabrics.","PowerMax 6, טבלת השמות.",{"course-pmax-lab":"4 פורטים: שני directors, שני fabrics"}),
 S("pmax-objects",[5],None,"masking view מחבר IG, PG ו-SG, וה-IG מחזיק את שני ה-WWPNs של ה-host.","PowerMax 6 ומסע הבלוק.",{"course-pmax-lab":"create view -name MV_LAB_XX_esx03 -sg SG_LAB_XX_esx03 -pg PG_LAB_XX -ig IG_LAB_XX_esx03","course-journey":"Masking view = SG + IG + PG"}),
 S("pmax-dev",[5],None,"ב-lab יוצרים TDEV חדש עם symdev create, -cap 10 -captype gb, ומוסיפים אותו ל-SG.","PowerMax 6 משימה 4: device של 10GB.",{"course-pmax-lab":"-cap 10 -captype gb"}),
 S("pmax-active",[5],None,"ב-PowerMax כל הנתיבים פעילים, ובמשימה בודקים שכולם Active (I/O). ה-NAA מתחיל ב-60000970.","מסע הבלוק ו-PowerMax 6 משימה 4.",{"course-journey":"TDEV, NAA 60000970","course-pmax-lab":"כמה נתיבים, וכולם Active (I/O)?"}),
 M("pmax-paths",[5],"preset","במצב תקין ל-host יש 4 נתיבים ל-device של PowerMax, וכולם פעילים.","2 vHBAs, כל אחד ב-zones עם 2 פורטי FA ב-fabric שלו.",[("pmaxCount",4)],"healthy"),
 M("zone-missing",[6],"preset","בלי ה-zone של vmhba-A נשארים 2 נתיבים לכל מערך, וה-datastores ממשיכים לעבוד.","רק fabric B נושא נתיבים: 2 ל-NetApp (node-01 AO, node-02 ANO) ו-2 ל-PowerMax.",[("ntapCount",2),("pmaxCount",2),("ntapDsOK",True)],"zoneMissing"),
 S("zone-where",[6],None,"ה-active zoneset הוא מה שה-fabric אוכף, ובלשונית Paths ב-vCenter רואים כמה נתיבים יש.","MDS 3 ו-VMware 3 משימה 1.",{"course-mds":"Active zoneset = מה שה-fabric אוכף.","course-vmware-lab":"ומספר הנתיבים בלשונית Paths"}),
 S("redundancy",[6],None,"היתירות בכשל ב-fabric היא dual fabric עם multipath.","הכל מתחבר, אבן רוזטה 1.",{"course-connect":"dual fabric"}),
 S("igroup-tools",[6],None,"vserver fcp initiator show מראה אם ה-WWPNs מחוברים ל-LIFs, ו-igroup show מראה את ה-initiators ב-igroup.","NetApp 7 משימה 4.",{"course-ontap-lab":"igroup show -vserver svm_lab_fc -igroup ig_lab_<host> -instance"}),
 M("igroup-break",[6],"success","עם zone תקין ובלי ה-host ב-igroup: 0 נתיבים ל-NetApp, ו-4 ל-PowerMax.","ה-LUN ממופה רק ל-igroup. ה-zone מביא את ה-host ל-LIFs, אבל אין הרשאה. PowerMax לא תלוי ב-igroup.",[("zoneA",1),("igroup",0),("stage",5),("ntapCount",0),("pmaxCount",4),("rdmDisk",False)]),
 S("sdc-node",[7],None,"ה-CSI מתקין בנוד את ה-SDC, מודול הקרנל scini, ומגדיר את ה-MDMs.","OpenShift 4.",{"course-csi":"מתקין את ה-SDC (מודול scini) בנוד ומגדיר את ה-MDMs"}),
 S("data-nets",[7],None,"ב-lab יש שתי רשתות data, ו-MDM cluster על שלושה storage nodes.","PowerFlex 7, מינימום לעבודה בפרק.",{"course-pflex-lab":"שלושה storage nodes (בשביל MDM cluster של שלושה ובשביל pool), לכל אחד לפחות device אחד פנוי לגמרי (דיסק שלם, בלי partition ובלי file system), שתי רשתות data עם MTU 9000"}),
 S("mdm-side",[7],None,"ה-MDM לא בנתיב הדאטה: הוא מחזיק את המפה ושולח אותה ל-SDC.","מסע הבלוק, מסלול 2.",{"course-journey":"לא בנתיב הדאטה. מחזיק את המפה ושולח אותה ל-SDC"}),
 S("wffc",[7],None,"עם WaitForFirstConsumer, PVC בלי pod נשאר Pending, וזה תקין.","OpenShift 6, עץ ההחלטה. שמות ה-lab מ-OpenShift 7.",{"course-ocp-trouble":"SC עם WaitForFirstConsumer ואין פוד","course-ocp-lab":"PVC בשם lab-pvc-1 של 5Gi"}),
 S("csi-flow",[7],None,"כשהפוד מתוזמן נוצר VolumeAttachment, ControllerPublish ממפה את ה-volume ל-SDC, ו-NodeStage ו-NodePublish עושים mkfs ו-mount.","OpenShift 4, PVC אחד דרך ה-containers.",{"course-csi":"ControllerPublishVolume / Unpublish = map/unmap ל-SDC"}),
 S("csi-names",[7],None,"ב-lab: StorageClass בשם pflex-lab-xfs ופוד בשם lab-writer.","OpenShift 7 משימה 3.",{"course-ocp-lab":"צור StorageClass בשם pflex-lab-xfs"}),
 M("pflex-ok",[7],"preset","במצב תקין ה-VolumeAttachment ב-attached: true וה-pod רץ.","SDC מחובר: המיפוי ל-SDC מצליח, mount בנוד, pod Running.",[("vaAttached",True),("podRunning",True)],"healthy"),
 S("sdc-down",[8],None,"כש-AttachVolume.Attach failed, השלב הוא map ל-SDC, ואחת הסיבות היא SDC לא מחובר. בודקים ב-drv_cfg --query_mdms ובscli --query_all_sdc.","OpenShift 6, עץ ההחלטה ותקלה 2.",{"course-ocp-trouble":"ה-SDC לא מחובר ל-MDM: drv_cfg --query_mdms בנוד, scli --query_all_sdc ב-MDM."}),
 S("attach-event",[8],None,"האירוע AttachVolume.Attach failed מצביע על ה-attacher ועל map ל-SDC.","OpenShift 6, עץ ההחלטה.",{"course-ocp-trouble":"AttachVolume.Attach failed\"attacher + driver ב-controller: map ל-SDC (SDC לא מחובר, GUID)"}),
 M("sdc-down-sim",[8],"preset","בלי SDC מחובר ה-PVC Bound, אבל ה-pod נשאר ContainerCreating.","ה-volume נוצר ב-PowerFlex (CreateVolume לא תלוי ב-SDC), אבל המיפוי לנוד לא מצליח.",[("pvcPhase","Bound"),("podPhase","ContainerCreating"),("vaAttached",False)],"sdcDown"),
 M("sdc-fixed",[8],"success","עם SDC מחובר ובשלב 5 ה-volume ממופה וה-pod רץ.","המיפוי ל-SDC מצליח, mount בנוד.",[("sdc",1),("stage",5),("vaAttached",True),("podRunning",True)]),
 S("identity",[9],None,"WWPN הוא החוט שמחבר שרת למערך, ו-GUID של SDC חייב להתאים בין הנוד ל-MDM.","מסע הבלוק, טבלת המזהים.",{"course-journey":"חייב להתאים בין ה-node ל-MDM"}),
 S("permission",[9],None,"החיבור בין host לדיסק: masking view ב-PowerMax, lun map ב-ONTAP, ומיפוי volume ל-SDC ב-PowerFlex.","הכל מתחבר, אבן רוזטה 1.",{"course-connect":"חיבור host↔דיסק Masking View lun map volume↔SDC mapping"}),
 D("walk-chain",[9],"בתקלה הולכים לאורך השרשרת לפי הסדר, ובכל תחנה בודקים בכלי שלה.","פרקי ה-lab: vCenter לנתיבים וחשיפה, ה-MDS ל-zoning, ONTAP ו-symcli למערך, oc ו-scli לשרשרת ה-CSI. OpenShift 7: סדר חקירה קבוע מה-PVC עד המערך."),
]
cov=[
 {"title":["three-chains"],"narration":["three-chains","two-fabrics","ip-direct","npv"],"callout.0":["two-fabrics"]},
 {"title":["ntap-svm"],"narration":["ntap-svm","lif-wwpn","zone-members","ntap-lun"],"callout.0":["ntap-svm"]},
 {"title":["zoning-cmds","two-fabrics"],"narration":["npv","zoning-cmds","fabric-order","trainee-host"],"callout.0":["fabric-order"]},
 {"title":["igroup-map"],"narration":["initiator-check","igroup-def","igroup-map","no-rescan"],"callout.0":["igroup-map"]},
 {"title":["naa-ntap","ds-by-naa"],"narration":["naa-ntap","ntap-paths","alua","alua-vc","ds-by-naa"],"callout.0":["ds-by-naa"]},
 {"title":["linux-vm","rdm"],"narration":["linux-vm","rdm","prdm-vendor","esxi-multipath","linux-no-hba","io-follow"],"callout.0":["linux-no-hba"]},
 {"title":["pmax-objects"],"narration":["pmax-pg","zone-members","pmax-objects","pmax-dev","pmax-active","pmax-paths"],"callout.0":["pmax-objects"]},
 {"title":["zone-missing"],"narration":["zone-missing","redundancy","zone-where"],"callout.0":["zone-missing"],"prompt":["igroup-break"],"success":["igroup-break","igroup-tools"]},
 {"title":["ip-direct","data-nets"],"narration":["ip-direct","sdc-node","data-nets","mdm-side","sdc-mdm","pflex-stage2"],"callout.0":["sdc-mdm"]},
 {"title":["csi-flow","wffc"],"narration":["wffc","csi-names","csi-flow","pflex-ok"],"callout.0":["csi-flow"]},
 {"title":["sdc-down"],"narration":["sdc-down-sim","attach-event","sdc-down"],"callout.0":["sdc-down"],"prompt":["sdc-fixed"],"success":["sdc-fixed","csi-flow"]},
 {"title":["same-order"],"narration":["permission","identity","walk-chain","npv","ip-direct"],"callout.0":["same-order"]},
]
P=lambda st,z,i,s: dict(stage=st,zoneA=z,igroup=i,sdc=s)
cases=[
 dict(id="ntap-4",claim="ntap-paths",step=4,variant="healthy",params=P(5,1,1,1),basis="2 vHBA x 2 LIF",checks=[dict(field="ntapCount",eq=4),dict(field="ntapAO",eq=2)]),
 dict(id="ntap-before-rescan",claim="no-rescan",step=3,variant="healthy",params=P(3,1,1,1),basis="mapped, no rescan",checks=[dict(field="ntapCount",eq=0),dict(field="ntapAuth",eq=True)]),
 dict(id="pflex-stage-2",claim="pflex-stage2",step=8,variant="healthy",params=P(2,1,1,1),basis="SC and SDC only",checks=[dict(field="podPhase",eq="none"),dict(field="sdcConnected",eq=True)]),
 dict(id="pmax-4",claim="pmax-paths",step=6,variant="healthy",params=P(5,1,1,1),basis="2 vHBA x 2 FA",checks=[dict(field="pmaxCount",eq=4)]),
 dict(id="zone-a-missing",claim="zone-missing",step=7,variant="zoneMissing",params=P(5,0,1,1),accepted=False,basis="fabric B only",checks=[dict(field="ntapCount",eq=2),dict(field="pmaxCount",eq=2)]),
 dict(id="igroup-broken",claim="igroup-break",step=7,variant="zoneMissing",params=P(5,1,0,1),accepted=True,basis="zone back, igroup without host",checks=[dict(field="ntapCount",eq=0),dict(field="pmaxCount",eq=4)]),
 dict(id="igroup-but-zone-missing",claim="igroup-break",step=7,variant="zoneMissing",params=P(5,0,0,1),accepted=False,basis="zone A still missing",checks=[dict(field="ntapCount",eq=0),dict(field="pmaxCount",eq=2)]),
 dict(id="pflex-healthy",claim="pflex-ok",step=9,variant="healthy",params=P(5,1,1,1),basis="SDC connected",checks=[dict(field="vaAttached",eq=True),dict(field="podRunning",eq=True)]),
 dict(id="sdc-down-0",claim="sdc-down-sim",step=10,variant="sdcDown",params=P(5,1,1,0),accepted=False,basis="SDC disconnected",checks=[dict(field="podPhase",eq="ContainerCreating"),dict(field="vaAttached",eq=False)]),
 dict(id="sdc-back",claim="sdc-fixed",step=10,variant="sdcDown",params=P(5,1,1,1),accepted=True,basis="SDC connected again",checks=[dict(field="podRunning",eq=True),dict(field="vaAttached",eq=True)]),
 dict(id="sdc-back-stage4",claim="sdc-fixed",step=10,variant="sdcDown",params=P(4,1,1,1),accepted=False,basis="no mount yet at stage 4",checks=[dict(field="podRunning",eq=False)]),
]
limits=[
 "המודל מראה host אחד של ESXi עם vHBA אחד בכל fabric, SVM של NetApp במצב ALUA עם LIF אחד לכל node בכל fabric, ו-PG של PowerMax עם 4 פורטים, שניים בכל fabric.",
 "ה-zone ב-fabric A בכוונון מייצג את כל ה-zones של אותו vmhba, מול שני המערכים יחד.",
 "בשבירת ה-SDC המודל מניח שה-pod כבר תוזמן ל-worker-1. לפי פרק OpenShift 6, אותה תקלה יכולה להיראות גם כ-device שלא מופיע בנוד, לפי הגרסה והמצב.",
 "ה-VM של Linux רץ על קלאסטר ה-lab, ולכן הוא תלוי ב-zones וב-igroup של ה-hosts שלו. החשיפה מאפס נעשית על שני ה-hosts של קלאסטר הבדיקות, באותו סדר.",
 "השמות (svm_lab_fc, ig_lab_<host>, PG_LAB_XX, IG/SG/MV_LAB_XX_<host>, pflex-lab-xfs, lab-pvc-1, lab-writer) הם השמות מפרקי ה-lab בקורס. השמות האמיתיים, ה-VSANs והפורטים באים מהחופף.",
]
ev=dict(version=2,sources=[dict(id=i,title=t,location=l,revision=REV,sha256="") for i,t,l in SRC],limits=limits,claims=C,coverage=cov,cases=cases)
import subprocess
for s in ev['sources']:
  out=subprocess.run(['node','/home/user/ext/visualize/repo/scripts/evidence-sources.mjs','--hash',f'.sources/{s["id"]}.txt'],capture_output=True,text=True)
  h=out.stdout.strip().split()[-1] if out.stdout.strip() else ''
  s['sha256']=h
for c in ev['claims']: c['steps']=[]
json.dump(ev,open('evidence.json','w'),ensure_ascii=False,indent=1)
print([s['sha256'][:8] for s in ev['sources']])

import json,hashlib,os,sys
L='/home/user/work/lessons/powermax-masking'
def sha(f): return hashlib.sha256(open(os.path.join(L,'.sources',f),'rb').read()).hexdigest()
REV="onboarding-content, 2026-12-19 (package 1.1.10)"
sources=[
 dict(id="course-pmax",title="קורס החפיפה · PowerMax 0 ו-PowerMax 1",location="פרקים 29-pmax-family ו-30-powermax: engines, directors, emulations, SRP, TDEV, SG, IG, PG, masking view, NAA",revision=REV,file="course-pmax.txt"),
 dict(id="course-pmax-ops",title="קורס החפיפה · PowerMax 2: עבודה יומיומית ותקלות",location="פרק 31-powermax-ops: פקודות symcli, הקצאה מקצה לקצה, מקרים שחוזרים",revision=REV,file="course-pmax-ops.txt"),
 dict(id="course-pmax-vmware",title="קורס החפיפה · PowerMax 5: מול VMware",location="פרק 34-pmax-vmware: איך ESXi רואה device, חשבון הנתיבים, RDM",revision=REV,file="course-pmax-vmware.txt"),
 dict(id="course-pmax-lab",title="קורס החפיפה · PowerMax 6: עבודה מעשית, ומשימות pmax-lab-1 ו-pmax-lab-4",location="פרק 35-pmax-lab: טבלת האובייקטים, קלאסטר חדש ב-Unisphere, host חדש ב-symcli",revision=REV,file="course-pmax-lab.txt"),
 dict(id="course-ucs",title="קורס החפיפה · UCS ו-Fabric Interconnect",location="פרק 23-ucs, המבנה ו-FI במצב end-host (NPV)",revision=REV,file="course-ucs.txt"),
 dict(id="dell-vcf",title="Dell Info Hub · Using Dell PowerMax with VMware Cloud Foundation 9.0 Implementation Guide",url="https://www.dell.com/en-us/infohub/articles/using-dell-powermax-with-vmware-cloud-foundation-9-0-implementation-guide",location="Storage provisioning: host, host group, port group, storage group, masking view, rescan",accessed="2026-12-19",recheckBy="2027-06-19",file="dell-vcf-powermax.txt"),
 dict(id="dell-kb-alloc",title="Dell KB 000187271 · Solutions Enabler: How to allocate storage to a host using CLI",url="https://www.dell.com/support/kbdoc/en-us/000187271/how-to-allocate-storage-to-host",location="symaccess port group and masking view commands",accessed="2026-12-19",recheckBy="2027-06-19",file="dell-kb-allocate.txt"),
]
for s in sources: s['sha256']=sha(s.pop('file'))
SUF=" שמות ומספרי הדוגמה בשיעור: esx01, esx02, 2 vHBAs לכל host, SID 0786 (000197600786), device 001FD, TDEV של 2TB, naa.60000970, PowerMax 8000, PowerMax 2500/8500, director 1D ו-2D, פורטים 1D:4, 1D:5, 2D:4, 2D:5, SRP_1, IG_CL01, IG_esx01, IG_esx02, PG_CL01, SG_ESX_CL01, MV_CL01, DS_CL01_01, צעדי חשיפה 1, 2, 3, 4, 5, 6, ובמודל שלבים 0 עד 7, 4 נתיבים לכל host."
C=[]
def src(id,text,basis,passages,**kw):
    C.append(dict(id=id,kind="sourced",steps=[],sources=list(passages),text=text,basis=basis+SUF,passages=passages,**kw))
def simc(id,text,basis,checks,when="preset",variant=None):
    d=dict(id=id,kind="simulated",steps=[],when=when,text=text,basis=basis+SUF,checks=checks)
    if variant: d['variant']=variant
    C.append(d)
src("two-fabrics","ל-host יש vHBA אחד לכל fabric, וכל fabric עובר ב-FI וב-MDS משלו, בנפרד.","פרק UCS: שני מסלולים נפרדים מה-blade עד ה-MDS.",{"course-ucs":"vHBA-A → תמיד fabric A, עם VSAN של A. vHBA-B → fabric B."})
src("lab-chain","ב-lab יש שני hosts, esx01 ו-esx02, ולכל אחד שני vHBAs, אחד בכל fabric, עם zoning לארבעה פורטים של PowerMax: שניים בכל fabric, על שני directors שונים.","פרק PowerMax 6, מצב ה-lab במשימה pmax-lab-1.",{"course-pmax-lab":"ה-zoning שלהם לארבעה פורטים של ה-PowerMax של ה-lab (שניים בכל fabric, על שני directors שונים)"})
src("paths-math","2 vHBAs, PG של 4 פורטים (2 בכל fabric) ו-zoning של כל vHBA לפורטים ב-fabric שלו נותנים 4 נתיבים לכל device.","פרק PowerMax 5, חשבון הנתיבים.",{"course-pmax-vmware":"host עם 2 vHBAs (fabric A ו-B), PG (port group: הפורטים של המערך שה-device מוצג דרכם) עם 4 פורטים (2 ב-A ו-2 ב-B), zoning של כל vHBA לפורטים ב-fabric שלו → 4 נתיבים לכל device."})
simc("four-paths","במבנה הזה כל host רואה את ה-device ב-4 נתיבים.","2 vHBAs, כל אחד ב-zone עם 2 פורטים ב-fabric שלו: 2 כפול 2 = 4.",[{"field":"esx01Paths","eq":4},{"field":"esx02Paths","eq":4}],variant="healthy")
src("engine","engine הוא שני directors, וכל director הוא מחשב עם מעבדים, זיכרון שהוא חלק מה-cache הגלובלי ומודולי I/O.","פרק PowerMax 0, דור 1.",{"course-pmax":"Engine = שני directors. כל director הוא מחשב: מעבדים, זיכרון (שהוא חלק מה-cache הגלובלי), ומודולי I/O."})
src("pmax8000","מערך מכיל 1 עד 8 engines.","פרק PowerMax 0 ו-PowerMax 1: PowerMax 8000 הוא דור 1. בשיעור יש engine אחד.",{"course-pmax":"Engine = שני directors (בקרים) עם CPU, זיכרון ופורטים. מערך מכיל 1 עד 8 engines."})
src("fa","FA היא ה-emulation של front end FC (SCSI): הפורטים שה-hosts מתחברים אליהם.","פרק PowerMax 1, טבלת ה-emulations.",{"course-pmax":"front end FC (SCSI)"})
src("port-name","פורט של המערך נרשם בצורה director:port.","משימה pmax-lab-1 ופקודת ה-PG של Dell. השמות 1D:4, 1D:5, 2D:4, 2D:5 הם דוגמה.",{"course-pmax-lab":"פורטים בצורת director:port","dell-kb-alloc":"-dirport xx:x,xx:x,xx:x,xx:x create"})
src("dae","DAE היא מגירת דיסקים NVMe.","פרק PowerMax 0.",{"course-pmax":"DAE (Disk Array Enclosure): מגירת דיסקים NVMe."})
src("or-gen2","בדור 2 emulation אחת בשם OR מחליפה את FA.","פרק PowerMax 1. דור 2 הוא PowerMax 2500/8500 עם PowerMaxOS 10.",{"course-pmax":"בדור 2 (PowerMaxOS 10) הטבלה קצרה יותר: emulation אחת בשם OR מחליפה את FA, FN, SE, RF ו-RE."})
src("srp","SRP הוא מאגר אחד של כל הדיסקים עם RAID, בדרך כלל אחד למערך, וכל ה-devices נמשכים ממנו.","פרק PowerMax 1.",{"course-pmax":"SRP (Storage Resource Pool) = מאגר אחד של כל הדיסקים, עם RAID. בדרך כלל SRP אחד למערך. כל ה-devices נמשכים ממנו."})
src("tdev","TDEV הוא ה-device שה-host רואה, תמיד thin, והמקום מוקצה ב-tracks של 128KB רק כשכותבים.","פרק PowerMax 1.",{"course-pmax":"TDEV (thin device) = ה-volume שמוצג ל-host. thin תמיד. המקום מוקצה ב-tracks (128KB) רק כשנכתבים."})
src("service-level","service level, למשל Diamond, משפיע על עדיפות I/O בתוך המערך.","פרק PowerMax 1.",{"course-pmax":"Service level (רמת שירות, למשל Diamond): בגרסאות החדשות משפיע על עדיפות I/O בתוך המערך"})
src("wwpn-vcenter","את ה-WWPNs של ה-hosts לוקחים ב-vCenter, ב-Configure > Storage Adapters.","משימה pmax-lab-1.",{"course-pmax-lab":"את ה-WWPNs לוקחים ב-vCenter (Configure > Storage Adapters)."})
src("logins","לפני היצירה בודקים ב-list logins שכל WWPN מחובר לשני הפורטים שב-fabric שלו. Dell ממליצים ש-HBA יהיה ב-zone עם שני directors שונים.","משימה pmax-lab-1 ומדריך Dell ל-VCF.",{"course-pmax-lab":"כל WWPN צריך להיות מחובר לשני הפורטים שב-fabric שלו","dell-vcf":"Zone each HBA port to an FA port on the array such that a single HBA is zoned to two different directors"})
src("logins-cmd","symaccess list logins מראה אם ה-initiator מחובר ולאיזה פורט.","פרק PowerMax 2, פקודות הקריאה.",{"course-pmax-ops":"symaccess -sid 0786 list logins -wwn 20000025b50a001f   # האם ה-initiator מחובר ולאיזה פורט"})
simc("login-no-device","אחרי zoning ו-login, ולפני IG, PG, SG ו-masking view, אף host לא רואה device.","במודל, שלב חשיפה 0.",[{"field":"pathCount","eq":0},{"field":"igExists","eq":False}],variant="healthy")
src("ig","IG מחזיק WWPNs, ו-cascaded IG הוא IG של קלאסטר שמכיל IGs של hosts.","פרק PowerMax 1, masking view.",{"course-pmax":"Initiator Group (IG): WWPNs. Cascaded IG: IG של קלאסטר שמכיל IGs של hosts."})
src("unisphere-host","ב-Unisphere ה-IG נקרא Host, וה-cascaded IG נקרא Host Group, כדי שכל ה-hosts בקלאסטר יראו את ה-device.","משימה pmax-lab-1 ומדריך Dell ל-VCF.",{"course-pmax-lab":"Host לכל ESXi (Unisphere קורא ל-IG בשם Host): Hosts > Hosts, Create Host","dell-vcf":"Create a host group so that all ESXi hosts will see the device/datastore."})
src("ig-order","בקורס בונים קלאסטר חדש בסדר IG, PG, SG ואז MV.","פרק PowerMax 2, קלאסטר חדש לגמרי, ומשימה pmax-lab-1.",{"course-pmax-ops":"קלאסטר חדש לגמרי: IG (cascaded), PG (פורטים משני directors ומשני fabrics, לפי מאזן עומסים על הפורטים), SG, MV."})
src("wwpn-one-ig","WWPN יכול להיות רק ב-IG אחד.","פרק PowerMax 1.",{"course-pmax":"כלל: WWPN יכול להיות רק ב-IG אחד"})
src("pg","PG מחזיק את פורטי ה-FA, בדרך כלל משני directors שונים ומשני fabrics.","פרק PowerMax 1, ופקודת ה-PG של Dell.",{"course-pmax":"Port Group (PG): אילו FA ports. בדרך כלל פורטים משני directors שונים ומשני fabrics.","dell-kb-alloc":"symaccess -sid 1234 -type port -name <PG name> -dirport xx:x,xx:x,xx:x,xx:x create"})
src("sg","SG הוא קבוצת devices, והיחידה של masking, host I/O limits, service level, snapshots וניטור.","פרק PowerMax 1.",{"course-pmax":"Storage Group (SG) = קבוצת devices. היחידה של: masking, host I/O limits, service level, snapshots, ניטור ביצועים."})
src("sg-create","יוצרים SG עם service level ועל SRP. ב-Unisphere זה wizard אחד שממשיך ל-devices ול-masking view.","משימות pmax-lab-4 ו-pmax-lab-1, ומדריך Dell ל-VCF.",{"course-pmax-lab":"Storage > Storage Groups, Create.","dell-vcf":"Type in a Storage Group Name, select a Service Level, enter 1 for the Volumes, and then a Volume Capacity of at least 2 TB."})
src("tdev-create","יוצרים TDEV של 2TB ב-symdev create ומוסיפים אותו ל-SG.","פרק PowerMax 2, יצירה ב-symcli. בשיעור ה-device הוא 001FD במקום 00A31.",{"course-pmax-ops":"symdev -sid 0786 create -tdev -cap 2048 -captype gb -N 1 -v           # TDEV חדש של 2TB"})
src("dev-id","מזהה device הוא מספר hex של 5 ספרות, למשל 001FD.","פרק PowerMax 1.",{"course-pmax":"מזהה device: מספר hex של 5 ספרות (001FD)."})
simc("tdev-no-host","device שקיים ב-SG בלי masking view לא מוצג לאף host.","במודל, שלב חשיפה 4.",[{"field":"tdevExists","eq":True},{"field":"pathCount","eq":0}],variant="healthy")
src("mv","masking view הוא IG ועוד PG ועוד SG.","פרק PowerMax 1, ופקודת ה-view של Dell.",{"course-pmax":"Masking view = Initiator Group + Port Group + Storage Group.","dell-kb-alloc":"symaccess -sid 1234 create view -name <masking view> -sg <SG name> -pg <pg name> -ig <Ig name>"})
src("mv-rule","כל initiator ב-IG רואה כל device ב-SG דרך כל פורט ב-PG.","פרק PowerMax 1, התרשים.",{"course-pmax":"כל initiator ב-IG רואה כל device ב-SG דרך כל פורט ב-PG"})
src("hlu","ה-HLU, ה-LUN ID שה-host רואה, נקבע ב-masking view.","פרק PowerMax 1.",{"course-pmax":"HLU (Host LUN ID): נקבע ב-masking view. ה-LUN ID שה-host רואה."})
src("add-to-sg","device שנכנס ל-SG שכבר ב-masking view מוצג לכל ה-hosts ב-IG, עם HLU אוטומטי.","פרק PowerMax 2, הקצאה מקצה לקצה.",{"course-pmax-ops":"ברגע ההוספה ה-device מוצג לכל ה-hosts ב-IG, עם HLU אוטומטי."})
simc("mv-no-rescan","אחרי ה-masking view ולפני rescan, ה-hosts לא רואים נתיבים.","במודל, שלב חשיפה 5.",[{"field":"mvExists","eq":True},{"field":"pathCount","eq":0}],variant="healthy")
src("rescan","ב-vCenter עושים Rescan Storage על הקלאסטר, ואז New Datastore ובוחרים את ה-device לפי ה-NAA.","פרק PowerMax 2, הקצאה מקצה לקצה.",{"course-pmax-ops":"vCenter: Rescan Storage על הקלאסטר (קליק ימני על הקלאסטר > Storage > Rescan Storage), ואז New Datastore ובחירת ה-device לפי ה-NAA."})
src("naa","ה-NAA של device ב-PowerMax הוא naa.60000970 ואחריו ה-SID ומספר ה-device.","פרק PowerMax 5.",{"course-pmax-vmware":"שם: naa.60000970 ואחריו ה-SID (המספר הסידורי של המערך) ומספר ה-device ב-ASCII."})
src("vendor","ב-vCenter ה-device מדווח EMC / SYMMETRIX.","פרק PowerMax 5.",{"course-pmax-vmware":"Vendor/Model (מה שה-device מדווח על עצמו): EMC / SYMMETRIX"})
src("symmetric","PowerMax הוא symmetric active/active, וכל הנתיבים התקינים ב-vCenter הם Active (I/O).","פרק PowerMax 5.",{"course-pmax-vmware":"כל הנתיבים התקינים הם Active (I/O)"})
src("rdm","device יכול להיות גם RDM: device ייעודי ל-VM, ממופה לכל ה-hosts בקלאסטר.","פרק PowerMax 5, RDMs.",{"course-pmax-vmware":"device ייעודי ל-VM, ממופה לכל ה-hosts בקלאסטר"})
simc("rescan-sim","אחרי rescan ה-device מופיע בכל host ב-4 נתיבים, כולם Active (I/O), ויש datastore.","במודל, שלב חשיפה 7.",[{"field":"esx01Paths","eq":4},{"field":"activeIO","eq":8},{"field":"datastore","eq":True}],variant="healthy")
src("not-seen","host לא רואה device חדש כשה-WWPN לא ב-IG, גם כשהוא logged in.","פרק PowerMax 2, מקרים שחוזרים.",{"course-pmax-ops":"device לא ב-SG של ה-MV, או ה-WWPN לא ב-IG, או לא logged in"})
simc("ig-missing","כש-WWPN של vmhba-B של esx02 חסר ב-IG, ל-esx02 יש 2 נתיבים בלבד, כולם ב-fabric A.","ה-vHBA של fabric B לא ב-IG, ולכן ה-masking view לא מציג לו את ה-device.",[{"field":"esx02Paths","eq":2},{"field":"esx02Fabrics","eq":"A"}],variant="igMissing")
simc("ig-fixed","עם שני ה-WWPNs ב-IG, PG על 2 directors, director 1D תקין ובשלב חשיפה 7, esx02 רואה את ה-device ב-4 נתיבים בשני ה-fabrics.","חוזרים למבנה המלא: 2 vHBAs כפול 2 פורטים.",[{"field":"esx02Paths","eq":4},{"field":"esx02Fabrics","eq":"A+B"}],when="success")
src("pg-two-dirs","הפורטים ב-PG צריכים להגיע משני directors לפחות, אחרת director אחד שנופל לוקח נתיבים.","פרק PowerMax 5, חשבון הנתיבים.",{"course-pmax-vmware":"הפורטים ב-PG צריכים להגיע משני directors לפחות. אחרת director אחד שנופל לוקח את כל הנתיבים של ה-fabric."})
simc("one-dir-before","PG רק עם 1D:4 ו-1D:5 נותן לכל host 2 נתיבים, אחד בכל fabric, כל עוד director 1D תקין.","2 vHBAs, ולכל אחד פורט אחד ב-PG ב-fabric שלו.",[{"field":"esx01Paths","eq":2}],variant="oneDirector")
simc("one-dir-lost","כש-PG בנוי מ-director 1D בלבד ו-1D נופל, שני ה-hosts מאבדים את כל הנתיבים.","כל הפורטים ב-PG על director 1D.",[{"field":"pathCount","eq":0}],variant="oneDirector")
simc("one-dir-fixed","עם PG על 2 directors, נפילת 1D משאירה לכל host 2 נתיבים, דרך 2D:4 ב-fabric A ו-2D:5 ב-fabric B.","נשארים הפורטים של 2D, אחד בכל fabric.",[{"field":"esx01Paths","eq":2},{"field":"esx02Paths","eq":2},{"field":"esx02Fabrics","eq":"A+B"}],when="success")

cov=[
 {"title":["naa","four-paths"],"narration":["lab-chain","two-fabrics","four-paths"],"callout.0":["four-paths","paths-math"]},
 {"title":["engine","fa"],"narration":["pmax8000","engine","fa","port-name","dae","or-gen2"],"callout.0":["engine"]},
 {"title":["srp","tdev","service-level"],"narration":["srp","tdev","service-level"],"callout.0":["srp"]},
 {"title":["logins","lab-chain"],"narration":["wwpn-vcenter","lab-chain","logins","logins-cmd","login-no-device"],"callout.0":["logins","login-no-device"]},
 {"title":["ig","unisphere-host","ig-order"],"narration":["ig","unisphere-host","wwpn-one-ig"],"callout.0":["ig","unisphere-host"]},
 {"title":["pg","ig-order"],"narration":["pg","lab-chain","paths-math"],"callout.0":["pg"]},
 {"title":["sg","ig-order"],"narration":["sg","sg-create","service-level"],"callout.0":["sg-create"]},
 {"title":["tdev-create","ig-order"],"narration":["tdev-create","dev-id","tdev-no-host"],"callout.0":["tdev-create","dev-id"]},
 {"title":["mv","ig-order"],"narration":["mv","mv-rule","hlu","add-to-sg","mv-no-rescan"],"callout.0":["mv"]},
 {"title":["rescan","ig-order"],"narration":["rescan","vendor","naa","rescan-sim","symmetric","rdm"],"callout.0":["rescan","naa"]},
 {"title":["ig-missing","not-seen"],"narration":["not-seen","ig-missing","logins"],"callout.0":["ig-missing"],"prompt":["ig-fixed"],"success":["ig-fixed"]},
 {"title":["pg-two-dirs"],"narration":["one-dir-before","one-dir-lost","pg-two-dirs"],"callout.0":["one-dir-lost"],"prompt":["one-dir-fixed"],"success":["one-dir-fixed","pg-two-dirs"]},
]
P=lambda ex=7,w=2,pg=2,d=0: {"exposed":ex,"esx02Wwpns":w,"pgDirs":pg,"dir1Down":d}
cases=[
 dict(id="healthy-4",claim="four-paths",step=0,variant="healthy",params=P(),basis="2 vHBA x 2 FA",checks=[{"field":"esx01Paths","eq":4},{"field":"esx02Paths","eq":4}]),
 dict(id="login-only",claim="login-no-device",step=3,variant="healthy",params=P(0),basis="zoning only",checks=[{"field":"pathCount","eq":0},{"field":"igExists","eq":False}]),
 dict(id="tdev-only",claim="tdev-no-host",step=7,variant="healthy",params=P(4),basis="TDEV in SG, no MV",checks=[{"field":"tdevExists","eq":True},{"field":"pathCount","eq":0}]),
 dict(id="mv-no-rescan",claim="mv-no-rescan",step=8,variant="healthy",params=P(5),basis="MV, no rescan",checks=[{"field":"mvExists","eq":True},{"field":"pathCount","eq":0}]),
 dict(id="rescan-8",claim="rescan-sim",step=9,variant="healthy",params=P(7),basis="after rescan and datastore",checks=[{"field":"esx01Paths","eq":4},{"field":"activeIO","eq":8},{"field":"datastore","eq":True}]),
 dict(id="ig-missing-2",claim="ig-missing",step=10,variant="igMissing",params=P(7,1),accepted=False,basis="vmhba-B of esx02 not in IG",checks=[{"field":"esx02Paths","eq":2},{"field":"esx02Fabrics","eq":"A"}]),
 dict(id="ig-fixed-4",claim="ig-fixed",step=10,variant="igMissing",params=P(7,2),accepted=True,basis="both WWPNs in IG",checks=[{"field":"esx02Paths","eq":4},{"field":"esx02Fabrics","eq":"A+B"}]),
 dict(id="ig-none-0",claim="ig-fixed",step=10,variant="igMissing",params=P(7,0),accepted=False,basis="no WWPN of esx02 in IG",checks=[{"field":"esx02Paths","eq":0}]),
 dict(id="one-dir-up",claim="one-dir-before",step=11,variant="oneDirector",params=P(7,2,1,0),accepted=False,basis="PG on 1D, 1D up",checks=[{"field":"esx01Paths","eq":2}]),
 dict(id="one-dir-down",claim="one-dir-lost",step=11,variant="oneDirector",params=P(7,2,1,1),accepted=False,basis="PG on 1D, 1D down",checks=[{"field":"pathCount","eq":0}]),
 dict(id="two-dir-down",claim="one-dir-fixed",step=11,variant="oneDirector",params=P(7,2,2,1),accepted=True,basis="PG on 1D and 2D, 1D down",checks=[{"field":"esx01Paths","eq":2},{"field":"esx02Paths","eq":2},{"field":"esx02Fabrics","eq":"A+B"}]),
 dict(id="two-dir-up",claim="one-dir-fixed",step=11,variant="oneDirector",params=P(7,2,2,0),accepted=False,basis="1D brought back, not the challenge",checks=[{"field":"esx01Paths","eq":4}]),
]
limits=[
 "המודל מתאר PowerMax 8000 (דור 1, PowerMaxOS 5978) עם engine אחד ו-emulation בשם FA, שני hosts בקלאסטר, 2 vHBAs לכל host, ו-zone לכל vHBA עם שני הפורטים של ה-fabric שלו. בדור 2 (2500/8500) ה-emulation נקראת OR.",
 "השמות (SID 0786, device 001FD, SRP_1, IG_CL01, IG_esx01, IG_esx02, PG_CL01, SG_ESX_CL01, MV_CL01, DS_CL01_01, הפורטים 1D:4, 1D:5, 2D:4, 2D:5 וה-WWPNs של esx02) הם דוגמאות, לא שמות אמיתיים.",
 "מספר ה-HLU נקבע אוטומטית ותלוי ב-devices שכבר ב-SG וב-flags של ה-IG, ולכן השיעור לא מראה מספר.",
 "השיעור לא מראה הגדרות של ה-host מול PowerMax (פיזור I/O, flags של IG): את אלה קובעים לפי ה-Host Connectivity Guide של Dell.",
 "אחרי תיקון ב-IG או ב-PG ה-host צריך Rescan Storage כדי לראות את הנתיבים. המודל מראה את המצב אחרי ה-rescan.",
]
ev=dict(version=2,sources=sources,limits=limits,claims=C,coverage=cov,cases=cases)
json.dump(ev,open(os.path.join(L,'evidence.json'),'w'),ensure_ascii=False,indent=1)
# verify passages
for c in C:
    for sid,p in c.get('passages',{}).items():
        f={s['id']:s for s in sources}
        fn={'course-pmax':'course-pmax.txt','course-pmax-ops':'course-pmax-ops.txt','course-pmax-vmware':'course-pmax-vmware.txt','course-pmax-lab':'course-pmax-lab.txt','course-ucs':'course-ucs.txt','dell-vcf':'dell-vcf-powermax.txt','dell-kb-alloc':'dell-kb-allocate.txt'}[sid]
        if p not in open(os.path.join(L,'.sources',fn)).read(): print("MISSING",c['id'],sid,p)
print("ok",len(C))

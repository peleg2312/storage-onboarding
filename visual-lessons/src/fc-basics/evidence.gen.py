import json, hashlib, os, sys
D = "/home/user/work/lessons/fc-basics"
S = D + "/.sources/"
def sha(f): return hashlib.sha256(open(S+f,'rb').read()).hexdigest()
REV = "onboarding-content, 2026-12-19 (package 1.1.10)"
sources = [
 dict(id="course-fc-names", file="course-fc-names.txt", title="קורס החפיפה · FC 2: שמות, כתובות ו-frames", location="פרק 11-fc-names: WWN, WWNN, WWPN, סוג ה-WWN, OUI, FCID", revision=REV),
 dict(id="course-fc-login", file="course-fc-login.txt", title="קורס החפיפה · FC 3: התחברות ו-I/O", location="פרק 12-fc-login: הרצף המלא, טבלת האבחון, FCP", revision=REV),
 dict(id="course-fc-flow", file="course-fc-flow.txt", title="קורס החפיפה · FC 4: credits, פורטים ו-NPIV", location="פרק 13-fc-flow: טבלת סוגי הפורטים", revision=REV),
 dict(id="course-fc-design", file="course-fc-design.txt", title="קורס החפיפה · FC 5: zoning, VSAN ו-dual fabric", location="פרק 14-fc-design: zone, dual fabric, טופולוגיות", revision=REV),
 dict(id="course-scsi-mp", file="course-scsi-mp.txt", title="קורס החפיפה · SCSI ו-multipath", location="פרקים 05-scsi ו-09-multipath: LUN 0, נתיבים ו-NAA", revision=REV),
 dict(id="course-mds", file="course-mds.txt", title="קורס החפיפה · MDS 3: פקודות", location="פרק 21-mds: fcdomain, OUIs, חשיפת host חדש", revision=REV),
 dict(id="cisco-flogi-fcns", file="cisco-flogi-fcns.txt", title="Cisco MDS 9000 · Managing FLOGI, Name Server, FDMI and RSCN Databases (9.x), NX-API show flogi database, and a real show fcns database output", url="https://www.cisco.com/c/en/us/td/docs/dcn/mds9000/sw/9x/configuration/fabric/cisco-mds-9000-nx-os-fabric-configuration-guide-9x/managing_flogi.html", location="FLOGI table, name server, SCR/RSCN; sample outputs (developer.cisco.com NX-API flogi page and a Cisco Community attachment are quoted in the same snapshot)"),
 dict(id="cisco-domain", file="cisco-domain.txt", title="Cisco MDS 9000 · Configuring Domain Parameters (8.x and 3.x)", url="https://www.cisco.com/c/en/us/td/docs/switches/datacenter/mds9000/sw/8_x/config/system-management/cisco_mds9000_system_management_config_guide_8x/configuring_domain_parameters.html", location="Domain IDs, FC ID assignment at login"),
 dict(id="cisco-ports", file="cisco-ports.txt", title="Cisco MDS 9000 · Interfaces Configuration Guide 8.x, Configuring Interfaces", url="https://www.cisco.com/c/en/us/td/docs/switches/datacenter/mds9000/sw/8_x/config/interfaces/cisco_mds9000_interfaces_config_guide_8x/configuring_interfaces.html", location="Interface modes: E port, F port"),
 dict(id="snia-fc", file="snia-fc.txt", title="SNIA NSF · How Fibre Channel Hosts and Targets Really Communicate", url="https://snia.org/sites/default/files/ESF/How-Fibre-Channel-Hosts-Targets-Communicate-Final.pdf", location="FCID format, FLOGI to FFFFFE, name server login, SCR, GID_FT"),
]
for s in sources:
    s["sha256"] = sha(s.pop("file")) if "file" in s else None
    if "url" in s: s["accessed"]="2026-12-19"; s["recheckBy"]="2027-06-19"
FILES = {"course-fc-names":"course-fc-names.txt","course-fc-login":"course-fc-login.txt","course-fc-flow":"course-fc-flow.txt","course-fc-design":"course-fc-design.txt","course-scsi-mp":"course-scsi-mp.txt","course-mds":"course-mds.txt","cisco-flogi-fcns":"cisco-flogi-fcns.txt","cisco-domain":"cisco-domain.txt","cisco-ports":"cisco-ports.txt","snia-fc":"snia-fc.txt"}

EX = ("ערכי הדוגמה בשיעור: server01 עם port 1 ב-fabric A ו-port 2 ב-fabric B, MDS-A ב-VSAN 10 עם domain 0x15 (21), MDS-B ב-VSAN 20 עם domain 0x16 (22), "
      "FCIDs 0x150000, 0x150020, 0x150040 ו-0x160040 (domain 15, area 00, port 40), פורטי מערך ctrlA-p1, ctrlB-p1, ctrlA-p2, ctrlB-p2, LUN 5 ו-LUN 0, "
      "שלבי login 1 עד 7, 2 targets לכל פורט, 4 נתיבים (2 בכל fabric), סוג WWN 1, 2 ו-5.")
claims = []
def C(id, kind, text, basis, src=None, **kw):
    c = dict(id=id, kind=kind, steps=[], text=text, basis=basis + " " + EX)
    if src:
        c["sources"] = list(src.keys()); c["passages"] = src
    c.update(kw); claims.append(c)

C("dual-fabric","sourced","שני fabrics נפרדים לגמרי, בלי שום כבל ביניהם, ולכל host פורט בכל אחד. תקלה ב-fabric אחד לא מגיעה לשני.",
  "פרק FC 5, Dual fabric.", {"course-fc-design":"שני fabrics נפרדים = תקלה לוגית בכל fabric לא יכולה להגיע לשני."})
C("dual-fabric-ports","sourced","לכל host פורט ב-A ופורט ב-B, ולכל מערך פורטים בשני ה-fabrics מכל בקר.",
  "פרק FC 5, Dual fabric.", {"course-fc-design":"לכל מערך יש פורטים בשני ה-fabrics, ובדרך כלל מכל בקר לכל fabric."})
C("paths-formula","sourced","שני initiators, כל אחד רואה שני targets: 4 נתיבים ל-LUN, כולם עם אותו NAA, ו-multipath מציג device אחד.",
  "פרק multipath: מספר הנתיבים הוא initiators כפול targets.", {"course-scsi-mp":"שני initiators × שני targets כל אחד = 4 נתיבים ל-LUN 5. השרת רואה 4 devices (למשל sdb, sdc, sdd, sde), כולם עם אותו NAA. תוכנת ה-multipath מזהה את זה לפי ה-NAA ומציגה device אחד."})
C("four-paths","simulated","במצב התקין יש 4 נתיבים ל-LUN 5: 2 בכל fabric.","במודל: 2 פורטים בשרת, כל אחד zoned עם 2 פורטי target ב-fabric שלו.",
  when="preset", variant="healthy", checks=[{"field":"pathCount","eq":4},{"field":"pathsA","eq":2},{"field":"pathsB","eq":2}])
C("wwn-def","sourced","WWN הוא מספר של 64 ביט שייחודי בעולם.","פרק FC 2, WWN.", {"course-fc-names":"WWN (World Wide Name) הוא מספר של 64 ביט (8 בתים) שייחודי בעולם."})
C("wwnn-wwpn","sourced","לכרטיס עם שני פורטים יש WWNN אחד ושני WWPNs.","פרק FC 2.", {"course-fc-names":"לכרטיס עם שני פורטים יש WWNN אחד ושני WWPNs."})
C("wwpn-use","sourced","עם ה-WWPN עובדים: הרשאות ברשת, הרשאות במערך וחיפוש.","פרק FC 2.", {"course-fc-names":"ה-WWPN הוא מה שעובדים איתו: הרשאות ברשת, הרשאות במערך, וחיפוש בכל מערכת."})
C("wwn-type","sourced","הספרה הראשונה של WWN היא סוג ה-WWN ואומרת איך שאר המספר בנוי.",
  "פרק FC 2, טבלת המבנה: סוג 1 הוא 10:00 ועוד כתובת חומרה של 48 ביט, סוג 2 הוא 2x:xx, וסוג 5 הוא 5 ועוד OUI ועוד מספר של היצרן. בשיעור ה-WWPNs של השרת מתחילים ב-10:00 (סוג 1), ה-WWNN של הכרטיס ב-20:00 (סוג 2), ופורטי המערך ב-50 (סוג 5). בקורס לא קוראים לספרה הזו NAA.",
  {"course-fc-names":"הספרה הראשונה (בתוך ה-hex) היא סוג ה-WWN: היא אומרת איך שאר המספר בנוי."})
C("wwn-ex","illustrative","ה-WWNs בשיעור הם דוגמאות: 20:00:00:90:fa:a1:b2:00 ל-WWNN של הכרטיס, 10:00:00:90:fa:a1:b2:01 ו-…:02 לפורטים, ו-50:06:01:6x… לפורטי המערך.",
  "ערכים לדוגמה בלבד. 00:90:fa הוא OUI של כרטיסי Emulex לפי טבלת ה-OUIs בפרק MDS. פורטי המערך הם מערך כללי, לא אחד המערכים שלנו.")
C("no-fcid-yet","simulated","לפני שהלינק עולה אין FLOGI, ולכן אין FCID.","במודל: שלב 0, כבל מחובר בלי לינק.",
  when="preset", variant="healthy", checks=[{"field":"flogiA","eq":False}])
C("port-types","sourced","N_Port הוא פורט של node (כרטיס בשרת או פורט במערך), F_Port הוא הפורט בסוויץ' שאליו node מתחבר.",
  "פרק FC 4 וטבלת מצבי הפורט של Cisco.", {"course-fc-flow":"פורט של node: כרטיס בשרת או פורט במערך","cisco-ports":"This port can be connected to a peripheral device (host or disk) operating as an N port."})
C("e-port","sourced","E_Port הוא פורט בסוויץ' שמתחבר לסוויץ' אחר, והכבל ביניהם נקרא ISL.",
  "פרק FC 4 ו-Cisco.", {"course-fc-flow":"פורט בסוויץ' שמתחבר לסוויץ' אחר. הכבל ביניהם נקרא ISL (Inter-Switch Link)","cisco-ports":"This port can be connected to another E port to create an Inter-Switch Link (ISL) between two switches."})
C("single-switch","sourced","בטופולוגיה של סוויץ' יחיד לכל fabric כולם מחוברים לאותו סוויץ', בלי ISLs.","פרק FC 5, טבלת הטופולוגיות.", {"course-fc-design":"סביבות קטנות-בינוניות. פשוט, בלי ISLs"})
C("link-init","sourced","באתחול הלינק ה-SFPs משדרים והצדדים מסכמים מהירות. אם לא: כבל, SFP, polarity.","פרק FC 3, שלב 1.",
  {"course-fc-login":"ה-SFPs משדרים, שני הצדדים מסנכרנים ומסכמים מהירות. אם זה לא קורה: כבל, SFP, polarity, מהירות לא נתמכת, או פורט מושבת בסוויץ'."})
C("link-sim","simulated","בשלב 1 הלינק למעלה ועדיין אין FLOGI.","במודל: שלב 1.", when="preset", variant="healthy", checks=[{"field":"flogiA","eq":False}])
C("flogi","sourced","הפורט שולח FLOGI לכתובת השמורה FFFFFE, והסוויץ' עונה ACC עם FCID מתוך ה-domain שלו.",
  "פרק FC 3 שלב 2, ו-SNIA.", {"course-fc-login":"הפורט של השרת (או של המערך) שולח FLOGI לכתובת השמורה FFFFFE.","snia-fc":"F_Port Server allocates FCID within its Domain and transmits Accept"})
C("flogi-params","sourced","ב-FLOGI הפורט שולח את ה-WWPN וה-WWNN שלו ואת ה-service parameters, למשל כמה buffers (credits) יש לו.","פרק FC 3 שלב 2.",
  {"course-fc-login":"Service parameters: כמה buffers (credits) יש לו, גודל frame מקסימלי, אילו classes הוא תומך."})
C("flogi-db","sourced","בטבלת ה-FLOGI של הסוויץ' רואים לכל פורט פיזי איזה WWPN התחבר ואיזה FCID קיבל. אם ה-device בטבלה, ה-login הצליח.",
  "פרק FC 3 ומדריך Cisco.", {"course-fc-login":"בסוויץ' רואים את זה בטבלה שנקראת FLOGI database: לכל פורט פיזי, איזה WWPN התחבר ואיזה FCID קיבל.","cisco-flogi-fcns":"If the required device is displayed in the FLOGI table, the fabric login is successful."})
C("flogi-sim","simulated","אחרי FLOGI ל-port 1 יש FCID, ובטבלת ה-FLOGI של MDS-A יש 3 שורות: 2 פורטי המערך ו-port 1.","במודל: שלב 2.",
  when="preset", variant="healthy", checks=[{"field":"flogiA","eq":True},{"field":"fcidA","eq":"0x150040"}])
C("fcid-24","sourced","FCID הוא כתובת של 24 ביט שהסוויץ' נותן, ולפיה ה-frames מנותבים. הבית הראשון הוא ה-domain של הסוויץ'.",
  "פרק FC 2 ו-SNIA.", {"course-fc-names":"כשפורט מתחבר ל-fabric, הסוויץ' נותן לו FCID: כתובת של 24 ביט (3 בתים) שמשמשת לניתוב בפועל.","snia-fc":"The first byte of the FCID is the Domain ID of the switch"})
C("domain-range","sourced","לכל סוויץ' ב-fabric יש domain ייחודי בין 1 ל-239.","פרק FC 2 ומדריך Cisco.",
  {"course-fc-names":"Domain ID: לכל סוויץ' ב-fabric יש מספר ייחודי בין 1 ל-239.","cisco-domain":"By default, the valid range for an assigned domain ID list is from 1 to 239."})
C("domain-ex","sourced","בדוגמת הקורס MDS מקבל domain 21 קבוע ב-VSAN 10.","פרק MDS: fcdomain domain 21 static vsan 10. בשיעור 21 עשרוני הוא 0x15, ולכן ה-FCIDs ב-fabric A מתחילים ב-15.",
  {"course-mds":"fcdomain domain 21 static vsan 10"})
C("mds-area","sourced","ב-MDS כמה פורטים פיזיים יכולים לחלוק את אותו area עם port שונה, ולכן את הפורט הפיזי בודקים בטבלת ה-FLOGI ולא מה-FCID.",
  "פרק FC 2, ודוגמת הפלט של Cisco שבה fc1/18 קיבל 0x2c0000 ו-sup-fc0 קיבל 0x2c0040: אותו area 00, port שונה.",
  {"course-fc-names":"לכן ב-MDS את הפורט הפיזי של device בודקים בטבלת ה-logins של הסוויץ' (show flogi database, בפרק הבא), ולא מסיקים אותו מה-FCID.","cisco-flogi-fcns":"sup-fc0 1 0x2c0040 10:00:00:de:fb:b1:86:a1 20:00:00:de:fb:b1:86:a0"})
C("fcid-change","sourced","FCID יכול להשתנות אם הפורט עובר מקום. WWPN לא משתנה.","פרק FC 2.", {"course-fc-names":"FCID יכול להשתנות אם הפורט עובר מקום. WWPN לא משתנה."})
C("ns-register","sourced","אחרי FLOGI הפורט עושה PLOGI לכתובת FFFFFC, ה-name server, ונרשם בו.","פרק FC 3 שלב 3 ומדריך Cisco.",
  {"course-fc-login":"הפורט עושה login גם לכתובת FFFFFC (PLOGI, אותו סוג login שנפגוש בשלב 6 מול ה-targets) ונרשם:","cisco-flogi-fcns":"The name server permits an Nx port to register attributes during a PLOGI (to the name server)"})
C("ns-attrs","sourced","ברישום: FC-4 type (למשל SCSI-FCP), האם הוא initiator או target, ו-symbolic name.","פרק FC 3 שלב 3, ו-SNIA: host נרשם שהוא תומך ב-scsi-fcp ושהוא initiator.",
  {"course-fc-login":"FC-4 features: האם הוא initiator או target (או שניהם).","snia-fc":"Host will typically register that it supports scsi-fcp and is an initiator via RFT_ID"})
C("ns-book","sourced","ה-name server הוא ספר הטלפונים של ה-fabric: לכל FCID, ה-WWPN, הסוג והתיאור.","פרק FC 3.",
  {"course-fc-login":"הוא \"ספר הטלפונים\" של ה-fabric: לכל FCID, מה ה-WWPN, מה הסוג, ומה התיאור."})
C("fcns-out","sourced","בפלט show fcns database רואים לכל FCID את ה-PWWN ואת FC4-TYPE:FEATURE, למשל scsi-fcp:init או scsi-fcp:target.","פלט אמיתי של MDS.",
  {"cisco-flogi-fcns":"0x431a01 N 20:00:00:25:b5:21:1b:04 (Cisco) scsi-fcp:init fc-gs"})
C("scr","sourced","ב-SCR הפורט נרשם אצל ה-fabric controller ב-FFFFFD לקבל הודעות על שינויים, שנקראות RSCN.","פרק FC 3 שלב 4 ומדריך Cisco.",
  {"course-fc-login":"הפורט מבקש מ-FFFFFD (fabric controller): \"תשלחו לי הודעה אם משהו רלוונטי משתנה\". ההודעות האלה נקראות RSCN (בהמשך הפרק).","cisco-flogi-fcns":"Hosts can receive this information by registering with the fabric controller (through SCR)."})
C("query-zoning","sourced","ה-initiator שואל את ה-name server אילו devices מדברים SCSI, וה-name server מחזיר רק את מי שמותר לו לראות לפי zoning.",
  "פרק FC 3 שלב 5, ו-SNIA: GID_FT היא השאילתה לפי סוג.", {"course-fc-login":"ה-name server מחזיר רק את מי שמותר לו לראות. ההרשאה הזו נקראת zoning","snia-fc":"GID_FT is Get Port IDs by Feature Type"})
C("zone-def","sourced","Zone הוא קבוצה של members שמותר להם לראות זה את זה ב-fabric.","פרק FC 5.", {"course-fc-design":"Zone = קבוצה של members שמותר להם לראות זה את זה ב-fabric."})
C("targets-sim","simulated","ל-port 1 יש zone עם 2 פורטי target, ולכן השאילתה מחזירה 2 targets.","במודל: שלב 4.",
  when="preset", variant="healthy", checks=[{"field":"targetsA","eq":2}])
C("plogi","sourced","לכל target שחזר, ה-initiator שולח PLOGI ישירות ל-FCID שלו, ומחליפים פרמטרים כמו גודל frame ו-credits.","פרק FC 3 שלב 6.",
  {"course-fc-login":"לכל target שחזר, ה-initiator שולח PLOGI ישירות ל-FCID שלו. מחליפים service parameters (credits ברמת end-to-end, גודל frame)."})
C("array-login","sourced","בצד המערך מוודאים שה-initiator עשה login לפורטים.","פרק MDS, תהליך חשיפת host חדש.",
  {"course-mds":"בצד המערך, מוודאים שה-initiator עשה login לפורטים"})
C("plogi-sim","simulated","אחרי PLOGI ל-port 1 יש login ל-2 פורטי target.","במודל: שלב 5.", when="preset", variant="healthy", checks=[{"field":"plogiA","eq":2}])
C("prli","sourced","ב-PRLI מסכמים על FCP: initiator מול target. אחרי PRLI אפשר לשלוח פקודות SCSI.","פרק FC 3 שלב 7.",
  {"course-fc-login":"מסכמים על הפרוטוקול: \"אני מדבר FCP (SCSI) כ-initiator\", \"ואני כ-target\". אחרי PRLI אפשר לשלוח פקודות SCSI."})
C("prli-fail","sourced","כש-PLOGI או PRLI נכשלים בודקים הגדרות בצד המערך או בכרטיס.","פרק FC 3, טבלת האבחון, שלבים 6 ו-7.",
  {"course-fc-login":"הגדרות בצד המערך או בכרטיס, לפעמים הגבלות פורט במערך"})
C("prli-sim","simulated","אחרי PRLI יש 2 sessions של FCP ב-fabric A, ועדיין אין נתיבים ל-LUN לפני גילוי SCSI.","במודל: שלב 6.",
  when="preset", variant="healthy", checks=[{"field":"prliA","eq":2},{"field":"pathCount","eq":0}])
C("report-luns","sourced","REPORT LUNS נשלח ל-LUN 0 של ה-target, והתשובה תלויה ב-masking במערך.","פרק FC 3 שלב 8.",
  {"course-fc-login":"REPORT LUNS ל-LUN 0 של ה-target: \"אילו LUNs יש לי פה?\". התשובה תלויה בהרשאות במערך (masking)."})
C("inquiry","sourced","INQUIRY מחזיר את ה-NAA, ו-READ CAPACITY את הגודל.","פרק FC 3 שלב 8.", {"course-fc-login":"לכל LUN: INQUIRY (מי אתה, ומה ה-NAA), READ CAPACITY (גודל)."})
C("read-io","sourced","קריאה ב-FCP: FCP_CMND מהשרת, FCP_DATA מהמערך, ובסוף FCP_RSP.","פרק FC 3, קריאה (READ).", {"course-fc-login":"Array → Host: FCP_RSP (GOOD)"})
C("io-sim","simulated","אחרי גילוי SCSI ה-LUN גלוי ב-4 נתיבים, 2 בכל fabric.","במודל: שלב 7.",
  when="preset", variant="healthy", checks=[{"field":"pathCount","eq":4},{"field":"lunVisible","eq":True}])
C("bottom-up","sourced","בחקירה מתחילים מלמטה: אין טעם לבדוק masking כשאין FLOGI.","פרק FC 3, השיטה. zoning הוא שלב שבא אחרי FLOGI, ולכן גם אותו אין טעם לבדוק כשאין FLOGI.",
  {"course-fc-login":"השיטה: מתחילים מלמטה. אין טעם לבדוק masking כשאין FLOGI."})
C("linkdown-flogi","derived","בלי לינק אין FLOGI, ולכן הפורט לא מופיע בטבלת ה-FLOGI של הסוויץ'.","FLOGI נשלח רק אחרי אתחול הלינק (טענות link-init, flogi), וטבלת ה-FLOGI מראה רק פורטים שעשו login (טענה flogi-db).")
C("linkdown-sim","simulated","כשהלינק של port 1 למטה: אין FLOGI ב-fabric A, נשארים 2 נתיבים דרך fabric B וה-LUN עדיין גלוי.",
  "במודל: לינק A 0, zone 1, masking 1, שלב 7.", when="success",
  checks=[{"field":"linkA","eq":0},{"field":"zoneA","eq":1},{"field":"masking","eq":1},{"field":"stage","eq":7},{"field":"flogiA","eq":False},{"field":"pathCount","eq":2},{"field":"lunVisible","eq":True}])
C("nozone-diag","sourced","רשום ב-name server אבל לא רואה target: הסיבה הנפוצה היא zoning.","פרק FC 3, טבלת האבחון: \"רשום, אבל לא רואה target\", שלב 5.",
  {"course-fc-login":"zoning (הכי נפוץ)"})
C("nozone-sim","simulated","בלי zone ב-fabric A: FLOGI ורישום עוברים, השאילתה מחזירה 0 targets, אין PLOGI, ונשארים 2 נתיבים דרך fabric B.",
  "במודל: variant nozone.", when="preset", variant="nozone",
  checks=[{"field":"flogiA","eq":True},{"field":"targetsA","eq":0},{"field":"plogiA","eq":0},{"field":"pathCount","eq":2}])
C("zone-fixed","simulated","כשה-zone חוזר: השאילתה מחזירה 2 targets, PLOGI ו-PRLI עוברים, ויש 4 נתיבים.","במודל: zone A 1, לינק 1, masking 1, שלב 7.",
  when="success", checks=[{"field":"zoneA","eq":1},{"field":"linkA","eq":1},{"field":"masking","eq":1},{"field":"stage","eq":7},{"field":"targetsA","eq":2},{"field":"prliA","eq":2},{"field":"pathCount","eq":4}])

COV = [
 {"title":["dual-fabric","paths-formula"],"narration":["dual-fabric","dual-fabric-ports","four-paths"],"callout.0":["four-paths","paths-formula"]},
 {"title":["wwnn-wwpn"],"narration":["wwn-def","wwnn-wwpn","wwpn-use","wwn-type","wwn-ex","no-fcid-yet"],"callout.0":["wwn-type"]},
 {"title":["port-types"],"narration":["port-types","e-port","single-switch","link-init","link-sim"],"callout.0":["link-init","link-sim"]},
 {"title":["flogi"],"narration":["flogi","flogi-params","flogi-db","flogi-sim","dual-fabric"],"callout.0":["flogi","flogi-sim"]},
 {"title":["fcid-24"],"narration":["fcid-24","domain-range","domain-ex","mds-area","fcid-change","flogi-db"],"callout.0":["fcid-24"]},
 {"title":["ns-register","scr"],"narration":["ns-register","ns-attrs","ns-book","scr","fcns-out"],"callout.0":["ns-register"]},
 {"title":["query-zoning"],"narration":["query-zoning","zone-def","targets-sim"],"callout.0":["query-zoning"]},
 {"title":["plogi"],"narration":["plogi","array-login","plogi-sim"],"callout.0":["array-login","plogi-sim"]},
 {"title":["prli"],"narration":["prli","prli-fail","prli-sim"],"callout.0":["prli","prli-sim"]},
 {"title":["report-luns","inquiry","read-io"],"narration":["report-luns","inquiry","paths-formula","io-sim","read-io"],"callout.0":["inquiry","io-sim"]},
 {"title":["linkdown-sim"],"narration":["linkdown-flogi","flogi-db","dual-fabric","linkdown-sim","bottom-up"],"callout.0":["linkdown-flogi"],"prompt":["linkdown-sim"],"success":["linkdown-sim","linkdown-flogi"]},
 {"title":["nozone-sim"],"narration":["nozone-sim","nozone-diag","array-login"],"callout.0":["nozone-sim"],"prompt":["zone-fixed"],"success":["zone-fixed"]},
]
P = lambda st,l,z,m: {"stage":st,"linkA":l,"zoneA":z,"masking":m}
cases = [
 dict(id="healthy-4", claim="four-paths", step=0, variant="healthy", params=P(7,1,1,1), basis="2 ports x 2 targets", checks=[{"field":"pathCount","eq":4},{"field":"pathsA","eq":2},{"field":"pathsB","eq":2}]),
 dict(id="stage0-nofcid", claim="no-fcid-yet", step=1, variant="healthy", params=P(0,1,1,1), basis="cabled, no link", checks=[{"field":"flogiA","eq":False}]),
 dict(id="stage1-noflogi", claim="link-sim", step=2, variant="healthy", params=P(1,1,1,1), basis="link only", checks=[{"field":"flogiA","eq":False}]),
 dict(id="stage2-fcid", claim="flogi-sim", step=3, variant="healthy", params=P(2,1,1,1), basis="FLOGI done", checks=[{"field":"flogiA","eq":True},{"field":"fcidA","eq":"0x150040"}]),
 dict(id="stage4-2t", claim="targets-sim", step=6, variant="healthy", params=P(4,1,1,1), basis="zoned with 2 targets", checks=[{"field":"targetsA","eq":2}]),
 dict(id="stage5-plogi", claim="plogi-sim", step=7, variant="healthy", params=P(5,1,1,1), basis="PLOGI to 2", checks=[{"field":"plogiA","eq":2}]),
 dict(id="stage6-prli", claim="prli-sim", step=8, variant="healthy", params=P(6,1,1,1), basis="PRLI, before SCSI discovery", checks=[{"field":"prliA","eq":2},{"field":"pathCount","eq":0}]),
 dict(id="stage7-io", claim="io-sim", step=9, variant="healthy", params=P(7,1,1,1), basis="all done", checks=[{"field":"pathCount","eq":4},{"field":"lunVisible","eq":True}]),
 dict(id="linkdown-pass", claim="linkdown-sim", step=10, variant="healthy", params=P(7,0,1,1), accepted=True, basis="fabric B keeps 2", checks=[{"field":"flogiA","eq":False},{"field":"pathCount","eq":2},{"field":"lunVisible","eq":True}]),
 dict(id="linkdown-fail-healthy", claim="linkdown-sim", step=10, variant="healthy", params=P(7,1,1,1), accepted=False, basis="nothing broken yet", checks=[{"field":"flogiA","eq":True},{"field":"pathCount","eq":4}]),
 dict(id="linkdown-fail-nomask", claim="linkdown-sim", step=10, variant="healthy", params=P(7,0,1,0), accepted=False, basis="masking also removed", checks=[{"field":"pathCount","eq":0},{"field":"lunVisible","eq":False}]),
 dict(id="nozone-preset", claim="nozone-sim", step=11, variant="nozone", params=P(7,1,0,1), accepted=False, basis="no zone on A", checks=[{"field":"flogiA","eq":True},{"field":"targetsA","eq":0},{"field":"plogiA","eq":0},{"field":"pathCount","eq":2}]),
 dict(id="zone-fixed-pass", claim="zone-fixed", step=11, variant="nozone", params=P(7,1,1,1), accepted=True, basis="zone back", checks=[{"field":"targetsA","eq":2},{"field":"prliA","eq":2},{"field":"pathCount","eq":4}]),
 dict(id="zone-fixed-fail-link", claim="zone-fixed", step=11, variant="nozone", params=P(7,0,1,1), accepted=False, basis="zone back but link down", checks=[{"field":"targetsA","eq":0},{"field":"pathCount","eq":2}]),
]
limits = [
 "המודל מניח fabric עם סוויץ' MDS אחד בכל צד, בלי ISL ובלי NPV, פורט HBA אחד בכל fabric ו-zone לכל פורט עם 2 פורטי target של ה-fabric שלו.",
 "אצלנו ה-host הוא בדרך כלל blade של UCS עם vHBA, וה-Fabric Interconnect במצב NPV מעביר את ה-login ל-MDS (פרקי FC 4 ו-UCS). השיעור מראה שרת עם HBA רגיל כדי להתרכז ברצף עצמו.",
 "השמות, ה-WWNs, ה-FCIDs, ה-VSANs וה-domains הם דוגמאות. המערך הוא מערך כללי, לא NetApp או PowerMax, ופלטי הפקודות מקוצרים.",
 "המודל לא מראה credits, RSCN בפועל, LOGO, VSAN שלא תואם או פורט מושבת בסוויץ'. אלה בפרקי FC 4, FC 5 ו-MDS.",
]
ev = {"version":2,"sources":sources,"limits":limits,"claims":claims,"coverage":COV,"cases":cases}
# sync steps from coverage
for i,m in enumerate(COV):
    for ids in m.values():
        for cid in ids:
            c = next(c for c in claims if c["id"]==cid)
            if i not in c["steps"]: c["steps"].append(i); c["steps"].sort()
for t in cases:
    c = next(c for c in claims if c["id"]==t["claim"])
    assert t["step"] in c["steps"], (t["id"], c["steps"])
# verify passages
bad=0
for c in claims:
    for sid,p in c.get("passages",{}).items():
        if p not in open(S+FILES[sid]).read(): print("PASSAGE NOT FOUND", c["id"], sid, p); bad+=1
unused=[s["id"] for s in sources if not any(s["id"] in c.get("sources",[]) for c in claims)]
print("unused sources", unused, "bad", bad, "claims", len(claims))
json.dump(ev, open(D+"/evidence.json","w"), ensure_ascii=False, indent=1)

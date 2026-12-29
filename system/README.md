# מערכת חפיפה לצוות האחסון

מערכת חפיפה שרצה אצלכם ברשת הסגורה, על ה-OpenShift. יש בה שני סוגי חשבונות בלבד: **מנהל אחד**, שהוא גם החופף היחיד, ו**נחפפים**. יש מעקב התקדמות לכל נחפף, הגשות עם משוב, בחנים שפותחים את המשך התוכנית, כמה נחפפים במקביל, ותרגילי GameDay שהחופף מריץ על המעבדה מתוך המערכת.

- **בלי אינטרנט:** אין CDN, אין פונטים חיצוניים ואין הורדות בזמן build או בזמן ריצה. השרת כתוב ב-Python עם הספרייה הסטנדרטית בלבד, בלי `pip install` ובלי `dnf`.
- **מה צריך:** image של Python 3.9 ומעלה ברג'יסטרי הפנימי, ו-PVC אחד.
- **נתונים:** בסיס נתונים SQLite וקבצים מצורפים, הכל ב-`/data` על ה-PVC.
- **הפעלה:** `python3 -m onboarding`, על פורט 8080.

## מה יש בפנים

| | |
|---|---|
| **נחפף** | הבית שלו: איפה הוא עומד בעשרת השבועות, מה הבא בתור, מה החופף החזיר לתיקון ומשוב אחרון. קריאת פרקים, משימות עם רמזים, הגשה עם קבצים (טיוטה נשמרת לבד), שיחה עם החופף על כל הגשה, התראות. |
| **החופף (המנהל)** | כל הנחפפים, כרטיס לכל אחד: אחוז התקדמות, השבוע שהוא בו מול השבוע שהוא אמור להיות בו, מי מאחור ומי לא פעיל. תור בדיקה, אישור או החזרה לתיקון עם ציון והערה, רמזים שהנחפף פתח, הערות לחופף בתוך כל משימה, ואילו בחנים כל נחפף כבר עבר. |
| **GameDay** | תרגיל לנחפף: החופף שובר דבר אחד מוגדר במעבדה, הנחפף מקבל התראה ורואה את התסמין, מגיש ניתוח, והחופף משחזר. כל הרצה מתחילה ב-dry run. |
| **ניהול** | חשבונות הנחפפים, מערכות מעבדה ו-allow list, רשימת חסימה, טעינת גרסה חדשה של התוכן, ויומן של כל פעולה. |

התוכן (64 פרקים בשמונה שבועות, עוד 3 פרקי עזר, ו-183 משימות) מגיע עם המערכת ונטען בהפעלה הראשונה.

## לפני ההתקנה

- `oc` מחובר ל-OpenShift 4.x, עם הרשאת `admin` או `edit` בפרויקט.
- image של Python 3.9 ומעלה ברג'יסטרי הפנימי. למשל `ubi9/python-311` שעבר mirror. שומרים את הנתיב המלא שלו, למשל `registry.example.local/ubi9/python-311:latest`.
- הרג'יסטרי הפנימי של OpenShift פעיל (ה-build דוחף אליו את ה-image). בודקים:
  ```bash
  oc get configs.imageregistry.operator.openshift.io cluster -o jsonpath='{.spec.managementState}'
  ```
  צריך לצאת `Managed`. אם יוצא `Removed`, בונים במחשב אחר (ראו בהמשך). אם אין לכם הרשאה להריץ את הבדיקה (`Forbidden`), שואלים את מנהל הקלאסטר.
- StorageClass ל-PVC של 5Gi ב-ReadWriteOnce, ל-PVC של המערכת עצמה. הכי פשוט: block (PowerFlex, PowerMax או ONTAP SAN).
- חבילת ההתקנה `onboarding-system-<גרסה>.tar.gz` וקובץ ה-`.sha256` שלה.

### מה צריך למלא

רשימה של כל מה שתלוי בסביבה שלכם. כל השאר עובד כמו שהוא.

| | מה | איפה |
|---|---|---|
| ☐ | הנתיב של ה-image של Python ברג'יסטרי הפנימי | `--docker-image` בשלב 3 של ההתקנה |
| ☐ | שם הפרויקט | `oc new-project`, ואז ה-`sed` שמחליף את `REPLACE-NAMESPACE` ב-`deployment.yaml` |
| ☐ | סיסמה ראשונית למנהל | ה-Secret `onboarding-admin` בשלב 2 |
| ☐ | StorageClass וגודל (לא חובה) | `storageClassName` ו-`storage` ב-`pvc.yaml`. בלי `storageClassName` נלקח ה-StorageClass של ברירת המחדל |
| ☐ | שם קבוע ל-Route (לא חובה) | `host` ב-`route.yaml` |
| ☐ | שם המערכת (לא חובה) | `ONB_TITLE` ב-`configmap.yaml` |
| ☐ | מילים שמזהות ייצור אצלכם | `GAMEDAY_DENY` ב-`configmap.yaml` (ברירת המחדל `prod,prd` לא מספיקה) |
| ☐ | Secret לכל מערכת מעבדה, ובלוק `secret:` שלה | `oc create secret`, ו-volume בשם `gameday` ב-`deployment.yaml` |
| ☐ | CA משותף למעבדה (לא חובה) | ConfigMap ו-`GAMEDAY_CA_BUNDLE`, ראו "הקמת מערכת מעבדה" |
| ☐ | פתיחת egress מה-pod למערכות המעבדה, אם יש חסימה | אצל מי שמנהל את הרשת של הקלאסטר |
| ☐ | הפעלת הרצה אמיתית, רק אחרי הבדיקות | `GAMEDAY_APPLY_ENABLED` ב-`configmap.yaml` |

## התקנה על OpenShift

כל הפקודות רצות מהתיקייה של החבילה. ה-build רץ בתוך OpenShift מהקוד, כך שלא צריך להעביר image.

```bash
# 0. פותחים את החבילה ובודקים שהיא שלמה
sha256sum -c onboarding-system-<גרסה>.tar.gz.sha256
tar xzf onboarding-system-<גרסה>.tar.gz
cd onboarding-system-<גרסה>

# 1. פרויקט
oc new-project onboarding            # או: oc project <פרויקט קיים>

# 2. לא חובה: סיסמה אחרת למנהל במקום 123
oc create secret generic onboarding-admin --from-literal=password='<סיסמה>'

# 3. build. במקום <registry>/ubi9/python-311:latest שמים את ה-image של Python אצלכם
oc new-build --name onboarding --binary --strategy docker \
  --docker-image <registry>/ubi9/python-311:latest
oc patch bc/onboarding --type merge \
  -p '{"spec":{"strategy":{"dockerStrategy":{"dockerfilePath":"Containerfile"}}}}'
oc start-build onboarding --from-dir . --follow

# 4. פריסה
sed -i "s/REPLACE-NAMESPACE/$(oc project -q)/" deploy/openshift/deployment.yaml
# אם לא רוצים את ה-StorageClass של ברירת המחדל: לפתוח את deploy/openshift/pvc.yaml ולמלא storageClassName
oc apply -k deploy/openshift/
oc rollout status deploy/onboarding

# 5. הכתובת של המערכת
oc get route onboarding -o jsonpath='{.spec.host}{"\n"}'
```

הסבר קצר:

- `--docker-image` קובע את ה-image שממנו בונים. OpenShift מחליף בו את שורת ה-`FROM` של `Containerfile`, אז אין צורך לגעת בקובץ.
- אם יש לכם כבר ImageStream של Python (בודקים ב-`oc get is -n openshift python`), אפשר במקום זה `--image-stream openshift/python:3.11-ubi9`.
- ה-`patch` נחוץ כי OpenShift מחפש קובץ בשם `Dockerfile` כברירת מחדל.
- `start-build --from-dir` מעלה את כל התיקייה. לכן מריצים אותו מתיקיית החבילה, לא מתיקייה עם קבצים גדולים אחרים.

בודקים שה-build הוגדר נכון:

```bash
oc get bc onboarding -o jsonpath='{.spec.strategy.dockerStrategy}{"\n"}'
```

צריך לראות `dockerfilePath: Containerfile` ו-`from` עם ה-image של Python.

**בונים במחשב אחר?** כשאין רג'יסטרי פנימי ב-OpenShift, בונים במחשב ברשת הסגורה ודוחפים לרג'יסטרי שלכם:

```bash
podman build --build-arg BASE_IMAGE=<registry>/ubi9/python-311:latest -t <registry>/onboarding/onboarding:<גרסה> .
podman push <registry>/onboarding/onboarding:<גרסה>
```

אחר כך שמים את הנתיב הזה ב-`image:` שב-`deployment.yaml`, במקום השורה עם `REPLACE-NAMESPACE`, ומדלגים על שלב 3 ועל ה-`sed` שבשלב 4. אם הרג'יסטרי דורש התחברות ואינו ב-pull secret הגלובלי של הקלאסטר, מוסיפים pull secret לפרויקט:

```bash
oc create secret docker-registry onboarding-pull --docker-server=<registry> --docker-username=<user> --docker-password='<password>'
oc secrets link default onboarding-pull --for=pull
```

### כניסה ראשונה וחשבונות

יש שני סוגי חשבונות: **מנהל** אחד (`admin`), שהוא גם החופף של כל הנחפפים, ו**נחפפים**. אין חופפים נוספים ואין מנהלים נוספים: כל הגשה, בדיקה, התראה ותרגיל מגיעים למנהל.

- **המנהל:** נכנסים לכתובת של ה-Route עם המשתמש `admin` והסיסמה `123`. אם יצרתם את ה-Secret `onboarding-admin` (או הגדרתם `ONB_ADMIN_PASSWORD`), הסיסמה היא מה שכתוב שם. לא מבקשים להחליף סיסמה בכניסה.
- **נחפפים:** המנהל פותח חשבון לכל נחפף בניהול › חשבונות (או "הוספת נחפף" במסך הנחפפים). הוא כותב שם, שם משתמש וסיסמה. המערכת מציעה סיסמה פשוטה של 4 ספרות, ואפשר לכתוב אחרת. מעבירים לנחפף את שם המשתמש והסיסמה, והוא נכנס איתם. גם הוא לא נדרש להחליף סיסמה.
- **סיסמאות:** לפחות 3 תווים. כל אחד יכול להחליף את הסיסמה שלו מתפריט החשבון ("החלפת סיסמה"), אבל זה לא חובה.
- **כדאי להחליף את הסיסמה של `admin` אם הרשת משותפת עם אנשים שלא צריכים גישה למערכת.**

ה-Secret נקרא רק כשאין עדיין מנהל בבסיס הנתונים. שינוי שלו אחר כך לא עושה כלום. לאיפוס סיסמה ראו "איפוס סיסמה".

**מעבר מגרסה קודמת:** אם בבסיס הנתונים יש חשבונות של חופפים מגרסה קודמת, בהפעלה הראשונה של הגרסה הזו הם מושבתים (ה-sessions שלהם נמחקים), השיוך של נחפפים לחופף מתבטל, והחובה להחליף סיסמה מתבטלת לכולם. ההגשות, הבדיקות וההערות שלהם נשמרות עם השם שלהם. אם היו כמה מנהלים, כולם נשארים פעילים. הפעולה נרשמת ביומן הפעולות (`migrate.mentors_off`).

### מה נמצא ב-deploy/openshift

| קובץ | מה הוא עושה |
|---|---|
| `kustomization.yaml` | מה ש-`oc apply -k` מחיל: ConfigMap, PVC, Deployment, Service, Route |
| `configmap.yaml` | `onboarding-config`: שם המערכת, משך session, גודל העלאה, רשימת החסימה, ומתג ההרצה האמיתית של GameDay (כבוי) |
| `pvc.yaml` | `onboarding-data`: 5Gi ל-`/data` |
| `deployment.yaml` | pod אחד (`Recreate`, כי SQLite על volume אחד), בלי UID קבוע (מתאים ל-`restricted-v2`), probes על `/healthz` ו-`/readyz`, ה-Secret של המנהל וה-Secrets של המעבדה |
| `service.yaml`, `route.yaml` | Route עם TLS edge, הפניה מ-http ל-https, ו-timeout של 120 שניות להעלאות |
| `secret-admin.yaml` | דוגמה בלבד, לא מוחל. יוצרים את `onboarding-admin` ב-`oc create secret` |
| `gameday-secret-example.yaml` | דוגמה ל-Secret של מערכת מעבדה, לא מוחל |
| `networkpolicy.yaml` | לא חובה: רק ה-router (וה-probes מה-node) מגיעים ל-pod. מחילים ב-`oc apply -f deploy/openshift/networkpolicy.yaml`. אחרי ההחלה בודקים שהכתובת של ה-Route עדיין נפתחת |

### הגדרות (משתני סביבה)

רוב ההגדרות נמצאות ב-`configmap.yaml`. משנים שם, מריצים `oc apply -k deploy/openshift/` ואז `oc rollout restart deploy/onboarding`.

| משתנה | ברירת מחדל | |
|---|---|---|
| `ONB_TITLE` | חפיפת צוות אחסון | השם בראש המסך |
| `ONB_SESSION_HOURS` | 12 | כמה שעות כניסה תקפה |
| `ONB_MAX_UPLOAD_MB` | 10 | גודל קובץ מקסימלי בהגשה. עד 5 קבצים בהגשה |
| `ONB_MAX_BODY_MB` | 25 | גודל בקשה מקסימלי. הקבצים נשלחים בתוך הבקשה, כך שכל הקבצים של הגשה אחת ביחד צריכים להיכנס בזה |
| `ONB_SECURE_COOKIES` | auto | `auto`: עוגייה Secure כשה-Route מדווח https. אפשר גם `true` או `false` |
| `ONB_TRUST_PROXY` | true | לקחת את כתובת המשתמש מ-X-Forwarded-For של ה-router. `false` אם המערכת לא מאחורי router |
| `ONB_TRUSTED_HOPS` | 1 | כמה proxy-ים יש לפני המערכת. הכתובת נלקחת מהרשומה הזו מימין ב-X-Forwarded-For. ב-Route רגיל זה 1 |
| `ONB_ADMIN_USER` | admin | שם המשתמש של המנהל |
| `ONB_ADMIN_NAME` | החופף | השם שמוצג למנהל ולנחפפים |
| `ONB_ADMIN_PASSWORD` | 123 | הסיסמה הראשונה של המנהל. גוברת על הקובץ |
| `ONB_ADMIN_PASSWORD_FILE` | | קובץ עם הסיסמה הראשונה של המנהל, כשאין `ONB_ADMIN_PASSWORD`. ב-Deployment זה ה-Secret `onboarding-admin`. בלי שניהם הסיסמה היא `123` |
| `ONB_DATA_DIR` | /data | איפה בסיס הנתונים והקבצים |
| `ONB_BIND`, `ONB_PORT` | 0.0.0.0, 8080 | כתובת ופורט |
| `ONB_SEED_FILE` | התוכן המובנה | התוכן שנטען בהפעלה הראשונה |
| `GAMEDAY_APPLY_ENABLED` | false | `true` מאפשר הרצה אמיתית במעבדה |
| `GAMEDAY_DENY` | | מילים או תבניות שאסור לגעת בהן, מופרדות בפסיק. ב-ConfigMap: `prod,prd` |
| `GAMEDAY_SECRETS_DIR` | /var/run/secrets/gameday | איפה ה-Secrets של המעבדה מחוברים |
| `GAMEDAY_CA_BUNDLE` | | קובץ CA משותף לכל מערכות המעבדה. צריך לחבר אותו ל-pod בעצמכם |

## GameDay: איך ההרצה נשמרת בטוחה

1. **רק מערכות שהוגדרו:** תרחיש רץ רק על target שהמנהל הגדיר בניהול › מערכות מעבדה. לכל target מגדירים את הזהות שהמערכת אמורה לדווח על עצמה (switchname, שם קלאסטר, System ID, instanceUuid, clusterID). לפני כל שינוי השרת שואל את המערכת מה הזהות שלה, ועוצר אם היא לא תואמת.
2. **רק אובייקט אחד ורק מה שמותר:** כל תרחיש פועל על אובייקט אחד (zone, פורט, LIF, volume, subsystem, PVC, דיסק של VM או snapshot). כל שדה של אובייקט צריך להתאים לשורה ב-allow list של ה-target. שדה בלי שורה נחסם. שורה שמתירה הכל, כמו `zone=*`, נדחית כבר בשמירה.
3. **רשימת חסימה:** מה שמופיע ב-`GAMEDAY_DENY` או ברשימה במסך הניהול נחסם תמיד, גם אם מישהו הגדיר אותו כ-target. אין הבדל בין אותיות גדולות לקטנות. מילה רגילה חוסמת כל ערך שמכיל אותה: `prod` חוסם כל שם, כתובת, זהות או ערך שיש בו `prod`. ערך עם `*`, `?` או `[...]` הוא תבנית שחייבת להתאים לערך כולו: `*.prod.example.local` חוסם `vc1.prod.example.local`. ב-ConfigMap ברירת המחדל היא `prod,prd`.
4. **dry run לפני הכל:** ה-dry run לא מתחבר לשום מערכת. הוא מראה בדיוק אילו קריאות יהיו, אילו בדיקות יעצרו, ומה ישתנה.
5. **אישור:** הרצה אמיתית דורשת dry run מוצלח של אותו אדם, על אותו תרחיש, target וערכים, מ-15 הדקות האחרונות. כל dry run משמש להרצה אחת בלבד. צריך גם להקליד את שם האובייקט (העמודה "מקלידים" בטבלה למטה). רק חופף או מנהל יכולים להריץ.
6. **שחזור תואם:** ה-break שומר את הערכים שהיו לפני השינוי, וה-restore מחזיר בדיוק אותם. אם הנחפף כבר תיקן, ה-restore מזהה את זה ולא משנה כלום. אי אפשר לשבור פעמיים את אותו תרחיש על אותו target לפני שמשחזרים.
7. **בלי ESXi shell:** פעולות VMware עוברות רק דרך vCenter API.
8. **פרטי גישה רק מ-Secrets:** שום סיסמה לא נשמרת בקוד או בבסיס הנתונים.
9. **יומן:** כל dry run, הרצה, סירוב ובדיקת חיבור נרשמים עם מי, מתי ומאיזו כתובת.

### התרחישים

| # | משימה בקורס | מערכת | מה הוא שובר | שדות ב-allow list | מקלידים |
|---|---|---|---|---|---|
| 01 | gameday-1 | MDS | מוציא member מ-zone ומפעיל מחדש את ה-zoneset | `vsan`, `zone`, `member` | `member` |
| 02 | gameday-2 | MDS | shutdown לפורט F | `interface` | `interface` |
| 03 | gameday-3 | ONTAP | FC LIF ב-admin down | `vserver`, `lif` | `lif` |
| 04 | gameday-4 | ONTAP | QoS policy group חדש בשם `gd_throttle` עם תקרת IOPS, מחובר ל-volume | `vserver`, `volume` | `volume` |
| 05 | gameday-5 | ONTAP | host NQN עם שגיאת כתיב ב-subsystem | `vserver`, `subsystem`, `host_nqn` | `subsystem` |
| 06 | gameday-6 | PowerFlex | הגבלת IOPS ל-SDC על volume | `volume`, `sdc_ip` | `volume` |
| 07 | gameday-7 | OpenShift | יוצר PVC חדש עם שם StorageClass שיש בו שגיאת כתיב | `namespace`, `pvc` | `pvc` |
| 08 | gameday-8 | OpenShift | יוצר PVC חדש שמבקש ReadWriteMany או ReadOnlyMany מ-StorageClass של block | `namespace`, `pvc` | `pvc` |
| 09 | gameday-9 | vCenter | מגבלת IOPS על דיסק אחד של VM | `vm`, `disk` | `vm` |
| 10 | gameday-10 | vCenter | snapshot שנשאר על VM | `vm`, `snapshot` | `vm` |
| 11 | gameday-15 | PowerMax | Host I/O Limit של IOPS על storage group אחד | `storage_group` | `storage_group` |

כל אחת-עשרה משימות ה-GameDay המעשיות של הקורס רצות מכאן, אחת לכל תרחיש. אותם סקריפטים קיימים גם בחבילה שבאתר, בתיקייה `gameday`, למי שמריץ בלי המערכת.

התרחישים של OpenShift לא משנים שום דבר קיים: הם יוצרים PVC חדש, עם התוויות `gameday=true` ו-`gameday-scenario=<מספר התרחיש>`, וה-restore מוחק רק PVC-ים עם התוויות האלה. התרחישים של vCenter עובדים רק דרך vCenter API, על VM אחד.

לפני כל שבירה התרחיש בודק שההשפעה שלו נשארת על אובייקט אחד, ועוצר בלי לשנות כשלא:

- **MDS 01:** עוצר אם ה-member הוא היחיד ב-zone. ה-restore עוצר אם בינתיים הופעל zoneset אחר ב-VSAN. ה-dry run מזכיר שהפעלת zoneset דוחפת את כל ה-zoning של ה-VSAN, כולל שינויים שאחרים עוד לא הפעילו, ושולחת הודעה לכל ה-hosts ב-VSAN.
- **MDS 02:** המפעיל בוחר מה מחובר לפורט. `array` (פורט של ה-NetApp ב-lab, עם ה-LIFs שלו): עוצר אם יש על הפורט login של initiator, או אם אין עליו אף target. `host`: עוצר אם יש יותר מ-login אחד (NPV או NPIV), או אם מה שמחובר הוא לא initiator בלבד. פורט ב-port-channel נדחה תמיד.
- **ONTAP 03-05:** פועל רק על רשומה שהשם שלה שווה בדיוק למה שהוקלד. ערכים עם `..` נדחים.
- **ONTAP 04:** עוצר אם זה volume של root (`vol0` או שם שמתחיל ב-`root` או נגמר ב-`_root`), אם כבר יש ל-volume QoS policy, אם ל-LUN בתוך ה-volume יש policy משלו, או אם `gd_throttle` כבר קיים. ה-restore מחזיר את ה-volume ל-`none` רק אם הוא עדיין על `gd_throttle`, ואז מוחק את `gd_throttle`.
- **ONTAP 05:** עוצר אם ה-NQN ה"שגוי" כבר מופיע ב-subsystem כלשהו, או אם ל-host מוגדרים DH-HMAC-CHAP או TLS.
- **OpenShift 07-08:** עובד רק ב-namespace עם התווית `gameday=true`, ולא ב-`default`, ב-`kube-*`, ב-`openshift*` או בשם שיש בו `prod` או `prd`. עוצר אם שם ה-PVC תפוס. ב-07 עוצר גם אם ה-StorageClass המקורי לא קיים, או אם השם עם שגיאת הכתיב הוא StorageClass אמיתי. ב-08 עוצר אם ה-StorageClass לא `Immediate`, כי אחרת ה-PVC מחכה ל-pod ולא מראה את השגיאה.
- **vCenter 09:** עוצר אם יש יותר מ-VM אחד בשם הזה, אם זו תבנית, אם ה-VM כבוי, אם הדיסק הוא RDM, או אם כבר יש לדיסק מגבלה. ה-restore מחזיר את הערך הקודם, לא משנה כלום אם הנחפף כבר תיקן, ועוצר אם מישהו קבע בינתיים ערך אחר.
- **PowerMax 11:** עוצר אם ה-storage group לא קיים, אם הוא parent של storage groups אחרים, אם אין בו volumes, אם כבר יש עליו Host I/O Limit, או אם ערך ה-IOPS לא כפולה של 100. המגבלה חלה רק על ה-storage group הזה, עם `dynamicDistribution` שווה `Never`. ה-restore מוריד את המגבלה רק אם היא עדיין הערך שה-break קבע, לא משנה כלום אם הנחפף כבר הוריד אותה, ועוצר אם מישהו קבע בינתיים ערך אחר.
- **vCenter 10:** עוצר אם כבר יש ל-VM snapshots, אם הוא צריך consolidation, או אם ב-datastore שלו פחות מ-15% פנוי. ה-restore מוחק רק את ה-snapshot שהתרחיש יצר, ועוצר אם יש מתחתיו snapshot אחר.

כשהשרת מוגדר ל-dry run בלבד, אפשר עדיין לתרגל: יוצרים תרגיל, שוברים ידנית לפי התוכנית של ה-dry run, ולוחצים "שברתי ידנית, להתחיל" בדף התרגיל.

ה-allow list היא שורה לכל ערך מותר, בצורה `field=pattern`. אפשר `*`, `?` ו-`[...]`, והבדיקה מבדילה בין אותיות גדולות לקטנות. WWN של pwwn נשמר באותיות קטנות, אז גם השורה שלו צריכה להיות באותיות קטנות. דוגמה למעבדת MDS:

```
vsan=20
zone=z_lab_*
member=lab_esx*_hba*
interface=fc1/4[0-9]
```

## הקמת מערכת מעבדה מההתחלה ועד הסוף

הדוגמה היא MDS בשם `gd-lab-mds-a`. לכל מערכת אחרת עושים אותו דבר עם שם אחר.

**1. משתמש במערכת המעבדה.** פותחים משתמש של המעבדה בלבד, בהרשאה הכי מצומצמת שמספיקה לתרחישים של אותה מערכת. לא משתמשים במשתמש שקיים גם בייצור.

- **MDS:** צריך `feature nxapi` על הסוויץ'.
- **PowerMax (תרחיש 11):** משתמש מקומי ב-Unisphere for PowerMax עם role של `StorageAdmin` רק על המערך של המעבדה, לא על כל המערכים. התרחיש משתמש ב-REST API של Unisphere (`/univmax/restapi/<api_version>/sloprovisioning`). כדאי לבדוק מול גרסת ה-Unisphere שלכם שאפשר לקבוע ולהוריד Host I/O Limit על storage group דרך ה-API.
- **vCenter (תרחישים 09-10):** משתמש מקומי של vCenter עם role שיש בה רק: `Virtual machine > Change Configuration > Modify device settings` ו-`Change resource` (מגבלת IOPS של דיסק), ו-`Virtual machine > Snapshot management > Create snapshot` ו-`Remove snapshot`. אם ה-break נכשל על הרשאה, ההודעה של vCenter אומרת איזו הרשאה חסרה. נותנים את ה-role רק על תיקיית ה-VM-ים של המעבדה, עם propagate. בלי הרשאה על ה-hosts.
- **OpenShift (תרחישים 07-08):** ServiceAccount עם token. ההרשאות: `get` על `clusterversions` ועל `storageclasses` ברמת הקלאסטר, `get` על ה-namespace של המעבדה, ו-`get`, `list`, `create` ו-`delete` על PVC-ים רק ב-namespace של המעבדה. למשל, עם namespace בשם `gd-lab`:
  ```bash
  oc new-project gd-lab
  oc label namespace gd-lab gameday=true
  oc create sa gd-bot -n gd-lab
  oc create clusterrole gd-read-cluster --verb=get,list --resource=clusterversions.config.openshift.io,storageclasses.storage.k8s.io
  oc create clusterrolebinding gd-bot-read-cluster --clusterrole=gd-read-cluster --serviceaccount=gd-lab:gd-bot
  oc create role gd-ns --verb=get --resource=namespaces --resource-name=gd-lab -n gd-lab
  oc create rolebinding gd-bot-ns --role=gd-ns --serviceaccount=gd-lab:gd-bot -n gd-lab
  oc create role gd-pvc --verb=get,list,create,delete --resource=persistentvolumeclaims -n gd-lab
  oc create rolebinding gd-bot-pvc --role=gd-pvc --serviceaccount=gd-lab:gd-bot -n gd-lab
  oc create token gd-bot -n gd-lab --duration=720h
  ```
  תרחיש 08 צריך StorageClass של block שה-`volumeBindingMode` שלו `Immediate`. אם ל-StorageClass הרגיל שלכם יש `WaitForFirstConsumer`, יוצרים העתק שלו בשם כמו `gd-powerflex-immediate`, עם אותו provisioner ופרמטרים ו-`volumeBindingMode: Immediate`.
  ל-token יש תוקף. כשהוא פג, יוצרים חדש ומעדכנים את ה-Secret.

**2. Secret בפרויקט של המערכת.** שם ה-Secret הוא ה-`secret_ref`: אותיות קטנות, ספרות ומקף.

```bash
oc create secret generic gd-lab-mds-a --from-literal=username=gd-bot --from-literal=password='...'
```

- ל-OpenShift: `--from-literal=token='...'` במקום משתמש וסיסמה.
- למערכת עם CA פנימי: מוסיפים `--from-file=ca.crt=./lab-ca.pem`.

**3. חיבור ה-Secret ל-pod.** ב-`deployment.yaml`, ב-volume בשם `gameday`, מוסיפים בלוק `secret:` לכל מערכת. יש שם בלוק מוכן ל-`gd-lab-mds-a` ודוגמה בהערה. השם של ה-Secret והתיקייה ב-`path` חייבים להיות זהים. אחר כך:

```bash
oc apply -k deploy/openshift/
oc rollout status deploy/onboarding
oc exec deploy/onboarding -- ls /var/run/secrets/gameday/gd-lab-mds-a
```

הפקודה האחרונה צריכה להראות `username` ו-`password` (או `token`). כשמחליפים סיסמה או token ב-Secret קיים, הם מגיעים ל-pod לבד תוך דקה או שתיים, בלי restart:

```bash
oc set data secret/gd-lab-mds-a --from-literal=password='...'
```

**CA משותף (לא חובה).** אם לכל מערכות המעבדה יש אותו CA פנימי, אפשר במקום `ca.crt` בכל Secret לחבר קובץ אחד:

```bash
oc create configmap onboarding-lab-ca --from-file=ca-bundle.crt=./lab-ca.pem
```

ב-`deployment.yaml` מורידים את סימן ההערה משני הקטעים של `lab-ca` (ב-`volumeMounts` וב-`volumes`), ב-`configmap.yaml` מורידים את סימן ההערה מ-`GAMEDAY_CA_BUNDLE`, ומריצים `oc apply -k deploy/openshift/` ואז `oc rollout restart deploy/onboarding`.

**4. רשת.** ה-pod צריך לצאת ב-https למערכת המעבדה. אם יש EgressFirewall או NetworkPolicy של egress בפרויקט, פותחים אליה.

**5. target במערכת.** בניהול › מערכות מעבדה מוסיפים target:

| שדה | מה ממלאים |
|---|---|
| שם | למשל `lab-mds-a` |
| סוג | `mds`, `ontap`, `pflex`, `pmax`, `vcenter` או `ocp` |
| כתובת | `https://host[:port]`. ל-OpenShift: `https://api.<cluster>:6443` |
| זהות | MDS: switchname. ONTAP: שם הקלאסטר. PowerFlex: System ID. PowerMax: ה-Symmetrix ID, 12 ספרות. vCenter: instanceUuid. OpenShift: clusterID מ-ClusterVersion |
| secret_ref | שם ה-Secret, למשל `gd-lab-mds-a` |
| options | JSON. ראו הטבלה למטה |
| allow list | שורה לכל אובייקט מותר |

| סוג | options |
|---|---|
| כולם | `tls_verify` (ברירת מחדל `true`). עדיף להוסיף `ca.crt` ל-Secret מאשר `false` |
| `pflex` | `auth`: `"pfmp"` ל-4.x (ברירת מחדל) או `"gateway"` ל-3.x |
| `vcenter` | `api_version` (ברירת מחדל `"8.0.0.0"`) |
| `pmax` | `sid`: ה-Symmetrix ID של המערך, 12 ספרות (חובה). `api_version` (ברירת מחדל `"100"`, לפי גרסת ה-Unisphere) |
| `mds`, `ontap`, `ocp` | אין |

דוגמה ל-PowerFlex 3.x: `{"auth": "gateway"}`

דוגמאות ל-allow list של שאר המערכות:

```
# ONTAP
vserver=svm_lab
lif=lab_fc_lif*
volume=lab_vol*
subsystem=lab_ss*
host_nqn=nqn.2014-08.org.nvmexpress:uuid:*

# PowerMax
storage_group=gd_lab_sg*

# vCenter
vm=gd-lab-vm*
disk=Hard disk *
snapshot=gd-*

# OpenShift
namespace=gd-lab
pvc=gd-*
```

**6. בדיקת חיבור.** לוחצים "בדיקת חיבור" ליד ה-target. זו קריאה בלבד. בודקים שהזהות שהמערכת מחזירה תואמת למה שהוגדר.

**7. dry run.** בתוך GameDay מריצים dry run לכל תרחיש שתרצו להשתמש בו, וקוראים את התוכנית.

## מה לבדוק לפני שמפעילים הרצה אמיתית

הקוד נבדק מול סימולציה של המערכות, לא מול מערכות אמיתיות. לכן עוברים על הרשימה הזו לפני ההפעלה:

- [ ] בדיקת חיבור עוברת לכל target, והזהות תואמת.
- [ ] רשימת החסימה (`GAMEDAY_DENY` ומסך הניהול) מכילה את המילים שמזהות ייצור אצלכם: שמות, דומיינים, SID-ים. מסך הניהול מראה גם את הערכים שמגיעים מה-ConfigMap.
- [ ] כל allow list מצומצמת לאובייקטים של המעבדה בלבד.
- [ ] המשתמשים ב-Secrets קיימים רק במעבדה, עם הרשאה מצומצמת.
- [ ] **PowerFlex:** PFMP או gateway (`auth`), ושמות השדות של `setMappedSdcLimits`.
- [ ] **vCenter:** גרסת ה-API (`api_version`). התרחישים משתמשים ב-ContainerView, ב-`ReconfigVM_Task` (עריכת `storageIOAllocation.limit` של דיסק), ב-`CreateSnapshot_Task` וב-`RemoveSnapshot_Task`. בודקים פעם אחת על VM של המעבדה שהמגבלה מופיעה ב-Edit Settings של ה-VM.
- [ ] **ONTAP 04:** ה-restore מנתק את ה-volume עם `qos.policy.name` בשם `none`. לוודא שזה עובד בגרסה שלכם.
- [ ] **MDS 02:** הפלט של `show flogi database interface` ו-`show fcns database fcid ... detail` בגרסת NX-OS שלכם, כי התרחיש קורא אותו לפני השבירה.
- [ ] **ONTAP 05:** חיפוש `hosts.nqn` ב-subsystems, ושדה `priority` של host.
- [ ] **MDS 01:** ממלאים את ה-member בדיוק כמו שהוא מופיע ב-`show zone` (pwwn או device-alias). אחרת התרחיש לא ימצא אותו ויעצור בלי לשנות.
- [ ] **OpenShift 07-08:** ה-namespace של המעבדה מסומן ב-`gameday=true`, ול-08 יש StorageClass עם `Immediate`. ב-08 ה-dry run מזכיר שהמערכת לא יכולה לקרוא אילו access modes ה-CSI driver תומך בהם, אז מוודאים פעם אחת שה-PVC באמת נתקע ב-Pending עם שגיאה.
- [ ] **vCenter 09-10:** VM של המעבדה בלי snapshots ובלי מגבלת IOPS על הדיסק, ו-datastore עם יותר מ-15% פנוי.
- [ ] הרצה ראשונה של break ואז restore לכל תרחיש, כשחופף מסתכל על המערכת ועל הלוג.

אחרי שהכל עבר, מפעילים. משנים ב-`deploy/openshift/configmap.yaml` את `GAMEDAY_APPLY_ENABLED` ל-`"true"`, ואז:

```bash
oc apply -k deploy/openshift/
oc rollout restart deploy/onboarding
oc exec deploy/onboarding -- printenv GAMEDAY_APPLY_ENABLED
```

משנים בקובץ ולא ב-`oc edit`, כי `oc apply` הבא יחזיר את מה שכתוב בקובץ. לכיבוי מחזירים ל-`"false"` באותה דרך.

אם break נכשל באמצע, הלוג מראה מה כבר שונה. מחזירים ביד ולוחצים "שוחזר ידנית" ליד התקלה הפתוחה במסוף.

## עדכון התוכן

כשאתר החפיפה מתעדכן, שומרים אותו כקובץ HTML ומעלים בניהול › תוכן. המערכת מראה קודם מה ישתנה: פרקים ומשימות שנוספו או הוסרו, ומשימות שהוסרו למרות שנחפפים כבר עבדו עליהן. רק אחרי אישור היא מחליפה את התוכן. ההתקדמות וההגשות נשמרות לפי מזהה המשימה. אפשר גם להוריד את התוכן כ-JSON ולטעון אותו בחזרה.

מהטרמינל (בלי תצוגה מקדימה של השינויים):

```bash
oc exec -i deploy/onboarding -- sh -c 'cat > /tmp/index.html' < index.html
oc exec deploy/onboarding -- python3 -m onboarding import /tmp/index.html
```

אפשר לטעון גם קובץ `.json`. כדי להמיר HTML ל-JSON בלי לגעת בבסיס הנתונים, מתיקיית החבילה במחשב עם Python 3.9 ומעלה: `PYTHONPATH=app python3 -m onboarding convert index.html -o content.json`.

### חיבור Claude Code

Claude Code שברשת שלכם מתחבר ישר למערכת (MCP), בלי להעביר קבצים. הוא קורא את הקורס, מכין שינויים ופרקים חדשים, ובודק תשובות של נחפפים. צריך Claude Code שכבר עובד ברשת, וגישה ממנו לכתובת המערכת.

1. בניהול › תוכן, תחת "חיבור Claude Code", לוחצים "יצירת מפתח" ומעתיקים את הפקודה. המפתח מוצג פעם אחת.
2. מריצים אותה במחשב שבו Claude Code מותקן, ובודקים עם `claude mcp list` שכתוב Connected.
3. מבקשים ממנו, למשל: "הוסף לפרק של MDS את מה שכתוב בקובץ הזה", או "בדוק את התשובות שמחכות".

**שינויים בתוכן** נשמרים כטיוטה. הנחפפים לא רואים אותם עד שהחופף פותח את ניהול › תוכן, קורא מה השתנה ומאשר. תמונות חדשות מוסיפים רק דרך קובץ, כמו בסעיף הבא.

**תשובות של נחפפים:** התוצאה נשלחת לנחפף מיד, בשם "בדיקת AI". מה שנשאר אצל החופף מפורט ב"בדיקת תשובות עם AI" למטה. עם Claude Code לא צריך את שרת ה-chat completions שמתואר שם. כדי שהבדיקה תרוץ לבד, מתזמנים במחשב הזה (cron או Task Scheduler):

```bash
claude -p "בדוק את התשובות שמחכות" --allowedTools "mcp__onboarding__answers_to_check,mcp__onboarding__return_answer"
```

אם Claude Code לא סומך על התעודה הפנימית, מגדירים לפני ההפעלה `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`. מי שמחזיק במפתח יכול לקרוא את כל הקורס, כולל בחנים ותשובות לחופף, ולהחזיר תשובות לנחפפים. לכן לא נותנים אותו לנחפפים. "ניתוק" באותו מסך מבטל אותו מיד.

### עדכון עם ה-AI שברשת שלכם

הקובץ `AGENTS.md` שבחבילה הוא המדריך ל-AI. הוא מתאים לכל כלי, ולא צריך אינטרנט. ה-AI עורך קבצים קטנים, אחד לכל פרק ולכל משימה, ואתם מאשרים:

1. בניהול › תוכן מורידים את התוכן כ-JSON, ושמים את `content.json` בתיקיית החבילה.
2. פותחים את התיקייה בכלי ה-AI ומבקשים, למשל: "קרא את AGENTS.md. הוסף לפרק של MDS את מה שכתוב בקובץ הזה".
3. ה-AI מחזיר `new-content.json`. מעלים אותו בניהול › תוכן, פותחים כל פריט ברשימה "מה השתנה בטקסט", ורק אז מחליפים.

כדי לחזור אחורה מעלים את `content.json` מסעיף 1. צריך Python 3.9 ומעלה במחשב שה-AI עובד בו. בדרך הזאת ה-AI לא מקבל גישה למערכת החיה.

### בדיקת תשובות עם AI

שרת AI שברשת שלכם יכול לבדוק את התשובות הכתובות של הנחפפים ולהחזיר להם תוצאה לבד: אושר, או מה לתקן. הנחפף רואה שהבדיקה היא של "בדיקת AI". צריך שרת עם ממשק מסוג chat completions (`/v1/chat/completions`), שקיים ברוב שרתי המודלים שמתקינים בארגון. בלי ההגדרות האלה הכול עובד כמו קודם, והחופף בודק.

1. ב-`deploy/openshift/configmap.yaml` ממלאים `ONB_AI_URL` (כולל `/v1`) ו-`ONB_AI_MODEL`. רק כתובת פנימית: התשובות וההערות לחופף נשלחות לשם. אם התעודה פנימית, מחברים CA וממלאים `ONB_AI_CA`.
2. אם השרת דורש מפתח: `oc create secret generic onboarding-ai --from-file=key=./ai-key.txt`
3. מפעילים ובודקים. הבדיקה שולחת תשובה שגויה לדוגמה, ולא שומרת כלום:
   ```bash
   oc apply -k deploy/openshift/ && oc rollout restart deploy/onboarding && oc rollout status deploy/onboarding
   oc exec deploy/onboarding -- python3 -m onboarding ai-test
   ```

**מה נשאר אצל החופף:** בחנים, תרגילי GameDay במעבדה, תשובות עם קובץ מצורף, משימות בלי תשובה כתובה לחופף, וכל תשובה שה-AI לא בטוח בה. הסיבה שלו מופיעה ב"הערה לעצמך". בדף "לבדיקה" יש רשימה סגורה של מה שה-AI בדק. פותחים תשובה ומשנים את ההחלטה כמו בכל הגשה. אם השרת לא זמין, התשובות מחכות לחופף והמערכת מנסה שוב כל דקה.

### בחנים

אחרי כל נושא מרכזי (MDS, PowerMax, PowerFlex, NetApp, OpenShift) יכול לבוא בוחן שהחופף בודק. בוחן הוא משימה רגילה עם סימון:

- **JSON** (`onboarding-content/1`, וגם `seed/content.json`): `"kind": "exam"` במשימה.
- **HTML של אתר החפיפה:** ה-div של המשימה (`div.ex`) מקבל `data-kind="exam"`, או class נוסף `exam`: `<div class="ex exam">`.

**הכלל:** לכל נחפף, כל פרק בתוכנית השבועית שבא אחרי הפרק של בוחן (לפי סדר הפרקים) נעול, עד שהמנהל מאשר את ההגשה של הנחפף לבוחן הזה (אישור רגיל בבדיקה). הבוחן שפותח פרק הוא הבוחן הקרוב לפניו שעוד לא אושר, כך שבחנים נפתחים אחד אחרי השני. הגשה שמחכה לבדיקה או שהוחזרה לתיקון לא פותחת כלום, ואישור של גרסה ישנה כשיש גרסה חדשה יותר לא נחשב. פרקי הספרייה (בלי שבוע) לא ננעלים אף פעם, ותרגיל GameDay פעיל פותח את המשימה שלו גם בפרק נעול.

הנחפף רואה פרק נעול בתוכנית עם מנעול ושורה שאומרת איזה בוחן פותח אותו, והחיפוש לא מחזיר ממנו כלום. ה-API מחזיר 403 עם הודעה בעברית על פרק או משימה נעולים. המנהל רואה הכל, ובכרטיס של כל נחפף רואה אילו בחנים עבר, אילו מחכים לבדיקה וכמה פרקים עוד נעולים. בתור הבדיקה בוחן מסומן "בוחן".

### שיעורים אינטראקטיביים

בחלק מהפרקים יש שיעור אינטראקטיבי עם מודל תלת-ממדי (היום: NetApp 1 ו-PowerFlex 1). כל שיעור הוא קובץ HTML אחד ב-`app/onboarding/static/lessons/`, בלי שום טעינה מהרשת. בתוך הפרק הוא מוצג במסגרת, עם כפתור "מסך מלא".

- **בתוכן:** `<figure class="lesson">` ובתוכו `<iframe src="lessons/NAME.html" title="...">`. רק iframe שמצביע לקובץ בתיקייה הזו נשאר בייבוא. כל iframe אחר נמחק, וגם כל מאפיין שהגיע איתו.
- **אבטחה:** השיעור רץ ב-sandbox בלי גישה לעוגיות או ל-API של המערכת, ורק המערכת עצמה יכולה להציג אותו במסגרת. כל שאר הדפים עדיין לא נפתחים בתוך מסגרת.
- **שיעור חדש:** מעתיקים את הקובץ לתיקייה ובונים מחדש את ה-image. העלאה של אתר החפיפה לבד לא מוסיפה את קובץ השיעור.

## גיבוי ושחזור

בסיס הנתונים והקבצים שהועלו נמצאים ב-`/data`. גיבוי מלא הוא שני קבצים. הגיבוי עובד בזמן שהמערכת רצה. אין גיבוי אוטומטי: מריצים את הפקודות לפי לוח זמנים שלכם.

מריצים את הפקודות מתיקייה של גיבויים, לא מתיקיית החבילה: הגיבוי כולל משתמשים והגשות, ו-`oc start-build --from-dir .` מעלה את כל מה שיש בתיקייה.

```bash
D=$(date +%F)
# בסיס הנתונים: עותק עקבי, ואז העתקה למחשב שלכם
oc exec deploy/onboarding -- python3 -m onboarding backup /tmp/onboarding.db
oc exec deploy/onboarding -- cat /tmp/onboarding.db > onboarding-$D.db
oc exec deploy/onboarding -- rm -f /tmp/onboarding.db
# הקבצים שהועלו
oc exec deploy/onboarding -- tar -C /data -czf - files > files-$D.tgz
# בדיקה שהגיבוי תקין
python3 -c "import sqlite3,sys; print(sqlite3.connect(sys.argv[1]).execute('pragma integrity_check').fetchone()[0])" onboarding-$D.db
```

הבדיקה צריכה להדפיס `ok`. אפשר גם להוסיף snapshot של ה-PVC אם ה-CSI שלכם תומך בזה.

### שחזור מגיבוי

השחזור מחליף את כל הנתונים במה שיש בגיבוי. עוצרים את המערכת, מעתיקים בעזרת pod זמני שמחובר לאותו PVC, ומפעילים שוב.

```bash
# 1. עוצרים את המערכת ומחכים שה-pod ייעלם (אחרת ה-PVC עדיין תפוס)
oc scale deploy/onboarding --replicas=0
oc wait --for=delete pod -l app=onboarding --timeout=120s

# 2. בטרמינל שני: pod זמני עם אותו PVC. משאירים אותו פתוח עד הסוף
oc debug deploy/onboarding -- sleep 3600

# 3. בטרמינל הראשון: השם של ה-pod הזמני
P=$(oc get pods -o name | grep onboarding-debug)

# 4. מחליפים את בסיס הנתונים. חייבים למחוק את קבצי ה-wal וה-shm הישנים
oc exec $P -- rm -f /data/onboarding.db /data/onboarding.db-wal /data/onboarding.db-shm
oc exec -i $P -- sh -c 'cat > /data/onboarding.db' < onboarding-<תאריך>.db

# 5. מחליפים את הקבצים
oc exec $P -- rm -rf /data/files
oc exec -i $P -- tar -C /data -xzf - < files-<תאריך>.tgz

# 6. סוגרים את ה-pod הזמני (Ctrl+C בטרמינל השני), מחכים שייעלם, ומפעילים
oc wait --for=delete $P --timeout=120s
oc scale deploy/onboarding --replicas=1
oc rollout status deploy/onboarding
```

## איפוס סיסמה

- **נחפף:** המנהל לוחץ "סיסמה חדשה" בניהול › חשבונות או בכרטיס של הנחפף, וכותב סיסמה (יש הצעה של 4 ספרות). הנחפף מנותק מכל המכשירים ונכנס עם הסיסמה החדשה.
- **המנהל עצמו:**
  ```bash
  oc exec deploy/onboarding -- python3 -m onboarding reset-password admin
  ```
  הפקודה מדפיסה סיסמה חדשה, מנתקת את ה-sessions של המשתמש, ומפעילה אותו מחדש אם הוא הושבת. אפשר גם לקבוע אותה בעצמכם: `reset-password admin <סיסמה>`.

אחרי 8 ניסיונות כניסה שגויים בתוך 10 דקות, המערכת חוסמת את המשתמש ואת הכתובת ל-10 דקות. איפוס סיסמה לא מבטל את החסימה. מחכים 10 דקות, או מריצים `oc rollout restart deploy/onboarding`.

## שדרוג

1. גיבוי (ראו למעלה).
   לפני שדרוג מגרסה 1.0.1 ומטה: משחזרים כל תרגיל GameDay ששבר משהו ועוד לא שוחזר. בגרסה 1.0.2 הוסרו תרחישי PowerMax הישנים ו-PSP, ואחרי השדרוג אי אפשר לשחזר אותם מהמערכת. בגרסה הזו נוסף תרחיש PowerMax חדש (11). target מסוג `pmax` שהוגדר לפני 1.0.2 צריך את `sid` ב-options ו-allow list עם `storage_group`. המשימות של GameDay עוברות לתרחישים החדשים לבד כשה-pod עולה.
2. פותחים את החבילה החדשה בתיקייה חדשה, ומעבירים אליה את מה שמילאתם בגרסה הקודמת (`storageClassName`, `host`, `ONB_TITLE`, `GAMEDAY_DENY`, `GAMEDAY_APPLY_ENABLED`, בלוקים של `gameday`, `lab-ca`). ה-`diff` מראה מה שונה:
   ```bash
   cd onboarding-system-<גרסה חדשה>
   sed -i "s/REPLACE-NAMESPACE/$(oc project -q)/" deploy/openshift/deployment.yaml
   diff -r ../onboarding-system-<גרסה ישנה>/deploy/openshift deploy/openshift
   ```
   אחרי ההעברה ה-`diff` צריך להראות רק שינויים שהגיעו עם הגרסה החדשה. לא משנים `storageClassName` של PVC קיים: OpenShift לא מאפשר את זה.
3. בונים ומפעילים:
   ```bash
   oc start-build onboarding --from-dir . --follow
   oc apply -k deploy/openshift/
   oc rollout restart deploy/onboarding
   oc rollout status deploy/onboarding
   ```
   אם בונים במחשב אחר: במקום `oc start-build` מריצים `podman build` ו-`podman push` עם תג של הגרסה החדשה, ומעדכנים אותו ב-`image:` שב-`deployment.yaml` לפני `oc apply -k`.

לא מריצים `oc delete -k deploy/openshift/`: הפקודה מוחקת גם את ה-PVC, כלומר את כל הנתונים.

הנתונים ב-PVC נשמרים. התוכן לא מתעדכן לבד בשדרוג. אם הגרסה החדשה מביאה תוכן חדש, טוענים אותו כמו בעדכון תוכן, או ישר מה-image:

```bash
oc exec deploy/onboarding -- python3 -m onboarding import /opt/onboarding/app/onboarding/seed/content.json
```

## פתרון בעיות

| מה רואים | מה בודקים |
|---|---|
| ה-pod נופל עם `unable to open database file` או `Permission denied` על `/data` | ה-UID האקראי לא יכול לכתוב ל-PVC. בודקים `oc debug deploy/onboarding -- sh -c 'id; ls -ldn /data'`. ב-block storage זה עובד, כי ה-volume מקבל את ה-fsGroup של הפרויקט. ב-NFS (למשל ONTAP NAS ב-Trident) ה-fsGroup לא מוחל: פותחים הרשאות על ה-volume (`unixPermissions` ב-Trident) או עוברים ל-block. לא מוסיפים `runAsUser` קבוע ולא `anyuid` |
| `ImagePullBackOff` | שכחתם להחליף את `REPLACE-NAMESPACE`, או שה-build עוד לא הסתיים. בודקים `oc get is onboarding` ו-`oc describe pod -l app=onboarding` |
| ה-build נכשל | `oc logs -f bc/onboarding`. `Dockerfile not found`: חסר ה-`oc patch` של `dockerfilePath`. שגיאה במשיכת ה-image של Python: הנתיב לא נכון, או שחסר pull secret לרג'יסטרי שלכם (`oc set build-secret --pull bc/onboarding <secret>`). שגיאה בדחיפה: הרג'יסטרי הפנימי לא פעיל |
| העלאת קובץ נתקעת ונגמרת ב-504 | ה-timeout של ה-Route. בודקים `oc get route onboarding -o yaml \| grep timeout`, צריך 120s. קובץ גדול מ-10MB נדחה עם הודעה ברורה, לא ב-504 |
| שכחתם את סיסמת המנהל, או שהיא נחסמה | `oc exec deploy/onboarding -- python3 -m onboarding reset-password admin`. אם עדיין חסום, מחכים 10 דקות |
| GameDay: "השרת מוגדר ל-dry run בלבד" | `GAMEDAY_APPLY_ENABLED` לא `true`. בודקים `oc exec deploy/onboarding -- printenv GAMEDAY_APPLY_ENABLED`. אחרי שינוי ב-ConfigMap צריך `oc rollout restart` |
| GameDay: "לא נמצאו פרטי התחברות" | ה-Secret לא מחובר. בודקים `oc exec deploy/onboarding -- ls /var/run/secrets/gameday/<secret_ref>`, ושהשם זהה ב-Secret, ב-`deployment.yaml` וב-target |
| GameDay: "אין חיבור ל-..." | DNS, חומת אש או egress מה-pod למערכת. שגיאת תעודה: מוסיפים `ca.crt` ל-Secret |
| GameDay: ההרצה נעצרת על זהות | המערכת מחזירה זהות אחרת ממה שהוגדר ב-target. בודקים בבדיקת החיבור מה היא מחזירה. אם זו באמת מערכת המעבדה, מתקנים את הזהות ב-target |
| GameDay: הרצה נדחית מסיבה אחרת | ה-dry run ישן מ-15 דקות, נעשה על ידי מישהו אחר או כבר שימש, ההקלדה לא תואמת, חסרה שורה ב-allow list, או שערך תואם לרשימת החסימה. ההודעה אומרת מה מהם |
| ה-pod החדש תקוע ב-`ContainerCreating` עם `Multi-Attach error` | ה-PVC הוא ReadWriteOnce, וה-pod הקודם עוד לא שחרר אותו. ה-Deployment הוא `Recreate`, אז זה עובר לבד תוך דקה או שתיים. אם לא: `oc get pods` ומוחקים pod ישן שנשאר (למשל pod של `oc debug`) |

## פיתוח ובדיקות

```bash
cd app && ONB_DATA_DIR=/tmp/onb ONB_PORT=8080 ONB_SECURE_COOKIES=false ONB_ADMIN_PASSWORD='<סיסמה>' python3 -m onboarding
python3 -m unittest discover -s tests        # מהתיקייה הראשית
tools/make_bundle.sh 1.0                     # חבילת התקנה: dist/onboarding-system-1.0.tar.gz
```

הבדיקות מריצות את כל ה-API ואת כל עשרת התרחישים מול סימולציה של המערכות (`tests/fakelab.py`), כולל החסימות.

`tests/ui/ui_smoke.js` עובר על כל המסכים, של המנהל ושל נחפף. צריך Node עם `jsdom`, ושרת ריק שרץ מקומית. הסקריפט `e2e_seed.py` ממלא אותו בנתוני דוגמה (שלושה נחפפים, הגשות, בוחן אחד שעבר ואחד שמחכה, תרגיל) וכותב את פרטי הכניסה ל-JSON. אם בתוכן עוד אין בוחן, הוא הופך משימה אחת בשבוע הראשון לבוחן, רק בשרת הבדיקה:

```bash
python3 tests/e2e_seed.py http://127.0.0.1:8080 '<סיסמה>' > /tmp/e2e.json
node tests/ui/ui_smoke.js http://127.0.0.1:8080 /tmp/e2e.json
```

## מבנה הקוד

```
app/onboarding/
  __main__.py     הפעלה ופקודות (import, convert, backup, reset-password)
  config.py       ההגדרות ממשתני הסביבה
  web.py          שרת HTTP, ניתוב, כותרות אבטחה, /healthz ו-/readyz
  api.py          כל ה-API
  db.py           SQLite וסכמה
  security.py     סיסמאות (PBKDF2), sessions, הגבלת ניסיונות כניסה
  importer.py     המרת אתר החפיפה (HTML) לפרקים, משימות ושבועות
  ai_check.py     בדיקת תשובות מול שרת AI פנימי
  mcp.py          החיבור של Claude Code (‎/mcp)
  drafts.py       שינויים בתוכן שמחכים לאישור
  sanitize.py     ניקוי HTML של התוכן
  course_files.py התוכן כקבצים קטנים לעריכה (tools/course.py)
  gameday/        תרחישים, דרייברים למערכות, ומנגנון ההרצה והחסימות
  static/         הממשק (JS ו-CSS, בלי ספריות חיצוניות)
  seed/           התוכן שנטען בהפעלה הראשונה
deploy/openshift/ קבצי הפריסה
tools/            make_bundle.sh: חבילת התקנה לרשת הסגורה, course.py: עריכת התוכן
AGENTS.md         המדריך ל-AI שעובד על המערכת
```

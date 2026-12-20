# כל המשימות בחפיפה

161 משימות ב-12 חלקים. 

## חלק 2: יסודות אחסון (5 משימות)

### ביצועים: IOPS, latency ותורים

1. חשבון בסיס
2. הגרף אומר שהכל בסדר

### קיבולת: thin, דחיסה, UNMAP

3. ארבעת המספרים
4. המקום שלא חזר

### Multipathing ו-ALUA

5. ספירת נתיבים

## חלק 3: Fibre Channel (2 משימות)

### FC 1: מה זה, כבלים ואור

6. לקרוא ערכי אור

### FC 2: שמות, כתובות ו-frames

7. פענוח FCID

## חלק 4: Linux, וירטואליזציה ו-K8s (3 משימות)

### וירטואליזציה מאפס

8. סיור ב-vCenter

### Kubernetes ו-OpenShift מאפס

9. StatefulSet ו-DaemonSet בקלאסטר אמיתי
10. ניסוי: פוד שלא מת

## חלק 5: Cisco MDS ו-Fabric (18 משימות)

### MDS 1: מה זה סוויץ' SAN

11. הצעה לבטל את NPV

### MDS 3: העבודה בפועל

12. צילום מצב ומפה של ה-fabrics
13. Audit של zoning

### MDS 4: Congestion ו-DIRL

14. פורט אחד עד הסוף: מ-TxWait להחלטה

### UCS ו-Fabric Interconnect

15. מ-service profile ל-MDS
16. למצוא logins של NPIV ולפרק אותם

### MDS 5: עבודה מעשית וניטור

17. device-alias ב-enhanced: שם, commit, וכרטיס שהתחלף
18. fcalias, והמרה בטוחה ל-device-alias
19. zone של initiator אחד וכמה targets, עד ה-active
20. מקצה לקצה: מ-host ב-UCS עד zones פעילים בשני ה-fabrics
21. הסרה נקייה וחזרה למצב ההתחלתי
22. NPV מהצד של ה-core: לבנות מחדש את ה-port-channel מול ה-FI
23. לראות התראת port-monitor נולדת
24. אותו פורט בשלושה כלים
25. מחקר מונחים: MDS

### מבחן MDS

26. מבחן מעשי: host חדש מאפס, עם תקלה
27. מבחן בעל פה
28. חלק 3 (לפי החלטת הבוחן): חקירה בייצור, בקריאה בלבד

## חלק 6: VMware (10 משימות)

### VMware 1: ה-storage stack

29. נתיבים בכל הקלאסטר: PowerCLI מול vCenter

### VMware 3: עבודה מעשית וניטור

30. Rescan ו-datastore חדש לפי NAA
31. הגדלת datastore על אותו device
32. RDM ב-lab: physical ו-virtual
33. עומס ו-alarm: לראות את אותו datastore בשלוש רמות
34. הוצאת datastore משירות, עם בדיקות לפני
35. מקצה לקצה: host חדש מ-vCenter, דרך UCS ו-MDS, עד datastore
36. ה-datastore עם ה-latency הגרוע ביותר השבוע: vROps מול vCenter
37. פירוק ה-latency של דיסק של VM אחת
38. מחקר מונחים: vCenter ו-vROps

## חלק 7: PowerMax (19 משימות)

### PowerMax 1: הארכיטקטורה הלוגית

39. פענוח NAA
40. directors, emulations ופורטים במערך שלנו
41. SRP ו-DRR: למה SG אחד מצטמצם ואחר לא

### PowerMax 2: עבודה יומיומית ותקלות

42. מ-WWPN ל-devices

### PowerMax 3: SnapVX, SRDF והגירה

43. snapshot ושחזור ב-lab
44. device יתום

### PowerMax 4: ביצועים לעומק

45. baseline
46. איזון פורטי front end

### PowerMax 5: מול VMware

47. מקום ב-datastore מול מקום ב-device

### PowerMax 6: עבודה מעשית וניטור

48. קלאסטר חדש מאפס ב-Unisphere
49. device נוסף והגדלת device על masking view חי (symcli)
50. host I/O limit: IOPS מול MB/s
51. מקצה לקצה: host חדש, מ-vCenter ועד ה-device
52. פירוק נקי, בסדר הנכון
53. ה-SG הכי איטי של אתמול: תקלה או רעש
54. מחקר מונחים: PowerMax

### מבחן PowerMax

55. חלק 1: מעשי ב-lab
56. חלק 2: בעל פה
57. חלק 3 (לפי החלטת הבוחן): חקירה בייצור, קריאה בלבד

## חלק 8: NetApp ONTAP (23 משימות)

### NetApp 0: משפחה, דגמים וחומרה

58. מפת ה-clusters

### NetApp 1: הארכיטקטורה הלוגית ו-SAN

59. שכבות המקום של datastore אחד
60. Selective LUN Map על SVM אמיתי

### NetApp 2: עבודה יומיומית ותקלות

61. הקצאה ו-vol move ב-lab

### NetApp 3: snapshots, efficiency ו-SnapMirror

62. שחזור בטוח ב-lab
63. relationship אחד של SnapMirror לעומק

### NetApp 4: ביצועים לעומק

64. פירוק latency

### NetApp 5: מול VMware

65. מוכנות ל-takeover: לכל host נתיבים לשני ה-nodes

### NetApp 6: NVMe ב-ONTAP

66. NVMe/FC ב-lab

### NetApp 7: עבודה מעשית וניטור

67. מפת ה-lab: פורטי FC, fabrics ורישוי
68. SVM ל-FC עם ארבעה LIFs
69. volume ו-LUN ל-datastore: ב-CLI וב-System Manager
70. מקצה לקצה: מ-WWPN ב-vCenter עד datastore, ובחזרה מ-naa ל-LUN
71. הסרה נקייה, בסדר הנכון
72. AIQUM: מי יתמלא ראשון
73. AIQUM: event ביצועים אחד לעומק
74. ציד QoS: מי באמת נחנק מתקרה
75. LIFs, ALUA והתנועה בפועל
76. מחקר מונחים: NetApp
77. אותו volume, שלושה כלים, שלושה מספרים

### מבחן NetApp

78. מבחן מעשי: מ-SVM ריק עד datastore, תקלה, והסרה
79. מבחן בעל פה
80. חלק 3 (לפי החלטת הבוחן): חקירה על הייצור

## חלק 9: PowerFlex (26 משימות)

### PowerFlex 1: ארכיטקטורה, Gen1 ו-Gen2

81. מפת המערכות
82. Gen1 מול Gen2

### PowerFlex 2: מה קורה בפנים

83. MDM cluster: מה שורד מה

### PowerFlex 4: PFMP וגרסאות

84. PFMP בייצור: מה נופל אם MVM נופל

### PowerFlex 5: תפעול, scli ו-SDC

85. מ-volume ל-SDS
86. האם ה-pool שורד כשל היום?

### PowerFlex 7: התקנה, עבודה מעשית וניטור

87. מחקר מונחים: PowerFlex
88. שלב 0 ו-1: תכנון וחבילה offline
89. שלב 2: installer VM ושלושה MVMs
90. שלב 3: PFMP_Config.json והתקנת PFMP
91. שלב 4: הגדרה ראשונית של PowerFlex Manager
92. MTU בכל המערכת
93. שלב 5 ו-6: פריסת מערכת ה-block ואימות
94. ImagePullBackOff
95. SDC על שרת Linux ב-lab
96. Protection domain ו-storage pool
97. Volume, מיפוי ל-SDC ו-I/O אמיתי
98. snapshot ו-vTree
99. Snapshot לפני שינוי, ובדיקה שהוא באמת שלם
100. Maintenance mode ב-lab
101. משימה משולבת: datastore ב-vCenter מ-PowerFlex
102. חקירה: ה-volume העמוס של אתמול, עד ה-host
103. חקירה: אירוע במערכת מול הגרפים

### מבחן PowerFlex

104. מבחן מעשי ב-lab: לבנות, לתקן ולהסביר
105. מבחן בעל פה: 12 שאלות
106. חלק 3 (לפי החלטת הבוחן): חקירה בייצור, להראות ולהסביר

## חלק 10: OpenShift (23 משימות)

### OpenShift 2: אחסון ב-K8s

107. מחזור חיים בעיניים

### OpenShift 3: אחסון מתקדם

108. מקום שנעלם: חקירה בקלאסטר אמיתי

### OpenShift 4: CSI PowerFlex

109. ההתקנה שלנו, ולמה היא כך
110. שדרוג ב-lab
111. בתוך הנוד
112. node pod מתאתחל: מה ממשיך לעבוד

### OpenShift 5: Trident

113. מחקר מונחים: Trident
114. PVC של NetApp עד ה-namespace ועד הנתיבים
115. מה ה-MCO כתב לנודים שלנו

### OpenShift 6: תקלות

116. בדיקת בריאות ל-VolumeAttachments

### OpenShift 7: CSI מעשי וניטור

117. מי מחליט מתי ה-operators של האחסון משתדרגים
118. התקנת ה-CSM operator בלי אינטרנט
119. Secret ו-ContainerStorageModule: ה-driver עולה
120. StorageClass, PVC ופוד: VolumeAttachment מקרוב
121. Snapshot ו-restore עם VolumeSnapshotClass
122. הגדלה כשהפוד רץ
123. שלוש תקלות בהתקנה שבנית
124. הסיפור של PVC אחד, מהלוגים
125. ניטור CSI: Prometheus, ואם יש, CSM Observability
126. מקצה לקצה ב-PowerFlex: volume אחד בשני נודים, ב-Block וב-RWX

### מבחן OpenShift

127. מבחן מעשי: CSI של PowerFlex מאפס, עם תקלה
128. מבחן בעל פה
129. חלק 3 (לפי החלטת הבוחן): פוד אמיתי עד המערך, בייצור

## חלק 12: הכלים של הצוות (3 משימות)

### קופה ראשית: הפורטל של הצוות

130. Herzi Tools
131. Add ESX Host ב-lab

### PaaS: Claude לכל הצוות

132. שאלה ראשונה, עם מקור

## חלק 13: תפעול (3 משימות)

### ניטור ולוגים

133. בדיקת בוקר אמיתית
134. כל כמה זמן נקודה, כמה אחורה ובאיזה שעון: הכלים שלנו

### תהליכים ו-MOP

135. MOP אמיתי

## חלק 14: חיבור ותרגול (26 משימות)

### מסע הבלוק

136. ציד אוצרות: VM אחד עד ה-device ב-PowerMax, נתיב אחרי נתיב

### הכל מתחבר

137. WWPN אחד, חמש מערכות

### תיקי חקירה

138. תיק 1: הלטנסי של 02:00
139. תיק 2: 24GB (אמיתי)
140. תיק 3: המחיקה ההמונית (אמיתי)
141. תיק 4: נוד שלא מקבל volume (אמיתי)
142. תיק 5: TxWait של 150% (אמיתי)
143. תיק 6: datastore מלא, LUN עם מקום
144. תיק 7: host שעולה 40 דקות
145. תיק 8: אחרי שדרוג OpenShift
146. תיק 9: תחזוקה ב-fabric A הפילה VMs

### GameDay: תקלות לתרגול

147. חצי מהנתיבים של host נעלמו
148. הנתיבים דרך HBA אחד נעלמו
149. פחות נתיבים ל-NetApp
150. VM איטי, והמערך לא עמוס
151. datastore על NVMe נעלם מ-host אחד
152. volume אחד איטי מ-host אחד
153. PVC תקוע ב-Pending
154. PVC משותף שלא נוצר
155. VM איטי, והמערך אומר שהוא רגוע
156. datastore שמתמלא לאט
157. datastore אחד איטי, והשכנים שלו בסדר
158. סט 1 ב-SANset: שמונה מקרים קלים
159. סט 2 ב-SANset: עשרה מקרים בתוך מערכת אחת
160. סט 3 ב-SANset: לאורך הנתיב
161. סט 4 ב-SANset: מקרים קשים, בלי רמזים
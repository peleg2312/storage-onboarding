# כל המשימות בחפיפה

230 משימות ב-12 חלקים. 

## חלק 2: יסודות אחסון (6 משימות)

### ביצועים: IOPS, latency ותורים

1. חשבון בסיס
2. הגרף אומר שהכל בסדר

### קיבולת: thin, דחיסה, UNMAP

3. ארבעת המספרים
4. המקום שלא חזר

### Multipathing ו-ALUA

5. לספור נתיבים
6. ספירת נתיבים

## חלק 3: Fibre Channel (2 משימות)

### FC 1: מה זה, כבלים ואור

7. לקרוא ערכי אור

### FC 2: שמות, כתובות ו-frames

8. פענוח FCID

## חלק 4: Linux, וירטואליזציה ו-K8s (3 משימות)

### וירטואליזציה מאפס

9. סיור ב-vCenter

### Kubernetes ו-OpenShift מאפס

10. StatefulSet ו-DaemonSet בקלאסטר אמיתי
11. ניסוי: פוד שלא מת

## חלק 5: Cisco MDS ו-Fabric (29 משימות)

### MDS 1: מה זה סוויץ' SAN

12. הצעה לבטל את NPV

### MDS 3: העבודה בפועל

13. צילום מצב ומפה של ה-fabrics
14. WWPN ו-FCID אמיתיים מה-fabric
15. אור ושגיאות על פורטים אמיתיים
16. Audit של zoning
17. port-channel של FI: VSANs, members ו-trunk

### MDS 4: Congestion ו-DIRL

18. מפת TxWait
19. credits על פורטים אמיתיים
20. למה DIRL מגביל את הכניסה כדי לתקן את היציאה?
21. מדיניות ה-port-monitor שלנו, שורה אחר שורה
22. פורט אחד עד הסוף: מ-TxWait להחלטה
23. מחקר מונחים: MDS

### UCS ו-Fabric Interconnect

24. מ-service profile ל-MDS
25. למצוא logins של NPIV ולפרק אותם

### MDS 5: עבודה מעשית וניטור

26. מחקר מונחים: login ו-credits ב-MDS
27. device-alias ב-enhanced: שם, commit, וכרטיס שהתחלף
28. fcalias, והמרה בטוחה ל-device-alias
29. zone של initiator אחד וכמה targets, עד ה-active
30. מקצה לקצה: מ-host ב-UCS עד zones פעילים בשני ה-fabrics
31. הסרה נקייה וחזרה למצב ההתחלתי
32. NPV מהצד של ה-core: לבנות מחדש את ה-port-channel מול ה-FI
33. לראות התראת port-monitor נולדת
34. אותו פורט בשלושה כלים
35. 30 יום של אירועים בשני ה-fabrics
36. שינויים אחרונים ב-fabric
37. מחקר מונחים: ניטור MDS

### מבחן MDS

38. מבחן מעשי: host חדש מאפס, עם תקלה
39. מבחן בעל פה
40. חלק 3 (לפי החלטת הבוחן): חקירה בייצור, בקריאה בלבד

## חלק 6: VMware (19 משימות)

### VMware 1: ה-storage stack

41. קריאה של device אחד ב-vCenter
42. מספר הנתיבים ב-vCenter מול ה-zoning
43. partial presentation בקלאסטר אמיתי
44. נתיבים בכל הקלאסטר: PowerCLI מול vCenter

### VMware 2: datastores ו-RDM

45. ה-LUNs שאף אחד לא משתמש בהם
46. RDM מקצה לקצה
47. מחקר מונחים: vCenter

### VMware 3: עבודה מעשית וניטור

48. Rescan ו-datastore חדש לפי NAA
49. הגדלת datastore על אותו device
50. RDM ב-lab: physical ו-virtual
51. עומס ו-alarm: לראות את אותו datastore בשלוש רמות
52. הוצאת datastore משירות, עם בדיקות לפני
53. מקצה לקצה: host חדש מ-vCenter, דרך UCS ו-MDS, עד datastore
54. alarms של אחסון שפתוחות עכשיו
55. מי יצר ומי מחק: Tasks ו-Events
56. ה-datastore עם ה-latency הגרוע ביותר השבוע: vROps מול vCenter
57. פירוק ה-latency של דיסק של VM אחת
58. מחקר מונחים: ניטור ב-vCenter וב-vROps
59. לעקוב אחרי login של host ושל מערך

## חלק 7: PowerMax (29 משימות)

### PowerMax 0: משפחה, דגמים וחומרה

60. מפת המערכים

### PowerMax 1: הארכיטקטורה הלוגית

61. פענוח NAA
62. directors, emulations ופורטים במערך שלנו
63. חקר מונחים: קיבולת, data reduction ו-QoS
64. SRP ו-DRR: למה SG אחד מצטמצם ואחר לא

### PowerMax 2: עבודה יומיומית ותקלות

65. מ-WWPN ל-devices
66. היסטוריה של storage group מתוך ה-audit log

### PowerMax 3: SnapVX, SRDF והגירה

67. מי ה-snapshots
68. snapshot ושחזור ב-lab
69. כמה מקום snapshot באמת תופס
70. device יתום

### PowerMax 4: ביצועים לעומק

71. baseline
72. איזון פורטי front end
73. שני מערכים מאותו דגם

### PowerMax 5: מול VMware

74. datastore של PowerMax עד הסוף
75. מקום ב-datastore מול מקום ב-device

### PowerMax 6: עבודה מעשית וניטור

76. קלאסטר חדש מאפס ב-Unisphere
77. device נוסף והגדלת device על masking view חי (symcli)
78. host I/O limit: IOPS מול MB/s
79. מקצה לקצה: host חדש, מ-vCenter ועד ה-device
80. פירוק נקי, בסדר הנכון
81. ארבעת המספרים על SG אמיתי ב-PowerMax
82. ה-SG הכי איטי של אתמול: תקלה או רעש
83. service level ו-compliance
84. חודש של התראות
85. חקר מונחים: מסכי הניטור של Unisphere

### מבחן PowerMax

86. חלק 1: מעשי ב-lab
87. חלק 2: בעל פה
88. חלק 3 (לפי החלטת הבוחן): חקירה בייצור, קריאה בלבד

## חלק 8: NetApp ONTAP (35 משימות)

### NetApp 0: משפחה, דגמים וחומרה

89. מפת ה-clusters

### NetApp 1: הארכיטקטורה הלוגית ו-SAN

90. שכבות המקום של datastore אחד
91. Selective LUN Map על SVM אמיתי

### NetApp 2: עבודה יומיומית ותקלות

92. Health check יומי
93. הקצאה ו-vol move ב-lab

### NetApp 3: snapshots, efficiency ו-SnapMirror

94. שחזור בטוח ב-lab
95. efficiency: שני volumes, שתי תוצאות
96. relationship אחד של SnapMirror לעומק
97. מחקר מונחים: מקום, efficiency ו-QoS

### NetApp 4: ביצועים לעומק

98. פירוק latency
99. איזון HA pair ומה יקרה ב-takeover
100. איפה לשים עומס חדש
101. קריאת sysstat של node

### NetApp 5: מול VMware

102. datastore של NetApp עד הסוף
103. מוכנות ל-takeover: לכל host נתיבים לשני ה-nodes

### NetApp 6: NVMe ב-ONTAP

104. NVMe/FC ב-lab
105. subsystem ונתיבים ב-NVMe/FC

### NetApp 7: עבודה מעשית וניטור

106. מפת ה-lab: פורטי FC, fabrics ורישוי
107. SVM ל-FC עם ארבעה LIFs
108. volume ו-LUN ל-datastore: ב-CLI וב-System Manager
109. מקצה לקצה: מ-WWPN ב-vCenter עד datastore, ובחזרה מ-naa ל-LUN
110. הסרה נקייה, בסדר הנכון
111. RAID אמיתי: aggregate ב-NetApp ONTAP
112. AIQUM: מי יתמלא ראשון
113. AIQUM: event ביצועים אחד לעומק
114. ציד QoS: מי באמת נחנק מתקרה
115. LIFs, ALUA והתנועה בפועל
116. System Manager: שעת השיא של השבוע, ומי עשה אותה
117. מחקר מונחים: הניטור של NetApp
118. OCI, אם יש אצלכם: data sources ונתיב של datastore
119. מחקר מונחים: מה קורה למספר בדרך מ-ONTAP ל-Grafana
120. אותו volume, שלושה כלים, שלושה מספרים

### מבחן NetApp

121. מבחן מעשי: מ-SVM ריק עד datastore, תקלה, והסרה
122. מבחן בעל פה
123. חלק 3 (לפי החלטת הבוחן): חקירה על הייצור

## חלק 9: PowerFlex (36 משימות)

### PowerFlex 1: ארכיטקטורה, Gen1 ו-Gen2

124. מפת המערכות
125. Gen1 מול Gen2

### PowerFlex 2: מה קורה בפנים

126. MDM cluster: מה שורד מה
127. FG: מה הדחיסה עושה בפועל

### PowerFlex 3: שירותי דאטה

128. מחקר מונחים: ארכיטקטורה ושירותי דאטה ב-PowerFlex

### PowerFlex 4: PFMP וגרסאות

129. PFMP בייצור: מה נופל אם MVM נופל

### PowerFlex 5: תפעול, scli ו-SDC

130. מ-volume ל-SDS
131. האם ה-pool שורד כשל היום?
132. סקר SDCs

### PowerFlex 6: רשת, ביצועים וחקירה

133. פער volume↔device על volume אמיתי

### PowerFlex 7: התקנה, עבודה מעשית וניטור

134. מחקר מונחים: התקנה של PowerFlex 4.6
135. שלב 0 ו-1: תכנון וחבילה offline
136. שלב 2: installer VM ושלושה MVMs
137. שלב 3: PFMP_Config.json והתקנת PFMP
138. שלב 4: הגדרה ראשונית של PowerFlex Manager
139. MTU בכל המערכת
140. שלב 5 ו-6: פריסת מערכת ה-block ואימות
141. Reboot מבוקר ב-lab
142. ImagePullBackOff
143. SDC על שרת Linux ב-lab
144. Protection domain ו-storage pool
145. Volume, מיפוי ל-SDC ו-I/O אמיתי
146. הגבלת IOPS ל-volume מול SDC, והסרה
147. snapshot ו-vTree
148. Overwrite from snapshot
149. Snapshot לפני שינוי, ובדיקה שהוא באמת שלם
150. Maintenance mode ב-lab
151. משימה משולבת: datastore ב-vCenter מ-PowerFlex
152. תכנון שינוי בלי ביצוע
153. Grafana: מאיפה מגיעים המספרים של PowerFlex אצלנו
154. חקירה: ה-volume העמוס של אתמול, עד ה-host
155. חקירה: אירוע במערכת מול הגרפים
156. התראות וקיבולת: PowerFlex Manager מול Grafana

### מבחן PowerFlex

157. מבחן מעשי ב-lab: לבנות, לתקן ולהסביר
158. מבחן בעל פה: 12 שאלות
159. חלק 3 (לפי החלטת הבוחן): חקירה בייצור, להראות ולהסביר

## חלק 10: OpenShift (28 משימות)

### OpenShift 2: אחסון ב-K8s

160. מחזור חיים בעיניים
161. שלושה פודים שלא עולים, ומי מדווח על כל אחד

### OpenShift 3: אחסון מתקדם

162. הגדלה בשני שלבים
163. מקום שנעלם: חקירה בקלאסטר אמיתי

### OpenShift 4: CSI PowerFlex

164. ההתקנה שלנו, ולמה היא כך
165. שדרוג ב-lab
166. בתוך הנוד
167. node pod מתאתחל: מה ממשיך לעבוד

### OpenShift 5: Trident

168. מחקר מונחים: Trident
169. PVC של NetApp עד ה-namespace ועד הנתיבים
170. מה ה-MCO כתב לנודים שלנו

### OpenShift 6: תקלות

171. שחזור תקלה 1 ב-lab
172. בדיקת בריאות ל-VolumeAttachments

### OpenShift 7: CSI מעשי וניטור

173. מי מחליט מתי ה-operators של האחסון משתדרגים
174. התקנת ה-CSM operator בלי אינטרנט
175. Secret ו-ContainerStorageModule: ה-driver עולה
176. StorageClass, PVC ופוד: VolumeAttachment מקרוב
177. Snapshot ו-restore עם VolumeSnapshotClass
178. הגדלה כשהפוד רץ
179. MachineConfig שמזיז פודים
180. שלוש תקלות בהתקנה שבנית
181. מצב ה-CSI בייצור: מה נחשב תקין אצלנו
182. הסיפור של PVC אחד, מהלוגים
183. ניטור CSI: Prometheus, ואם יש, CSM Observability
184. מקצה לקצה ב-PowerFlex: volume אחד בשני נודים, ב-Block וב-RWX

### מבחן OpenShift

185. מבחן מעשי: CSI של PowerFlex מאפס, עם תקלה
186. מבחן בעל פה
187. חלק 3 (לפי החלטת הבוחן): פוד אמיתי עד המערך, בייצור

## חלק 12: הכלים של הצוות (5 משימות)

### קופה ראשית: הפורטל של הצוות

188. Herzi Tools
189. Add ESX Host ב-lab
190. מה השתנה מאז הצילום הקודם

### SANset: הנתיב של כל VM

191. מנתיב לפקודות: צד ה-host וה-fabric

### PaaS: Claude לכל הצוות

192. שאלה ראשונה, עם מקור

## חלק 13: תפעול (4 משימות)

### ניטור ולוגים

193. בדיקת בוקר אמיתית
194. כל כמה זמן נקודה, כמה אחורה ובאיזה שעון: הכלים שלנו

### תהליכים ו-MOP

195. MOP אמיתי
196. decommission שכמעט השתבש

## חלק 14: חיבור ותרגול (34 משימות)

### מסע הבלוק

197. ציד אוצרות: VM אחד עד ה-device ב-PowerMax, נתיב אחרי נתיב
198. ציד אוצרות ב-NetApp: איזה נתיב נושא I/O, ולמה

### הכל מתחבר

199. WWPN אחד, חמש מערכות
200. בדיקה מול המלצה
201. Blast radius אמיתי: Port Groups ב-PowerMax מול directors ו-fabrics

### תיקי חקירה

202. תיק 1: הלטנסי של 02:00
203. תיק 2: הנתיב שנעלם
204. תיק 3: הכל ירוק ובכל זאת איטי
205. תיק 4: 24GB (אמיתי)
206. תיק 5: המחיקה ההמונית (אמיתי)
207. תיק 6: נוד שלא מקבל volume (אמיתי)
208. תיק 7: TxWait של 150% (אמיתי)
209. תיק 8: datastore מלא, LUN עם מקום
210. תיק 9: latency אחרי vol move
211. תיק 10: host שעולה 40 דקות
212. תיק 11: אי אפשר ליצור PVCs
213. תיק 12: אחרי שדרוג OpenShift
214. תיק 13: hosts חדשים עם 2 נתיבים
215. תיק 14: תחזוקה ב-fabric A הפילה VMs

### GameDay: תקלות לתרגול

216. חצי מהנתיבים של host נעלמו
217. הנתיבים דרך HBA אחד נעלמו
218. פחות נתיבים ל-NetApp
219. VM איטי, והמערך לא עמוס
220. datastore על NVMe נעלם מ-host אחד
221. volume אחד איטי מ-host אחד
222. PVC תקוע ב-Pending
223. PVC משותף שלא נוצר
224. VM איטי, והמערך אומר שהוא רגוע
225. datastore שמתמלא לאט
226. datastore אחד איטי, והשכנים שלו בסדר
227. סט 1 ב-SANset: שמונה מקרים קלים
228. סט 2 ב-SANset: עשרה מקרים בתוך מערכת אחת
229. סט 3 ב-SANset: לאורך הנתיב
230. סט 4 ב-SANset: מקרים קשים, בלי רמזים
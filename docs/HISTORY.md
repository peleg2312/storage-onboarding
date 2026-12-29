# HISTORY: decision log of the storage-team onboarding project ("חפיפות")

This file is the full record of how this project came to be, written for a Claude session that has no
access to the original claude.ai channel, its threads, artifacts or memory. Peleg (storage /
infrastructure engineer, air-gapped network) moved to a different claude.ai account on 2026-12-20, and
everything from the old account is now in this repo.

- **Period covered:** 2026-12-17 21:29 to 2026-12-20 (redesign round on the new account included).
- **Times:** all times are **UTC**, as the sources record them. Israel time (Asia/Jerusalem) in December
  is UTC+2, so 21:29 UTC = 23:29 in Israel.
- **Sources:** the channel timeline, the three work threads (course content, offline system, 3D
  lessons) and the channel memory file. Quotes in Hebrew are Peleg's own words, copied verbatim and
  shortened. Some of his requests were made on a voice call in English through speech-to-text, so they
  are quoted in English and some product names in them were garbled (see the note at 2026-12-18 10:51).
- **Repo paths used below:** `system/` (offline web system source), `site/` (the course website files,
  including `lessons/*`), `content/` (structured content export, GameDay scripts, task list),
  `visual-lessons/` (3D lesson sources), `demo/` (the in-browser demo of the system), `docs/`,
  `archive/` (copies of the claude.ai artifacts from the old account, e.g. Peleg's task marks in
  `archive/artifacts/task-list/marks.json`). The claude.ai artifacts themselves stay on the old account
  and are not the source of truth any more.

---

## 1. Overview

### 1.1 What exists now (2026-12-20)

| Thing | What it is | Where |
|---|---|---|
| Course site "חפיפת צוות אחסון" | Hebrew RTL single-page course: 78 chapters, 10 stages ("שלב 1–10"), **230 tasks**, 5 mentor exams, lab chapters after each part, GameDay chapter, glossary, 10 inline SVG/HTML diagrams, 8 embedded 3D lessons. Was a claude.ai artifact. | `site/` (archived copy in `archive/artifacts/`) |
| Offline system | Self-hosted web app for their OpenShift: two roles (one manager = the only חופף, plus נחפפים), chapters/tasks from the course, submissions with inline mentor comments, exams that gate the next subject, built-in GameDay break/restore runners. Python with no external dependencies, SQLite, Hebrew UI, fonts bundled. Current package **1.2.2**. | `system/` |
| Content export | Structured data of the course (chapters, tasks, glossary, GameDay scenarios, scripts) used to seed the system. | `content/` |
| 8 interactive 3D lessons | One offline HTML file each (~830–890 KB, mostly the 3D library), light 3D with automatic 2D fallback when WebGL is missing. Embedded in their chapters in the site and the system. | `visual-lessons/`, `site/lessons/`, system `static/lessons/` |
| Demo | claude.ai artifact "מערכת חפיפה - הדגמה": the system's real frontend with a fake in-browser backend (localStorage), role switch, simulated GameDay. **Behind**: it does not have submissions/review (1.2.0) and later changes. | `demo/` |
| Task list / marking page | Page "כל המשימות בחפיפה" with each task's full question and Peleg's marks (relevance ok/half/no, quality good/wording/bad, note). | `archive/artifacts/task-list/` (marks in `marks.json`) |
| Questions doc | "השאלות בחפיפה": every question exactly as the trainee sees it, in stage order. | `archive/artifacts/` |
| The git repo | This repo, made 2026-12-20 08:51 (5 commits on main at first delivery), with `CLAUDE.md`, `docs/STATE.md`, `.claude/settings.json` plugins. | repo root |

### 1.2 Offline system version history

| Version | Built (UTC) | What changed | Tests |
|---|---|---|---|
| 1.0.0 | 12-18 00:24 | First package. Trainee, mentor and admin screens, submissions, 10 GameDay runners (old set incl. PowerMax and a PSP one), content loaded from an **old** copy of the site (64 chapters, 189 tasks, old terms מנחה/מתאמן). | 143 server, 148 UI |
| 1.0.1 | 12-18 09:43 | Content reloaded from the current site (183 tasks, 8 weeks), terms חופף/נחפף, neutral GameDay titles. Only 5 of 10 GameDays could run from the system. | 143, 148 |
| 1.0.2 | 12-18 10:03 | GameDay runners aligned 1:1 with the course's 10 scenarios; PSP and PowerMax runners removed; added 04, 07–10. | 153, 148 |
| 1.1.0 | 12-18 13:06 | Two roles (admin/123), redesign, exam gating, no times on trainee side, PowerMax GameDay (scenario 11) back, 78 chapters / 294 tasks. | 168 server reported by coordinator (one test could not run: needs a site copy at a fixed path); content thread reported 173 |
| 1.1.1 | 12-18 22:39 | 24 "חקירה על הנייר" tasks removed → 270. | 173, 199 UI |
| 1.1.2 | 12-18 22:48 | 5 theoretical fault investigations removed → 265. | 173, 199 |
| 1.1.3 | 12-19 15:22 | Chapter-order rule: 66 tasks reworded/moved. | pass |
| 1.1.4 | 12-19 15:54 | Subject fit, paper duplicates of labs removed → 250. | 173, 199 |
| 1.1.5 | 12-19 16:06 | Linux/OpenShift tasks fitted to the real lab. | pass |
| 1.1.6 | 12-19 16:20 | Trident rewritten for NVMe/TCP (read-only). | pass |
| 1.1.7 | 12-19 16:30 | 14 term-research tasks simplified. | pass |
| 1.1.8 | 12-19 17:00 | 55 mentor-prep tasks moved to trainee, 12 removed → 238 (then 5 Linux removed → 233 without a new package). | pass |
| 1.1.9 | 12-19 17:05 | 10 new diagrams. | pass |
| 1.1.10 | 12-19 17:24 | NAA used only for the LUN identifier. | pass |
| 1.1.11 | 12-19 18:19 | First 2 lessons embedded (NetApp, PowerFlex); sanitizer/CSP/full-screen support. | 180, 199 |
| 1.2.0 | 12-19 23:08 | Submissions and mentor review (inline highlights, pass/fail on exams), all 8 lessons, 4 content fixes. | 189, 222 |
| 1.2.1 | 12-20 04:25 | Improvement round from Peleg's marks → 231 tasks. | 189, 222 |
| 1.2.2 | 12-20 04:42 | mds-2 removed, paas-1 rewritten → **230 tasks**. | all pass |
| 1.3.0 | 12-20 (new account) | Real-browser fixes on both sides, full redesign, task type on cards, browser tests. | 191, 222, 202 + 253 browser |
| 1.3.1 | 12-20 | Design pass 2 (normal colours, wide), topics instead of stages, mentor answers page, 230/230 answers. | 192, 222, 210 + 280 browser |
| 1.4.0 | 12-20 | Simpler trainee side like the course site, 161 tasks, Block logo. | 192, 222, 215 + 280 browser |
| 1.5.0 | 12-20 | Block theme, bigger logo, resume and reading mode, oral exam flow, new home. | 196, 250, 264 + 294 browser |
| 1.5.1 | 12-20 | One calm Block palette: black, white, greys, red only as the accent (no green, amber or blue). | 196, 250, 264 + 294 browser |
| 1.5.2 | 12-20 | Shorter task text (140 tasks), page "השאלות בחפיפה" by topic. | 196, 250, 264 + 294 browser |
| 1.6.0 | 12-20 | Smart zoning (2 fcaliases per zone), WWPN from vCenter, Peleg's first marks (157 tasks), 80 open questions to him on the questions page. | 201, 250, 264 + 294 browser |
| 1.7.0 | 12-20 | Peleg's 80 answers applied across the course (Unisphere only, no SRDF/SnapMirror/Splunk/MOP/PowerCLI, CSI via Helm in dell-csi-operator, lab topology, ALUA, one SVM...), 156 tasks, 16 follow-up questions. | 201, 250, 264 + 294 browser |
| 1.7.1 | 12-20 | Peleg's 16 round-2 answers: trainee exposes both hosts of the lab test cluster incl. PowerMax zoning, PowerMax is production (own objects only), SnapVX task removed (155 tasks), ONTAP lab HA pair, PowerFlex lab MTU 9000 + 2 mgmt nets, podmon section, scli read, OCI, Elastic for CSI logs; GameDay 11 over Unisphere REST with a production guard. | 203, 250, 264 + 294 browser |
| 1.10.0 | 12-21 | Independent review (Peleg 12-21 20:13): review page "חזרה" (self-check marks on the server, questions across topics), GameDay lab preparation for the mentor, lab experiment 1 fixed for blades behind FI, questions page saves marks where it reads them, 5 task proposals |
| 1.9.0 | 12-21 | 10 improvement loops (Peleg 12-21 18:35): why/can-do boxes, self-checks on new cases, predictions, recaps, spaced review, lab 'already built' + worked outputs; reading counts as progress, topic-finished card, mentor replies on the home, next step in topic order, one-form mentor review with a private note; tone pass (Peleg 12-21 20:11: trainees are ~20, keep it serious): no analogies or game words, 'תרגיל משולב', no praise, specific feedback. Current. | 209, 250, 305 + 302 browser |
| 1.8.0 | 12-20 | One rolling lab story (Peleg 21:39, «תחליט אתה»): zoning built once in MDS and reused by VMware, PowerMax, NetApp; one zoning teardown at the end of NetApp; OCP lab one driver install/upgrade and one PVC; 5 merges/removals, 149 tasks. | 203, 250, 264 + 294 browser |
| 1.7.3 | 12-20 | Review of every question (Peleg 21:16): about 50 questions in 36 tasks fixed (repeats, trivia, untaught); 5 drop/merge proposals (a97–a101) on the questions page. | 203, 250, 264 + 294 browser |
| 1.7.2 | 12-20 | Every task rewritten for clarity (Peleg 19:38): one-line goal, short numbered steps, 2–3 questions, no placeholders or code-style names, lab tasks as one story; mds-lab-2 removed (his mark), 154 tasks. | 203, 250, 264 + 294 browser |

Each new package archived the previous one. None of these packages has ever been installed on
OpenShift or run against real systems.

### 1.3 Course size over time

| When | Tasks | Estimate |
|---|---|---|
| Original chat (before this channel) | 284 seen by the coordinator; 311 in the last version the old chat published (21:39, 12-17) | 9–10 weeks rough |
| 12-17 21:42 | 167 after the first cut | |
| 12-17 23:05 | 183 (67 chapters, 10 GameDay + 34 SANset cases) | ~300 h, 8 weeks |
| 12-18 11:40 | 294 (78 chapters, labs, exams, monitoring, research tasks) | ~570 h, 15 weeks |
| 12-18 12:16 | 294 | re-estimated ~370 h, 10 weeks (export later: ~375 h = 51 reading + 324 tasks) |
| 12-18 22:38 | 270 | ~350 h, 9 weeks |
| 12-18 22:48 | 265 | ~345 h |
| 12-19 15:54 | 250 | ~337 h (51 reading + 286 tasks), ~9 weeks |
| 12-19 17:00 | 238 | |
| 12-19 17:02 | 233 | |
| 12-20 04:25 | 231 | |
| 12-20 04:42 | **230** | (not re-stated) |

### 1.4 Who did what

The work ran in one claude.ai "channel" with a **coordinator** session that talked to Peleg and routed
work to three **threads**:

- **Coordinator (channel session):** answered Peleg, relayed each request to the right thread with its
  reading of it, kept the channel memory, prepared the final repo/Claude Desktop instructions.
- **Thread "בדיקת פערים באתר החפיפה" (content thread):** took over the course site from Peleg's
  earlier claude.ai chat, owned all course content, GameDay scenarios and scripts, the content export,
  the task list/marking page and questions doc, embedding of lessons into chapters, and from
  12-18 22:34 on also built the install packages (it also made some app changes for the lessons).
- **Thread "מערכת חפיפה offline" (system thread):** built the offline system (API, DB, static UI,
  auth, tests, OpenShift packaging), the claude.ai demo artifact, the two-role simplification and
  redesign, exam gating, submissions/review, built 1.0.0 and 1.2.0 (see note in §4.4), and made this repo.
- **Thread "שיעורים חזותיים עם Visualize" (lessons thread):** built the 8 3D lessons with the
  Visualize tool, checked them in software-rendered headless Chrome, and reported 4 contradictions in
  the chapters to the content thread.

---

## 2. Chronological log

Format per entry: **Peleg's words** → understood as → decided / done → not done / rejected.

### 2026-12-17 (UTC)

**21:29 – Taking over the old chat.**
- Peleg: «אתה יכול לראות את השיחה שלי בclaude הרגיל של החפטפות שיחה שעכשיו רצה»
- The coordinator could read (not write) his claude.ai chat "Storage onboarding course for team", which
  was building the course site. Last seen state: 61 chapters, 284 tasks; his last ask there was a short
  chapter on SQL, Postgres, Mongo, Elastic and Kafka on VMs.

**21:30 – «לבדוק מה חסר בו»** → a gap review of the site was started (content thread created).

**21:30 – «נשמע שיש יותר מדי משימות לא? מה זה 284»**
- Answer: 284 are trainee exercises, ~28/week over 10 weeks; heavy mainly because 79 were investigation
  tasks. Claude suggested marking some as required and some as optional (later replaced by cutting).

**21:31 – «עומד להיגמר הטוקנים אני רוצה שתקח פיקוד ותשמש בשלך»**
- The old chat was running out of usage; Claude took command of the **same** site artifact (new
  versions, not a copy). Open asks inherited from the old chat: SANset, kuparashit (קופה ראשית) and
  PaaS from their git repos; a clearer site using the unslop and ui-ux-pro-max skills; DB/Kafka sections.
- Result: the old chat published a last version at 21:39 that already had full chapters for SANset,
  קופה ראשית and PaaS and the DB/Kafka sections (311 tasks). The content thread continued from it.

**21:32 – «נראה לי תוריד משימות שפחות קריטיות טפחות מלמדות או חוזרות על עצמן או בנושאים פחות קשורים למשל על Kafka לא צריך משימה»**
- Decided: cut instead of only proposing required/optional. DB and Kafka sections stay reading-only,
  no tasks. Done: 311 → 167 tasks (21:42).

**21:34 – «גם יכול להשתמש בsan gameday ... תיצור סקריפטים שעושים את זה וזה יהיה הכי נוח ולא תלוי בן אדם שידפוק הכל»**
- Understood: a SAN GameDay with scripts that inject a fault and restore it. Coordinator added safety
  design: explicit lab target, refuse without it, dry-run mode, matching restore script, scripts only
  written, never run by Claude.

**21:35 – «חלק תקלות אמיתיות השכרה ינסו להבין את הפיתרון ויפתרו פיזית בעצמם חלק GameDay תיאורטי»**
- Decided: two parts, practical (script breaks, trainee fixes physically) and theoretical.

**21:35 / 21:41 – «... תמשיך ותסיים מאיפה 'הוא עצר»**, «אוקי אני רואה שהוא נעצר תמשיך אתה»
- Content thread re-read the old chat and the live site before the first edit.

**21:43 – "Work with multiple agents and sub agents and all of that work good fast efficient make things look good make sure everything is the best"**
- Decided: parallel subagents per part, one writer (the thread) merges and publishes.

**22:09 – «שים לב אומרים קופה ראשית, חלק מהגרפים במצב שחור יש טקסט בבולד ולא מבינים מילה»**
- The coordinator first read "קופה ראשית" as a bad translation; the thread found the site wrote
  "כופה" and fixed it to **"קופה ראשית"** in 19 places (the team tool's real name). Dark-mode contrast in
  diagrams fixed (cause was in the sequence diagrams). Not checked in a real browser.

**22:11 – «במשימות צריך להיות מובנות דברים שאפשר לעשות והגיוניים ... בgameday התיאורטי שתמש בsanset gameday ... לא בא לי שתדפוק את כל הvc או כל הpowermax»**
- Decided: every task clear and doable; anything that must already be set up or broken gets written
  setup steps or a script. Theoretical GameDay = SANset's own game-day cases (tell the trainee to log in
  and which cases). Practical scripts name the system (NetApp, OpenShift, PowerFlex, MDS, vCenter) and
  touch one specific object only.
- Done: 10 practical scenarios, 34 SANset cases in 4 groups; ~370 clarity fixes.

**22:11 – «תוודה שכל ההסברים מובנים שלא יוצא מצב שאתה מדבר על מושג שלא מובן ולא הסברת אתו ... וקישורי»**
- Rule: no term before it is explained, clear Hebrew. The cut-off "וקישורי" was read as "and links":
  a dedicated pass checked links and cross-references.

**22:12 – «תוריד psa מvc»** → VMware Pluggable Storage Architecture (NMP/SATP/PSP) content removed.

**22:12 – «ותזכור שאני לא יכול להריץ פקודות על הesx לא יכול להשתמש בesxcli יכול דרך הui של vceneter»**
- Rule: vCenter UI and vROps only; no esxcli, no ESXi shell/SSH, no host logs. 55 fixes.

**22:14 – «... כמה זמן יקח לבן אדם ממוצע ... 5 ימים בשבוע 8 שעות כל יום»**
- Rough answer from old numbers: ~370 h, 9–10 weeks. Final answer at 23:05: ~300 h, 8 weeks
  (74 h reading at ~1,000 words/hour, ~235 h tasks; week plan 34/38/32/32/38/38/42/47 h; week 8 heavy
  because of practical GameDay, final project and shadow on-call).

**22:19 – «... תגרום לזה אשכרה להיות מערכת אמיתית מקצה לקצה עם ראיה של נחפף וראיה של חופף ... יוכלו להגיש דברים ... כמה נחפפים בו זמנית שיעבדו סקירפטים שירצו»**
- Claude offered two options: (1) a self-hosted app on their OpenShift, works offline, can run GameDay
  scripts on the lab; (2) keep it on claude.ai (only reachable by Claude users, not from the closed
  network, can't run scripts). Recommended 1.
- **22:23 – «הראשונה»** → system thread created. Content was to be exported as structured data.

**22:31 – «תעבוד בלי הפסקה על לשפר את החליפות לעשות הכל הכי מקצועי שיש ...»**
- Both threads: review rounds until a fresh review finds nothing significant.

**23:05 – content report:** 67 chapters, 183 tasks (from 311), three review rounds (253 fixes in rounds
2–3), חופף/נחפף everywhere, task-type label on each task (paper, lab, read-only, GameDay, SANset).
Export written: `manifest.json`, `chapters/NN-id.json`, `tasks.json` (183), `glossary.json`
(122 terms), `gameday/scenarios.json`, `scripts.tar`, and `export.py` that regenerates all of it.
Not verified: scripts never run (lines marked VERIFY for PowerCLI, ONTAP, PowerFlex); design and dark
mode only checked from code; lab facts to confirm (2 fabrics, 4-node ONTAP, 3 PowerFlex servers,
PowerFlex Manager setup steps, PowerFlex CSI YAML fields).

### 2026-12-18 (UTC)

**00:24 – System 1.0.0 delivered** (see §1.2). Trainee: chapters by weeks, tasks, hints, submission
with files, progress. Mentor: several trainees, who is behind, review queue approve/return, GameDay
for one trainee. Admin: users, lab systems, deny list, content import, audit log. GameDay: real runs
off until enabled, every run starts with dry run, typed confirmation, audit. Install: `oc new-build`
(binary, internal Python image) then `oc apply -k deploy/openshift/`; README (Hebrew) lists what to
fill in (image path, namespace instead of REPLACE-NAMESPACE, storageClass, admin Secret, lab Secrets,
network access, `GAMEDAY_DENY` words for production). Six review rounds. Not tested: real systems,
image build, OpenShift deploy, real browser. Two content issues found: old terms מנחה/מתאמן in the
system's copy, and some GameDay titles revealing the cause.

**09:35 – «הartifacte זה כמו האתר שיהיה דרך הזיפ הזה?»** → No: same content, but the package is a
full system with logins, roles, submissions and scripts; the artifact is a read-only site.

**09:35 – «תראה לי אותה»** → system thread asked to run it with demo data and take screenshots.

**09:36 – «... תתקן את שניהם»** (old terms + GameDay titles that reveal the cause)
- Done (1.0.1): the old terms came only from the system's old copy; reloaded from the current site;
  two cause-revealing GameDay titles neutralised ("הנתיבים דרך HBA אחד נעלמו", "datastore שמתמלא לאט"),
  script name / broken object moved to the mentor-only part.

**09:36 – «תריץ לי אותה שאני אוכל להתשמש בה»** → Claude can't host it reachable to him. Gave a
local run command (needs Python 3.9+), from the unpacked package:
`cd app && ONB_DATA_DIR=/tmp/onb ONB_PORT=8080 ONB_SECURE_COOKIES=false ONB_ADMIN_PASSWORD='...' python3 -m onboarding`,
then http://localhost:8080 as admin. (PowerShell variant also given.)

**09:37 – «תעשה ARTIFACTE»** → Decided: build an interactive **demo artifact**: same static frontend,
fake backend in the browser (localStorage), role switch נחפף/חופף/מנהל, demo banner, GameDay simulated
only. **09:46 – «וגם יצרת את ה as artifacte?»** → not yet, in progress.

**09:43 → 09:46 – «כן»** to aligning the system's GameDay runners to the course (drop PSP and PowerMax
runners, add 04 and 07–10). Done in 1.0.2 (10:03). Lab needs: OpenShift namespace labelled
`gameday=true`, a block StorageClass with `Immediate`, a vCenter VM with no snapshots and no disk limit.

**10:43 – voice call: "I see you said you did know Power Max game day. Why?" / "Yeah, I want Power Max added back. And ... tell me all the game day simulation things and scripts you did?"**
- The PowerMax runners had been dropped with the 1:1 alignment. Decided: add a PowerMax practical
  scenario back (one object only). The list given then (10 practical, one object each, restore script):
  1 MDS member removed from a zone; 2 MDS F port shut; 3 ONTAP FC LIF down; 4 ONTAP QoS IOPS limit on a
  volume; 5 ONTAP host NQN typo (NVMe); 6 PowerFlex IOPS limit for one SDC; 7 OpenShift PVC with wrong
  StorageClass name; 8 OpenShift PVC asking shared access from a block StorageClass; 9 vCenter IOPS limit
  on a VM disk; 10 vCenter leftover snapshot. Theory: 4 SANset sessions/sets, easy to hard, no hints.
- Done (11:40): **11 – PowerMax Host I/O Limit on one storage group** (`11-pmax-sg-host-io-limit`,
  run by course task `gameday-15`), `pmax` target kind back (options `sid` required, `api_version`;
  allow-list key `storage_group`).

**10:45 – "Okay, I wanted to remove NVMe over TCP things from the NetApp."**
- Done: all NVMe/TCP removed from NetApp (and at that time from Trident). NVMe over **FC** stays, so
  GameDay 5 (it is NVMe/FC) stays.

**10:45 – "can you go over all of the text and make sure everything is good, everything is real ... you need to ask people if it TIB, TB, I don't want it ... every missions ... in the right place? And it's enough? And I want more deep searching and learning questions."**
**10:46 – "Not I don't want questions of do me RAM table, cache table. This is stupid for me. I want practical question, deep learning, Neta, PowerMax, PowerFlex, MDSs, VC"**
**10:47 – "... put some things, like some words like deal, some analytics ... the person need to research about the subject"**
- Understood: full quality pass; cut "ask people" tasks and table-filling theory; add practical deep
  research questions in their real stack; new task type "term research" ("deal" read as dedupe).
- Done: review in 8 parallel groups: 22 tasks removed, 54 added; later cross-review removed 5
  duplicates, ~70 fixes (MDS commands, ONTAP field names, PowerFlex CSI settings, OCUM rename), 16 new
  glossary terms.

**10:51 – the big structural request (voice).** Key lines: "in MDS, need to create zone, FC alias,
device alias ... In the NetApp, need to create vServer, um, Leaves FC ... Volume, Loon, iGroup, Loon
Mapping ... PowerMax, SG, host mapping ... PowerFlex need to set up PowerFlex 4.6.2 with the PFP
installer ... C side in the OpenShift ... 4.22 ... VC create and data store, RDM ... search things in
the Oku, ... OCI ... Sunset ... PowerMax chart tables and in PowerFlex Monitor with the Grafana ...
volume attachment in the CSI ... take the E6 PWN and put them in the MDS zone ... full path end to end
... It need to be after each part ... They need to do exam with the chofef ... MDS, PowerMax, PowerFlex,
NetApp ... OpenShift ... In a VRO, we don't touch, but we need to know it exists."
- Garbled names as decoded by the coordinator: Neta = NetApp, Leaves FC = FC LIFs, Loon = LUN,
  PFP installer = PFMP installer, C side = CSI, E6 PWN = ESXi pWWN, Oku = OCUM, Sunset Sheet = SANset,
  chofef = חופף, VRO = vRealize Orchestrator; "VFX OS" and "next dashboard" unclear (treated as
  PowerFlex OS / Nexus Dashboard / NAbox-Harvest dashboards).
- Done (11:40): a lab chapter after each part (MDS zone/fcalias/device-alias; NetApp SVM, FC LIF,
  volume, LUN, igroup, mapping; PowerMax SG, host group, port group, masking view; PowerFlex 4.6.2
  install with PFMP; PowerFlex CSI on OpenShift; vCenter datastore/RDM; VolumeAttachment), monitoring
  investigation tasks (vROps, OCUM, OCI, SANset, Unisphere charts, Grafana), end-to-end path tasks,
  monitoring chapter rewritten (vRO mention only), **5 mentor exams** (MDS, PowerMax, NetApp,
  PowerFlex, OpenShift; chapters `mds-exam`, `pmax-exam`, `ontap-exam`, `pflex-exam`, `ocp-exam`,
  3 tasks each; site `data-mode="exam"`, seed `mode: "exam"`, `kind` stays `task`).
- Result: 294 tasks, ~570 h, 14–15 weeks. Not verified: PowerMax REST fields, Unisphere menus, PFMP
  4.6.2 screens, CSI support on OpenShift 4.22, AIQUM/NDFC menus, whether they have OCI or NDFC.

**11:00 – voice: "switch the design of the system to look more professional and better and readable ... people will look at the screen for a lot of hours straight ... we need only manager and person that do it, the Nechfaf ... admin and password 123 ... he's the only Chofef ... Make the system you did a little bit simpler, more stupid"**
- Decided: two roles only (one manager = the only חופף; נחפפים), default login admin/123 created by
  the system, manager creates trainee accounts, change-password optional (README says change it on a
  shared network); redesign for long reading (bigger text, short lines, calm contrast, light/dark, RTL,
  fonts bundled offline). The system thread built exam gating: chapters after an exam stay locked until
  the manager passes its mandatory parts (11 mandatory exam parts in total).

**11:43 – «מה זה 300 משימות איך הגענו לזה תפרט לי»**
- Answer: the jump 183 → 294 came mostly from his asks: 69 lab tasks, 15 exam tasks. Per subject
  (tasks / hours at that time): fundamentals 48/~52, MDS 30/~42, vCenter 18/~25, PowerMax 35/~55,
  NetApp 37/~52, PowerFlex 42/~78, OpenShift 32/~55, tools & processes 22/~20, cases 14/~28,
  GameDay 15/~40, docs 1. By type: 111 investigation, 77 lab, 74 paper, 15 exam, 13 practical GameDay,
  4 SANset. Claude proposed merging overlapping investigation tasks down to ~200–220 and asked "לקצץ?"
  — **never answered directly** (asked again at 12:09, 12:58, 13:06); later cuts went another way.

**12:09 – «גם מהצד של הנחפף תוריד זמנים וכאלה ופרקי זמן»**
- Rule: trainee sees no times. Done: trainee sees "שלב 1–10", no hours, no reading minutes, no "you're
  behind", no exam time limits; manager keeps all of it. Weeks became stages; SANset groups renamed
  "סט 1–4"; "מה השתנה ב-fabric השבוע" → "שינויים אחרונים ב-fabric"; part 3 of all 5 exams marked
  "חלק 3 (לפי החלטת הבוחן)" with `data-optional="1"` (MDS part 3 had been mandatory, made consistent).
  Waits like "לא לפני שבוע" became "אחרי שחוזרים על המשימות". Technical times (sampling intervals etc.)
  kept as content.

**12:09 – «תוריד את הזמנים הניחוש שלך לכמה זמן יקח הוא נראה לי מוגזם תסתכל מחדש תחשוב שהם יודעים טיפה ולא טיפשים»**
- Re-estimate for an infra person who knows a bit: ~370 h (was 570), 10 stages/weeks. Per subject
  before→after: fundamentals 37→22, FC & IP 28→16, Linux/virt/K8s basics 16→12, MDS & UCS 55→36, team
  tools/monitoring 26→16, VMware 37→23, PowerMax 67→44, NetApp 66→44, PowerFlex 86→59, OpenShift 65→44,
  end-to-end/cases/GameDay 85→55. Most tasks 15 min–1 h, end-to-end 2–3 h, PFMP install still ~16 h.

**12:58 – demo artifact published** ("מערכת חפיפה - הדגמה"): two roles, new design, exams, no
times for trainee. Built with 449 tests and 405 real-browser checks in the demo build.

**13:06 – package 1.1.0** (final for that day; see §1.2).

**19:01 – «תרשום לי את כל המשימות»** → page "כל המשימות בחפיפה" with all 294 tasks by part and
chapter, plus `all-tasks.md` (numbered titles) in the content folder.
**19:23 – «רק את השאלה לא צריך הסבר תעשה קצר»** → page reduced to task titles only.

**22:33 – «מה זה חקירות על הנייר תוריד נשמע מיותר לא?»**
- These were 24 written fault scenarios with no system, already covered better by GameDay and SANset.
  Removed (array-5, scsi-4, performance-5, protection-6, capacity-4, multipath-5, fc-names-5, fc-flow-6,
  ip-storage-3, mds-intro-5, ucs-3, pmax-perf-3, pmax-perf-4, pflex-family-4, pflex-internals-5,
  pflex-services-5, pflex-perf-4, pflex-perf-5, ocp-platform-5, csi-8, trident-5, sanset-5, paas-5,
  connect-6). Kept fc-design-1 "לבנות zones על הנייר" (not one of them). → 270 tasks, 1.1.1.

**22:35 – «ותעשה לי עוד מסמך של השאלות פשוט תרשום את השאלה בדיוק כמו שהנחפף מקבל אותה»**
- Questions doc "השאלות בחפיפה" created (270 questions with hints).

**22:42 – «אם זה תאורטי ולא משהו שאפשר לראות בתקלה תוריד»** then **22:44 – «לא להוריד כל התאורטיות רק תחקיר תקלה תיאורטי»**
- Context: 24 more level-4 paper tasks (14 case files + 10 others) were listed with options.
- Final rule (the 22:44 correction wins): remove only theoretical **fault investigations**; keep other
  theory (design, calculations, term research). Removed 5: "השרת לא רואה את הדיסק", "השרתים שמאחורי
  ה-edge", "חקירה: lag שגדל" (SnapMirror), "חקירה: volume מתמלא בלי סיבה", "חקירה: latency אחרי
  שינוי" (PowerMax SRDF). Kept: "latency בתוך ה-host" and case files 1–14 (real outputs/screens, half
  are real incidents of theirs). → 265, 1.1.2.

### 2026-12-19 (UTC)

**15:01 – «בקובץ רשימת המשימות לתרשום לי אשכרה את השאלה כמו שהנחפף רואה ואני אסצו לך האם השאלה רלוונטית לא רלוונטית חצי חצי»**
- The task list page became a marking page: all 265 full questions, buttons רלוונטי / חצי חצי /
  לא רלוונטי, saved in the page's database (collection "marks") so Claude can read them, filters,
  counter, "העתק סיכום" button, phone-friendly.

**15:07 – «עוד פעם יש הרבה משימות שמדברות על דברים שאחר כך שהמשימות שכל פרק יהיו קשורות לפרק או לפרקים לפני»**
**15:10 – «והרבה המשימות יסודות האחסון נשמע לי כאילו צריכים להיות בפרקים אחרים»**
- Rule: a task may rely only on its own chapter and earlier ones. Done (1.1.3): 236 checked, 66 changed
  (43 reworded, 23 moved to where the topic is taught, 9 of them from fundamentals). Task ids kept so
  marks stay attached. 5 fundamentals tasks that broke the rule were left untouched because he had
  marked them "no". Marking page and questions doc reordered by stage.

**15:33 – «עדיין דברים משימות נמצאות בפרקים שלא מתאימים להם למשל zone לא בmds ולמה צריך ליצור zone על הנייר אם יש מעבדה ליצור שם zone»**
**15:34 – «יש לי מעבדה מקצה לקצה של netapp mds לesx עם fi אותו דבר עם powermax במקום netapp»**
- Rules: each task in its own subject's chapter; no paper task that a lab task already does. Labs are
  written on his real chains: NetApp or PowerMax → MDS A/B → UCS FI → ESXi.
- Done (1.1.4): 15 paper tasks removed or folded into labs (fc-design-1, fc-design-2, mds-concepts-2,
  virt-4, vmware-3, vmware-ops-3, powermax-3, ontap-3, ontap-nvme-3, pflex-internals-3,
  pflex-internals-4, ocp-trouble-5, kupa-4, monitoring-1, journey-3), 4 moved (mds-4 "NPV מאפס" to the
  MDS 5 lab as a port-channel-to-FI task, powermax-ops-3, pmax-vmware-3, docs-2). → 250 tasks.
  (A progress line said "5 moved", the report lists 4.)
- **15:52 – «סיימת?»** → almost; done at 15:54.

**15:55 – «יש לי שרת לינוקס שיושב על esx שמחובר לnetapp דרך mds ו openshift שיש עליו CSI powerflex»**
- Answer to Claude's question whether the lab has a Linux FC host and FC OpenShift workers: no.
  Done (1.1.5): Linux tasks run on a VM (NetApp LUN as RDM via vCenter; trainee discovers, grows,
  removes the disk, runs fio and UNMAP, understands why multipath is at ESXi); OpenShift end-to-end lab
  task switched from NetApp to PowerFlex CSI (one volume on two nodes, Block and RWX); the FC-worker
  exam question moved to PowerFlex.

**16:08 – «Trident אצלנו הוא nvme tcp אבל אין מעבדה»** and **16:09 – «ותעשה לי את המסמך שאלות מעודכן»**
- Done (1.1.6): Trident chapter got a short NVMe/TCP explanation (NVMe/TCP LIFs, ports 4420 and 8009,
  `nvme_tcp` module, `/etc/nvme/hostnqn`, FC vs NVMe/TCP table); igroup/zoning/multipath assumptions
  removed from that path; two Trident tasks stay read-only in production (namespace → subsystem → host
  NQN → `nvme list-subsys`); no Trident lab. NetApp part still has no NVMe/TCP. Questions doc updated
  to exactly 250 questions.

**16:22 – «מה אם לסמן רלוונטי לא ככה ככה שאלה טוב לא טובה מנוסחת לא טוב»**
- Marking page got a second row: שאלה טובה / מנוסחת לא טוב / שאלה לא טובה, plus a free note; stored with
  the relevance mark ({mark ok|half|no, quality good|wording|bad, note}); his 16 marks kept. Phone look
  not checked.

**16:27 – «את המשימות הסבר תעשה פשוט יותר, מושגים הסבר לא זיון שכל פשוט שמות המושגים ולחקור עליהם»**
- Done (1.1.7): all 14 term tasks = one instruction line + list of terms; mentor-only answer guidance kept.

**16:41 – «יש הרבה יותר מדי משימות שהחופף צריך לעשות דברים ... בפרקים של היסודות וfc לא צריך»**
- Read as: too many tasks need the mentor to prepare things; too many tasks in fundamentals/FC. The
  middle ("הרבה יותר מדי נראה בלי") was unclear. Claude asked: remove all 16 fundamentals/FC tasks, or
  only the 8 he marked not relevant? **16:44 – «רק את הלא רלוונטיות»**.
- Done (1.1.8): 55 tasks moved to the trainee (he creates SG, volume, LUN, OpenShift faults himself;
  read-only tasks pick their object by a clear rule); mentor keeps exams, GameDay, case files, one-line
  approvals and end checks. Removed 12: disks-1, disks-3, storage-types-3, scsi-1, scsi-5, performance-4,
  performance-6, fc-flow-4 (his "no") + powermax-5, powermax-ops-5, pmax-vmware-3, ontap-5 (covered by
  GameDay or lab). → 238. One-time lab prep for all trainees: a dedicated ESXi host for onboarding,
  outside the cluster, in maintenance mode, no zones; the Linux VM with three NetApp LUNs as RDM; a
  Linux VM template in the lab vCenter.

**16:53 – "Use ai-studio-skill and visualize skill to make things more understandable ... like netapp machine and powerflex machine and csi"**
- There was no ai-studio-skill; diagrams started as offline SVG.
- **16:53 – «איך אפשר להוסיף לך סקילים מגיט?»**, **16:54 – «אתה לא יכול לשלוף אותו ולחפש לפי שם בגיט?»**
  → Claude explained (send the repo link; a multi-file skill needs a zip upload in claude.ai settings)
  and could not find it by name.
- **16:55 – github.com/scrolltide/ai-studio-skill** → **rejected**: it builds marketing sites with
  scroll animations (parallax, video, WebGL), pulls libraries from the internet (won't work offline),
  makes no system diagrams, and has 35 files (can't be saved from a card).
- **16:56 – github.com/Aaryan1524/Visualize** → **accepted**: builds interactive lessons as one
  offline HTML file. Lessons thread created.
- Done (17:05, 1.1.9): 10 diagrams: NetApp 1 (LUN to host: igroup, four LIFs, SLM, Active (I/O) vs
  Active paths), PowerFlex 1 (protection domain, fault sets, storage pool, volume), PowerFlex 4 (PFMP
  on the MVMs, not in the data path), OpenShift 4 (PowerFlex CSI roles), FC 2 (WWPN/FCID along the
  path), MDS 2 (VSAN, zoneset, zone, device-alias), "הכל מתחבר" (both lab chains), and build order for
  the MDS 5, PowerMax 6 and OpenShift 7 labs. PowerMax masking view already had a diagram. Not checked
  in a browser.

**16:57 – «תנסה לגרום לזה להיות קליל או אולי שהbackend יריץ את הרוב ואז יהיה קל על הchrome»**,
**16:57 – «רוצה 3d אם יהיה ברור יותר»**
- Decided: as light as possible, precomputed at build time; 3D where physical layout helps, 2D for
  logical objects. The first NetApp lesson (17:10) came out **2D** (238 KB) because Claude had no
  browser to check 3D.

**17:01 – «כן ותביא לי את המסמך החדש של השאלות שאני אסמן שוב ואעבור עליהם»** (yes to removing
linux-1, linux-2, linux-3, linux-10, multipath-6) → 233 tasks; marking page and questions doc sent
(8 of his marks remained on remaining tasks).

**17:20 – «שאני מדבר naa אז אני מדבר על המזהה של lun בnetapp ובpowermax ...»**, **17:22 – «כן, תשנה»**
- Rule: NAA = only the LUN identifier (NetApp `naa.600a0980`+serial, PowerMax `naa.60000970`+SID+device).
  In FC 2 and its task the first hex digit of a WWN is now "סוג ה-WWN". Done in 1.1.10.

**17:23 – «בחשיפה אל תשכח lun lun mapping וטיפה כזה» «בnetapp»** → lessons show every real object in
exposure order (vol, LUN, igroup with WWPNs, lun mapping with LUN ID and reporting nodes, rescan in
vCenter, pick by NAA), same rule for PowerFlex and CSI.

**17:23 – «ולמה אתה עושה עיצוב 3d?»** (meaning: why didn't you) → Claude said 2D was the safe choice
without a browser and that 3D needs WebGL and is ~3× heavier. **17:26 – «מה אתה מתכוון ב3d צריך? זה
מחשב רגיל בלי כרטיס מסך cpu windows 10 תגרום לזה לעבוד טוב ותבדוק אצלך»** and **«ולא רוצה אפליקציה
חיצונית שהכל יופיע בתוך chrome»**
- Decided: 3D for a Windows 10 CPU-only PC: low-poly, no heavy effects, render only when something
  moves, capped pixel ratio, automatic 2D fallback, one HTML page in Chrome, nothing to install.
- Done (17:36): NetApp lesson in 3D, 835 KB, 60 fps in Chrome with software rendering, falls back to
  2D with WebGL off, no network calls.

**17:41 – «סבבה תעשה להכל ושהכח יהיה ברור ... נעביר את החומר בצורה הטובה ביותר המלמדת ביותר»**
- Done (18:22): 8 lessons (§1.1), each with an objects panel, the command or UI path per step, and two
  "break something" challenges; 830–890 KB each; all checked in software-rendered Chrome. The lessons
  thread found 4 contradictions in the chapters (fixed later, see 23:05).

**18:11 – «ואיך זה מתחבר לאתר חפיפה אפשר שזה יהיה בתוכו?»**
- Decided: each lesson inside its chapter (iframe, "מסך מלא" button, Esc closes), separate files in
  the site, static files in the system with no network. Done for NetApp and PowerFlex in 1.1.11
  (18:19). App changes made by the content thread for this: the sanitizer keeps only iframes to
  `lessons/NAME.html` (sandboxed, `allow-scripts`, no referrer), lessons are served with their own CSP
  (sandbox, `frame-ancestors 'self'`), full-screen toggle in `core.js`, `.lesson` styles in
  `content.css`, `tests/test_lessons.py` (7 tests), a README section "שיעורים אינטראקטיביים".

**18:12 – «וגם האתר חפיפה רוצה שנחפפים ישלו לחופף את המסמכים ותשובות והחופף יכול לשלוח להם תיקונים ודברים וההארות על המבחן וכזה תעהנאת זה אינטרנטיבי ונוח ונראה טוב»**
- Decided: build it in the offline system (it has users and storage), not the claude.ai site.
- Done (in 1.2.0): mentor selects a passage in the answer → "הערה על הקטע", numbered highlights with
  comments, can attach files to a comment or decision, exams use "עבר"/"לא עבר" instead of
  approve/return, a "לבדיקה" list with new trainee replies. Trainee: "מחכה לך" on the home page
  (returned answers with open-comment count, new messages), reply and "סימון שטופל" per comment,
  "להתחיל מהתשובה הקודמת", every version kept. Only the trainee screen was checked in a real browser;
  the mentor review screen was checked only by automated tests. The demo was not updated.

**18:22–23:02 – usage limit.** Work paused for about 4.5 hours.
- **19:07 – «תעשה לי שניה את השראות מקצה קצה בצד שיראה טוב בטלפון אל תשנה מה שעשית למחשב»** — a phone
  version of the end-to-end lesson; **cancelled** by **20:52 – «תתעלם מההודעה האחרונה של לעשות בטלפון
  תעבוד רגיל ואל תבזבז סתם טוקנים תיהיה יעיל וחכם»**. Rule: efficient work, one build at the end,
  short reports.

**23:05 – all 8 lessons placed**, each in the first chapter where all its terms are explained: FC 5
(server connects to FC), MDS 5 (expose a new host), PowerMax 2, NetApp 1, NetApp 5 (vCenter: LUN to
datastore/RDM), PowerFlex 1, OpenShift 5 / Trident (CSI to a pod; its last step is Trident), "הכל
מתחבר" (lab chains). 4 fixes: CSI sequence diagrams now schedule the pod before CreateVolume (their
StorageClasses are WaitForFirstConsumer); VolumeAttachment is created by the attach/detach controller
and only updated by the attacher; vCenter shows a non-optimized ALUA path as plain "Active"; the
onboarding ESXi host has one name everywhere, **esx03**.

**23:08 – package 1.2.0** (189 server, 222 UI tests).

### 2026-12-20 (UTC)

**04:14 – «תמשיך לשפר את החפיפות»**
- Round driven by his marks (28 marks read). Done (1.2.1, 231 tasks): removed linux-11 and linux-14
  (his "no"; Linux chapter is now reading only); improved his "half" tasks: MDS 1 "הצעה לבטל את NPV"
  (his note: a simple detailed explanation instead of half a page), "המקום שלא חזר" (capacity-3),
  "לספור נתיבים" (multipath-1, count from the four-paths diagram, no `multipath -ll`), "הגרף אומר שהכל
  בסדר" (performance-2). Moved: login/credits term research (fc-flow-9) to MDS 5; MachineConfig check
  (ocp-platform-1) to Trident because it uses NVMe/TCP; operators upgrade (ocp-platform-6) to
  OpenShift 7. 12 small fixes (incl. removing a sentence in PowerFlex 7 about how many days the install
  takes; cleanup and mentor points in the NVMe/FC lab ontap-nvme-2).
- Asked about two tasks he had not marked. **04:39 – «תוריד 1, תשכתב 2»**: mds-2 "לקרוא פורט" removed
  (its unique part, a server port and who is connected to each port, moved into fc-phys-3); paas-1
  rewritten (trainee picks a datastore, asks Claude, then checks the NAA, the array type from the NAA,
  the device in SANset and the VMs himself, and marks each Claude output correct, stale or wrong).
  → **230 tasks, package 1.2.2** (04:42).

**08:46 – «באתר הכפתורים לא לחיצים לי ולא עובדים לי טוב והעיצוב של האתר לא וואו וartifacte תעשה לי את כל התאר עם צד נחפף צד חופף וכזה, נראה לי הכי טוב זה יהיה ליצור פרויקט בclaude code ושיהיה בgit ולשים לו כל מיני plugins amrhl כמו impactable ui ux promax superpower ponytail ...»**
- Decided: not to fix the buttons/design in this channel, but to package everything as a git repo for
  Claude Code, where the next step is a real-browser pass over every button and a redesign of both
  sides. Done (08:51): repo with 5 commits on main, `CLAUDE.md` (project, architecture, run/test/build,
  two roles, all his rules), `docs/STATE.md` (state, gaps, next steps), `.claude/settings.json` with
  plugins superpowers, frontend-design, playwright, ui-ux-pro-max, impeccable, ponytail (each checked
  against its marketplace; "impactable" taken to mean **impeccable**, the design pack). Installing the
  plugins needs internet. Delivered as `storage-onboarding-repo.tar.gz` and `storage-onboarding.bundle`;
  189 tests pass in a fresh clone; nothing pushed anywhere. The buttons complaint itself was **not
  investigated or fixed** in the channel.

**08:53 – «מה לשים בclaude desktop בשביל שיתחיל לעבוד ויקח ממך כל מה שהוא צריך וחסר לו ...»**
- Claude gave a prompt to paste in Claude Desktop's Code tab: read CLAUDE.md and STATE.md first;
  open both sides with Playwright and fix every broken button/flow; redesign both sides (Hebrew RTL,
  readable for long hours); commit each step, keep tests passing, add Playwright tests; publish and
  build the package; list anything missing in `docs/MISSING.md`. (That prompt pointed to the old
  account's artifacts, which the account move below made unusable.)

**08:54 – «אני רוצה לרשום במשתמש אחר אז אני אצטרך ליצור פרויקט חדש שם את תרשום לי הכל הכל הכל וכל מה שיש עשית והכל פה שאני אשלח לן»**
- Decided: the repo must be self-contained: `archive/artifacts/` (site incl. lessons, task list page
  with a JSON dump of his marks, questions doc, the 8 lesson artifacts, the demo), `archive/` copies of
  other project files with value, this `docs/HISTORY.md`, and CLAUDE.md/STATE.md updated to point only
  to repo paths.

**09:06 – new account, Claude Code project thread.** Peleg: "Open both sides (חופף and נחפף) in a real browser with Playwright and fix every button and flow that doesn't work. Redesign both sides to look professional and very readable for long hours (use ui-ux-pro-max, impeccable, frontend-design) ... commit each step, keep all tests passing, add Playwright tests ... Publish the site as a new artifact ... build the offline package ... list anything missing in docs/MISSING.md". At 09:10, 09:17 and 09:51 he asked for more parallel workers and more speed («תעשה את זה מהר יותר»).
- The project file (tar) and the uploaded bundle were the same commit 0a8cf01; the tar was used.
- Real-browser pass (parallel agents per side). Trainee: 7 fixes (scroll position after the long task jump that hid the breadcrumb; full-screen lesson Esc and Back; phone search over the bell; replies/handled jumping to the top, new `App.refresh`; phone chapter list and menu focus; copy over plain http; one click sending several requests). Mentor: 6 fixes, worst: a reply on the review page went to the submission of an earlier page (handlers piled on `#view`); small hit areas in audit and notes; phone search; cancel of a passage note losing the selection; dialogs focusing the wrong field; toasts eating clicks.
- Redesign (decided by Claude, `system/DESIGN.md`): petrol shell, stone ground, white reading sheets, aqua accent, OS2-yellow "waiting for you" signal, Frank Ruhl Libre for titles (vendored, OFL), the fibre run as the one signature. Trainee day view, reader 17px/1.8, task type on each card (new `tasks.mode`), submission thread as a conversation; drill timer and clock times removed from the trainee side. Mentor dashboard "who needs what", review page with the decision first and capped mentor notes, calm GameDay console, compact audit on phone, inert background behind dialogs.
- Course site: copy buttons and "בוצע" marks failed inside the claude.ai sandbox (clipboard and localStorage refused) – fixed with fallbacks and per-person `db` storage; dark-mode switch; keyboard search; phone chapter text squeezed to 230px; restyled to the same direction, fonts inlined. Content unchanged (seed identical).
- Demo backend ported to `api.py` (520 checks), build is a folder with lessons as files.
- Independent review: 3 more fixes (task type empty after upgrade from 1.2.2, mentor focus after reply, avatar contrast).
- Created two artifacts on the new account (private): demo "מערכת החפיפה (הדגמה)" and site "חפיפת צוות אחסון". Package **1.3.0** built.
- Tests added: `system/tests/browser/trainee_flows.js`, `mentor_flows.js`, `site/tests/site_clicks.js`, `demo/tools/walk.mjs`.

**11:08–11:22 – design pass 2, topics, answers.** Peleg: «תעשה את זה יותר קריא יותר ברור צבעים יותר נורמלים ושיהיה ברור לנחפף תנצל את גודל המסך», «ואל תרשום שלבים תרשום נושאים תחלק לנושאים כמו שצריך להיות», «ולחופף צריך להיות תשובות לכל השאלות».
- Normal palette (white header, grey ground, blue accent, amber only for "waiting"), sans titles (serif dropped), layouts up to 1680px with a third "בפרק הזה" column on wide screens; mentor roster is a table; login plain. Same for the course site.
- **Rule change:** people see **topics** (chapter `part`, 14 topics + library) instead of "שלב N"; weeks stay internal (exam gating unchanged) and the mentor still sees weeks. Site home shows topic cards; the start chapter's plan table and 4 text mentions reworded.
- Mentor answers: new mentor-only page "תשובות" (#/answers, `GET /api/manager/answers`) with every task, question, hints and answer, search/filters/print; the review page shows "התשובה לשאלה" open. Answers written for the 16 tasks that had none and 6 thin ones expanded → 230/230 tasks have answers (environment-specific parts marked «לפי הסביבה שלכם»).
- Package **1.3.1**; both artifacts updated.

**2026-12-20 – fewer tasks.** Peleg: «ותוריד את כמות המשימות דברים שחוזרים עליהם דברים שלא קריטים את המחקר מושגים וכזה תשים רק מושגים חשובים ועומקים לא סתם דברים וכזה תוריד את הכמות».
- Taken as approval to cut tasks he had not marked "no" in this round. 230 → 161 tasks (readonly 109 → 57, lab 63 → 54, paper 28 → 20; exam 15, GameDay 11, SANset 4 unchanged). Term research: 13 tasks → 6, one per subject, deep terms only. Case files 14 → 9 (renumbered 1–9). Full list with a reason per task: `docs/CUTS-2026-12-20.md`.

**12:27–12:56 – simpler trainee side, fewer tasks, Block logo, site-like reader.** Peleg: «זה נראה מאוד מבולגן בשביל הנחפף», «ותוריד את כמות המשימות ... תשים רק מושגים חשובים ועמוקים», the team logo «Block» (photo), «הרבה יותר אהבתי איך נראה לנחפף החפיפת צוות אחסון artifact ... החלק של מידע לוקח את רוב המסך» and «אל תיקח סתם את העיצוב משם אם יש דברים לשנות ולשפר».
- Trainee home: one next step, topic cards, "מחכה לך" only when needed; no number tiles or duplicated progress.
- Tasks 230 → 161 (his approval this round to cut tasks he had not marked "no"); term research down to six deep lists; list and reasons in `docs/CUTS-2026-12-20.md`.
- Block logo redrawn as SVG (mark + wordmark, currentColor for dark mode) in the app header, login, favicon and the course site.
- Trainee chapter page follows the course site (reading sheet takes the screen, side list by topic, outline with task states), improved on phone (one "פרקים" bar).
- Package **1.4.0**; both artifacts updated.


**14:01–14:04 – Block theme, easier reading, oral exams, home.** Peleg: «תעשה את הסמל יותר גדול ויותר theme של בלוק», «שיכנס יותר בקלות לעמוד שהוא היה בו, ושהחלק של הטקסט של המידע יקח יותר מהמסך», «בחלק של המבחנים ... תרשום לחזור על החומר ותגיד לחופף שיבחן אותך ואז החופף ירשום לו דברים לחזור אליהם או יעביר אותו לנושא הבא», «ומסך בית יותר מרשים כמו בחפיפת צוות אחסון».
- Block theme on both sides and the course site: black header with a red line, Block red as the one accent (blue dropped), bigger logo (header, login, home hero, site hero).
- Trainee: "להמשיך מאיפה שעצרת" (last place saved per user, `users.last_place`, `POST /api/me/last`), reading sheet up to 1280px, collapsible side list, "מצב קריאה", prev/next at top and bottom, Alt+arrows and [ ] keys, reading progress bar.
- Exams: the trainee sees only "review the topic, then ask the mentor to test you"; the mentor's exam screen passes him to the next topic or writes a list to go back to (`exam_requests`, schema v3). Exam questions moved to mentor-only parts in the site.
- Home: hero with the logo, next step, resume card and a path map of the topics.
- Package **1.5.0**; both artifacts updated.


**15:20 – one calm palette.** Peleg: «הצבעים נראים מוזר האדום עם הירוק וכזה נראה ממש לא קשור ומוזר».
- **Rule:** Block palette only: black, white, neutral greys, and Block red as the single colour (next step, primary buttons, "waiting for you", and the header line). No green, amber or blue in the interface. Done/approved = black or dark grey with a check; waiting on the mentor = grey; errors = deep red with "!". Progress bars are dark grey, so red never reads as "behind". Diagram layer colours inside lessons stay.
- Done as a last CSS layer (`block-calm`) in app.css, screens-mentor.css and the course site.
- Package **1.5.1**; both artifacts updated.


**15:54–16:02 – shorter tasks, questions page.** Peleg: «ותעשה את ההסבר של המשימות וכזה קצר יותר», «ותוציא לי דף עם כל השאלות שלנו».
- 140 task bodies shortened (5 parallel passes by topic): trainee prose about a third shorter (about 150K → 110K chars incl. commands). Kept every step and order, command, needed link, lab object, safety and cleanup note, question and deliverable; mentor notes, exams and case-file outputs untouched. "שלב N" dropped from PowerFlex install task titles; leftover clock times in trainee text reworded.
- `docs/questions/make.py` builds `docs/questions/index.html` from the seed: all 161 tasks by topic (successor of the archived stage-ordered questions doc), search, hints folded, mentor answers hidden behind "הצגת תשובות". Made as a new artifact "השאלות בחפיפה".
- Package **1.5.2**; both artifacts updated.


**16:16–16:55 – marks, smart zoning, WWPN from vCenter, open questions.** Peleg: «תביא לי באותו מסמך שאלות גם לסמן לך את דעתי על כל שאלה», «אנחנו עובדים עם smart zoning שבכל zone 2 fcalias אחד של טארגט אחד של אינישיאטור וגם אנחנו מחפשים ומוצאים pwwn של שרתי esx דרך הvc עצמו בui לא ucs», «ותשאל אותי עוד דברים שניחשת ואתה לא בטוח עליהם».
- Questions page: each task gets רלוונטי / ככה ככה / לא רלוונטי + note, saved in the artifact's db (`marks`, one doc per task id). First 16 marks applied: removed performance-2, fc-names-2, fc-flow-8, ucs-1 (marked not relevant); mds-5 rewritten as a smart-zoning audit; performance-1 items 3–4 dropped; capacity-1 in plain correct terms; capacity-3 simplified (why SAN space may not return, why NAS doesn't have it); virt-1 moved to VMware; k8s-basics-1 and -5 moved to OpenShift (k8s). 161 → 157 tasks.
- **Rules:** smart zoning with exactly 2 fcaliases per zone; ESXi WWPN from the vCenter UI. Applied across all chapters, tasks, hints, mentor answers, lessons, cheats, glossary, GameDay 01 (bash scripts and the system runner now handle fcalias members with roles), demo answers. Smart-zoning CLI output formats are marked VERIFY.
- 80 open questions about his environment (models, versions, access, tools, procedures) at the top of the questions page, each with נכון / לא נכון / לא בטוח + free text, saved in db `answers`. Source: `docs/questions/assumptions.json`.
- Package **1.6.0**; all artifacts updated.

**18:03 – Peleg answered all 80 open questions.** «עניתי לך על כל השאלות שלך תעדכן הכל לפי זה אם יש עוד שאלות תגיד לי».
- Answers saved in `docs/questions/answers-2026-12-20.json`; how each is read and applied in `docs/questions/decisions-2026-12-20.md`.
- Applied by 4 parallel passes (FC/MDS/UCS; VMware and PowerMax; NetApp, PowerFlex, OpenShift; general/processes/monitoring/cheats/glossary/cases), then merged and cleaned: PowerMax only in Unisphere (no symcli), SRDF/SnapMirror/fault sets/SDT/SDR/OpenShift Virtualization/CSM Observability/Splunk/MOP/PowerCLI-for-trainees removed or one "not used by us" line; device-alias only for readability before the fcalias; lab = 2 ESXi x 4 vmhbas, one lab MDS split by VSAN 10/20 toward NetApp, an MDS pair (fabric A/B) toward PowerMax; NetApp 9.16 prod / 9.19 lab, AFF only, ALUA, one SVM, datastore volume with 4 LUNs, one igroup per cluster; PowerFlex lab 3x R650, Grafana from the API; CSI via Helm in `dell-csi-operator`; datastore alarm 90%; normal latency under ~8ms. ontap-data-7 (SnapMirror) removed: 156 tasks.
- GameDay examples now use `lab-mds` and generic names; lesson copies in `system/.../static/lessons`, `content/lessons` and `visual-lessons` synced with `site/lessons`.
- 16 follow-up questions (a81–a96, `round: 2`) on top of the questions page; the 80 answered ones are folded below.
- Package **1.7.0**; all artifacts updated.

**18:41 – round 2 answered.** Peleg: «עניתי». 16 answers (a81–a96) in `docs/questions/answers-2026-12-20.json`, readings in the decisions doc "Round 2". Applied by 3 parallel passes: the trainee exposes both hosts of "esxcluster test" (no more single host), zones the PowerMax side too; PowerMax is shared with production, only own objects; pmax-data-2 (SnapVX) deleted with his OK, 155 tasks; ONTAP lab = one HA pair; PowerFlex lab 4 data nets MTU 9000 + management + iDRAC; plain `helm install` with `<release>`; podmon explained (not installed), OCP exam oral part now 13 questions; scli read on the operational PowerFlex; OCI exists, less used; Elastic (Logging Operator) for CSI logs, Splunk legacy. GameDay 11 rewritten to Unisphere REST (curl) with a guard: the SG (with its parent) must be in exactly one masking view whose name matches the GameDay pattern; same guard in the Python runner, 2 new tests (203). Package **1.7.1**.

**19:38 – wording.** Peleg: «הניסוחים של השאלות מאוד לא ברורות ... מדבר בשמות מפתח ... תעשה את זה יותר קולע וברור», plus notes on mds-lab-1..4. Rules written to `docs/questions/task-style-2026-12-20.md`. 6 parallel passes rewrote every task (body, hints, mentor answer). mds-lab is one story: NetApp side for both hosts (each vmhba zoned to a port on each NetApp node, 4 zones per VSAN, with the reason), HBA swap, PowerMax side on the MDS pair, clean removal. mds-lab-2 deleted (marked not relevant). 154 tasks. Package **1.7.2**.

**21:16 – review.** Peleg: «תעבור עוד פעם על כל השאלות, תבדוק אם יש שאלות שחוזרות על עצמן, אם הן בכלל מלמדות, ואם היית קורא את החומר האם זו הייתה שאלה שעוזרת». 3 parallel reviews against the chapter text (`docs/questions/review-job.md`). Repeated lessons kept in one task each with a pointer elsewhere; trivia and untaught questions replaced by practical ones; term lists cut (PowerMax 15→7, NetApp 16→6). Whole-task changes need his OK: kupa-2 remove; processes-1→kupa-3, vmware-lab-6→pmax-lab-1, k8s-1→ocp-lab-3, journey-1→pmax-lab-4 merge (`review-rv-*.json`, questions a97–a101, round 3). Package **1.7.3**.

**21:39 – rolling lab.** Peleg: «תחליט אתה. אין סיבה ליצור אלף פעמים כל דבר ולחבר כל דבר. אפשר גם משימה אחת מתגלגלת». Plan in `docs/questions/rolling-lab-2026-12-20.md`. MDS 5 builds NetApp- and PowerMax-side zoning for both test-cluster hosts once; VMware 3 and PowerMax 6 reuse it; PowerMax objects removed at the end of PowerMax 6; NetApp objects at the end of NetApp 7; mds-lab-5 (zoning clean removal) moved to be the last NetApp 7 task. OCP lab: install older driver, PVC + writer, upgrade under load, snapshot/resize/faults on the same PVC (csi-2/6/9 moved into ocp-lab). Merged: vmware-lab-6→pmax-lab-1, journey-1→pmax-lab-4, processes-1→kupa-3, k8s-1→ocp-lab-3; kupa-2 removed. 149 tasks. Demo: uri's fix story moved to mds-lab-4. Package **1.8.0**.

### 2026-12-21 (UTC)
**17:39 – questions page round 2.** Fresh marks in db `marks2`; round-1 marks saved in `docs/questions/marks-round1-2026-12-20.json`.

**18:35 – 10 improvement loops.** Peleg: «Keep looking on ways to improve ... how to make newbie understand and even become addicted to the training ... do 10 loops». Backlog and per-loop notes in `docs/improve/backlog.md`. Task bodies untouched (Peleg is marking them). Loops: 1 research + audit; 2 why/can-do/self-check in 70 chapters, lighter start; 3 unified boxes, lab 'already built', worked outputs, leftover times/stages removed (cases and GameDay now score by hints and evidence, not minutes); 4 predictions (17), recaps (64), spaced review (8); 5 read marks on the site, topic-finished card, private self-check marks, exact resume; 6–7 newcomer reviews of all chapters (repeats cut, 144 self-checks rewritten to new cases, reference parts folded); 8 newcomer system walk (mentor replies/approvals on the home, one red step); 9 next step in topic order, consistent path map, one-form review with private note; 10 integration. Field-stories asks (round 3) added to the questions page. Package **1.9.0**.

**20:11 – tone.** Peleg: «הנחפפים הם בני 20 ... לא לגרום לזה להיות ליצני או צעיר מדי צריך להיות עדיין בפאן רציני». Analogies replaced by direct explanations, game words gone (Boss fight → תרגיל משולב), no praise lines, demo feedback says what was right. Rules 13–16 in `docs/questions/task-style-2026-12-20.md`. Questions page saves marks to `marks2` (bug fix).

---

## 3. Standing rules Peleg gave (with date and his words)

Course content
1. **Terms חופף (mentor) and נחפף (trainee)** everywhere, never מנחה/מתאמן/חונך. Already his term in the
   old chat; enforced 12-18 09:36 («תתקן את שניהם»).
2. **No tasks on databases or Kafka; cut repetitive, low-value, less related tasks** – 12-17 21:32:
   «על Kafka לא צריך משימה». DB/Kafka chapters are reading-only.
3. **GameDay with scripts, not a person breaking things** – 12-17 21:34: «תיצור סקריפטים שעושים את זה ...
   ולא תלוי בן אדם». Two parts – 21:35: «חלק תקלות אמיתיות ... חלק GameDay תיאורטי». Theory = SANset's own
   game-day cases; practical scripts break **one specific object** and restore it – 22:11: «לא בא לי שתדפוק
   את כל הvc או כל הpowermax». Must include a PowerMax practical scenario – 12-18 10:43.
4. **The team tool is called "קופה ראשית"** – 12-17 22:09: «שים לב אומרים קופה ראשית».
5. **Every task clear, doable, logical; any required setup or fault is written out or scripted** –
   12-17 22:11.
6. **No term before it is explained; clear readable Hebrew** – 12-17 22:11: «שלא יוצא מצב שאתה מדבר על
   מושג שלא מובן ולא הסברת אתו».
7. **No PSA content** – 12-17 22:12: «תוריד psa מvc».
8. **No ESXi commands, no esxcli; vCenter UI (and vROps) only** – 12-17 22:12: «אני לא יכול להריץ פקודות
   על הesx לא יכול להשתמש בesxcli יכול דרך הui של vceneter».
9. **No NVMe over TCP in the NetApp part** – 12-18 10:45 (voice). NVMe/FC stays.
10. **No "ask people" trivia (TiB vs TB); everything real; tasks in the right place; enough coverage;
    more deep research questions** – 12-18 10:45 (voice).
11. **No table-filling / generic theory ("RAM table", "cache table"); practical deep questions on
    NetApp, PowerMax, PowerFlex, MDS, vCenter** – 12-18 10:46: "This is stupid for me".
12. **Term-research tasks exist** (12-18 10:47) and must be **just the list of term names** – 12-19 16:27:
    «פשוט שמות המושגים ולחקור עליהם».
13. **Hands-on lab after each part, monitoring investigation, end-to-end paths, a mentor exam to pass
    after each main subject (MDS, PowerMax, PowerFlex, NetApp, OpenShift); vRO mention only** –
    12-18 10:51 (voice): "It need to be after each part", "In a VRO, we don't touch, but we need to know
    it exists".
14. **Trainee sees no times or time frames** (and since 12-20 11:21, topics instead of stages: «תרשום נושאים») – 12-18 12:09: «גם מהצד של הנחפף תוריד זמנים וכאלה ופרקי
    זמן». Plan = "שלב 1–10"; SANset groups = "סט 1–4"; hours stay manager-only.
15. **Estimates assume a capable infra person** – 12-18 12:09: «תחשוב שהם יודעים טיפה ולא טיפשים».
16. **Remove only theoretical fault investigations; keep other theory** – 12-18 22:44: «לא להוריד כל
    התאורטיות רק תחקיר תקלה תיאורטי» (overrides his 22:42 wording).
17. **A task may rely only on its own chapter and earlier chapters** – 12-19 15:07.
18. **Each task lives in its own subject's chapter; no paper task that a lab does** – 12-19 15:33:
    «zone לא בmds ולמה צריך ליצור zone על הנייר אם יש מעבדה».
19. **Lab tasks use his real chains NetApp/PowerMax → MDS → UCS FI → ESXi** – 12-19 15:34.
20. **Linux in the lab is a VM on that ESXi (NetApp via MDS), no Linux FC HBA; OpenShift uses PowerFlex
    CSI, no FC workers** – 12-19 15:55.
21. **Production Trident is NVMe/TCP, no Trident lab (read-only tasks)** – 12-19 16:08.
22. **"NAA" = only the LUN identifier; first hex digit of a WWN = "סוג ה-WWN"** – 12-19 17:20/17:22.
23. **Exposure is shown with every real object in order (incl. LUN and LUN mapping)** – 12-19 17:23:
    «בחשיפה אל תשכח lun lun mapping».
24. **Fewer tasks that need the mentor to prepare things; the trainee does the setup** – 12-19 16:41.
25. **Ask Peleg before removing any task he hasn't marked "no"** – working rule kept in channel memory
    from the 12-19/12-20 rounds (applied when Claude asked about mds-2 and paas-1); not a quote.
26. **MDS: no checkpoint / pending-diff / copy run start when exposing a new host** and **PowerMax and
    NetApp fully separate** – these rules predate this channel (from his earlier chat); they were
    carried in memory and applied throughout (e.g. the MDS lesson has "בלי checkpoint ובלי copy run
    start"). No date or quote in the sources.

System and lessons
27. **Self-hosted end-to-end system with trainee and mentor views, status, submissions, many trainees,
    runnable scripts** – 12-17 22:19, option chosen 22:23: «הראשונה».
28. **Two roles only: one manager = the only חופף (admin / 123) who creates trainee accounts; keep it
    simple; professional, very readable for long hours** – 12-18 11:00 (voice): "Make the system you
    did a little bit simpler, more stupid".
29. **Trainees submit documents/answers; mentor sends corrections, comments, highlights, also on exams**
    – 12-19 18:12.
30. **Lessons: 3D where clearer, light for a Windows 10 CPU-only PC, everything inside Chrome, nothing
    to install** – 12-19 16:57 «רוצה 3d אם יהיה ברור יותר», 17:26 «זה מחשב רגיל בלי כרטיס מסך cpu windows
    10 תגרום לזה לעבוד טוב ותבדוק אצלך», «ולא רוצה אפליקציה חיצונית שהכל יופיע בתוך chrome».
31. **Lessons for all main subjects, inside the course site** – 12-19 17:41, 18:11.

Way of working
32. **Parallel agents, polish, review until nothing significant is left** – 12-17 21:43 (English),
    22:31: «תעבוד בלי הפסקה ... הכי מקצועי שיש».
33. **Be efficient; don't waste tokens; one package build at the end; short reports** – 12-19 20:52:
    «אל תבזבז סתם טוקנים תיהיה יעיל וחכם».
34. **Everything is offline / air-gapped** (their environment has no internet): no CDN, external fonts or
    network calls in the system, diagrams or lessons.

---

## 4. Rejected, deferred, unanswered, untested

### 4.1 Rejected or reversed
- **Required/optional split of tasks** (12-17): replaced by actual cuts at his request.
- **Building the system on claude.ai** (12-17 22:19): rejected for a self-hosted app (option 1).
- **ai-studio-skill (scrolltide)** (12-19 16:55): rejected – marketing-site animations, internet
  dependencies, 35 files, no system diagrams.
- **2D-only lessons** (12-19): first NetApp lesson was 2D; reversed to 3D on his request.
- **Phone version of the end-to-end lesson** (12-19 19:07): cancelled by him at 20:52.
- **Removing all theoretical tasks** (12-18 22:42): corrected by him at 22:44 to fault investigations only.
- **Removing all 16 fundamentals/FC tasks** (option 1 on 12-19 16:42): he chose only his "no" ones.
- **Separate mentor role and multiple managers** (in 1.0.x): removed for two roles.
- **Old PSP GameDay runner**: removed and not brought back (PSA/PSP rule).

### 4.2 Questions asked and never answered
- Merge overlapping investigation tasks to ~200–220 (asked 12-18 11:44, repeated three times). Never
  answered; later his own cuts brought the count to 230.
- Do they have OCI and NDFC at all? Which Unisphere/PFMP 4.6.2/AIQUM/NDFC menus and PowerMax REST
  fields are right? Is PowerFlex CSI supported on OpenShift 4.22 (his version text)?
- Lab facts to confirm (12-17): 2 fabrics, 4-node ONTAP cluster, 3 PowerFlex servers (note: the
  PowerFlex lesson shows 6 SDS servers in 3 fault sets), PowerFlex Manager setup steps, OpenShift fault
  setup steps, PowerFlex CSI YAML fields.
- The unclear phrase «הרבה יותר מדי נראה בלי» (12-19 16:41) was never clarified.

### 4.3 Never tested
- **GameDay scripts and runners against real systems** – only dry-run / mocks / simulation. Lines marked
  VERIFY in the scripts need checking in the lab. Real runs are off by default.
- **OpenShift install**: image build and `oc apply -k deploy/openshift/` never tried.
- **Mentor review screen (1.2.0) in a real browser** – only automated tests.
- **Course site look and dark mode** in a real browser (12-17/12-19 reports say checked from code only).
- **Marking page on a phone** (12-19 16:24).
- Diagrams in a real browser (12-19 17:05).
- 1.1.0 note: one system test needs a site copy at a fixed path (`/home/user/src-artifact-final/index.html`);
  the content thread created a local copy to run it rather than changing the test.

### 4.4 Open problems now
- **Peleg's complaint (12-20 08:46): the site's buttons don't click / don't work well, and the design
  isn't "wow"** («הכפתורים לא לחיצים לי ולא עובדים לי טוב והעיצוב של האתר לא וואו»). Not investigated;
  this is the first job in the new environment (real-browser pass with Playwright, then a redesign of
  both sides). Which site he meant (the claude.ai course site, the demo, or both) was not asked.
- **The demo is behind**: it has two roles, exams and no-times, but not submissions/review (1.2.0),
  the lessons or the content rounds after 12-18 (it was updated last on 12-18).
- **Who built 1.2.0**: the system thread reported building it (23:08) and so did the content thread's
  report; a separate cross-session note also says the content thread built 1.2.0 from the shared tree.
  Either way, 1.2.0 contained both the submissions feature and the lessons, and 1.2.2 supersedes it.
- Plugins in `.claude/settings.json` need internet to install.

---

## 5. Glossary of project terms

| Term | Meaning in this project |
|---|---|
| **חופף** | The mentor. In the system: the single manager account (default `admin` / `123`). |
| **נחפף / נחפפים** | Trainee(s). |
| **חפיפה / חפיפות** | Onboarding (the course / the project; also the channel's name). |
| **שלב N** | One of the 10 stages the trainee sees instead of weeks (manager sees hours/weeks). |
| **סט 1–4** | The four SANset theoretical GameDay groups (easy → hard, no hints at the end). |
| **GameDay** | Fault drills. Practical: a script breaks one lab object, the trainee finds and fixes it, a restore script undoes it (dry run first, allow/deny lists, audit). Theoretical: SANset game-day cases. 11 practical scenarios now (10 + PowerMax). |
| **SANset** | The team's own tool (also replaces "DII" per their notes); has a LUN page and its own game-day cases used for the theoretical GameDay. |
| **קופה ראשית (kuparashit)** | A team tool with its own chapter (its source was in their git; mistakenly written "כופה" before 12-17). |
| **PaaS** | Team tool/process with its own chapter; task paas-1 has the trainee check Claude's answers about a datastore. |
| **קלאסטר הבדיקות (esxcluster test)** | The 2 lab ESXi the trainee exposes storage to, both of them (replaced "host החפיפה = esx03" on 12-20). |
| **שרשראות ה-lab** | Peleg's lab paths NetApp or PowerMax → MDS A/B → UCS FI → ESXi; plus OpenShift with PowerFlex CSI. |
| **חקירה על הנייר** | Former task type: written fault scenario with no system. Removed 12-18. |
| **תיקי חקירה 1–14** | Case files built on real outputs/screens, half from real incidents. Kept. |
| **משימת מעבדה / Lab** | Hands-on task in the lab; lab chapter after each part. |
| **מבחן חופף** | Mentor exam after MDS, PowerMax, NetApp, PowerFlex, OpenShift. Chapters `mds-exam`, `pmax-exam`, `ontap-exam`, `pflex-exam`, `ocp-exam`; 3 parts each, part 3 "לפי החלטת הבוחן" (optional); 11 mandatory parts gate the next chapters. Seed `mode: "exam"`, `kind: "task"`. |
| **חקר מונחים** | Term-research task: a list of term names, the trainee researches and explains them to the חופף. |
| **סימונים (marks)** | Peleg's per-task marks: relevance `ok`/`half`/`no` (רלוונטי / חצי חצי / לא רלוונטי), quality `good`/`wording`/`bad`, and a note. `archive/artifacts/task-list/marks.json`. |
| **סוג ה-WWN** | First hex digit of a WWN. Never called NAA. |
| **NAA** | Only the LUN identifier: NetApp `naa.600a0980…`, PowerMax `naa.60000970…`. |
| **data-h** | Per-task hours field in the site (manager-only use). |
| **הכל מתחבר** | The end-to-end chapter (lab chains lesson and diagram). |
| **Package / חבילת התקנה** | `onboarding-system-X.Y.Z.tar.gz` + `.sha256`, built by `tools/make_bundle.sh` in the system source. |
| **Demo / הדגמה** | The in-browser demo of the system (`demo/`). |

## 2026-12-22: learning research and simulations (1.11.0)

Peleg (05:46): research how people learn and come to love a subject, apply it without the trainee noticing, stay professional and serious, keep the questions and the reading, and look for more demonstrations like the 3D lessons. Done: `docs/improve/learning-research-2026-12-22.md`, 8 simulations, an open question at the end of 55 chapters. No task text changed. Also fixed: the demo's story was incomplete when opened in the early morning.

## 2026-12-27: Peleg's answers, shorter tasks (1.12.0)

Peleg answered a105 to a109 and asked (15:36 to 15:40) to continue without field stories, to cut long tasks to their main point, to say where Linux is used, and to create fewer datastores and other objects. Done: `docs/questions/decisions-2026-12-27.md`. No task was removed (still 149). The GameDay 02 scenario got `port_type` (`array` or `host`), because it used to refuse NetApp ports.

## 2026-12-27: three more simulations (1.13.0)

After "continue" (15:36) the next simulations from 1.11.0's list were built on 1.12.0: `snapshots` (NetApp 3), `fc-login` (Fibre Channel 3) and `pvc-stuck` (OpenShift 2). They start from a symptom, unlike the 3D lessons that walk the normal order. The `write-cache` step about a lost controller now says "some arrays" move to write-through. No task text changed.

## 2026-12-27: mentor-only skip (1.14.0)
Peleg 15:43: «ותוסיף לחופף דרך להביא לנחפף לדלג על שאלות ומבחנים וכזה ולנחפף שלא יהיה דרך».
- Table `skips`; routes `POST /api/manager/trainee/:uid/skip` and `/unskip` (also `DELETE .../skip`), MANAGER only, trainee gets 403. Audit `skip.add/remove`, trainee notified.
- A skipped task counts as done in progress, is never the next step, shows "פטור (החופף)" with the mentor's note. A skipped exam counts as passed and opens the next topic; a pending exam request leaves the queue. Reading the chapter is still required. An approved answer stays approved.
- Mentor trainee page: card "משימות ופטורים" with skip/undo per task, exam part and chapter, own confirm dialog and optional note.
- Demo backend mirrors it. Tests: unit 222, mentor_flows 316, trainee_flows 338, demo 643, site_clicks 102 (drawer check now waits for the route).

## 2026-12-27: no daily debrief, cleanup (1.14.1)
Peleg 16:16: «תוריד את התחקיר יומי עם החופף ותסדר דברים שלא יהיה רשום סתם». Daily debrief removed from the course (answers go in the submission; the mentor reviews there). GameDay debriefs and postmortems stay. Filler and leftovers removed on both sides; list in docs/improve/cleanup-2026-12-27.md. 149 tasks.

## 2026-12-27: simpler mentor side
Peleg: «הצד חופף יותר מדי מסובך ומסורבל ... וכל פעם למלא הכל ... יותר מדי טקסט לא אפשרי לעבוד עם זה». Home is one list "מה מחכה לך" with direct actions; review and exam decide in one click; rare fields closed under "עוד"; trainee page is one progress line, what waits and tasks by topic; add trainee has 3 fields; nav "בית". Words on screen down 60-95% per job. Before/after in docs/improve/mentor-simplify-2026-12-27.md. No API change. Tests: unit 223, ui_smoke 250, trainee_flows 338, mentor_flows 321, demo 643, demo walk 99.

## 2026-12-27: simpler mentor side, SANset without activation (1.15.0)
Peleg 16:29: «הצד חופף יותר מדי מסובך ומסורבל ולמה אני צריך להפעיל לו את sanset ... יותר מדי טקסט».
- gameday_theory (SANset) tasks are ordinary tasks; `POST /api/drills` refuses them. The trainee sees "תרגול ב-SANset" with one line on where to click; it opens with the normal topic gating (GameDay chapter).
- Lab drills (gameday_hands): "תרגיל lab" dialog (scenario only, target auto) → drill page with dry run and break on the same screen (typed confirmation kept) → one-click end "נפתר / לא נפתר" (`POST /api/drills/:id/end`, `drills.result`); restore closes the drill. Before a drill starts, the trainee sees only the lab task's title. GameDay tabs: תרגילים / היסטוריה / מתקדם.
- Mentor screens simplified (docs/improve/mentor-simplify-2026-12-27.md).
- Tests: unit 226, ui_smoke 254, trainee_flows 348, mentor_flows 333, demo 659, walk 105, site_clicks 102.

## 2026-12-28: the checklist photo (1.16.0)
Peleg sent a photo of two pages (improvements to the onboarding, and a BLOCK topics checklist) and asked «יש לך כל מה שרשום פה כשאלות וחומר?», then «אז תכניס ותעשה מה שצריך אחרי זה תגיד לי מה צריך ממני». Line by line in docs/questions/checklist-photo-2026-12-28.md.
- 7 new tasks (156): ontap-nas-1, ontap-lab-19, pmax-family-9, powermax-19, mds-19, mds-lab-19, pflex-lab-19. 9 new self-check questions.
- System: a target date per topic for each trainee, seen by the mentor only.
- Tests: unit 227, ui_smoke 254, trainee_flows 348, mentor_flows 333, demo 659, walk 105, site_clicks 102.

## 2026-12-28: Peleg's answers to the open items (1.17.0)
- Added: why no port-channel to NetApp (NetApp 1, self-check, ontap-6 question 3), the DC visit (ucs-19), permissions in Groupy and Pandora (first day), NVMe/TCP against NVMe/FC (NetApp 6, ontap-nvme-19), one VM that floods a shared datastore (ontap-lab-20), datastore sizes 10TB and 2TB, a focused PowerMax reading list. 159 tasks.
- Corrected: the course said Host I/O limits are used in production (a36). Peleg now says there is no QoS in the SAN today, so pmax-lab-3 and ontap-lab-8 work with or without an existing limit.
- Corrected: vSphere 8 removed "Limit - IOPs" from Edit Settings (Broadcom KB 414103). The course says so wherever the field appears, GameDay 09 included: on vSphere 8 the trainee can't see or fix it in the UI. The lab's vCenter version is not known.
- Tests: the same counts as 1.16.0, all pass.

## 2026-12-29: the AI inside the network can edit the course (1.18.0)
Peleg 11:56: «I want the ai inside my network to be able to work with this and change things and text and add more data he knows». Which AI it is was not known, so nothing depends on one tool.
- `system/AGENTS.md`: the guide for that AI (course work, code work, limits, merging a new version). A root `AGENTS.md` points to it.
- `system/tools/course.py unpack | check | pack`: the exported course as one small file per chapter and task, pictures apart. `check` reports unclosed tags, HTML the system would drop, broken links, missing files and misplaced tasks, with the file name.
- The import preview lists every new or edited chapter and task with the lines that go out and come in.
- Fixed: the JSON export did not mark the optional exam parts. Their titles saved them; a retitled one would have become required after loading the file back, and locked the next topic.
- The AI gets no access to the live system: a person downloads the content and approves the new file.

## 2026-12-29: the internal AI checks trainees' answers (1.19.0)
Peleg 12:12: «And check theנחפפים answers and return them result?» Read as: the result goes straight to the trainee, with no step for the mentor.
- `ai_check.py`: any internal server with a chat-completions API, set in the ConfigMap. `python3 -m onboarding ai-test` checks the connection.
- Left for the mentor: exams, lab drills, answers with files, tasks without mentor notes, and anything the AI is not sure about. The mentor can change every AI decision.
- Not tried with a real model: which AI they have is not known.

## 2026-12-29: the course text humanized (1.20.0)
Peleg 12:12: «And use humizier skill on the text». Read as the public humanizer skill (github.com/blader/humanizer, 5.0.2) on the Hebrew text. The skill is for English, so it was applied by intent. 1.19.0 is the AI check of trainees' answers.
- All 78 chapters and 159 tasks were read; about 850 passages changed, plus 31 strings in 14 of the 19 interactive lessons. The system's own screens were scanned and left as they are.
- Changed: closing lines and run-ups, "=" and "→" used as words, clipped fragments, decorative bold and heading taglines, translated-sounding Hebrew. Fourteen h2/h3 headings are shorter.
- Not changed: facts, numbers, commands, code, links, ids, box titles, task titles and self-check questions (review marks are keyed by their text).
- Rules for next time: `docs/questions/task-style-2026-12-20.md` items 21 to 26, and `system/AGENTS.md`.
- Upgrading does not replace the course in an installed system: load `seed/content.json` in ניהול › תוכן.
- Tests: the same counts as 1.19.0, all pass.
- Possible content errors found while reading, left as they were: `docs/questions/content-check-2026-12-29.md`.

## 2026-12-29: Claude Code connects over MCP (1.21.0)
Peleg 12:24: «And can't I use this as mcp for Claude code?», and 12:25 «Yes»: Claude Code is the AI inside their network.
- `/mcp` on the system itself, nothing to install: read and search the course, edit it, write new tasks and chapters, check waiting answers. One key, made and cancelled in ניהול › תוכן.
- Course changes are a draft. The manager sees the changed text on the same screen and approves or deletes it.
- Answers go back to the trainee at once, with the limits of 1.19.0. The chat-completions server is not needed with Claude Code.
- Tested with the real Claude Code client (2.1.358) in its current and earlier protocol, with a scripted model. Not tried with a real model's judgement.
- Tests: 260 unit/API, 254 UI smoke, 342 mentor and 348 trainee browser checks, 661 demo backend, 105 demo walk, all pass.

## 2026-12-29: content errors fixed (1.22.0)
Peleg 12:48: «Yes fix what needed and merge», on the list in `docs/questions/content-check-2026-12-29.md`.
- All the listed places were checked and fixed, in 17 chapters. The same file says what each one says now, and against which source it was checked.
- One more, found on the way: 32GFC uses 256b/257b encoding, not 64b/66b (`fc-phys` table).
- No task, title or self-check question changed, so review marks and progress stay.
- Only course content changed. An installed system gets it by loading `seed/content.json` in ניהול › תוכן.

## 2026-12-29: SANset in the PaaS chapter (1.22.1)
The SANset chapter said PaaS connects Claude to SANset, and the PaaS chapter did not list it. Peleg 13:21: «Connected».
- `paas`: SANset is in the diagram of MCP servers. `sanset`: Claude in PaaS is in the diagram's list of users.
- Course content only: load `seed/content.json` in ניהול › תוכן.

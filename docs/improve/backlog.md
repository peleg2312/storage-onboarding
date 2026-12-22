# Improvement backlog: understanding and motivation (loop 1 of 10, 2026-12-21)

Goal (Peleg): a newcomer understands, wants to keep going, and wants to learn the most.
Constraint: Peleg is marking every task on the review page now, so **task bodies (`div.ex`) are not touched**. Everything below works on the chapter material around the tasks, or on the site and system UX.
Binding rules kept: no times, durations or "שלב" for the trainee; offline, no CDN; Block palette (black, white, grey, red only as accent); short plain Hebrew, no em-dashes; no term before it is explained.

## What the walk found (new storage engineer, site/index.html)

- **Long silent stretches.** 29 of 78 chapters have no task at all. The newcomer reads 4 heavy chapters in a row (disks, storage-types, array, scsi) and later 8 in a row (fc-names through k8s-basics) without one moment of checking himself. Progress on the home page only counts tasks, so all that reading shows as "0".
- **"Why do I care?" is missing at the top of most chapters.** Openings say what the chapter covers ("הפרק הזה מסביר..."), not what problem at work it solves. The best line in the course is the PowerMax EM story ("מתוך תקלה: ראינו EM ב-87% busy..."): a real event, a wrong guess, a lesson. There is only one like it.
- **Recaps are rare.** Only 15 chapters have a summary block ("מה זה אומר עלינו" style). Most end with "חיבורים: הבא...".
- **The first chapter (start) front-loads rules.** Level table, tag legend, exam flow, a 10-row topic table full of not-yet-explained terms, "Boss fight". It is all correct, but a newcomer meets structure before he meets anything interesting.
- **Mid chapters are dense reference** (powermax: emulations table, tracks/cylinders, NAA decoding) with few "try to predict" moments. Good material, little activation.
- **Lab chapters are clear on safety** (the "שימו לב" box in mds-lab is strong) but don't show "what you have built so far" in the rolling lab story, so the newcomer can lose the thread between chapters.

## Evidence used (short)

- Retrieval practice (low-stakes self-testing) beats re-reading for long-term retention, including in adults and applied settings; Dunlosky et al. 2013 rate practice testing and distributed practice "high utility". Feedback after the attempt adds to the effect.
- Pretesting / prediction questions before reading improve learning of the targeted material (pre-question effect), and a clear information gap ("why did X happen?") raises curiosity (Loewenstein).
- Worked examples help novices most; fade them as expertise grows (expertise reversal, Sweller, Kalyuga).
- Interleaving and spacing: mixing earlier topics into later review improves discrimination between similar concepts (e.g. PowerMax MV vs NetApp igroup).
- Self-determination theory: intrinsic motivation grows with competence (visible mastery), autonomy (choice, "why"), relatedness (team, real stakes). Points/badges/streaks can crowd out intrinsic motivation (overjustification) and streak guilt is a known misuse pattern. So: no streaks, no timers, no leaderboards.

Sources: Adesope et al. 2017 meta-analysis on practice tests (Rev. Educ. Res.); Dunlosky et al. 2013, Psychological Science in the Public Interest (https://www.psychologicalscience.org/journals/pspi/1529100612453266/); Agarwal/Roediger summaries (https://journals.sagepub.com/doi/10.1177/1475725717695149); pretesting (https://pmc.ncbi.nlm.nih.gov/articles/PMC7618219); Loewenstein, information-gap curiosity (https://www.cmu.edu/dietrich/sds/docs/loewenstein/WickCandleLearning.pdf); worked example and expertise reversal (https://en.wikipedia.org/wiki/Worked-example_effect, https://pubmed.ncbi.nlm.nih.gov/21443379/); SDT at work meta-analysis (https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12887546/); gamification misuse (https://arxiv.org/pdf/2203.16175).

## Ranked backlog

Effort: S = one sitting, M = a few chapters or one UI feature, L = whole course. Type: C = chapter content, U = site/system UX.

### (a) Chapter material

| # | What | Where | Why / evidence | Effort | Type |
|---|---|---|---|---|---|
| 1 | **"למה זה חשוב לך בעבודה" box** under the chapter's first paragraph: 2–3 bullets, each a real request or symptom the chapter lets you answer ("לקוח ביקש 10TB וקיבל 9.1"). Class `box note why`. **Done for disks, storage-types, array.** Roll out to every chapter, task-less ones first. | all chapters | Relevance and autonomy (SDT): the reader knows what he gains. An information gap at the top raises curiosity. | M | C |
| 2 | **"בדוק את עצמך": 3 questions with folded answers** before "חיבורים". Questions ask why/what-happens, not trivia; answers are 2–3 sentences from the chapter. Not counted, not graded. **Done for disks, storage-types, array.** Next: scsi, protection, fc-names, fc-login, fc-flow, fc-design, ip-storage, linux, virt, k8s-basics (the silent stretches), then all others. | all chapters | Retrieval practice with immediate feedback; fills the silent stretches. | M (per 10 chapters) | C |
| 3 | **"סיפור מהשטח" box**: one real incident per main chapter, told as symptom, first wrong guess, real cause, lesson (like the PowerMax EM note). Ask Peleg for 10–15 real incidents (one line each is enough). | mds, congestion, powermax-ops, pmax-perf, ontap-ops, ontap-perf, powerflex-ops, csi, ocp-trouble, vmware | Stories are remembered and create curiosity; real stakes ("this broke production"). | M (needs Peleg's input) | C |
| 4 | **Prediction prompt inside the chapter**: one "לפני שממשיכים: מה לדעתך יקרה אם...?" line before a key mechanism, with the answer in the next paragraph (no folding needed). E.g. before "מה קורה כשה-cache מתמלא", before RSCN, before credits / slow drain. | array, fc-login, fc-flow, multipath, protection | Pretesting effect: guessing first improves learning of exactly that point. | S | C |
| 5 | **"מה תדע לעשות אחרי הפרק"**: 3 can-do lines at the top of each topic's first chapter ("לקרוא NAA ולדעת מאיזה מערך הוא", "להסביר למה zone מכיל שני fcalias"). Matches the milestone row in start. | first chapter of each topic | Clear goals and visible competence (SDT); turns the milestone table into something personal. | S | C |
| 6 | **Recap "במשפט אחד"** block at the end of chapters without one: 3–4 lines, the ideas to keep. | the 63 chapters without a recap | Summaries help the reader consolidate; pairs with the self-check. | M | C |
| 7 | **Lab state box "מה כבר בנוי אצלך"** at the top of each lab chapter: what the rolling lab story already has (zones toward NetApp and PowerMax from MDS 5, datastore from VMware 3, ...), and what this chapter adds. Outside the task elements. | mds-lab, vmware-lab, pmax-lab, ontap-lab, pflex-lab, ocp-lab | Keeps the one-story lab coherent (rolling-lab decision); reduces "how does this connect" confusion (Peleg's note on mds-lab-3). | S | C |
| 8 | **Annotated worked example of a real output** before the first lab of a topic: one `show flogi database` / `show zoneset active`, one Unisphere masking view screen, one `lun mapping show`, with each line explained. Then the tasks fade the support. | mds-concepts or mds, powermax, ontap, powerflex-ops | Worked-example effect for novices; the tasks then become the faded practice. | M | C |
| 9 | **Interleaved review at topic start**: 2 questions from earlier topics at the top of each topic's first chapter, folded answers ("ב-PowerMax זה masking view. מה המקביל ב-NetApp, ומה שונה?"). | first chapter of PowerMax, NetApp, PowerFlex, OpenShift | Spacing and interleaving; helps tell similar concepts apart across arrays. | S | C |
| 10 | **Lighter start chapter**: open with "מה הצוות עושה" and the path map, put the level table, tag legend and exam flow in folded `details` ("איך בנויות המשימות"), drop jargon from the first screen. No content lost. | start | First impression; less load before the first real idea (cognitive load). | S | C |
| 11 | **Glossary links on first use** of a term in each chapter (link to the glossary entry). | all chapters | Lowers the cost of forgetting a term; supports "no term before it's explained". | M | C |
| 12 | **Mini path diagram at the top of product chapters**: the hero map (VM → ESXi → FI → MDS → array) with this chapter's box highlighted. Reuse the `.fl` / `.nd.hi` diagram classes. | mds-intro, ucs, vmware, powermax, ontap, powerflex, csi | Concrete before abstract: the newcomer always sees where he is on the real path. | M | C |

### (b) Site and system UX

| # | What | Where | Why / evidence | Effort | Type |
|---|---|---|---|---|---|
| 13 | **"קראתי" mark for chapters** on the site (the system already has read marks). Home and nav progress count chapters read plus tasks done, so the silent stretches show progress. No dates, no times. | site JS (`cnt`, `pdn`, `drawHome`, `drawNav`) | Visible progress and competence; today 29 chapters always show nothing. | S | U |
| 14 | **"הנושא הושלם" summary** when every task of a topic is marked: a calm card on the home page listing the topic's can-do lines (#5) and the next step. No confetti, no points. | site home, system trainee home | Mastery made visible (SDT competence) without extrinsic rewards. | S | U |
| 15 | **Review page "חזרה"**: all self-check questions of topics already finished, shuffled, answer behind a button. No score, no streak. | site (new hash route), later system | Spaced retrieval across the course. | M | U |
| 16 | **Next-step link** on the home page: "להמשיך: <chapter>" pointing to the first unread chapter (uses #13), not only the first chapter with open tasks. | site `drawHome` | Removes "where was I"; the system already has "להמשיך מאיפה שעצרת". | S | U |
| 17 | **Self-check style**: a light numbered question list (`details.sc`), so questions read as one block and the open answer stands out. Same look in `system/.../content.css`. | site CSS, content.css | Readability over long sessions. | S | U |
| 18 | **Search shows glossary hits first** and matches English terms with their Hebrew explanation. | site search (`idx`) | Faster lookup when a term is forgotten. | S | U |
| 19 | **Mentor feedback is the strongest motivator; make it visible**: on the trainee task card show the mentor's last note at the top, and "תוקן" when a resubmission addresses it. | system trainee.js | Immediate, specific feedback drives learning; relatedness with the חופף. | M | U |

### Do not do

Streaks, daily goals, timers, countdowns, leaderboards, points or badges for reading. They push extrinsic motivation, and timers break the rule that the trainee sees no times.

## Done in loop 1

- Items 1 and 2 for the first three content chapters (disks, storage-types, array): a "למה זה חשוב לך בעבודה" box (`box note why`, existing style) and "בדוק את עצמך" with 3 folded questions (`details.sc`). No task touched; 149 tasks, seed and `content/` regenerated.

## Done in loop 2 (part A)

- Item 10: start is lighter. It leads with the team and a path diagram (array, MDS, UCS, ESXi, VM, plus one line on OpenShift and PowerFlex) and a short "איך מתקדמים". The parts table, chapter and task structure (levels, tag legend), exam flow and topic order are folded in `details.more`. Nothing removed.
- Items 1, 2 and 5 for scsi through vmware-lab (24 chapters, all of Foundations, FC, Linux/virt/k8s, MDS and VMware): "למה זה חשוב לך בעבודה" (`box note why`), "מה תדע לעשות אחרי הפרק" (`box link can`, 3 lines) right after it, and "בדוק את עצמך" (3 folded why/what-happens questions). The self-check sits before the chapter's tasks (before "משימות", "איך עובדים במשימות ה-lab" or "לפני המשימות"), or before "חיבורים" when there are no tasks. mds-exam has why and can-do only. Can-do lines also added to disks, storage-types and array.
- No task element touched (149 tasks identical). Seed and `content/` not regenerated in this part.

## Done in loop 3

- One markup for the can-do box: `box note can`, always right after the chapter's h1 (70 chapters). The why box (`box note why`) follows the opening paragraph (or the opening paragraph and its list, or directly after can-do where a chapter has no opening paragraph).
- Styles in the Block palette for `.box.note.can` (white, grey edge, check marks), `.box.note.why` (grey, thin red edge) and `details.sc` (grey card, answer with a grey rule): last layer of the site CSS, and `system/tools/content_extra.css` (appended by hand to `content.css`, since a full rebuild of content.css would pull other unrelated site changes).
- Item 7: "מה כבר בנוי אצלך" (`box link built`: already there / this chapter adds / at the end) after the why box in mds-lab, vmware-lab, pmax-lab, ontap-lab, pflex-lab, ocp-lab.
- Item 8: one "דוגמה מפוענחת" before the tasks of each of those chapters: show zone name + show zoneset active (smart zoning), a NetApp LUN's device and Paths in vCenter, a masking view in Unisphere, igroup show + lun mapping show, scli --query_volume, oc get pvc / pv volumeHandle / volumeattachment. Each with 5–6 "מה רואים כאן" lines; formats marked "check on the system" where unconfirmed.
- Rule fixes outside tasks: no durations ("בדיקת בוקר (15 דקות)", "15 הדקות הראשונות", "עדכון כל X דקות", "יותר משעתיים", minutes-based scoring in cases and GameDay), pflex-lab tables use "צעד" / "מה מגדירים" instead of "שלב", MDS upgrade "fabric אחד, אימות, ורק אז השני" worded as good practice, not a company rule.
- Tasks unchanged (149, identical to the seed). Seed and `content/` not regenerated.

## Done in loop 5 (UX: progress and mastery made visible, no gamification)

- Item 13, site: "קראתי את הפרק" bar at the end of every chapter (`#rdbar`, kept as `done["r:<id>"]`). Reading counts: topic cards, the parts list, the side nav and the drawer show chapters read (a small check per chapter) next to tasks marked; the home line says "קראת N מתוך M פרקים". A topic card opens its first chapter not read or with tasks open. System: the read bar now says "קראתי את הפרק" and that it counts toward the topic (reading already counted in `topic_progress`).
- Item 14, both: when the last chapter or task of a topic is done, a calm "סיימת את הנושא X" card: what you can do now (the chapters' can-do lines, one from each chapter first, up to 6, the rest folded) and a button to the next topic (or "opens after the exam" when it is locked). In the reader it takes the place of the read bar; on the home it stays until closed (kept per browser). System API: `POST /api/my/read/:cid` returns `topic_done` when that mark finished the topic, `GET /api/my` returns `topic_done` (the latest finished topic). Mirrored in the demo backend.
- "בדוק את עצמך", both: under an opened answer a small "ידעתי / לא ידעתי" that only the trainee sees (localStorage, never sent, never graded); "לא ידעתי" shows "חזור לזה" on the question line.
- Item 16 and the exact place: the system saves the block of the chapter at the reading line and the offset inside it (`/api/me/last` `block`, `off`), and "להמשיך מאיפה שעצרת" opens there (`?b=&o=`), not only at the section. The site keeps the same place per browser and its home shows "להמשיך מאיפה שעצרת" plus the first chapter not read.
- Not done: streaks, points, timers, leaderboards (on purpose). Pre-existing: demo `test_backend.js` has 2 date-dependent failures in the seeded queue order (on Mondays `wd(1)` is yesterday, so omer's seeded answer lands before yael's exam request); they fail the same without these changes.

## Loop 6: fresh newcomer walk (start, disks, scsi, multipath, fc-login, fc-design, mds, mds-lab, vmware, powermax, pmax-lab, ontap, powerflex, csi, ocp-lab)

Read in order as a day 1–10 storage engineer. Task elements not touched (149 tasks identical in the converted JSON).

### Findings

1. **The new boxes say the same thing 3–4 times.** Prediction answer, the paragraph after it, the recap and a self-check often carry one fact (ALUA non-optimized in multipath; WP per device in powermax; FC LIF in takeover in ontap; Bronze 6ms in pmax-lab). In powermax all 3 self-checks were copies of examples already worked in the chapter (same NAA, the WP story, the EM note). Retrieval on the identical example teaches little.
2. **Lab chapters repeat the rolling-lab facts.** mds-lab said "the zoning stays until the end of NetApp 7" six times (why box, built box, warn box, flow figure, work rules, connections) and described the lab topology three times. pmax-lab and ocp-lab had the same pattern (zoning stays; "the PowerFlex is operational, only PVCs" three times).
3. **Order of the end blocks was inconsistent.** From PowerMax onward (29 chapters) the recap and self-check sat after the tasks; in the first part they sit before. The reader got the summary after doing the work in half the course.
4. **mds-lab: the worked example came after the recap and self-check,** so the "end of chapter" blocks were followed by new material.
5. **The self-check intro line was the same 4-sentence paragraph in 66 chapters.** Generic, skipped after the second time.
6. **Contradictions with the course facts:** multipath said "we have all the array models" (we have PowerMax symmetric active/active and NetApp ALUA, no active/passive); vmware said NetApp is ALUA "in most versions" (ours is ALUA everywhere, a44); start said write access to production opens after the MDS lab (a3: production is read only); powerflex wrote "PFMP on Kubernetes (PFMP)" and gave the lab version 4.6.2 without saying it is the Manager version (core 4.5.x), next to a paragraph that warns about exactly this confusion.
7. **Terms before explanation:** ALUA in the scsi tables (explained two chapters later), masking in fc-login (only a word in brackets), RHCOS in csi, "תיק חקירה" in start.
8. **Missing picture for the login sequence.** fc-login is 8 abstract steps with addresses (FFFFFE, FFFFFC); a newcomer needs one everyday image to hang them on. Same for I_T_L in scsi.
9. **mds (MDS 3) is long and mixes daily work with reference** (setup/POAP, NPV conversion, upgrades, EPLD). A newcomer can't tell what to learn now and what to skim.
10. **csi listed the containers twice** (a short table, then the deep table a page later) and explained leader election three times. The recap of powerflex skipped Gen1 vs Gen2, the subject of the chapter title, while repeating the spare rule from the self-check.

Smaller: why boxes that repeat the can-do line or the intro paragraph (disks 3, fc-login 1, mds 3, ocp-lab 2–3); "ב<a>SCSI" without the hyphen before Latin link text (4 places).

### Fixed in this loop

- Self-checks rewritten where they copied the chapter: multipath q2 (queue_if_no_path), vmware q3 (rescan on one host, partial presentation; the ALUA one was the review box again), powermax q1–q3 (a new NAA to decode, adding a host to a cascaded IG, paths from PG × HBAs with zoning), pmax-lab q3 (Maximum without Real Time), ontap q2 (SLM and reporting nodes), csi q2 (Multi-Attach after a node failure, why Kubernetes won't detach, what we do without podmon).
- Prediction answers in multipath and fc-login shortened to the answer plus "in the next paragraph", so the explanation isn't given twice in a row.
- Duplicated lines cut: why bullets in disks, fc-login, mds, mds-lab, ocp-lab; the topology and "zoning stays" sentences in the mds-lab warn box and work rules; the zoning line in pmax-lab's cleanup rule; the "only PVCs" sentence in the ocp-lab built box; the first container tables in csi (replaced by a 3-sentence overview: controller, node, driver vs sidecars) and the third leader-election bullet.
- Recap and self-check moved before the tasks in 29 chapters (powermax through connect), as in the first part. mds-lab: worked example moved before the build-order figure, ahead of the recap.
- Self-check intro: the full instruction stays in disks; the other 65 chapters say "ענה בראש, ורק אז פתח את התשובה."
- Contradictions fixed: multipath (our models), vmware (NetApp ALUA), start (production read only, changes only in lab), powerflex (PFMP wording, 4.6.2 is the Manager with core 4.5.x).
- Terms defined at first use: ALUA in the scsi NVMe table, masking in fc-login, RHCOS in csi, תיק חקירה in start.
- Analogies (one line each): I_T_L as a letter (sender, building, apartment) in scsi; the FC login sequence as entering an office building (reception badge = FCID, tenant board = name server filtered by zoning, knocking on a door = PLOGI, agreeing on a language = PRLI) in fc-login.
- mds: an "איך לקרוא את הפרק" line saying what is needed now (NX-OS, ports, FLOGI, fcalias, zoning, host exposure) and what is reference (port-channels, NPV, logs, upgrades).
- powerflex recap: the spare line (already a self-check) replaced by the Gen1 vs Gen2 summary.
- Hyphen before Latin link text in 4 places.

### Still open

- mds (MDS 3) and csi are still very long. Fold the reference sections (setup, NPV conversion, upgrades in mds; "what sits on the node" and sidecar tuning in csi) into `details.more` "לעיון" blocks, as start does.
- start: the parts table still names chapters and tools a newcomer can't place yet (קופה ראשית, PaaS, Boss fight, כוננות צל, ועדה). A one-line gloss per row, or a link to each chapter, would help.
- vmware's opening paragraph is one long block (access limits, who does what, what comes next). Split into "what we can do in vCenter" and "what the VMware team owns".
- The other chapters not in this walk (performance, protection, capacity, fc-phys, fc-names, fc-flow, mds-intro, mds-concepts, congestion, ucs, the PowerMax/NetApp/PowerFlex middle chapters, trident, ocp-trouble) likely have the same repetition between predict, recap and self-check. Same check next loop.
- Recap and self-check still overlap in many chapters (the recap states the answer of a self-check). Rule for new boxes: recap = the 3–4 ideas; self-check = applying them to a new case, never the chapter's own example.
- Seed and `content/` not regenerated in this loop (chapter text changed, tasks identical).

## Loop 7: newcomer walk of the other 53 content chapters

storage-types through lab (everything not walked in loop 6). Task elements not touched (149 tasks byte-identical to the seed in the converted JSON).

### Findings

1. **Self-checks reused the chapter's own example almost everywhere.** In most chapters 2–3 of the 3 questions were the worked example of the text with the same numbers (performance 1ms/1,000 IOPS and the 5-minute graph, protection 10,000 IOPS 70/30 and 50 km, capacity the 120TB pool, fc-flow Host1/Host2 and 20 km, ip-storage ping 8972 and bonding, vmware-ops the two LUNs of the same size and 3×1000 IOPS, vmware-lab the 40-second spike), or the why box read back as a question (pmax-family, pmax-vmware, ontap-lab, ontap-nvme, trident, kafka, journey: all three questions were the why bullets). Answering them tests reading, not understanding.
2. **Same question in several chapters.** "ping -M do -s 8972" (ip-storage, pflex-perf), "writes slow, reads fine = the path between SDS" (pflex-internals, pflex-perf), "PFMP down, what still works" (pfmp, connect), "host zoned to one ONTAP node" (processes, connect), "5-minute average hides a spike" (performance, vmware-lab, pmax-perf, journey).
3. **Predict answers gave the full mechanism, then the next paragraph gave it again** (13 chapters, ending "ההסבר המלא ממש כאן למטה").
4. **vmware-lab had the worked example after the recap and self-check** (same issue as mds-lab in loop 6). pmax-family had no recap.
5. Loop 6 open items still open: mds and csi reference parts not folded, start glosses, vmware opening paragraph.

No new contradictions with the decisions found in the boxes or text (symcli, SRDF, ASA, SnapMirror, fault sets, SDT, Splunk, PowerCLI all appear only as "exists, not used here" or in mentor/GameDay text).

### Fixed in this loop

- 144 self-check questions rewritten (52 chapters) to apply the idea to a new case: new numbers (RAID 6 50/50, a 100 km sync DB, a 200TB pool with 45-day procurement, a 16G 10 km link with 40 credits, MTU 1500 → 1472, 5 SDS × 40TB spare, PVC of 20Gi → 24GB, Mongo 3×2TB on Gen1 = 12TB raw), a new symptom (one host of four with latency in Cluster, `B` in CP type during backup, KAVG 20ms of a 25ms GAVG, 200 VolumeAttachments for 150 pods, "Required key not available" on two nodes) or a new request (read-only LUN for a backup server, one 40TB datastore instead of ten, overwrite while mounted). Duplicates across chapters replaced. Kept the ~14 that already were new cases.
- All 15 remaining predict answers cut to the short answer plus "ההסבר כאן למטה." (array, scsi, protection, capacity, fc-names, fc-flow, ip-storage, mds-concepts, vmware, powermax, ontap, ontap-perf, powerflex, k8s, csi).
- vmware-lab: worked example moved before the recap. pmax-family: recap added, so every content chapter ends recap, self-check, tasks.
- mds: "משתמשים, שירותים והקמה" and "port-channels, NPV ושדרוגים" folded into `details.more` ("לעיון, לא צריך עכשיו"), logs stay open; the "איך לקרוא את הפרק" line updated. csi: the container deep-dive and sidecar tuning folded; "what happens when the node pod restarts" stays in the main text. csi self-checks 1 and 3 now test the main text (node pod rollout, Secure Boot on two nodes).
- start: one-line glosses at first use for קופה ראשית, SANset, PaaS, Boss fight, ועדה and כוננות צל.
- vmware: the long opening paragraph split into "מה אנחנו עושים" / "מה של צוות VMware" plus one line of links; the "every slow VM starts here" sentence (also in the why box) dropped.
- `docs/questions/task-style-2026-12-20.md`: rules 10–12 (self-check = new case; short predict answer; end order and "לעיון" folds).

### Still open

- Recaps still restate the why box in some chapters (e.g. sanset, kupa). Low cost to the reader; leave unless Peleg reads them as repeats.
- Exam, cases, gameday, capstone, docs, cheats and glossary were not walked (no new boxes there).
- Seed and `content/` not regenerated (chapter text changed, tasks identical).

## Suggested order for the next loops

2: items 2 and 1 for scsi, protection and the FC chapters. 3: item 13 (read marks) and 16. 4: item 7 (lab state boxes) and 10 (start). 5: item 4 and 9. 6: ask Peleg for incidents (item 3). Later: 5, 6, 8, 11, 12, 14, 15, 17–19.

## Loop 8: a brand-new trainee in the offline system (first two weeks)

Walked with Playwright as a fresh account (desktop 1440 and phone 390, light and dark): first login, home, the first chapter, three more chapters with the read mark, a self-check with "לא ידעתי", a task sent, the home while it waits, the mentor (admin) marking a part of the answer and sending it back, the fix from the returned answer and the resend, the approval, a topic finished, the MDS exam asked for.

### Findings

1. **After sending, the home said nothing.** A sent answer, or an exam asked for, vanished from the home: no "it arrived", no "what now". A newcomer would open "ההגשות שלי" to check, or wait instead of reading on.
2. **The mentor's approval never reached the home.** Approval and his words ("מצוין. החשבון נכון") showed only in the bell. Feedback is the strongest motivator in the course (backlog #19) and it was hidden.
3. **Two red steps to the same place.** Finishing a topic in the reader showed the card's "לנושא הבא" and the pager's red "הפרק הבא" (same chapter). On the home the finished-topic card's red button sat under the hero's red "next step", and stayed even after the trainee was 4 chapters into the next topic.
4. **The reader didn't show the read mark it had just taken.** When the last read finished a topic, the page stays (the card replaces the bar), but the chapter list kept the empty circle and the old count (0/1, 7/8), and the position line had no "נקרא".
5. **A thin rule above the card's title** (the prose `h2` border) made the finished-topic card look broken.
6. **Toasts piled up.** Reading three chapters in a row stacked three "הפרק סומן כנקרא" toasts over the text.
7. **The nav count stayed stale after a resend** ("ההגשות שלי 1" after the fix was sent).
8. **After sending, the task said only "ההגשה אצל החופף".** No hint that reading goes on meanwhile and where the answer will come back.

Smaller, not changed: the home's next step can jump from topic 5 to topic 12 ("הכלים של הצוות") because "next" follows the plan weeks, not the topic order; a "להמשיך מאיפה שעצרת" card can point to a chapter already read and finished (kept: re-reading a read chapter is a real case, the browser suite checks it); the mentor's review page has two textareas ("הערה כללית" and "משוב לנחפף") that are easy to mix up; the path map's "הבא בתור" is often a topic not on the map.

### Fixed

- **Home "מהחופף / אצל החופף"** (calm grey card under the hero, above "מחכה לך"): answers approved since the trainee last opened them, each with a dark check, "אושר: <task>" and the mentor's words, linking to the answer (opening it takes it off the home); then what is with the mentor now: each answer sent (latest version, "מחכה לבדיקה") and an exam asked for ("ביקשת מבחן. החופף יקבע איתך מועד"), and "לא צריך לחכות: ממשיכים לקרוא בינתיים." No dates, no scores. API: `GET /api/my` returns `with_mentor` and `praise`; mirrored in `demo/src/backend.js`.
- **One red step:** on the home the finished-topic card's button is an outline button, and the card hides once the next topic has progress; in the reader the next-chapter link beside the card is quiet (like before the read mark).
- **Read mark in place:** when the card replaces the bar, the chapter list gets its check and count, and the position line "נקרא".
- Card title without the prose rule; one plain toast at a time (errors stay); the nav counts refresh after a send; the sent-task line and toast say reading goes on and the answer comes back on the home.
- Tests: `system/tests/test_with_mentor.py` (2), `tests/browser/trainee_flows.js` (+12 checks: home after a send, approval on the home on a phone and gone once read, read mark in place, one red step), demo `test_backend.js` (+5).

## Loop 9: the three left from loop 8 (next step order, the path map, the review form)

### Fixed

- **The next step follows the course as the trainee sees it.** `api.next_step` (and `nextStep` in `demo/src/backend.js`): topics in chapter order, then the chapters of each topic; within a topic every chapter not read first, then its tasks not sent; chapters an exam still locks are skipped, so while an exam waits for the mentor the next open topic goes on. A trainee who read Cisco MDS up to UCS now gets the MDS lab, not "הכלים של הצוות" (a week-2 chapter that sits as topic 12). The current topic (`topic_progress`) uses the same order, and `/api/outline`'s `current_part` follows the next step, so the plan page and the home name the same topic. The reader's prev/next pager still follows plan order (week, ord) on purpose (`test_flow.test_25`).
- **The path map's legend names only what the map shows.** "הבא בתור: <topic>" and "עכשיו: <topic>" appear only when that topic has a box on the map (פתיחה, יסודות, the team's tools, תפעול and the closing topic have none); "הושלם" and "נעול" only when a box is in that state. The topic named is the same as on the topic cards.
- **The review form is one flow.** The second form beside the answer ("הערה כללית לנחפף") is gone. The decision card: לאשר / להחזיר לתיקון, or a quiet "או: רק לשאול או להעיר, בלי החלטה עדיין"; then one box, "מה הנחפף יקרא", whose line and example follow the choice (required when returning, optional when approving, a question when no decision); then the score (hidden for a note without a decision); then a grey dashed box "הערה לעצמך · הנחפף לא רואה" with an example ("למשל: לשאול אותו בעל פה למה בחר RAID 6..."). The private note is new: `submissions.private_note` (added column), saved with the decision (`private_note` in `POST /api/submissions/:sid/review`, optional) or alone (`POST /api/submissions/:sid/private_note`), never in the trainee's API answers or notifications; on a new version the mentor sees "מהגרסה הקודמת: ...". Existing fields (`comment`, `/comments`) are unchanged.
- Tests: `system/tests/test_next_step.py` (2: next step stays in the topic, the private note), `tests/browser/trainee_flows.js` (+4: legend matches the map and the cards), `mentor_flows.js` (the general-note step is now the one-flow step, +8), demo `test_backend.js` (+11). The demo walk's check for uri's returned answer looked for an old task title ("הסרה נקייה", before the story moved to mds-lab-4) and failed on the base too; it now looks for the current one.

### Not changed, for later

- The reader's pager (prev/next chapter) still jumps by plan week (after UCS comes "קופה ראשית"); making it follow topics would change a deliberate rule and its test.
- A topic with no box on the path map gets no mark on the map at all; a small "not on the map" line could help the first days (פתיחה, יסודות).

## After loop 10: independent review (1.10.0)

- Done: item 15 (review page "חזרה"), in the system, the course site and the demo.
- Done: GameDay "מה צריך להיות ב-lab לפני הסשן הראשון" (the rolling lab is empty after NetApp 7); lab experiment 1 and self-check 3 fit blades behind an FI.
- Checked against NetApp's KB: with the HA interconnect down, takeover is disabled.
- Still open: 11 (glossary links at first use), 12 (mini path diagram), 18 (glossary-first search), 3 (field stories, need Peleg).

## Learning research round (1.11.0, 2026-12-22)

- Done: 8 simulations and 55 open questions between chapters. Sources and reasoning: `learning-research-2026-12-22.md`.
- Fixed: the demo seeded only part of its story when opened in the morning (reviews were stamped before their submissions). It now seeds the same at any hour.
- Next candidates for a simulation: snapshots and space (redirect-on-write), zoning and FLOGI step by step, PVC to volume in CSI.

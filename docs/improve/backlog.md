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

## Suggested order for the next loops

2: items 2 and 1 for scsi, protection and the FC chapters. 3: item 13 (read marks) and 16. 4: item 7 (lab state boxes) and 10 (start). 5: item 4 and 9. 6: ask Peleg for incidents (item 3). Later: 5, 6, 8, 11, 12, 14, 15, 17–19.

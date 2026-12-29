# Storage team onboarding

The onboarding course for Peleg's storage team, and the offline web system that runs it. Peleg is a storage and infrastructure engineer (PowerMax, NetApp ONTAP, PowerFlex, Cisco MDS, VMware through vCenter, OpenShift with CSI PowerFlex). His work network is **air-gapped**: the system must install and run with no internet. No CDN, no external fonts, no runtime downloads, no pip/npm at install time.

All user-facing text is **Hebrew, right to left**. Code, comments and docs are in English.

## The two sides

- **חופף** (mentor) = the one manager. Role `admin`, default login `admin` / `123` (Peleg chose it; changing it is optional, recommended on a shared network). Creates the trainee accounts. Reviews every submission and exam, runs GameDay, manages content and lab targets. There is no separate mentor role and no second manager.
- **נחפף** (trainee). Reads chapters topic by topic, opens hints, submits answers and files per task, gets feedback, fixes and resubmits, takes exams.

Keep it simple: Peleg asked for "a little bit simpler, more stupid".

## Repository layout

| Path | What |
|---|---|
| `system/` | the web system. `app/onboarding/` is the Python package; `static/` the SPA; `seed/content.json` the built-in course; `static/lessons/` the 3D lessons; `deploy/openshift/` manifests; `Containerfile`; `tools/make_bundle.sh`; `tests/` |
| `site/index.html` | the course website (a single big Hebrew HTML page). **Course content is authored here.** `site/lessons/` and `site/gameday/` go with it |
| `content/` | structured export of the site by `content/export.py` (chapters, tasks, glossary, GameDay scenarios and bash scripts, `all-tasks.md`) |
| `visual-lessons/` | the 19 interactive lessons (`*.html`, self-contained): 8 3D lessons with sources in `src/`, and 11 simulations with sources in `src/sims/` (one small canvas engine, `engine.js` + one `*.sim.js` each; every step asks for a prediction, shows it, then explains), screenshots in `screens/`. Some tools in `src/` call an external generator repo that is not included |
| `demo/` | the browser-only demo (fake backend in `src/backend.js` over localStorage), built by `demo/tools/build.py` from `system/` |
| `archive/` | the pages that were published on claude.ai under Peleg's previous account (site, task list with his marks, questions doc, demo), frozen as of 2026-12-20. See `archive/README.md` |
| `docs/` | `STATE.md` (where things stand, next steps) and `HISTORY.md` (every request and decision since 2026-12-17) |

## System architecture

- Python 3.9+ **standard library only**: `http.server` (ThreadingHTTPServer), `sqlite3` (WAL), pbkdf2 passwords. One process, data in `ONB_DATA_DIR` (SQLite + uploaded files).
- `web.py` routing and headers (strict CSP; lessons get their own sandbox CSP), `api.py` all `/api/*` routes (`@route(method, path, roles=...)`, errors are `{"error": "<Hebrew>"}`), `db.py` schema and migrations (`ADDED_COLUMNS` adds columns on start), `security.py` sessions and CSRF (`X-ONB` header), `importer.py` site HTML → content JSON, `sanitize.py` HTML allow-list, `gameday/` scenario runners.
- Frontend: vanilla JS, no build step. `core.js` (router `App.route`, helpers `App.h`, the submission thread with marked notes), `trainee.js`, `mentor.js`, `gameday.js`, `admin.js`, `app.css` (tokens for light and dark), `content.css`. Fonts are vendored IBM Plex Sans Hebrew and Plex Mono (`static/fonts/`, OFL).
- Content: tasks have `kind` (task, exam, gameday_hands, gameday_theory) and `mode` (readonly, lab, paper, exam, gameday, sanset). An exam is `mode: "exam"`; a part titled optional ("אופציונלי", "רשות", "לפי החלטת הבוחן") does not gate. **Exam gating** follows plan order `(week, ord)`: a chapter stays locked for a trainee until the manager passes every required exam part before it.
- Exams (one per topic, `exam_requests` table): the trainee never sees exam questions or hints (the API sends a fixed text, refuses answers and hints on exam parts). The exam chapter shows one card: review the topic's chapters, then "אני מוכן, לבקש מבחן" (`POST /api/my/exam/:cid/request`, one request for all parts; required parts become `submitted`). The request is one item in the review queue (`href` `#/exam/:uid/:cid`); the mentor's exam screen (`GET /api/manager/exam/:uid/:cid`) shows every part's body + mentor notes as the guide, and one decision (`POST` same path): `passed` (required parts `approved`, the next topic opens) or `again` with a required list, one item per line (a line naming a chapter links to it); the trainee sees the list and asks again. Every attempt is kept.
- Submissions and review: one submission per attempt (versions kept); the mentor marks a part of the answer and comments on it (`comments.quote/anchor_start/anchor_end`), replies one level deep (`parent_id`), notes can be marked handled, files go both ways (`files.comment_id`), exams read pass / fail. The review form is one flow: one box the trainee reads and two buttons that decide at once (approve, return; or a link to send only a note with no decision), with score, file and the mentor's own note under a closed "עוד" (`submissions.private_note`, `POST /api/submissions/:sid/private_note` or `private_note` with the review; never sent to the trainee, shown again on the next version). `/api/inbox` and `/api/me` counts show what waits for each side.
- Review page ("חזרה", `#/practice`; `#review` on the site): self-check marks live in `self_marks` (keyed by a hash of the question text, private to the trainee, no manager route reads them). `api.review_round` picks: marked "לא" (rested 10 minutes), then never asked, then known 2 days ago, topics alternating; `?part=` keeps to one topic (linked from the exam card). No score, no times on screen. The demo backend mirrors it.
- Target dates per topic (`users.topic_dates`, `PATCH /api/manager/trainee/:uid` with `topic_dates`): set on the trainee page, under each topic. Mentor only: no trainee route may return them.
- Lab hosts are blades behind an FI port-channel: no host has its own MDS port. Anything that shuts "a host port" must use a NetApp target port instead.
- The trainee never sees times: the plan is shown by topic (a chapter's `part`, topics in chapter order; `/api/my`, `/api/outline` and `/api/manager/overview` carry `parts` / `current_part`), no stages, hours, reading minutes or "behind schedule". Weeks stay internal (exam gating) and manager-only. The home's next step (`api.next_step`) follows the order the trainee sees: topics in chapter order, then chapters (all reading of a topic, then its tasks), skipping exam-locked chapters; the plan page's `current_part` follows it.

- Editing by the AI inside Peleg's network (his ask, 2026-12-29): `system/AGENTS.md` is its guide and ships in the package. `system/tools/course.py` (code in `course_files.py`) unpacks the exported content.json into one small file per chapter and task, checks them and packs them back; the round trip is exact. A person loads the result in ניהול › תוכן, where the preview (`diff.changed`) lists every edited item with its text. Keep `AGENTS.md` true when the content format, the allowed HTML or the course rules change. This repo is public: internal changes stay on their internal git.
- MCP for Claude Code (his ask, 2026-12-29; Claude Code is the AI inside his network): `mcp.py` serves `/mcp` (2026-07-28 and the earlier `initialize` protocol, plain JSON, no sessions) behind one key made in ניהול › תוכן (only its hash is stored). Course edits go to `course_draft` (`drafts.py`) and reach nobody until the manager approves exactly what the screen showed (`digest`); a live change made meanwhile blocks the draft item instead of being overwritten. Answers: `answers_to_check` / `return_answer` use the same limits and judging text as `ai_check.py`. No tool may publish a draft or reach accounts, exam requests or GameDay.
- AI check of answers (his ask, 2026-12-29): `ai_check.py`, off unless `ONB_AI_URL` and `ONB_AI_MODEL` are set. A thread sends each waiting written answer with the task's mentor notes to an internal chat-completions server; "approve" and "fix" go straight to the trainee as "בדיקת AI" (inactive user `#ai`), "mentor" and bad replies stay in the queue with the reason in `private_note` (`submissions.ai_state`). Never exams, lab drills, answers with files or tasks without mentor notes. The mentor can overrule on the review page; "לבדיקה" lists what the AI checked.

## Commands

```bash
# run locally (data in /tmp/onb, admin password from ONB_ADMIN_PASSWORD or 123)
cd system && ONB_DATA_DIR=/tmp/onb ONB_PORT=8080 ONB_SECURE_COOKIES=false PYTHONPATH=app python3 -m onboarding

# unit and API tests (260)
cd system && python3 -m unittest discover -s tests

# UI smoke test (jsdom): needs `npm i jsdom` somewhere on NODE_PATH and a fresh server
python3 tests/e2e_seed.py http://127.0.0.1:8080 '<admin password>' > /tmp/e2e.json
node tests/ui/ui_smoke.js http://127.0.0.1:8080 /tmp/e2e.json     # 254 checks; reseed a fresh server before each run

# real-browser flows (playwright-core + Chrome; CHROME_PATH, default /usr/bin/google-chrome). Reseed a fresh server before each
node tests/browser/trainee_flows.js http://127.0.0.1:8080 /tmp/e2e.json   # 348 checks
node tests/browser/mentor_flows.js  http://127.0.0.1:8080 /tmp/e2e.json   # 342 checks
# course site clicks (serve site/ on :8103 first): node ../site/tests/site_clicks.js http://127.0.0.1:8103/   # 102 checks

# site HTML → seed (the seed must equal this)
cd system && PYTHONPATH=app python3 -m onboarding convert ../site/index.html -o app/onboarding/seed/content.json

# simulations: build (writes visual-lessons/, site/lessons/ and system/.../static/lessons/) and test (needs playwright-core; run from a folder that has it)
python3 visual-lessons/src/sims/build.py
node <repo>/visual-lessons/src/sims/test.mjs   # 576 checks
# structured export (the GameDay scripts folder must be a copy outside content/, never site/gameday: that wipes the exported scripts)
git archive HEAD content/gameday/scripts | tar x -C /tmp/gd && python3 content/export.py site/index.html /tmp/gd/content/gameday/scripts

# offline install package (source + manifests + README; checked with sha256sum -c)
cd system && sh tools/make_bundle.sh 1.2.3      # -> system/dist/onboarding-system-1.2.3.tar.gz

# browser-only demo (a static page, no server)
cd demo && python3 tools/build.py && node tools/test_backend.js   # 661 checks; build -> demo/dist/
# questions page (all tasks by topic, answers behind a button): python3 docs/questions/make.py   # after the seed
# demo real-browser walk: serve demo/dist, then node tools/walk.mjs http://127.0.0.1:8095/ /tmp/shots   # 105 checks
```

Real-browser checks: the scripts above, plus screenshots at 1440 and 390 px, light and dark. Design direction and tokens: `system/DESIGN.md`. Palette: black, white, neutral greys and Block red as the only colour; no green, amber or blue (Peleg 12-20 15:20).

The repo is the only source of truth. The project started in a claude.ai channel on another account; nothing there is reachable from here. `docs/HISTORY.md` has the whole story and `archive/` the published pages.

## Working rules

- Never run anything against real systems. GameDay runners are tested with fakes only (`tests/fakelab.py`). Lab targets, the allow list and credentials (OpenShift secrets) are the admin's. GameDay acts on one specific object (a volume, a port, a zone, a VM, a PVC), never a whole vCenter or array; manager only, dry run first, typed confirmation, a matching restore, audit log. No ESXi shell or esxcli: VMware only through vCenter APIs.
- Keep the system dependency-free. If something would need a library, write the small part needed instead.
- When content changes, edit `site/index.html`, regenerate the seed, keep `content/` in step with `export.py`, run all tests.
- Peleg wants work done efficiently: one package build at the end, short reports, parallel agents where it helps, and real review until nothing significant is left.
- Ask Peleg before removing any task he hasn't marked "no".

## Peleg's rules for the course (from his own words)

- Use "חופף" for the mentor and "נחפף" for the trainee.
- The trainee sees topics (by `part`), no stages or times: no "שלב N", no hours, reading minutes or exam time limits in trainee text; SANset GameDay groups are "סט 1–4". Weeks stay internal and manager-only; hours stay in `data-h` and mentor-only parts (Peleg, 2026-12-20: «תרשום נושאים, תחלק לנושאים»).
- The team can't run commands on ESXi or esxcli; vCenter UI and vROps only. No PSA content.
- MDS: no checkpoint / pending-diff / copy run start when exposing a new host.
- PowerMax and NetApp are fully separate parts. No term is used before it's explained. Clear Hebrew.
- No tasks on databases or Kafka. Cut repetitive or low-value tasks.
- GameDay: a practical part with scripts that break one specific object (never a whole vCenter or PowerMax) and restore it, including a PowerMax scenario; a theoretical part that runs SANset game day cases.
- No NVMe over TCP in the NetApp part (NVMe/FC stays). Production Trident is NVMe/TCP, there is no Trident lab, so Trident tasks are read-only, and its TCP terms are explained in the Trident chapter.
- Every task may rely only on its own chapter and earlier chapters in plan order; lab and exam chapters may use their whole part.
- Each task lives in the chapter of its own subject (for example zone tasks in MDS). No paper task that duplicates a lab task.
- Remove only theoretical fault investigations (made-up fault, no real outputs); keep other theory such as design, calculations and term research.
- Term-research tasks are one line ("research each term and explain it to the mentor: what it is and where we see it") plus the list of term names.
- No silly tasks that just ask people things (e.g. "TiB or TB"), no table filling or generic theory ("build a RAM table", "cache table"). Practical, deep research and learning questions on NetApp, PowerMax, PowerFlex, MDS, vCenter.
- The trainee does the setup himself; the mentor prepares things only in exams, GameDay, case files, one-line approvals and end checks.
- Hands-on missions right after each part (MDS zone / fcalias / device-alias; NetApp SVM / FC LIF / vol / LUN / igroup / mapping; PowerMax SG and host mapping; PowerFlex 4.6.2 install via PFMP; PowerFlex CSI on OpenShift; vCenter datastore / RDM; VolumeAttachment), investigation in monitoring tools (vROps, OCUM, OCI, SANset, Unisphere charts, Grafana), end-to-end path tasks, and a mentor exam to pass after each main subject: MDS, PowerMax, PowerFlex, NetApp, OpenShift. vRO: mention only, no practical.
- The lab: end-to-end paths NetApp → MDS → UCS FI → ESXi, and the same with PowerMax. Linux is a VM on that ESXi (NetApp via MDS, no Linux FC HBA). Lab OpenShift uses PowerFlex CSI only (no FC workers). The trainee works on the lab test cluster ("esxcluster test", 2 ESXi behind UCS FIs) and exposes storage to both hosts, including the PowerMax-side zoning (Peleg, 12-20 round 2). The PowerMax is shared with production: the trainee only creates his own objects, and GameDay touches only a dedicated GameDay SG.
- Zoning is MDS smart zoning: every zone has exactly 2 members, both fcaliases, one target and one initiator (`member fcalias X init` / `member fcalias Y target`). No device-alias in zones (Peleg, 2026-12-20: «אנחנו עובדים עם smart zoning שבכל zone 2 fcalias אחד של טארגט אחד של אינישיאטור»).
- ESXi host WWPNs are found in the vCenter UI (Host > Configure > Storage Adapters), not in UCS (Peleg, 2026-12-20). UCS/FI stays part of the path only.
- The lab is one rolling story (`docs/questions/rolling-lab-2026-12-20.md`): build once, reuse in later chapters, tear down once. Don't add tasks that rebuild what an earlier task built.
- Short tasks with one main point, one datastore / volume / PVC per chapter that the next tasks reuse, Linux work on the existing Linux VM, and no load (fio, dd) on the PowerMax. No field stories (`docs/questions/decisions-2026-12-27.md`).
- Task wording follows `docs/questions/task-style-2026-12-20.md` (one-line goal, short steps, 2–3 questions, plain words, no placeholders).
- Peleg's environment answers (2026-12-20) are binding course facts: `docs/questions/decisions-2026-12-20.md`. In short: PowerMax only in Unisphere (no symcli for the team), no SRDF, SnapVX and data reduction off on most SGs; device-alias only for readable outputs; lab = 2 ESXi x 4 vmhbas, one lab MDS split VSAN 10/20 toward NetApp plus an MDS pair (A/B) toward PowerMax; NetApp AFF only, ALUA, one SVM, no SnapMirror for SAN; PowerFlex without fault sets, SDT or replication; CSI via Helm in `dell-csi-operator`; no OpenShift Virtualization, no PowerCLI for trainees, no MOP/change board, no Splunk for MDS. All 96 answers are in `docs/questions/answers-2026-12-20.json`; a question marked `round: 2` (or higher) in `assumptions.json` shows as new on the questions page.
- "NAA" means only the LUN identifier (NetApp `naa.600a0980…`, PowerMax `naa.60000970…`). The first hex digit of a WWN is "סוג ה-WWN", never NAA.
- Learning design (`docs/improve/learning-research-2026-12-22.md`): interest comes from open questions, predictions, visible cause and effect and real relevance. No streaks, points, badges, timers, or anything that misleads the trainee. Each "חיבורים" box ends with one open question (`p.nextq`) that a later chapter answers.
- The UI must be professional and very readable for many hours a day.

Peleg reviewed tasks with marks (relevant / half / not relevant, quality, note). His marks so far are in `archive/artifacts/task-list/marks.json`; all were acted on. For a new review round, give him a page or file to mark and store the result in the repo.

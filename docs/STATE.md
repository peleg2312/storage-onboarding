# State (2026-12-27, 1.15.0)

## Where things stand

- **Course** (`site/`): 78 chapters, 149 tasks (cut from 230 on 2026-12-20, see `docs/CUTS-2026-12-20.md`), 10 stages, 5 mentor exams, 11 practical GameDay scenarios plus 4 SANset sets, 19 interactive lessons (8 3D, 11 simulations). The seed in `system/` still equals the site. The site's look and clicks were redone (see HISTORY 2026-12-20, 09:06 round). Created as a new claude.ai artifact on the new account: "חפיפת צוות אחסון" (https://claude.ai/artifact/WkSjH4wUoaZ79qG6KVdS1D), declares `db`, `user`, `downloads` so "בוצע" marks persist per person.
- **System** (`system/`): package **1.15.0** (simpler mentor screens: home "מה מחכה לך", one-click approve and exam pass; SANset practice needs no mentor activation; lab drill start in 4 clicks with dry run kept; 1.14.1: daily debrief with the mentor removed, filler cleaned; 1.14.0: mentor-only skip "פטור" of tasks, exams or a whole chapter per trainee, enforced on the server; 1.13.0: 3 more simulations; 1.12.0: shorter tasks with fewer objects, no load on the PowerMax, GameDay 2 on a NetApp port; 1.11.0: 8 simulations with predictions, an open question at the end of 55 chapters; 1.10.0: the "חזרה" review page, GameDay lab preparation; 1.9.0: 10 learning/motivation loops, serious professional tone for ~20-year-old trainees, 149 tasks; 1.8.0: one rolling lab story; 1.7.3: questions reviewed; 1.7.2: every task rewritten for clarity, 154 tasks; 1.7.1: all 96 of Peleg's answers applied, GameDay 11 over Unisphere REST; 1.7.0: 156 tasks; 1.6.0: 157 tasks, smart zoning, WWPN from vCenter, open questions to Peleg on the questions page, shorter task text, questions page `docs/questions/`, one calm Block palette, 161 tasks, Block theme and logo, trainee side laid out like the course site, resume and reading mode, oral exam flow) (`make_bundle.sh`). Real-browser pass of both sides (13 behaviour bugs fixed), full redesign, now the Block theme (black header with a red line, Block red as the only colour, no green/amber/blue, done in black/grey, sans titles; `system/DESIGN.md`), task type shown on each task card (`tasks.mode`, filled from the seed on upgrade), trainee sees no clock times or drill timer, dialogs make the page behind inert. Pass 2 (12-20 11:08): wide layouts, topics instead of stages, mentor page "תשובות" with answers for every task. Tests: 196 unit/API, 250 UI smoke, 264 trainee browser checks, 294 mentor browser checks, 84 site click checks, 542 demo backend checks, 88 demo walk checks.
- **Demo** (`demo/`): backend matches `api.py` (submissions, notes, replies, files, exams, inbox); 520 backend checks, 91-check real-browser walk. Build is a folder (`demo/dist/`). Created as a new artifact: "מערכת החפיפה (הדגמה)" (https://claude.ai/artifact/CxFtmpfSC8RuHJPGLCmFLe). Rebuild and republish after any frontend change.

## Known gaps

See `docs/MISSING.md`.

## Next steps

0. Peleg answered a105 to a109 (`docs/questions/decisions-2026-12-27.md`). His round-2 marks are read from db `marks2`; it was empty on 2026-12-27. The Linux reading waits for his confirmation.
1. Peleg looks at both artifacts and the redesign; collect his notes (a new marking round if he wants).
2. Install 1.3.0 on OpenShift (never tried) and walk the README checklist before enabling real GameDay runs.
3. Lesson files: remove the `autofocus` that Chrome refuses inside a sandboxed frame (in `visual-lessons/` sources, then copy to `site/lessons/` and `system/.../static/lessons/`).

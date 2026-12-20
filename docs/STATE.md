# State (2026-12-20, after the redesign round)

## Where things stand

- **Course** (`site/`): 78 chapters, 230 tasks, 10 stages, 5 mentor exams, 11 practical GameDay scenarios plus 4 SANset sets, 8 interactive 3D lessons. Content unchanged this round; the seed in `system/` still equals the site. The site's look and clicks were redone (see HISTORY 2026-12-20, 09:06 round). Created as a new claude.ai artifact on the new account: "חפיפת צוות אחסון" (https://claude.ai/artifact/WkSjH4wUoaZ79qG6KVdS1D), declares `db`, `user`, `downloads` so "בוצע" marks persist per person.
- **System** (`system/`): package **1.3.0** (`make_bundle.sh`). Real-browser pass of both sides (13 behaviour bugs fixed), full redesign (petrol shell, stone ground, Frank Ruhl Libre titles, OS2-yellow "waiting" signal; `system/DESIGN.md`), task type shown on each task card (`tasks.mode`, filled from the seed on upgrade), trainee sees no clock times or drill timer, dialogs make the page behind inert. Tests: 191 unit/API, 222 jsdom, 202 trainee browser checks, 253 mentor browser checks.
- **Demo** (`demo/`): backend matches `api.py` (submissions, notes, replies, files, exams, inbox); 520 backend checks, 91-check real-browser walk. Build is a folder (`demo/dist/`). Created as a new artifact: "מערכת החפיפה (הדגמה)" (https://claude.ai/artifact/CxFtmpfSC8RuHJPGLCmFLe). Rebuild and republish after any frontend change.

## Known gaps

See `docs/MISSING.md`.

## Next steps

1. Peleg looks at both artifacts and the redesign; collect his notes (a new marking round if he wants).
2. Install 1.3.0 on OpenShift (never tried) and walk the README checklist before enabling real GameDay runs.
3. Lesson files: remove the `autofocus` that Chrome refuses inside a sandboxed frame (in `visual-lessons/` sources, then copy to `site/lessons/` and `system/.../static/lessons/`).

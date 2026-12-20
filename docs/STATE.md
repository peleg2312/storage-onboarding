# State (2026-12-20)

## Where things stand

- **Course** (`site/`): 78 chapters, 230 tasks, 10 stages, 5 mentor exams (11 required parts), 11 practical GameDay scenarios plus 4 SANset sets, 8 interactive 3D lessons, 10 HTML diagrams. The seed in `system/` equals the site.
- **System** (`system/`): package 1.2.2 is the last one built (`make_bundle.sh`). Two roles, exam gating, submissions with marked notes / replies / handled / files both ways / pass-fail exams, "מחכה לך" for the trainee, new replies for the manager, GameDay console with guards, lessons in sandboxed iframes, light and dark themes. 189 unit/API tests and 222 jsdom UI checks pass.
- **Demo** (`demo/`): the browser-only demo of the system, in line with `api.py` 1.2 (submissions with marked notes, replies, handled, files both ways, pass/fail exams, `/api/inbox` and the `/api/me` counts) and the 230-task content. `python3 tools/build.py` reads the frontend from `system/` on every build and writes a folder site to `demo/dist/` (`index.html`, `static/` with fonts and the 8 lessons as their own files, `demo/`), which also opens from disk. `node tools/test_backend.js`: 522 checks pass. `tools/walk.mjs` (playwright-core, real Chrome): 91 checks over http and file://, zero console errors. Not yet published on the new account (the old copy is in `archive/artifacts/demo/`). After the frontend restyle, build again and run both.

## Known gaps

- Peleg: buttons on the site don't click well for him, and the design is not "wow" yet. Both sides need a real redesign pass.
- The mentor's review screen (marking a part of an answer, notes, decision) was never checked in a real browser, only in jsdom.
- GameDay runners were never run against real systems; the README has a checklist before enabling real runs.
- The OpenShift install was never tried (no cluster here). Image build untested.
- `visual-lessons/src` tools refer to an external generator repo that is not included.

## Next steps

1. Real-browser pass with Playwright over every screen of both sides, light and dark, desktop and phone: fix every button that doesn't respond, focus, hit areas, layout breaks.
2. Redesign both sides with high polish (frontend-design, impeccable, ui-ux-pro-max): a clear trainee day view, a mentor dashboard that shows who needs what, a calmer and more striking look, still readable for many hours. Keep it offline and dependency-free.
3. Same treatment for the course site (`site/index.html`): fix clicks, improve the look, keep the content rules in CLAUDE.md.
4. Publish the demo (`demo/dist/` after a build) wherever Peleg wants to show it. Rebuild it after the frontend restyle.
5. One package build at the end, with all tests passing.

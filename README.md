# Storage team onboarding (חפיפת צוות אחסון)

The storage team's onboarding course and the offline web system that runs it: a trainee side (נחפף) and a mentor side (חופף). Everything is Hebrew, right to left, and runs on an air-gapped network.

## Open it in Claude Code

1. Unpack: `tar -xzf storage-onboarding-repo.tar.gz`, or clone the bundle: `git clone storage-onboarding.bundle storage-onboarding`.
2. `cd storage-onboarding`
3. `claude`
4. When Claude Code asks whether to trust this folder, say yes. It then offers the project's plugin marketplaces and plugins from `.claude/settings.json`. Accept them. You can also run `/plugin` to see and install them yourself.

Claude reads `CLAUDE.md` first. `docs/STATE.md` says where the work stands and what comes next.

## Plugins

`.claude/settings.json` enables these. I checked each name against its marketplace's own `marketplace.json` on 2026-12-20.

| Plugin | Marketplace (GitHub) | What it adds |
|---|---|---|
| `superpowers` | `anthropics/claude-plugins-official` (also in `obra/superpowers-marketplace`) | planning, test-first, debugging and review workflows |
| `frontend-design` | `anthropics/claude-plugins-official` | distinctive UI design guidance |
| `playwright` | `anthropics/claude-plugins-official` | a real browser, for clicking through the app |
| `ui-ux-pro-max` | `nextlevelbuilder/ui-ux-pro-max-skill` | UI/UX rules, palettes, accessibility checks |
| `impeccable` | `pbakaus/impeccable` | design polish skills (you wrote "impactable"; this is the design pack with that sound) |
| `ponytail` | `DietrichGebert/ponytail` | the "lazy senior dev": smallest change that works |

The plugins need internet when you install them, so install them on a machine that has it. The system itself needs no internet.

## Layout

| Folder | What it is |
|---|---|
| `system/` | the offline web system (Python stdlib + vanilla JS). Its own `README.md` is the Hebrew install guide for OpenShift |
| `site/` | the course website (`index.html`, lessons, GameDay scripts). This is where course content is edited |
| `content/` | structured export of the site (`export.py`), for review and other tools |
| `visual-lessons/` | 8 interactive 3D lessons and 11 simulations, their sources and screenshots |
| `demo/` | the browser-only demo of the system (fake backend over localStorage), a static page with no server |
| `archive/` | the pages that were published on claude.ai under the previous account, incl. Peleg's task marks (`archive/README.md`) |
| `docs/` | `STATE.md`: current state, known gaps, next steps. `HISTORY.md`: every request and decision since the start |

# Onboarding course export

Structured data exported from the storage team's onboarding site (a single-file Hebrew, right-to-left HTML page), for import into the self-hosted trainee/mentor app. Everything here is produced by `export.py`; do not edit the JSON by hand, re-run the exporter instead.

## Re-running

```
python3 export.py [SITE_HTML] [SCRIPTS_DIR] [--out OUT_DIR]
```

| Argument | Default |
|---|---|
| `SITE_HTML` | `/tmp/site/index.html` |
| `SCRIPTS_DIR` | `/home/user/site/gameday` (the GameDay scripts, stored with a `.txt` ending) |
| `--out` | the folder `export.py` is in |

- Python 3 standard library only, no network. Runs offline on the air-gapped network.
- The site HTML and the scripts folder are only read.
- Each run deletes and rewrites `manifest.json`, `tasks.json`, `glossary.json`, `chapters/` and `gameday/` inside the output folder. It never touches `export.py`, this README or any other file.
- Re-running on the same input gives byte-identical files, except `manifest.json` → `generated_at`.
- Exit code: `0` = written and all checks passed, `1` = written but a check failed (see `manifest.json` → `validation.problems` and the console), `2` = the input could not be parsed at all (no `const CH=[...]`).
- The console prints the counts, every warning and every failed check.

### Checks run on every export

- Every chapter in the site's `CH` array has a `<section class="ch" id="c-ID">`, and the site has no section that is missing from `CH`.
- Each chapter's task count equals its `CH` `n` value. The `n` total equals the number of tasks exported and the number of `<div class="ex">` on the page.
- Every task id is unique. It appears in exactly one chapter's placeholder list, and each chapter's placeholders match its `task_ids` in order.
- Every task has a title and a level from 1 to 5.
- One hands-on scenario was parsed for each scenario folder, and every script file a scenario points to exists.
- Every JSON file written loads again.

Text that the exporter could not parse cleanly ends up in `manifest.json` → `warnings`. A warning is not a failure: the export is still written.

## Files

```
manifest.json            course-level data, counts, plan, levels, file index
chapters/NN-<id>.json    one file per chapter, in course order (NN = 01, 02, …)
tasks.json               every task, with trainee and mentor parts split
glossary.json            glossary chapter as term/explanation rows
gameday/scenarios.json   the 11 hands-on GameDay scenarios + the SANset theoretical part
gameday/scripts/         break/restore scripts, libraries, example configs, README (real extensions)
gameday/scripts.tar      the same scripts, with exec bits kept (see "Exec bits" below)
export.py                the exporter
```

All HTML fields are fragments copied from the page as they are: Hebrew, RTL, classes from the site's CSS (`box note`, `box warn`, `scroll`, `code`, `gd-card`, …). Images stay as `data:` URIs and diagrams stay as inline `<svg>`. Links between chapters are `href="#<chapter id>"`. The app must render them inside `dir="rtl"` and bring its own copy of the site's CSS. Plain-text fields are the same content with tags removed and spaces collapsed.

### manifest.json

| Field | Meaning |
|---|---|
| `schema_version` | Version of this export format (semver). It changes when a field is renamed or removed. |
| `generated_at` | UTC time of the run. This is the only field that changes between identical runs. |
| `generator` | `export.py` |
| `source` | `html_file` (name only), `html_sha256`, `html_bytes`, `scripts_folder`, `scripts_files`, `scripts_sha256` (hash over every script file's name and hash). The import can use these to tell whether the content changed. |
| `course` | `title` (from `<title>`), `language` `he`, `direction` `rtl` |
| `counts` | `parts`, `chapters`, `tasks`, `tasks_site_ch_total` (sum of `CH` `n`), `tasks_by_level`, `tasks_by_kind`, `tasks_by_mode`, `tasks_mode_from_site` (tasks whose mode came from the site's `data-mode`), `gameday_hands_on_scenarios`, `sanset_cases_in_plan`, `glossary_terms`, `reading_minutes_total` (sum of `CH` `min`), `task_minutes_total_estimate` (sum of `estimated_minutes`) |
| `estimated_minutes_by_level` | `{"1":20,"2":30,"3":60,"4":120,"5":180}`, the per-task estimate the start chapter gives |
| `levels` | The start chapter's 5-level table: `level`, `name`, `expectation` (+ `_html`), `estimated_minutes_per_task` |
| `week_plan` | One entry per stage, joining the JS `WEEKS` array with the start chapter's stage table (10 stages, labelled `שלב N`): `week` (the stage number), `label` and `summary_js` (from `WEEKS`), `chapters_text`, `milestone` (+ `_html`). `hours_raw` and `hours_approx` are null: the page shows the trainee no times. The plan names weeks by parts and chapter groups in prose. It does not list chapter ids, so the export does not map chapters to weeks. |
| `weeks_js` | The `WEEKS` array exactly as on the page |
| `time_estimate` | For the manager only, computed from the chapters' reading minutes and every task's `data-h`: `total_hours_approx`, `reading_hours_approx`, `tasks_hours_approx`, `hours_per_week` (40), `weeks`. The page itself shows no times to the trainee. |
| `parts` | Ordered parts (the `CH` `p` value, in first-appearance order): `order`, `id` (`part-01` …), `title`, `chapters[]` with `id`, `order`, `title`, `minutes`, `task_count`, `file` |
| `chapter_order` | Chapter ids in course order |
| `files` | Paths of every file written (`chapters`, `tasks`, `glossary`, `gameday_scenarios`, `gameday_scripts`, `gameday_scripts_archive`) |
| `warnings` | Things the exporter could not parse cleanly (empty when all is well) |
| `validation` | `passed` and `problems` (the checks listed above) |

### chapters/NN-&lt;id&gt;.json

| Field | Meaning |
|---|---|
| `id`, `order` | Chapter id (the site's anchor, e.g. `mds`) and its 1-based position in `CH` |
| `title` | `CH` `t` (menu title) |
| `heading` | The chapter's `<h1 class="ct">` text (can differ slightly from `title`) |
| `part`, `part_id`, `part_order` | The part it belongs to |
| `minutes` | `CH` `min`, as on the site |
| `task_count`, `task_ids` | Tasks in page order |
| `links_to_chapters` | Other chapters this chapter links to, in first-link order |
| `mentor_only_blocks` | Summaries of `<details>` blocks in the chapter HTML, **outside tasks**, whose summary starts with `לחופף` / `נקודות לחופף` (older site versions: `למנחה` / `נקודות למנחה`). These are mentor material that the site only collapses. The app should hide them from trainees (today: the SANset case-name tables and the excluded-cases list in `gameday`). |
| `html` | The section's inner HTML (everything between `<section …>` and `</section>`, including any `<style>` the chapter carries). Each task is cut out and replaced, at the same spot, by `<div data-task-ref="TASK_ID"></div>`. |

### tasks.json

`{"schema_version", "count", "tasks": [...]}`, in course order (chapter order, then page order).

| Field | Meaning |
|---|---|
| `id` | Task id, e.g. `mds-3` (the page's `ex-mds-3` without `ex-`; same as the checkbox `data-ex`) |
| `chapter_id`, `chapter_order`, `order_in_chapter` | Where it sits. `order_in_chapter` is 1-based. |
| `level`, `level_label` | `data-lv` (1–5) and the label shown, e.g. `רמה 2 · מתקדם` |
| `title`, `title_html` | The `<p class="ext">` title |
| `kind`, `kind_reason`, `kind_signals` | Inferred task kind, the rule that decided it, and every signal found (see below) |
| `mode`, `mode_source` | Where the task is done, as the site's chip next to the level badge shows it: `lab`, `readonly` (real systems, changes nothing), `paper`, `gameday` (hands-on GameDay script), `sanset` (GameDay in SANset) or `exam` (the mentor exam that closes a main subject: MDS, PowerMax, NetApp, PowerFlex, OpenShift; chapters `mds-exam`, `pmax-exam`, `ontap-exam`, `pflex-exam`, `ocp-exam`, three tasks each, level 5). Read from the task div's `data-mode` (`mode_source` `site`); when a task has none, mapped from `kind` (`mode_source` `inferred_kind`, and `unspecified` stays `unspecified`). |
| `badges` | GameDay badges from the header: `class` `hands` (`מעשי · סקריפט`) or `theory` (`תיאורטי`), and the label |
| `estimated_minutes` | The task's own estimate on the page (`data-h`, in hours, times 60). Every task has one. A task without it falls back to the level: 1→20, 2→30, 3→60, 4→120, 5→180 |
| `related_gameday_scenarios` | Hands-on scenario ids (e.g. `09-vc-vm-disk-iops-limit`) named anywhere in the task, mentor parts included |
| `related_sanset_cases` | SANset cases named in the task (`Case 07`; lists like `Case 01, 02, 17` are expanded) |
| `related_sanset_weeks` | For SANset tasks: the SANset set(s) (סט 1–4) the task plays (`gameday/scenarios.json` → `sanset.weeks`) |
| `body_html` | What the trainee sees: the task's inner HTML without the header row (level label and "בוצע" checkbox), the title and every `<details>` block |
| `hints` | Trainee-side hints (`<details class="hint">`, GameDay hands-on tasks only): `label` (`רמז 1` …) and `html`. They are separated so the app can record which hints were opened (the GameDay page takes a point off for each hint opened). |
| `mentor_html`, `mentor_summary` | Inner HTML (without the `<summary>`) of the `נקודות לחופף` block (older site versions: `נקודות למנחה`), or of the GameDay block `לחופף: מה נשבר, איך מריצים ואיך בודקים` (older: `למנחה: …`), and that block's summary text. `null` when the task has none. |
| `mentor_hints_html` | Investigation-case tasks only (`cases-*`): the `רמזים מדורגים` list. The chapter intro says the mentor holds the case and reads hints out when asked, so it is mentor-side. |
| `solution_html` | Investigation-case tasks only: the `פתרון ולקחים` block (mentor-side) |
| `mentor_extra` | Any other `<details>` in a task, with `summary` and `html`. Treat it as mentor-side. Empty today. |

#### How `kind` is inferred

The rules only read the trainee-visible text (title and `body_html`) and the chapter's intro text (before its first task). They are applied in this order, and the first match wins:

1. Header badge `מעשי · סקריפט` → `hands_on_gameday`. Header badge `תיאורטי` → `sanset_gameday`.
2. Text plays cases in SANset's "Game days" page (`Game days` or `Case NN`, together with `SANset`) → `sanset_gameday`.
3. A sentence names a hands-on scenario id together with `מריץ` / `break.sh` / `מכין את התקלה`, so a GameDay script prepares the task: `hands_on_gameday`. If the text also offers a paper answer (`על הנייר`), the kind is `unspecified`.
4. The chapter intro calls its tasks a tabletop game (`משחק שולחני`, the investigation-case chapter) and the task names no lab or read-only work → `paper`.
5. `על הנייר` / `על דף` / `בעל פה` → `paper`. If the text also names the lab or read-only work on a system, the kind is `unspecified`.
6. `קריאה בלבד` / `show בלבד` / `פקודות קריאה` / `פקודות show` and no change verb (`צור`, `הקצה`, `הגדר`, `הוסף`, `הסר`, `מפה`, `שחזר`, `הפעל`, …) → `read_only`. This holds even when the work is in the lab: `kind_signals` then also holds `lab`.
7. The word `lab`, or level 5 → `lab`.
8. Level 1 that works on a named real system (`בחר`, `מצא`, `ב-vCenter`, `ב-Unisphere`, `scli`, `CLI`, `עם החופף` (older: `עם החונך`), "one system/array/volume…", …) and has no change verb → `read_only`. The start chapter defines level 1 as `פקודות קריאה בלבד` (read commands only).
9. Level 1, 3 or 4 that names no system or tool to work on, and no change verb → `paper` (calculations, explanations, hypotheses).
10. Anything else → `unspecified`.

`kind_signals` values: `gameday_badge`, `sanset_badge`, `gameday_setup`, `paper`, `read_only`, `lab`, `change_verbs`, `works_on_a_system`, `names_one_real_object`, `sanset_game`, `tabletop_chapter`. Tasks left `unspecified` should be set by hand in the app. Most of them mix two kinds (paper or lab) or are level 2 or 3 work on production systems that names neither the lab nor read-only.

### glossary.json

`{"schema_version", "chapter_id": "glossary", "count", "terms": [...]}`. Each term has `term` (+ `term_html`), `explanation` (+ `explanation_html`), `chapter_id` (the chapter the row links to) and `chapter_label` (the link text). The file is written only when every row of the glossary table has exactly 3 cells.

### gameday/scenarios.json

| Field | Meaning |
|---|---|
| `scripts_readme` | `gameday/scripts/README.md` (English, from the scripts folder) |
| `scripts_archive` | `gameday/scripts.tar` |
| `installer` | `gameday/scripts/gameday-install.sh`, the single-file installer the site offers for download |
| `installer_check` | Each file embedded in the installer compared with the loose copy: `embedded`, `identical` (count), `different`, `missing_loose`, `not_embedded` (lists) |
| `shared_files` | Files at the top of the scripts folder (`lib.sh`, `lib-vc.ps1`, example configs, README, installer), each with `path`, `source_name`, `bytes`, `sha256`, `executable` |
| `hands_on[]` | The 11 hands-on scenarios, in order (below) |
| `boss_fight` | `intro`, `combinations[]` (`scenarios` ids, `description`), `rules[]` |
| `sanset` | The theoretical part (below) |

Each `hands_on[]` entry:

| Field | Meaning |
|---|---|
| `id`, `number` | e.g. `01-mds-zone-member`, `01` (taken from the `<id>/break.sh` path in the task) |
| `task_id`, `chapter_id`, `level`, `title` | The GameDay task on the page (`gameday-1` …) |
| `environment` | From the task, e.g. `Cisco MDS, דרך ה-CLI ב-ssh` |
| `environment_short`, `object`, `what_breaks` | From the chapter's overview table |
| `object_detail` (+ `_html`) | The task's "the one object the script touches" sentence |
| `trainee_view_html` | "What the trainee sees" (`<p class="gd-card">`, without its label). Give the trainee only this, like a user's ticket. |
| `trainee_task_html` | The task instruction paragraph |
| `hints[]` | `label`, `html`, in order |
| `mentor_view_html` | The whole mentor block (what breaks, how to run, the manual fix, how to verify, debrief) |
| `what_the_script_changes` | Plain text |
| `commands` | `break_dry_run`, `break_apply`, `restore_dry_run`, `restore_apply`: the example command lines from the page (run from the scripts folder). Target and object names in them are examples that the mentor replaces. |
| `manual_fix_commands`, `manual_fix_notes` | The correct manual fix: code blocks (none for the vCenter scenarios, which are fixed in the vSphere Client UI) and the notes around them |
| `verify_fix` | How to check the fix worked |
| `debrief_questions[]` | Debrief questions |
| `related_sanset_cases` | SANset cases the page pairs with this scenario |
| `script_files` | `break`, `restore`, `all` (paths under `gameday/scripts/`), and `shared` (the libraries the scenario needs: `lib.sh`, plus `lib-vc.ps1` for the vCenter scenarios) |

`sanset`:

| Field | Meaning |
|---|---|
| `intro` | Intro sentence of the SANset section |
| `how_to_play_html` | The "how to play" steps |
| `weeks[]` | `week`, `title`, `intro`, `task_ids` (the GameDay task for that week), `cases[]` with `case` (`Case 01`), `sanset_id` and `name` (from the mentor-only table), `platform`, `difficulty`, `technologies[]` and `teaches`. Case numbers can shift when SANset updates its catalog, so match on `sanset_id`. |
| `hands_on_to_cases[]` | `scenario`, `label`, `cases`: the page's table pairing hands-on scenarios with SANset cases |
| `excluded_cases[]` | `sanset_ids` and `reason` for cases left out of the plan |

### gameday/scripts/ and scripts.tar

The scripts folder copied with the real extensions (the trailing `.txt` removed): `NN-<scenario>/break.sh`, `restore.sh` (+ `break.ps1`, `restore.ps1` for the vCenter scenarios), `lib.sh`, `lib-vc.ps1`, `lab-targets.example.conf`, `prod-deny.example.conf`, `README.md`, `gameday-install.sh`. The file contents are not changed.

**Exec bits:** the exporter marks `.sh` files executable. Some filesystems (network or FUSE mounts, including the project folder this export was first written to) do not keep that bit, and the exporter then adds a warning. `gameday/scripts.tar` holds the same files with modes 0755 (`.sh`) and 0644 (others) and a fixed timestamp, so it is identical on every run. Unpack it on the jump host with `tar xf scripts.tar`, or fix the bits with `chmod +x gameday/scripts/*.sh gameday/scripts/*/*.sh`.

The scripts README says it too: the scripts were written without being run on a real system. Run each one as a dry run first.

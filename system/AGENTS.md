# For the AI that works on this system

You are maintaining the storage team's onboarding course and the small web system that runs it. This file is all you need to start. It does not depend on any particular AI tool. The network is closed: no internet, no pip, no npm.

There are two kinds of work. Do the first one unless you were asked to change how the system behaves.

| You were asked to | Work on | Goes live when |
|---|---|---|
| Change text, add knowledge, chapters, tasks, pictures | the course folder (part 1) | a person loads the file you made, in the system's own screen |
| Change a screen, a button, a behaviour | the code under `app/onboarding/` (part 2) | a person builds a new image and deploys it |

People in the course: **חופף** is the mentor, one person, login `admin`. **נחפף** is a trainee. All text a person sees is Hebrew, right to left.

## Limits

- Never invent a fact about the team's environment (names, sizes, versions, procedures). Write what you were given or can read in a source you were pointed to. If something is missing, leave it out and list it at the end of your answer under "לבדיקה".
- Never put passwords, tokens, keys or personal details in the course.
- Never run commands against a real switch, array, vCenter or cluster. Never deploy, and never put content in the live system except as a draft through the `onboarding` MCP tools. You prepare, a person approves.
- What you add here may be internal. Commit it only to a git server inside the network. The original repository on github.com is public: never push to it.
- Never delete or rename a chapter or task unless you were asked to. Trainee progress is stored by task id, so a renamed task loses its answers.

## Part 1: the course

If you have tools named `mcp__onboarding__…` (or an MCP server called `onboarding`), use them for the course instead of the steps below. They work on the live course and save your changes as a draft that a person approves in ניהול › תוכן. "The files", "HTML you can use", "How the text should read" and "Facts" below still apply. Pictures can only be added through the steps below.

### The steps

`course/` below is a working folder. Python 3.9+ is enough. Run from the folder that holds this file.

```bash
# 1. A person downloads the current content: ניהול › תוכן › "הורדת התוכן כ-JSON", and gives you content.json
python3 tools/course.py unpack content.json course     # replaces what is in course/, so commit first
# 2. Edit the files under course/chapters/
python3 tools/course.py check course                   # lists every problem with its file; fix and repeat until OK
# 3. Make the file to load
python3 tools/course.py pack course new-content.json
# 4. A person uploads new-content.json in ניהול › תוכן, reads what changed, and approves
```

Always start from a fresh download, not from an old `content.json`: loading a file replaces the whole course. Keep `course/` in an internal git repository, one commit per request. To undo, pack an earlier commit and load it.

End your answer with: which chapters and tasks you changed, in one line each, and the "לבדיקה" list.

### The files

```
course/course.txt                     order of chapters. "## topic" lines, then chapter ids, one per line
course/chapters/<chapter>/chapter.html  the reading text
course/chapters/<chapter>/<task>.html   one task. The file name is the task id
course/images/                        pictures
course/weeks.json                     internal plan. Leave it
```

To find where a subject lives, search `course/chapters/` for its words. Read the whole chapter before you change it, and the chapter before it, so you don't explain something twice.

**chapter.html** starts with a header, then HTML. `<div data-task="mds-1"></div>` is where the task `mds-1.html` appears.

```html
---
title: Zoning ב-MDS
week: 2
minutes: 40
---
<div class="box note can">...
```

`week` is never shown to the trainee. It decides exam locking: a chapter opens after the exams of earlier weeks, and earlier chapters of the same week, are passed. A new chapter takes the `week` of the chapter above it. A chapter without `week` is a library chapter: always open, not part of the plan. `minutes` is not shown to the trainee either.

**A task file:**

```html
---
title: מפה של ה-fabrics
level: 1
kind: task
mode: readonly
---
<p>One sentence: what you do and why it matters.</p>
<ol>
<li>One action per step.</li>
</ol>
<p><strong>שאלות</strong></p>
<ol>
<li>One clear question.</li>
</ol>
<!-- hint: רמז 1 -->
<p>Optional. The trainee opens it by choice.</p>
<!-- mentor -->
<h4>נקודות לחופף</h4>
<ul><li>The answer. Only the mentor sees this part, and the AI that checks answers judges by it. Every task has one.</li></ul>
```

- `level`: 1 (easy) to 5. `mode`: `readonly` (looking at production, changing nothing), `lab` (hands on, in the lab), `paper` (thinking and research). Leave `exam`, `gameday`, `sanset`, `scenario` and `optional` as they are on tasks that have them, and don't create new ones unless asked: a new exam locks every chapter after it.
- Everything above `<!-- mentor -->` is visible to the trainee. Never put an answer there.

### Common jobs

- **Fix or add to a chapter:** edit its `chapter.html`. If the fact also appears in a task, a mentor part or another chapter, fix it there too. Search for it.
- **Add a task:** create `course/chapters/<chapter>/<chapter>-<next free number>.html`, and put `<div data-task="..."></div>` in that chapter's `chapter.html`, next to its other tasks. The id must be new in the whole course.
- **Add a chapter:** create `course/chapters/<new-id>/chapter.html` and add the id to `course.txt` under its topic. Ids are English letters, digits and dashes.
- **Add a picture:** put a png, jpg or webp in `course/images/` and write `<figure class="shot"><img src="image:NAME.png" alt="what it shows"><figcaption>...</figcaption></figure>`. Keep it under 300 KB, and check that no password, person or customer appears in it.

### HTML you can use

Plain tags: `p h2 h3 ul ol li strong code pre table details figure img a`. Close every tag. No scripts, buttons, forms, outside images or outside fonts: the system drops them and `check` says so. A link to a chapter is `<a href="#mds">`, with the chapter id.

| For | Write |
|---|---|
| What you will be able to do (opens a chapter) | `<div class="box note can"><p class="boxh">מה תדע לעשות אחרי הפרק</p><ul>...</ul></div>` |
| Why it matters at work | `<div class="box note why"><p class="boxh">למה זה חשוב לך בעבודה</p>...</div>` |
| Warning | `<div class="box warn"><p class="boxh">שימו לב</p><p>...</p></div>` |
| Note | `<div class="box note"><p class="boxh">הערה</p><p>...</p></div>` |
| Predict before the explanation | `<div class="box note predict"><p class="boxh">מה אתה חושב שיקרה?</p><p>...</p><details><summary>לפתוח אחרי שענית</summary><p>...</p></details></div>` |
| Summary | `<div class="box note recap"><p class="boxh">בקצרה</p><ul>...</ul></div>` |
| Self check, under `<h2>בדוק את עצמך</h2>` | `<details class="sc"><summary>1. question</summary><p><b>תשובה:</b> ...</p></details>` |
| Table | `<div class="scroll"><table>...</table></div>` |
| Commands or output | `<pre><code>...</code></pre>` |
| What connects to what (ends a chapter) | `<div class="box link"><p class="boxh">חיבורים</p>...<p class="nextq"><b>שאלה לקחת לפרק הבא:</b> ...</p></div>` |

Order inside a chapter: can, short opening, why, the explanation, recap, self check, tasks, links.

### How the text should read

- Clear, plain Hebrew for an engineer of about 20 who is new to storage. Serious and direct. Product terms stay in English (zone, igroup, LUN, datastore). Explain a term the first time it appears.
- Write like an engineer on the team, not like an AI. Say the fact and stop: no closing line that repeats the paragraph or makes it sound deep ("זה לב העניין"), no run-up ("חשוב להבין ש"), no "לא X, אלא Y" unless a newcomer really thinks X. In sentences write words, not "=" or "→". Bold only for a term where it is defined, a list label, a screen name or a real warning.
- Short. One point per task, up to 7 or 8 steps, 2 or 3 questions about understanding. No questions that only ask a colleague something, no filling in tables.
- Reuse the one datastore, volume or PVC the chapter already has. Don't make the trainee create a new one for each task.
- No times, durations, hours or stage numbers in text the trainee reads. No exclamation marks, emojis, praise, points or jokes.
- No invented placeholder names such as `<cluster_igroup>`. Say it in words, or use a real-looking example.

### Facts the existing course is built on

Keep new text consistent with these. If someone from the team tells you one has changed, update it everywhere and say so.

- Trainees have no ESXi shell and no esxcli: VMware only through vCenter. PowerMax only in Unisphere.
- Zoning is smart zoning: every zone has exactly two fcaliases, one target and one initiator. Host WWPNs are read in vCenter.
- The PowerMax is shared with production: trainees touch only objects they created, and never put load (fio, dd) on it.
- Linux work is done on the Linux VM that already exists in the lab.
- PowerMax and NetApp are separate topics. Don't mix them in one chapter.

### If your tool can only chat

Without access to files, a person can still work with you one file at a time. They run `unpack`, then paste this part of the guide and one file from `course/chapters/`. Answer with the complete new file and nothing else, so it can be pasted back as it is. They then run `check`, and paste any problem it prints back to you.

## Part 2: the code

Python standard library only, SQLite, plain JavaScript, no build step. Keep it that way: if something would need a library, write the small part that is needed.

| Path | What |
|---|---|
| `app/onboarding/api.py` | every `/api/` route |
| `app/onboarding/db.py` | tables. A new column goes in `ADDED_COLUMNS`, so existing databases get it on start |
| `app/onboarding/sanitize.py` | which HTML the course may contain. Don't loosen it |
| `app/onboarding/ai_check.py` | sends written answers to an internal AI server and returns the result. The prompt is `RULES`; the judging part, `JUDGE`, is shared with `mcp.py` |
| `app/onboarding/mcp.py` | the MCP server at `/mcp`: tools and protocol |
| `app/onboarding/drafts.py` | course changes that wait for approval |
| `app/onboarding/course_files.py` | the `course.py` tool |
| `app/onboarding/static/` | screens: `trainee.js`, `mentor.js`, `gameday.js`, `admin.js`, shared `core.js`, styles `app.css` |
| `app/onboarding/gameday/` | runners that break and restore one lab object. Safety code: change only when asked, never weaken a check |
| `app/onboarding/seed/content.json` | the course a brand new installation starts with. Don't edit it by hand |
| `DESIGN.md` | colours and layout. Red is the only colour |
| `README.md` | installing, upgrading, backup (Hebrew) |

```bash
# run it locally, on throwaway data. Login: admin / 123
ONB_DATA_DIR=/tmp/onb ONB_PORT=8080 ONB_SECURE_COOKIES=false PYTHONPATH=app python3 -m onboarding
# tests. Some need the course site from the full repository and are skipped without it
python3 -m unittest discover -s tests
```

Rules: a trainee never receives mentor answers, exam questions or target dates from any route. Every new route names its `roles`. Add a test for what you changed, run all of them, and report failures as they are. Then a person takes a backup and follows "שדרוג" in `README.md`.

## When a new version of the system arrives

Upgrading the system does not touch the course in the database, so your changes stay. If the new version also brings course changes and you want both, merge them with git instead of loading its file, which would erase yours:

```bash
cd course                                        # its own git repository, all work committed
# once, at the start: branch "upstream" holds the course as it came with the installed version
#   (unpack app/onboarding/seed/content.json of that version, commit), and "main" starts from it
git checkout upstream
python3 ../tools/course.py unpack <new version>/app/onboarding/seed/content.json .
git add -A && git commit -m "course from version X"
git checkout main && git merge upstream          # solve conflicts, then check and pack as usual
```

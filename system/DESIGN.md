# Design of the onboarding system (2026-12 redesign, pass 2 + Block theme)

**Simpler mentor side (Peleg, 2026-12-27: «יותר מדי מסובך ומסורבל ... יותר מדי טקסט») overrides the mentor dashboard, review, exam and trainee page below; layer `simple` at the end of screens-mentor.css, numbers in `docs/improve/mentor-simplify-2026-12-27.md`:**
- Home "מה מחכה לך": the band (mark, title, date, "הוספת נחפף"), then one list of what waits, each row ending with its action; then the trainees (name, topic, approved/total, marks). No tiles, counts or filters. Recent activity closed.
- Decisions act at once: review "לאשר" / "להחזיר לתיקון" are the submit buttons; exam "עבר" is one click, "לחזור על החומר" opens the list and its own send. Rare fields (score, file, private note, exam comment) sit under a closed "עוד".
- Trainee page: one progress line, what waits, tasks by topic with skip; history, weeks and details closed. No explanation paragraphs or examples on mentor screens.

**Block theme (Peleg, 2026-12-20: «תעשה את הסמל יותר גדול וכזה ויותר theme של בלוק», «ומסך בית יותר מרשים כמו בחפיפת צוות אחסון») overrides the accent and the header in pass 2 below; it matches the course site's `/*block-theme-start*/` layer:**
- The team's colours: black, white, red `#e8202a`. The header (`--shell*`) is black `#0f0f10` in both themes with light text `#f5f5f5`, muted `#b5b5b8`, hairline `#2a2a2d`, and a 3px red line under it. The current nav item is white with a red underline; the search field is dark with light text; the avatar is red.
- Bigger logo: the mark at 42px, "Block" bold 21px white, then the system name smaller and muted (`--top` 68px; phone 60px with the mark at 34px and "Block" only). Login: a black panel with the full logo large (260-400px wide), red bullets, a red edge; the form card has a red top line.
- Accent is red. Light: `--acc #e8202a`, `--accink/--pri #c8102e`, `--acchov/--prihov #a50d26`, `--acctint #fdecec`, `--accline #f5b5b8`, white on fills. Dark: `--acc #ff4d55`, `--accink #ff7a80`, `--acctint #3a1517`, `--accline #6b2a2e`, `--pri #dc1f28` with white text (`--onpri`), `--prihov #e8202a`. The ground stays light grey / white sheets (dark: `#111418` / `#1a1f25`) for long reading; red is an accent only. (Superseded 15:20: no green or amber, see the calm palette below.)
- Errors stay apart from the accent: light `--bad` is a darker `#9b1c1c`, and every `.alert.bad` without its own icon gets a round "!" mark, so an error never relies on colour alone.
- Trainee home: a white hero band across the screen under the header (the course site's home): the full Block logo, "שלום <name>", where you are, the one next step with its button (and "להמשיך מאיפה שעצרת" when it is a different chapter), and the path map from the site (NetApp/PowerMax → MDS → FI → ESXi → VM; PowerFlex → IP → node → pod) where each box opens its topic and shows its state: done solid ink, current red, next red outline, locked dashed, with a legend naming the current topic. The map hides under 700px. Then "מחכה לך" and the topic cards as before.
- Mentor dashboard: a modest black band with the mark, "הנחפפים", the date, two counts (active trainees, waiting for you) and "הוספת נחפף"; the tiles and the roster table below are unchanged.


**Calm Block palette (Peleg, 2026-12-20 15:20: «האדום עם הירוק נראה ממש לא קשור ומוזר») overrides the colours above; last layer `block-calm` in app.css, screens-mentor.css and the site:**
- Black, white and neutral greys (no blue tint: light ground `#f5f5f6`, lines `#dcdcdf`; dark ground `#121214`, sheets `#1b1b1e`). Block red is the only colour.
- Red means: the next step, primary buttons, the current topic, and "waiting for you" (`--sig` is red; badges on it use white text).
- Done/approved = black or dark grey with a check (`--ok`, `--okfill`); waiting on the mentor = grey (`--warn`); info = grey. Errors stay deep red `#9b1c1c` with a "!" mark.
- Progress bars and the mentor's week run are dark grey (`--barfill`), so red never reads as "behind". Mentor counts are black numbers under a thin red line. Diagram layer colours inside lessons are content and stay.

**Progress made visible (loop 5, 2026-12-21):** reading counts toward a topic; a finished topic gets a calm card (white, dark check, the topic's can-do lines, red only on "לנושא הבא"); self-check answers carry a private "ידעתי / לא ידעתי" (grey buttons, pressed = ink) and "חזור לזה"; "continue" returns to the exact block. No streaks, points, timers or confetti.

**Pass 2 (Peleg, 11:08: «יותר קריא, יותר ברור, צבעים יותר נורמלים, שיהיה ברור לנחפף, תנצל את גודל המסך») overrides the world below:**
- Normal colours: white header with a hairline, light grey ground `#f4f6f8`, white sheets, one blue accent (`--acc #2563eb`, `--accink/--pri #1d4ed8`), amber `--sig #d97706` only for "waiting for you", red/green only for state. Dark: `#111418` ground, `#1a1f25` sheets, blue `#60a5fa`.
- Titles in Plex Sans 700 (`--disp` now equals `--sans`); no serif. Frank Ruhl files stay vendored but unused.
- Use the screen: `.wrap` up to 1680px; side columns ~400px; reading text up to ~85ch at 17-18px on wide screens; multi-column layouts on wide screens instead of one narrow column.
- Clear for the trainee: one obvious next step, plain labels, no decoration.
- Mentor screens: the dashboard roster is a real table from 1180px (trainee, stage now vs plan, week bar, state, done, last activity), stacked rows below; queue/replies and activity sit under it in two columns. The week bar is plain segments, no couplers; the plan's week is a dark tick with its number underlined. Review queue is wide with replies in a 440px side column; the review page answer uses the full main column next to a 420px decision column.

The table and sections below are the first pass, kept for history; the tokens in app.css are the truth.

Mode: **Operate** (mentor screens) and **Read** (chapters, tasks). People read here for many hours a day, on a
Windows 10 PC in Chrome, offline. Hebrew, right to left. Light by default, dark available.

## World
Storage-network hardware, used only through type, palette, density and one signature move. Controls stay standard.

| Token | Light | Dark | Job |
|---|---|---|---|
| `--shell` | `#0f2b33` deep petrol | `#0a1d23` | top bar (the shell), both themes |
| `--bg` | `#eef1f0` cool stone | `#0f171a` | page ground |
| `--raise` | `#ffffff` | `#162125` | reading sheets, cards |
| `--ink` / `--soft` | `#16232a` / `#46575e` | `#dbe4e6` / `#9fb0b5` | text |
| `--acc` / `--accink` | OM3/OM4 aqua `#0e9fae` / `#006d78` | `#2bbccb` / `#62d4df` | drawn progress / links, primary buttons |
| `--sig` / `--sigink` / `--sigbg` | OS2 yellow `#e3a400` / `#7a5300` / `#fdf3d6` | | "waiting for you" only (counts, waiting items) |
| `--ok` `--bad` `--warn` `--info` | state colours, only where they carry meaning | | |

## Type
- Titles (page h1, hero, chapter title, login): **Frank Ruhl Libre** (`--disp`, vendored, OFL), weight 700.
- Everything read for long: **IBM Plex Sans Hebrew** (`--sans`), body 16px/1.65, reader text 17px/1.8, measure ≤ 70ch.
- Identifiers, commands, WWNs, NAA: **Plex Mono** (`--mono`), LTR isolated.
- No all-caps labels, no eyebrow labels above headings, tabular numerals for counts.

## Signature move
The **fibre run**: the 10 stages drawn as a cable route with LC couplers; light fills it as work is approved.
Used on the trainee home and on each trainee card for the mentor. Nothing else is decorative.

## Rules
- One primary action per screen, filled `--pri`. Others are outline or ghost.
- Hit areas ≥ 32px (≥ 40px for main actions), visible focus ring (`--ring`), hover and disabled states.
- "Waiting for you" uses the yellow signal: trainee "מחכה לך", mentor "לבדיקה", counts in the shell.
- Trainee screens never show times, hours or durations.
- No network: fonts and icons are local; icons are inline SVG with one stroke width.

**Trainee reader after the course site (Peleg, 2026-12-20: «נראה הרבה יותר מובן, החלק של מידע לוקח את רוב המסך»):** the chapter page follows `site/index.html`: a side list of every topic with the current one open (each chapter with its read mark and approved/total tasks), a wide white reading sheet with the topic above the title and a position line ("פרק N מתוך M בנושא", tasks approved), the outline column ("בפרק הזה" plus the chapter's tasks with their state) from 1500px. Task cards have a header strip (kind of work, state). On a phone one sticky "פרקים" bar on the sheet opens the list (book icon, not a second hamburger). Home: the one next step, "מחכה לך" only when something waits, then the topics as numbered cards with progress. `content.css` is generated from the site by `tools/build_content_css.py` (blocks found by marker; system-only rules in `tools/content_extra.css`).

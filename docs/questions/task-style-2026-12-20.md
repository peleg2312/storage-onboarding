# How to rewrite the tasks (Peleg, 12-20 19:38)
Peleg's words: «הניסוחים של השאלות מאוד לא ברורות מבלבלות מושגים מוזרים כמו vhbus ומדבר בשמות מפתח וכזה מאוד מאוד מבלבל ... מאוד מאוד מבולגן לא אהבתי את הניסוחים תעשה את זה יותר קולע וברור».
His notes on the first MDS lab tasks: mds-lab-1 «תרשום ברור יותר, מאוד מבולגן, ולמה רק פורט אחד של טארגט ולא יותר?»; mds-lab-3 «מבולבל לי מאוד ולא מבין איך משתלב עם השאלה הקודמת»; mds-lab-4 «מאוד מבולגן וניסוח לא ברור בכלל, את סעיף 1 בכלל לא הבנתי».

Rewrite EVERY task in your chapters (the trainee-facing body, hints, and the mentor answer so it matches). Rules:
1. Start with one plain sentence: what you will do and why it matters at work.
2. Then short numbered steps, one action per step, in the order you really do them. Each step one or two short sentences. No step that packs three commands and two questions.
3. Questions: at most 2–3 per task, at the end, under "שאלות". Each question one clear sentence about understanding, not trivia.
4. Plain Hebrew a storage engineer speaks. Use the real product terms the team uses (zone, fcalias, igroup, LUN, datastore, SG, PVC). Explain a term in a few words the first time in the task if it is not basic. No odd or invented terms, no abbreviations the team doesn't say (e.g. "vhbus").
5. No developer-style names: no `<A>`, `<cluster_igroup>`, `ig_lab_<cluster>` style placeholders, snake_case variable names, JSON-ish keys, or file-path jargon in running text. Say it in words: "ה-VSAN של fabric A (10)", "ה-igroup של קלאסטר הבדיקות". A real command the trainee types may stay in code formatting, with real-looking example values, and only the commands that are needed.
6. Tasks inside a chapter must read as one story: say how this task continues the previous one ("ממשיכים מהמשימה הקודמת: ..."), and what state you should be in when you start.
7. Don't lose content that matters: keep every safety/cleanup rule, every fact from CLAUDE.md and docs/questions/decisions-2026-12-20.md (smart zoning = each zone 2 fcaliases, one init one target; WWPN from vCenter UI; lab test cluster "esxcluster test" with 2 ESXi, both exposed; PowerMax is production, only own objects; Unisphere only; etc). Keep task ids, data-* attributes, chapter structure, and the trainee rules (no times/durations, no "שלב").
8. Shorter is better. Aim for clearly less text than now.
9. Short plain sentences, no em-dashes.
Edit only site/index.html inside your chapters (and site/lessons only if a lesson text in your scope is clearly confusing). Don't touch `const CH`, the seed, content/ or system/ unless told.
Check: cd system && PYTHONPATH=app python3 -m onboarding convert ../site/index.html -o /tmp/<branch>.json must pass, and python3 -m unittest discover -s tests -q must be OK. Commit on your branch, message ending with:
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01RX5nwYC3zHu2NSUugrLqSH
Report briefly: commit id, how many tasks rewritten, text size before/after, anything unclear.

## Chapter boxes (added in improvement loop 7, 2026-12-21)
10. A self-check ("בדוק את עצמך") applies the idea to a new case: new numbers, a new symptom or a new request. Never the chapter's own example, and never a repeat of the predict box, the recap or the why box. Good form: "this happened, what is going on / what do you do?"
11. A predict box answers in one or two sentences and ends with "ההסבר כאן למטה." The mechanism is explained once, in the text that follows.
12. End of chapter order: recap ("בקצרה"), then the self-check, then the tasks. Reference material a newcomer doesn't need yet goes in `details.more` with a summary that starts "לעיון, לא צריך עכשיו".

## Tone (Peleg, 2026-12-21)
Peleg: «הנחפפים הם בני 20, אז להתאים את הלימוד והכל, לא לגרום לזה להיות ליצני או צעיר מדי, צריך להיות עדיין בפאן רציני».
13. Write to the trainee as a new engineer on the team: direct, respectful, concrete. Motivate with real stakes at work (what breaks, who is affected, what you will be able to do), not with praise or excitement.
14. No exclamation marks in prose, no emojis, no over-praise ("מעולה", "כל הכבוד", "מצוין" as a pat on the back), no cute or jokey lines, no "game" words for our own material (no "משחק", "לשחק", "ניקוד", "Boss fight"; say "תרגיל", "תרגיל שולחני", "תרגיל משולב", "מה נבדק בתחקיר"). Product names stay as they are (SANset "Game days", "My games").
15. An analogy stays only if it is precise and adult (for example the latency time scale). Otherwise explain the mechanism directly. No letters, office buildings or "like a scientist".
16. Feedback, also in UI strings and in demo data, says what was right or wrong and why ("נכון, והנימוק מחזיק", "חסר האימות ב-fabric B"), never a bare compliment.

## Length and objects (Peleg, 2026-12-27)
Quotes and answers: `decisions-2026-12-27.md`.
17. One task, one main point. Cut every step that does not serve it. More than 7 or 8 steps is a sign to cut.
18. Create as little as possible: one datastore, volume or PVC per chapter, and the following tasks work on it. A second object only when the task cannot be done without it.
19. A task that needs Linux says so before the steps, and uses the Linux VM that already exists in the lab. No new VM.
20. No load of any kind on the PowerMax.

## Sounding like a person (Peleg, 2026-12-29)
Peleg: «And use humizier skill on the text». Method: the public humanizer skill (github.com/blader/humanizer, 5.0.2), by its intent, since it is written for English.
21. State the fact and stop. No closing line that repeats the paragraph or makes it sound deep ("זה כל הסיפור", "לב העניין"), no run-up ("חשוב להבין ש", "הנקודה היא").
22. "לא X, אלא Y" only when it corrects a mistake a newcomer really makes.
23. No "=", "+" or "→" as words inside a sentence. They stay in formulas, tables, diagrams and UI paths.
24. Bold only for a term where it is defined, a list label, a UI name or a real warning.
25. Headings name the subject ("Cache"), without a tagline ("Cache: הלב של המערך").
26. Don't change the text of a self-check question (`summary` in `details.sc`) without a reason: trainees' review marks are keyed by it.

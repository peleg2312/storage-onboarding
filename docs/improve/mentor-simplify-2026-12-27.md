# Mentor side, simpler (2026-12-27)

Peleg 2026-12-27: «הצד חופף יותר מדי מסובך ומסורבל ... וכל פעם למלא הכל ... יותר מדי טקסט לא אפשרי לעבוד עם זה».

Measured in Chrome at 1440 px on a fresh seeded server, before (1.14.1, b343b00) and after. Words = visible words on the
job's screen (closed sections not counted). Fields = inputs the mentor sees on that screen (a row of score buttons
counts as one). Clicks = from the home screen to done, typing not counted.

| Job | Clicks before → after | Fields before → after | Words before → after |
|---|---|---|---|
| a. Who needs me today (home) | 0 → 0 | 0 → 0 | 333 → 82 |
| b. Review a submission, approve or return with a comment | 3 → 2 (open, decide) | 4 → 1 | 138 → 79 |
| c. Exam result: pass | 3 → 2 (open, "עבר") | 2 → 0 | 1869 → 61 |
| c. Exam result: points to revisit | 3 → 3 (open, "לחזור על החומר", send) | 2 → 1 | 1916 → 97 |
| d. One trainee's progress, skip a task | 3–4 → 3–4 (open, [topic], פטור, confirm) | 2 → 0 on the page, 1 in the dialog | 453 → 146 |
| e. Add a trainee | 3 → 3 (open, create, close) | 4 → 3 | 34 → 10 |
| f. Find the answer to a task | 2 → 1 (nav, type: up to 3 matches open by themselves) | 3 → 1 | 1663 → 1603 (the task index) |

## What changed

- **Home = "מה מחכה לך"**: one list (submissions, exam requests, new replies, trainees with no activity or not started),
  each row ends with its action ("לבדוק", "לבחון", "לקרוא", "לכרטיס"). Then the trainees (name, topic, approved/total,
  marks), who needs something first. Gone: the 4 tiles, the counts in the band, the filter, the queue and reply cards
  that repeated the tiles. Recent activity is closed under "פעילות אחרונה".
- **Review**: the answer, the written answer (open) beside it, one box for the trainee and two buttons that decide at
  once ("לאשר" / "להחזיר לתיקון"; returning needs the comment). "רק לשלוח את ההערה, בלי החלטה" stays as a link.
  Score, a file and the private note are under "עוד" (open by itself when a private note exists; own save button).
  No explanation paragraphs or examples.
- **Exam**: "עבר" decides at once; "לחזור על החומר" opens the list box with the chapter chips and "שליחה לנחפף".
  The note to the trainee is under "הערה לנחפף". The guide's parts are closed until opened; attempts and the
  topic's chapters are closed cards.
- **Trainee page**: one line of progress (topic, bar, tasks, chapters) instead of the week run, the legend and 4 tiles;
  "מחכה לך" with direct actions; tasks by topic with skip (current topic open); "היסטוריה" (submissions, reading,
  hints, drills, by week incl. the week run) closed; notes, start date and new password closed under "הערות ופרטים".
- **Add trainee**: name, username, password. Start date defaults to today (change it on the trainee page).
- **Answers**: search first; topic, type, open/close all and print under "עוד". A search that leaves up to 3 tasks
  opens them.
- **לבדיקה page**: one list, the same rows as the home.
- Nav "נחפפים" is now "בית".

## Nothing removed, only moved

Every capability is still there. Closed by default now: score, file to the trainee and private note on a review;
note to the trainee on an exam; the exam guide parts, attempts and topic chapters; the trainee page's history tabs,
the by-week table and run, start date, private notes and new password; the answers page filters and print; recent
activity on the home. Removed from view: the week numbers and "שבוע N · לפי התוכנית" on the home roster (the
"מאחור" mark stays; the weeks are on the trainee page under "היסטוריה › לפי שבוע"), the count of chapters an
exam locks, the level tags on review lists.

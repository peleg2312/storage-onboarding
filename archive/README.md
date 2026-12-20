# Archive of the claude.ai pages

These pages were made on claude.ai under Peleg's previous account, which this project no longer uses. Each folder holds the page's files exactly as they were published on 2026-12-20. The working copies are elsewhere in the repo, so edit those, not these.

| Folder | Page (title on claude.ai) | Working copy in the repo |
|---|---|---|
| `artifacts/site/` | חפיפת צוות אחסון: the course website, with `lessons/` and `gameday/` | `site/` (same files) |
| `artifacts/task-list/` | כל המשימות בחפיפה: every question, with relevant / half / not relevant marks, a quality mark and a note per task | none. `marks.json` holds Peleg's 28 marks (`mark` ok / half / no, `quality`, `note`). Task ids are as they were when he marked them; tasks he marked "no" were later removed, and the "half" ones were reworked |
| `artifacts/questions-doc/` | השאלות בחפיפה: all questions in stage order, as one document | none |
| `artifacts/demo/` | מערכת החפיפה (הדגמה): the browser-only demo of the system, as last published (before the submissions/review feature and the 230-task content) | `demo/` builds it from `system/` |

The 8 interactive lessons were also published as separate pages:

| Title | File |
|---|---|
| איך שרת מתחבר ל-Fibre Channel | `site/lessons/fc-basics.html` |
| איך חושפים host חדש ב-MDS | `site/lessons/mds-zoning.html` |
| איך PowerMax חושף device ל-ESXi | `site/lessons/powermax-masking.html` |
| איך NetApp חושף LUN ל-ESXi | `site/lessons/netapp-ontap-san.html` |
| אחסון ב-vCenter: מ-LUN ל-datastore ול-RDM | `site/lessons/vmware-storage.html` |
| איך PowerFlex מגיש volume | `site/lessons/powerflex-gen1.html` |
| איך CSI נותן volume לפוד | `site/lessons/csi.html` |
| שרשראות ה-lab מקצה לקצה | `site/lessons/lab-chain.html` |

Those 8 pages are byte-identical to the files in `artifacts/site/lessons/`, which I checked by sha256, so they aren't stored twice. Their sources and screenshots are in `visual-lessons/`.

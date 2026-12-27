# Learning research and what it changed (2026-12-22)

Peleg asked for research on how people learn and come to love a subject, applied quietly, with the course still serious, the questions and the reading kept, and more visual demonstrations like the 3D lessons.

## What the sources say

| Source | Finding | What we did with it |
|---|---|---|
| [SRI brief on simulations in STEM](https://www.sri.com/wp-content/uploads/2022/04/simulations-for-stem-learning-brief.pdf) | Simulation against none: g = 0.62. A simulation with guidance or feedback against a plain one: g = 0.49 | Simulations with guided steps and an explanation after each prediction, not a free toy |
| [Höffler and Leutner 2007](https://wikicap.ulb.be/images/e/ef/Hoffler_Leutner_2007.pdf) | Animation beats a still picture (d = 0.37) when it shows the thing being learned (0.40); decoration gives nothing (-0.05) | Every moving part stands for something real; no decoration |
| [Castro-Alonso et al. 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC7940870) | Short segments (d = 0.35 to 0.42) and the learner's own pace (0.45) help; too much motion at once hurts | One idea per step, a pause button, red marks the one thing to look at |
| [Gruber et al. 2014](https://pmc.ncbi.nlm.nih.gov/articles/PMC4252494) | People remembered 70.6% of answers they were curious about against 54.1%, and 45.9% against 28.1% a day later. Small samples | An open question at the end of a chapter that a later chapter answers; a prediction before every demonstration |
| [Hanus and Fox, summary page](https://ai.updf.com/paper-detail/assessing-the-effects-of-gamification-in-the-classroom-a-longitudinal-hanus-fox-dff76a9862467d426113ec530f83942016ae3a97) | A course with badges and a leaderboard lost motivation and satisfaction over time. Only the summary was read | No points, badges, streaks or leaderboard |
| [Amabile, the progress principle](https://hbswk.hbs.edu/item/6685.html) | In about 12,000 work diaries, progress in meaningful work was the most common event on the best days | Already in 1.9.0: progress by topic and the mentor's words on the home page |

The effect sizes come from other subjects and other learners. They say which direction is worth taking, not how much this course will improve.

## Where the line is

The trainee is not told "this is a motivation technique", but nothing misleads them: no fake urgency, no invented numbers about others, no loss threats, no endless feed. The interest comes from the subject.

## The simulations

| File | Chapter | What the trainee sees |
|---|---|---|
| `write-cache` | array | when the write gets its ACK, and why latency jumps only once the cache is full |
| `queue-latency` | performance | how latency climbs near saturation |
| `raid-rebuild` | protection | parity computed live, a failed disk, the rebuild |
| `thin-pool` | capacity | allocated against used, delete against UNMAP, a full pool |
| `multipath` | multipath | a fabric, controller or path failing under I/O |
| `fc-credits` | fc-flow | one slow host that hurts a healthy one |
| `mirror-rebuild` | pflex-internals | why more nodes rebuild faster, and a second failure |
| `io-journey` | journey | seven stations of one I/O, then five complaints to locate from the numbers |
| `snapshots` | ontap-data | who still points to a block: overwrite, delete, which snapshot frees space, volume restore against clone |
| `fc-login` | fc-login | four "the host sees no disk" faults to place by the tables, then one loose cable and the size of the zone |
| `pvc-stuck` | k8s | three stuck pods to place by the event, a dead node with an RWO volume, reclaimPolicy |

The last three (2026-12-27) don't repeat the 3D lessons `fc-basics`, `mds-zoning` and `csi`, which walk the normal order step by step. They start from a symptom and ask where it stopped.

The numbers inside are illustrative and chosen to show the behaviour. They are not measurements from the team's systems.

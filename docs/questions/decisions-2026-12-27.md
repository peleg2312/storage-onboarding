# Peleg's answers and requests, 2026-12-27 (applied in 1.12.0)

## Round 3 answers (a105 to a109)
- a105 yes: GameDay 2 is now a NetApp LIF port on the lab MDS. His note: «אבל אפשר בגלל שזה fi שרק הesx שלנו יושבים שם». So the mentor may also shut the FI port-channel by hand; the script refuses port-channels.
- a106 no: «לא לעשות fio על הpowermax». No fio, dd or other load on the PowerMax anywhere: tasks, Lab chapter, GameDay 15. PowerMax 6 task 3 sets and removes a limit, calculates its effect, and looks at a real production SG read-only.
- a107 yes: OpenShift 7 uses a user name that does not exist, never a wrong password for the real CSI user.
- a108 no: no extra logins check in the MDS 5 port-channel task.
- a109 no: the "host port in the wrong VSAN" exam fault stays: «אפשרית בגלל אותו סיבה fi שרק אנחנו שם אז אפשר לשחק עם זה».

## Requests
- «עניתי על שאלות ואין לי כח להביא סיפור על כל דבר תמשיך בלי»: no field stories. a97 to a104 were removed from the questions page. Don't ask again.
- «תעשה בכל שאלות שצריך linux ויש שאלות שאתה יכול לקצר ויותר להגיע לפונטה של השאלה במקום לעשות אלף ו2 דברים לא רוצה לבזבז להם את הזמן»: each task teaches one main point. The Linux part was read as: every task that needs Linux says so and uses the existing Linux VM (a26). Peleg has not confirmed that reading.
- «ותעשה פחות קאדר כמו ליצור אלף datastore ... אפשר נגיד ליצור רק אחד ולעבוד עליו ... אפשר גם יותר מאחד אבל לא עכשיו לכל משימה ליצור אלף דברים»: one datastore, volume or PVC per chapter, reused by its tasks.

## Facts checked against vendor pages
- Write-through after losing a controller: true for some arrays only. IBM FlashSystem / SVC documents it (`rmnodecanister` / `svc_deletenodefrmclustercli`: the remaining node "enters write-through mode"). Dell Unity KB 000196684 documents it for service mode. The text says "some arrays".
- PowerMax 8000: a brick includes an engine with two directors, cache and drive enclosures (Dell spec sheet h16739). Compute grows by a brick; capacity alone can also grow inside a brick.

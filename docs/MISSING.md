# Missing or not verifiable here (2026-12-20)

Things this round could not do or check, and what each needs.

| What | Why it's missing | Needs |
|---|---|---|
| OpenShift install of the package | No cluster here; image build and `oc apply -k deploy/openshift/` never tried | Peleg's cluster, the README fill-ins (image path, namespace, storageClass, Secrets) |
| GameDay against real systems | Rule: never run against real systems; only fakes and dry run were tested. The real-run confirm box was styled but never seen on screen | Lab targets and Secrets, the README checklist, `VERIFY` lines in the scripts checked in the lab |
| Claude Code plugins (superpowers, impeccable, ui-ux-pro-max, ponytail, frontend-design, playwright) | They install from the internet; this session read their guidance from their public repos instead. Playwright was used directly (playwright-core + Chrome) | Internet on the machine where Claude Code runs |
| `visual-lessons/src` build tools | They call an external generator repo that is not in the archive | That repo, if the lessons must be rebuilt from source |
| Lab facts still open | Peleg answered 80 on 12-20; 16 follow-ups remain (trainee host and its zoning, PowerMax-side zoning, FI behind the lab hosts, ONTAP lab node count, OCI, MDS/FI models, naming convention, smart-zoning output formats, SnapVX task, Solutions Enabler for GameDay 11, PowerFlex lab networks and MTU, Helm release, podmon, scli access, Splunk, real cases) | His answers on the questions page (a81–a96) |
| Lesson console error | The 8 lessons use `autofocus`, refused inside a sandboxed frame (harmless) | A fix in the lesson sources |
| Lesson cache after upgrade | Lessons are served with a 1-day cache and no version in the URL, so the new Escape-to-close script may be missed for a day after upgrade ("סגירה" still works) | Optional: version the lesson URLs |
| Hours on the mentor dashboard | The overview API gives weeks, not hours | A small API addition, if Peleg wants hours there |
| Course-site marks on claude.ai | Saved per person through the artifact's `db`; this path could not be tested outside claude.ai | A quick check by Peleg: mark a task, reload |
| Thumbnails for the two artifacts | Pages with a database get no automatic picture | Set one from the Share menu if wanted |

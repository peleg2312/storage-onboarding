# Brief: one visual lesson for the storage onboarding course

You build ONE interactive lesson (a single offline HTML file) for the Hebrew storage onboarding course of an infrastructure team. Two finished lessons are your reference and template; copy their structure and quality:

- `/home/user/work/lessons/netapp/` (NetApp ONTAP: FC path to ESXi and the exposure order vol → LUN → igroup → lun mapping → rescan → datastore). Best template for 3D.
- `/home/user/work/lessons/powerflex/` (PowerFlex Gen1).

Read in each: `build.mjs`, `model.mjs`, `model.test.mjs`, `scene.mjs` (2D fallback, Engine C), `scene3d.mjs` (light 3D), `evidence.json`, `.sources/`. Shared helper `/home/user/work/lessons/he-localize.mjs` (do NOT edit it; if you need a change there, say so in your report).

The Visualize skill (Studio) is installed at `/home/user/ext/visualize/repo` (read `SKILL.md`, `references/studio-director.md`, `references/studio-engines.md` only as needed; the templates above already show the working pattern). Node 24: `export PATH=/home/user/tools/node24/bin:$PATH`. Build silent: `node build.mjs --no-voice`. Never run the skill's publish/Commons/voice/usage-receipt steps, never publish or upload anything, never install anything new.

## What the lesson must be

- Audience: a new team member (נחפף) learning SAN storage. Goal: teach as clearly as possible what they need. Explanations in clear, short Hebrew; product, object and command names in English. Every term is explained in plain words before or where it is first used.
- 8 to 12 steps. Show EVERY real object in the real order it is created/used (the user insists on this; e.g. for NetApp vol, LUN, igroup with WWPNs, lun mapping with LUN ID and reporting nodes, rescan, NAA). Each exposure step shows the real command or UI action in a command bar (see `cmdBar` in netapp/scene3d.mjs and the `cmd` node in netapp/scene.mjs), and an HTML objects panel shows which objects exist / are current / not created yet.
- 1 or 2 `tryOut` challenges where the trainee changes a control (break something, change a step) and sees the result. Variants for a healthy and a broken state.
- Light 3D for the physical parts (hosts, switches, arrays, ports, cables), built exactly like netapp/scene3d.mjs: plain three.js, MeshStandardMaterial, low-poly boxes/tubes, HTML labels layer, OrbitControls, render only when dirty (pulse animation capped at 24 fps), `setPixelRatio(min(1.5, dpr))`, `powerPreference: "low-power"`, NO post-processing (no GTAO, bloom, MSAA passes, shadows). Logical objects go in the HTML panel or labels, not as 3D clutter. `mount()` must fall back to the 2D `scene.mjs` when WebGL is missing or throws. Target PC: Windows 10, CPU only, no graphics card, Chrome. Everything inside the one HTML file, no network at all.
- Keep the scene left of the right-hand objects panel (about 330px wide) and above the bottom command bar; tune CAMERAS so nothing hides behind the panel.
- Hebrew text: avoid sentences where a number + English unit or an English word ends a clause next to Hebrew in a way that breaks bidi (write `512GB` as one token, prefer Hebrew-first phrasing in callouts). Use "חופף" (mentor) and "נחפף" (trainee) if you mention them. No times or time frames in trainee text.

## Accuracy and evidence (most important)

These are real products; accuracy beats polish. Ground every claim in the course chapters first, then vendor docs:

- Course chapters: `/mnt/project-files/onboarding-content/chapters/*.json` (read only). Extract text with `python3 -I /home/user/work/chtext.py <files>`. Keep to what the chapters say where they cover it; do not contradict them. If you think a chapter is wrong, keep the lesson correct per vendor docs and list the conflict in your report.
- Vendor docs: use WebSearch / WebFetch (curl to vendor sites is often blocked). Store the exact quoted excerpt you rely on as a `.sources/<id>.txt` snapshot and record its sha256 (`node /home/user/ext/visualize/repo/scripts/evidence-sources.mjs --hash .sources/<file>`).
- `evidence.json` follows the same V2 format as the templates: sources with sha256, claims (sourced with exactly one passage per cited source, verbatim substring of the snapshot; simulated with checks; illustrative), coverage per step (title, narration, callout.N, prompt, success), cases (passing and failing reference cases for every success claim, per relevant variant), limits. Every number in step copy must appear in a mapped claim's text, basis, checks or passages. `python3 /home/user/work/evfix.py evidence.json` syncs claim steps from coverage. The build fails until evidence validates; fix it properly, never by deleting what the lesson teaches.
- Course rules (from the user): "NAA" means only the LUN identifier (NetApp naa.600a0980…, PowerMax naa.60000970…); the first hex digit of a WWN is "סוג ה-WWN", never NAA. The team cannot run esxcli or any command on ESXi; vCenter UI only, no PSA content. MDS: no checkpoint, no pending-diff, no copy run start when exposing a new host. No NVMe/TCP in NetApp content. Production Trident is NVMe/TCP and read-only (no Trident lab). Lab: end-to-end paths NetApp → MDS → UCS FI → ESXi and PowerMax → MDS → UCS FI → ESXi; the Linux server is a VM on ESXi (NetApp pRDM via MDS, no FC HBA in Linux); lab OpenShift has only the PowerFlex CSI.

## Checks you must run and pass

1. `node --test model.test.mjs` (write tests like the templates).
2. Build: `node build.mjs --no-voice` prints `Built ... (N KB)`; also `node build.mjs --no-voice --2d --out dist/<name>-2d.html` must build.
3. jsdom smoke: `cd /home/user/tools/jsd && node smoke.mjs <html>` → no errors, no runtimeIssues, no requests.
4. Real browser (software WebGL, like the trainee's PC): `cd /home/user/tools/chromium-npm && timeout 120 node shot.mjs <abs html> /tmp/<name>/sN.png 1366 768 "#step=N"` for several steps, and once with `NOGL=1` (2D fallback). Must report webgl true (SwiftShader), no logs/pageerrors, no reqs. LOOK at every screenshot with the Read tool and fix overlaps, clipped labels, objects hidden behind the panel, garbled bidi, empty areas. Iterate until it looks clean and professional.
5. Offline: the build already asserts no `src=http`/`<link href=http`; also grep the HTML for `fetch(` of http URLs, Google fonts, CDNs.

## Deliverable and report

Work only in your own directory `/home/user/work/lessons/<name>/` (create it by copying the netapp template files, then rewrite them). When done, copy the HTML to `/mnt/project-files/visual-lessons/<name>.html`, the source folder to `/mnt/project-files/visual-lessons/src/<name>/` without dist and node_modules (no rsync here: `(cd SRC && tar --exclude=dist --exclude=node_modules -cf - .) | (cd DEST && tar -xf -)`), and 2 or 3 screenshots to `/mnt/project-files/visual-lessons/screens/<name>-*.png`.

Report back (in English, concise): file paths, size in KB, WebGL yes/no + fallback checked, the step list (tab + title), the exposure/object order shown, sources used, anything you could not verify, any conflict with the course chapters (chapter file + what it says + what the vendor says), and which chapter the lesson should be linked from. Do not message the user and do not contact other sessions; your report is your only output.

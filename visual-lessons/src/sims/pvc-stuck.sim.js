/* A pod waits for its volume: which stage of the CSI flow stopped, by the objects and the event. PowerFlex CSI, WaitForFirstConsumer, RWO.
   Stages: 0 PVC waits for a pod, 1 CreateVolume, 2 attach, 3 stage (device and mount on the node), 4 publish, 5 running. */
const WHERE = ["ה-volume לא נוצר ב-PowerFlex", "ה-volume קיים, אבל לא מופה לנוד", "ה-volume ממופה, אבל הנוד לא הצליח לעשות mount", "האחסון תקין, האפליקציה קרסה"];
const ND = [[-.6, 2.5], [-.6, -2.3]], OB = [[-8.4, 3.1], [-8.4, .1], [-8.4, -2.9]];
const stuck = (tab, t, ev, extra, stop, ok, why, fix) => ({ tab, t, p: "<p>" + extra + "</p><p><b>מה-events:</b><br><code>" + ev + "</code></p>",
  on: (s) => { s.pod = true; s.at = stop; s.stop = stop; }, q: { q: "איפה זה נעצר?", a: WHERE, ok, why }, run: (s) => { s.show = true; }, controls: [{ btns: [{ label: fix, do: (s) => { s.stop = 9; } }] }] });
Sim({
  title: "הפוד תקוע: באיזה שלב נעצר ה-volume",
  note: "ההמחשה מראה את ה-CSI של PowerFlex. עם Trident סדר השלבים זהה, ורק מה שקורה במערך ובנוד שונה.",
  box: [-10.6, -4.4, 0, 10.6, 4.4, 2.8], yaw: -.28, pitch: .68,
  init: () => ({ pod: false, at: 0, stop: 9, acc: 0, t: 0, node: 0, dead: false, multi: false, policy: "Delete", gone: false, pvc: true }),
  steps: [
    { tab: "המסלול", t: "יש PVC, ועוד אין פוד",
      p: "<p>האפליקציה יצרה PVC. ב-StorageClass מוגדר <code>WaitForFirstConsumer</code>. ה-PVC במצב Pending כבר מהבוקר.</p>",
      q: { q: "זו תקלה?", a: ["כן, ה-driver לא עובד", "לא, הוא מחכה לפוד", "כן, אין מקום ב-pool"], ok: 1,
        why: "ב-WaitForFirstConsumer ה-volume נוצר רק אחרי שפוד תוזמן לנוד. עכשיו נוצר פוד. עקוב אחרי הסדר: יצירת volume, מיפוי לנוד, mount, ואז הפוד רץ." },
      run: (s) => { s.pod = true; },
      controls: [{ btns: [{ label: "להריץ שוב", do: (s) => { s.at = 0; s.acc = 0; } }] }] },
    stuck("תקיעה 1", "הפוד ב-ContainerCreating", "AttachVolume.Attach failed for volume", "ה-PVC כבר Bound, והפוד תוזמן ל-worker07.", 2, 1,
      "PVC במצב Bound אומר שה-volume קיים. ה-Attach הוא המיפוי ל-SDC של הנוד, והוא נכשל לפני שהנוד התחיל לעבוד. בודקים אם ה-SDC של worker07 מחובר ל-PowerFlex, ואת הלוג של ה-attacher.", "לחבר את ה-SDC"),
    stuck("תקיעה 2", "אותו מצב, event אחר", "MountVolume.MountDevice failed for volume", "גם כאן הפוד ב-ContainerCreating. ה-VolumeAttachment מראה <code>attached=true</code>.", 3, 2,
      "המיפוי הצליח, ולכן אין מה לחפש ב-PowerFlex. עכשיו העבודה היא בנוד: למצוא את ה-device, לפרמט ולעשות mount. בודקים את הלוג של ה-node pod שרץ על worker07.", "לתקן בנוד"),
    stuck("תקיעה 3", "ה-PVC לא עובר ל-Bound", "ProvisioningFailed: failed to provision volume", "הפעם יש פוד, וכבר נבחר לו נוד. ה-PVC עדיין Pending.", 1, 0,
      "יש פוד, אז ה-PVC כבר לא מחכה לו. ה-CreateVolume עצמו נכשל, למשל בגלל שם pool שגוי ב-StorageClass או pool מלא. ההודעה המלאה נמצאת ב-<code>oc describe pvc</code>.", "לתקן את ה-StorageClass"),
    { tab: "נוד נפל", t: "worker07 הפסיק לענות",
      p: "<p>פוד חדש תוזמן ל-worker08, והוא תקוע עם <code>Multi-Attach error</code>. ה-volume הוא RWO, וה-VolumeAttachment עדיין מצביע על worker07.</p>",
      on: (s) => { s.pod = true; s.at = 5; s.dead = true; s.multi = true; },
      q: { q: "מה עושים קודם?", a: ["מוחקים את ה-VolumeAttachment", "מוודאים ש-worker07 באמת כבוי", "מוחקים את ה-PVC ויוצרים חדש"], ok: 1,
        why: "נוד שלא עונה לא בהכרח כבוי. אולי רק הרשת שלו נפלה, והוא עדיין כותב. שני נודים שכותבים לאותה מערכת קבצים הורסים אותה, ולכן ההגנה הזו קיימת. רק כשבטוח שהוא כבוי, מסמנים אותו out-of-service וה-volume משתחרר." },
      controls: [{ btns: [{ label: "כבוי בוודאות: לסמן out-of-service", do: (s) => { if (s.multi) { s.multi = false; s.node = 1; s.at = 2; s.acc = 0; } } }] }] },
    { tab: "מוחקים PVC", t: "\"ניקיתי PVC ישן\"",
      p: "<p>הפוד כבר נמחק. ב-StorageClass כתוב <code>reclaimPolicy: Delete</code>. מישהו מוחק את ה-PVC.</p>",
      on: (s) => { s.at = 1.5; s.idle = true; },
      q: { q: "מה קורה ל-volume ב-PowerFlex?", a: ["נשאר, מחקו רק אובייקט ב-Kubernetes", "נמחק, עם כל הדאטה", "נשאר, אבל בלי מיפוי"], ok: 1,
        why: "עם Delete, מחיקת ה-PVC מוחקת גם את ה-PV וגם את ה-volume במערך. עם Retain ה-PV עובר ל-Released, וה-volume נשאר עד שמישהו מטפל בו ידנית. השווה בין שתי האפשרויות." },
      run: (s) => { s.pvc = false; },
      controls: [{ btns: [{ label: "Delete", on: (s) => s.policy === "Delete", do: (s) => { s.policy = "Delete"; s.pvc = true; } }, { label: "Retain", on: (s) => s.policy === "Retain", do: (s) => { s.policy = "Retain"; s.pvc = true; } }, { label: "למחוק את ה-PVC", do: (s) => { s.pvc = false; } }] }] },
  ],
  tick(s, dt) {
    s.t += dt;
    if (!s.pod || s.multi || s.idle) return;
    if (s.at === s.stop) { s.acc = (s.acc + dt) % 1.6; return; }
    if (s.at < 5) { s.acc += dt; if (s.acc > 1.2) { s.acc = 0; s.at++; } }
  },
  meters(s) {
    if (s.idle) { const keep = s.pvc || s.policy === "Retain"; return [["PVC", s.pvc ? "Bound" : "נמחק", !s.pvc], ["PV", s.pvc ? "Bound" : keep ? "Released" : "נמחק", !keep], ["volume ב-PowerFlex", keep ? "קיים" : "נמחק", !keep]]; }
    const f = (n) => s.show && s.at === s.stop && s.stop === n;
    return [["PVC", s.at > 1 ? "Bound" : "Pending", f(1)], ["attached", s.at > 2 ? "true" : s.at === 2 ? "false" : "אין", f(2) || s.multi], ["mount בנוד", s.dead && s.multi ? "לא ידוע" : s.at > 3 ? "יש" : "אין", f(3)], ["פוד", s.multi ? "ContainerCreating" : s.at > 4 ? "Running" : s.pod && s.at > 1 ? "ContainerCreating" : s.pod ? "Pending" : "אין", s.multi]];
  },
  draw(s, g) {
    const C = g.C, st = s.show && s.at === s.stop ? s.stop : -1, vol = s.idle ? s.pvc || s.policy === "Retain" : s.at > 1, map = !s.idle && s.at > 2;
    g.ground(-10.5, -4.3, -6.2, 4.3); g.ground(-3.4, .6, 2.4, 4.3); g.ground(-3.4, -4.3, 2.4, -.6); g.ground(4.8, -4.3, 10.5, 4.3);
    const obj = (i, name, sub, on, hot) => { const p = OB[i]; g.box(p[0], p[1], 0, 2.6, 1.5, .6, on ? { color: hot ? C.red : C.box } : { wire: true, color: C.glass, line: hot ? C.red : C.glass, lw: 1.5 }); g.label([p[0], p[1] + .3, .6], name, sub, { hot }); };
    obj(0, "PVC", s.idle ? (s.pvc ? "Bound" : "נמחק") : s.at > 1 ? "Bound" : "Pending", s.pvc, st === 1);
    obj(1, "PV", null, vol, false);
    obj(2, "VolumeAttachment", s.multi ? "עדיין worker07" : null, !s.idle && s.at > 1, st === 2 || s.multi);
    ND.forEach((p, i) => {
      const dead = s.dead && i === 0, here = s.pod && !s.idle && (s.multi ? true : i === s.node && s.at > 0);
      g.box(p[0], p[1], 0, 4.4, 2.6, .6, { color: C.box, a: dead ? .4 : 1 });
      if (here) { const run = !s.multi && s.at > 4; g.box(p[0] - 1, p[1], .6, 1.3, 1.3, 1, run ? { color: C.dark, bias: .5 } : { wire: true, color: C.glass, line: (s.multi && i === 1) || st === 4 ? C.red : C.glass, lw: 1.8, bias: .5 }); }
      if (map && i === s.node && (s.at > 3 || st === 3)) g.box(p[0] + 1.1, p[1], .6, 1, 1, .4, { color: st === 3 ? C.red : C.light, bias: .5 });
      g.label([p[0] + .3, p[1] + 1, .7], "worker0" + (7 + i), dead ? "לא עונה" : here && s.multi ? "הפוד החדש מחכה" : here ? (s.at > 4 ? "הפוד רץ" : "הפוד מחכה") : null, { hot: dead || st === 3 && i === s.node });
    });
    g.box(7.6, 0, 0, 4.6, 5.4, .5, { color: C.dark, bias: -20 });
    g.box(7.6, 0, .5, 1.9, 1.9, 1, vol ? { color: C.light, bias: 1 } : { wire: true, color: C.glass, line: st === 1 || (s.idle && !s.pvc) ? C.red : C.glass, lw: 1.8, bias: 1 });
    g.label([7.6, .8, 1.5], "volume", vol ? null : s.idle ? "נמחק עם הדאטה" : st === 1 ? "היצירה נכשלה" : "עוד לא נוצר", { hot: st === 1 || (s.idle && !vol) });
    g.label([7.6, -2.6, .2], "PowerFlex", null, { dy: -36 });
    const w = [[6.6, 0, .9], [3.6, ND[s.node][1] * .6, .9], [ND[s.node][0] + 1.6, ND[s.node][1], .9]];
    if (map || st === 2) g.wire(w, { w: 5, back: -1, color: st === 2 ? C.red : s.multi ? C.red : C.soft, dash: st === 2 ? [6, 7] : null });
    if (s.pod && !s.idle && !s.multi && s.at > 0 && s.at < 4) {
      const f = Math.min(1, s.acc / 1.2), q = f < .5 ? f * 2 : 2 - f * 2, from = [-8.4, s.at === 1 ? 3.1 : -2.9, 1.2], path = s.at === 1 ? [from, [-3, 0, 1.4], [6.4, 0, 1.4]] : s.at === 2 ? [from, [2, 0, 1.4], [6.4, 0, 1.4]] : w.slice().reverse();
      g.cube(g.along(path, q), .5, st >= 0 && f >= .5 ? C.red : C.dark, null, { bias: 5 });
    }
    if (s.at === 5 && !s.multi && !s.idle) { const f = (s.t * .7) % 1; g.cube(g.along(w, 1 - f), .4, C.dark, null, { bias: 5 }); }
  },
});

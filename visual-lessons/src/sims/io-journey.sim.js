/* One I/O from an application in a VM to the drives and back, then five complaints to locate on the path. */
const X = { vm: -11, esx: -7.6, fi: -3.6, mds: .2, port: 4.2, cache: 7.4, disk: 11 };
const ST = [
  ["vm", "VM", "האפליקציה כותבת לקובץ. מערכת הקבצים של ה-guest הופכת את זה לבלוק, וה-VM בטוחה שיש לה דיסק SCSI רגיל.", "שם ה-VM + <code>SCSI(0:1)</code>"],
  ["esx", "ESXi", "ה-host מוצא באיזה device יושב הדיסק הווירטואלי, בוחר נתיב ומכניס את הפקודה לתור של ה-device. אם התור מלא, הפקודה מחכה כאן.", "<code>naa.xxxx</code>, ונתיב כמו <code>vmhba2:C0:T1:L5</code>"],
  ["fi", "UCS FI", "ה-vHBA הופך את הפקודה ל-FC frames. ה-Fabric Interconnect מעביר אותם הלאה ל-MDS, בלי להחליט מי רואה את מי.", "WWPN של ה-initiator"],
  ["mds", "MDS", "הסוויץ' מנתב לפי FCID, אוכף zoning, ושולח frame רק כשיש credit פנוי בצד השני.", "FCID, VSAN ו-zone"],
  ["port", "פורט במערך", "המערך מקבל את הפקודה ובודק שה-initiator הזה רשאי לגשת ל-LUN: masking view ב-PowerMax, igroup ומיפוי ב-NetApp.", "WWPN של ה-target"],
  ["cache", "cache", "הבלוק נשמר בשני עותקים, וה-ACK יוצא לדרך חזרה. כאן נגמר ה-latency שהמערך מודד לכתיבה.", "NAA של ה-LUN: <code>60000970…</code> או <code>600a0980…</code>"],
  ["disk", "דיסקים", "אחרי שה-VM כבר קיבלה תשובה, המערך מוריד את הבלוק לדיסקים ברקע. קריאה שלא נמצאת ב-cache חייבת להגיע עד לכאן.", "SRP ב-PowerMax, aggregate ב-NetApp"],
];
const CASES = [
  { t: "\"ה-VM איטית מאז הבוקר\"", m: { GAVG: 20, KAVG: 18, DAVG: 2, arr: 1.5, tx: 0 }, ok: "esx", at: "esx",
    why: "KAVG של 18ms הוא זמן בתוך ה-host. ברגע שהפקודה יצאה מה-HBA היא חזרה תוך 2ms. בודקים תור מלא או limit על הדיסק ב-vCenter. ה-fabric והמערך נקיים, ואפשר להגיד את זה עם מספר." },
  { t: "\"כל ה-VMs על ה-host הזה איטיות\"", m: { GAVG: 18, KAVG: .1, DAVG: 18, arr: 2, tx: 34 }, ok: "mds", at: "mds",
    why: "ה-HBA מחכה 18ms, אבל המערך עונה תוך 2ms. ה-16ms החסרים הלכו ביניהם, וה-TxWait מראה שפורט ב-fabric עומד בלי credits. ממשיכים ל-MDS ומחפשים את ה-device שלא מחזיר אותם." },
  { t: "\"הכתיבות קפצו בבת אחת, לכל השרתים\"", m: { GAVG: 17, KAVG: .1, DAVG: 17, arr: 16.6, tx: 0 }, ok: "cache", at: "cache", wp: true,
    why: "המערך עצמו מדווח כמעט את כל הזמן, ורק בכתיבות. write pending בתקרה אומר שאין מקום פנוי ב-cache, וכל כתיבה מחכה שמשהו ירד לדיסק. עכשיו מחפשים מי כותב כל כך הרבה." },
  { t: "\"הדוח של הבוקר לוקח פי שלושה\"", m: { GAVG: 6, KAVG: .1, DAVG: 6, arr: 5.6, tx: 0 }, ok: "disk", at: "disk", hit: true,
    why: "הזמן במערך, ורק בקריאות. ה-read hit ירד מ-90% ל-40%, כלומר רוב הקריאות כבר לא נמצאות ב-cache ויורדות עד הדיסקים. שואלים מה השתנה בעומס: דוח חדש, סריקה או גיבוי." },
  { t: "\"האפליקציה תקועה, זה בטוח האחסון\"", m: { GAVG: .6, KAVG: .1, DAVG: .5, arr: .4, tx: 0 }, ok: "vm", at: "vm",
    why: "כל פקודה שיוצאת מה-VM חוזרת תוך 0.6ms. האחסון תקין לאורך כל הדרך, וההמתנה היא מעל שכבת הדיסק: CPU, זיכרון, נעילה באפליקציה או רשת. זו תשובה מלאה, כשהיא מגיעה עם המספרים." },
];
const PATH = [[X.vm, 0, 1.9], [X.esx, 0, 1.5], [X.fi, 0, .9], [X.mds, 0, .9], [X.port, 0, .9], [X.cache, 0, 1.3], [X.disk, 0, 1]];
const idx = (id) => ST.findIndex((q) => q[0] === id);
const walk = ST.map(([id, name, text, ident], i) => ({ tab: name, t: "תחנה " + (i + 1) + ": " + name, p: "<p>" + text + "</p><p><b>איך מזהים אותו כאן:</b> " + ident + "</p>", on: (s) => { s.mode = "walk"; s.i = i; } }));
Sim({
  title: "המסע של I/O אחד, ואיפה הוא נתקע",
  note: "התלונות והמספרים כאן נבנו לתרגול. בחקירה אמיתית משווים גם לרמה הרגילה של אותו אובייקט.",
  box: [-12.4, -2.6, 0, 12.4, 2.6, 3.4], yaw: -.4, pitch: .6,
  init: () => ({ mode: "walk", i: 0, t: 0, c: null, solved: false, q: [], acc: 0 }),
  steps: walk.concat(CASES.map((c, n) => ({
    tab: "תלונה " + (n + 1), t: c.t,
    p: "<p>לפניך המדדים של אותו רגע. " + (c.wp ? "write pending במערך: 100%. " : c.hit ? "read hit במערך: ירד מ-90% ל-40%. " : "") + "GAVG הוא מה שה-VM מרגישה, KAVG הוא הזמן בתוך ESXi, ו-DAVG הוא הזמן מהרגע שהפקודה יצאה מה-HBA.</p>",
    on: (s) => { s.mode = "case"; s.c = c; },
    q: { q: "איפה הזמן הולך?", a: ["בתוך ה-VM, מעל האחסון", "ב-ESXi", "ב-fabric", "ב-cache של המערך", "בדיסקים של המערך"], ok: ["vm", "esx", "mds", "cache", "disk"].indexOf(c.ok), why: c.why },
    run: (s) => { s.solved = true; },
  }))),
  tick(s, dt) {
    s.t += dt;
    if (s.mode === "case") {
      s.acc += dt; if (s.acc > .55) { s.acc = 0; if (s.q.length < 16) s.q.push({ p: 0, w: 0 }); }
      const stop = s.solved ? idx(s.c.at) : -1, last = s.c.at === "disk" ? 6 : 5;
      let waiting = 0;
      s.q = s.q.filter((o) => {
        if (stop > 0 && o.p < stop && o.p + dt * 2 >= stop && o.w < 2.6) { o.w += dt; o.p = stop - .001; o.n = waiting++; return true; }
        o.n = null; o.p += dt * 2; return o.p < last;
      });
    }
  },
  meters(s) {
    if (s.mode === "walk") return [["תחנה", s.i + 1 + " / 7"], ["הדרך", s.i < 1 ? "ב-guest" : s.i < 2 ? "ב-host" : s.i < 4 ? "ב-fabric" : "במערך"], ["השרת מחכה?", s.i < 6 ? "כן" : "לא, כבר קיבל ACK"]];
    const m = s.c.m, f = (v) => v + "ms", hot = s.solved;
    return [["GAVG", f(m.GAVG)], ["KAVG", f(m.KAVG), hot && s.c.ok === "esx"], ["DAVG", f(m.DAVG), hot && s.c.ok === "mds"], ["המערך מדווח", f(m.arr), hot && (s.c.ok === "cache" || s.c.ok === "disk")], ["TxWait בפורט", m.tx + "%", hot && m.tx > 0]];
  },
  draw(s, g) {
    const C = g.C, hot = s.mode === "walk" ? ST[s.i][0] : s.solved ? s.c.at : null, col = (id, d) => (id === hot ? C.red : d);
    g.ground(-12.3, -2.4, -5.9, 2.4); g.ground(-5.2, -2.4, 1.9, 2.4); g.ground(2.6, -2.4, 12.3, 2.4);
    g.wire([[X.vm, 0, .5], [X.esx, 0, .5], [X.fi, 0, .5], [X.mds, 0, .5], [X.port, 0, .5], [X.cache, 0, .5], [X.disk, 0, .5]], { w: 5, back: 3 });
    g.box(X.vm, 0, 0, 1.9, 1.9, 1.5, { color: col("vm", C.light) });
    for (let n = 0; n < 3; n++) g.box(X.esx, 0, n * .46, 2.4, 2.4, .4, { color: col("esx", C.box) });
    g.box(X.fi, 0, 0, 2.2, 2.6, .7, { color: col("fi", C.dark) });
    g.box(X.mds, 0, 0, 2.2, 2.6, .7, { color: col("mds", C.dark) });
    g.box(X.port, 0, 0, 1, 2.8, .7, { color: col("port", C.box) });
    g.box(X.cache, 0, 0, 2.3, 2.8, 1, { color: col("cache", C.light) });
    for (let n = 0; n < 5; n++) g.box(X.disk, 0, n * .42, 1.9, 2.8, .36, { color: col("disk", C.box) });
    const H0 = { vm: 1.5, esx: 1.35, fi: .7, mds: .7, port: .7, cache: 1, disk: 2.1 };
    ST.forEach(([id, name], i) => g.label([X[id], id === "port" || id === "fi" ? -1.3 : 1, H0[id] + (id === "port" || id === "fi" ? 0 : .1)], name, null, { hot: id === hot, dy: id === "port" || id === "fi" ? -46 : 12 }));
    if (s.mode === "walk") {
      const a = PATH[Math.max(0, s.i - 1)], b = PATH[s.i], q = Math.min(1, (s.t * .8) % 2.2);
      const p = g.along([a, b], q); g.cube([p[0], p[1] - .2, p[2] + .1], .75, s.i === 0 || q >= 1 ? C.dark : C.red, null, { bias: 3 });
      if (s.i === 6) { const r = g.along(PATH.slice(0, 6).reverse(), Math.min(1, (s.t * .35) % 1.3)); g.label([r[0], r[1], r[2] + .8], "ACK", null, { hot: true }); }
    } else for (const o of s.q) {
      const i = Math.floor(o.p), p = g.along([PATH[i], PATH[Math.min(6, i + 1)]], o.p - i), w = o.n == null ? 0 : o.n;
      g.cube([p[0] - (o.n == null ? 0 : .3 + Math.floor(w / 2) * .62), p[1] - .3 + (w % 2) * .62, p[2] + .1], .5, o.n == null ? C.dark : C.red, null, { bias: 3 });
    }
  },
});

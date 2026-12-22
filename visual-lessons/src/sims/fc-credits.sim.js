/* Buffer-to-buffer credits, and one slow host that stops a healthy one behind a shared ISL. */
const XA = 9, XB = 4, XE = -2.6, XH = -8.6;
const link = (a, b) => (t) => a.map((v, i) => v + (b[i] - v) * t);
const toHost = { 1: link([XE - 1.3, 1.6, .55], [XH + 1, 2.2, .55]), 2: link([XE - 1.3, -1.6, .55], [XH + 1, -2.2, .55]) };
const isl = link([XB - 1.3, 0, .55], [XE + 1.3, 0, .55]);
function newState() { return { mode: "san", cap: 8, speed: { 1: 1, 2: 1 }, limit: false, buf: [], wire: [], out: [], busy: { 1: 0, 2: 0 }, next: 0, gap: 0, turn: 0, rate: { 1: 1, 2: 1 }, win: 0, wait: 0, txw: 0, hw: { 1: 0, 2: 0 }, htx: { 1: 0, 2: 0 }, lt: 0, l: null, hist1: [], h: 0 }; }
/* the two-port example of the chapter: B has 3 buffers */
const LINK = [["A ו-B התחברו. ל-B יש 3 buffers, ולכן המונה של A הוא 3.", 3, 0], ["A שולח frame 1. המונה יורד.", 2, 1], ["A שולח frame 2.", 1, 2], ["A שולח frame 3. המונה 0.", 0, 3], ["ל-A יש עוד frames, אבל אסור לו לשלוח. הוא מחכה.", 0, 3], ["B פינה buffer ושלח R_RDY. המונה עולה ל-1.", 1, 2], ["A שולח frame 4, והמונה שוב 0.", 0, 3]];
Sim({
  title: "credits ו-slow drain: איך שרת אחד עוצר אחר",
  note: "הקצב ומספר ה-buffers להמחשה. בסוויץ' אמיתי יש עשרות credits לפורט, והעיקרון אותו עיקרון.",
  box: [-10, -4, 0, 10.6, 4, 2.6], yaw: -.3, pitch: .66,
  init: newState,
  steps: [
    { tab: "המונה", t: "לא שולחים בלי מקום בצד השני",
      p: "<p>פורט A שולח frames לפורט B. ל-B יש 3 מקומות (buffers). A מחזיק מונה של המקומות הפנויים, ומותר לו לשלוח רק כשהמונה גדול מ-0.</p>",
      on: (s) => { s.mode = "link"; },
      controls: [{ btns: [{ label: "הצעד הבא", do: (s) => { s.lt = (s.lt + 1) % LINK.length; s.anim = 0; } }, { label: "מהתחלה", do: (s) => { s.lt = 0; } }] }] },
    { tab: "הכול תקין", t: "שני שרתים, כבל אחד משותף",
      p: "<p>המערך שולח דאטה לשני שרתים. ה-frames של שניהם עוברים באותו ISL, הכבל שבין הסוויצ'ים, ונכנסים לאותם buffers ב-Switch A.</p><p>הקוביות השחורות הן של שרת 1, והאפורות של שרת 2. כולם מחזירים credits בזמן, וה-buffers כמעט ריקים.</p>" },
    { tab: "שרת 2 מאט", t: "שרת 2 מתחיל לעבוד לאט",
      p: "<p>בשרת 2 ה-CPU מלא, והוא מחזיר R_RDY לאט. הוא לא נפל, ואין שום שגיאה. שרת 1 בריא לגמרי.</p>",
      q: { q: "מה יקרה לשרת 1?", a: ["כלום, יש לו כבל משלו לסוויץ'", "הוא יקבל יותר, כי שרת 2 לוקח פחות", "גם הוא יאט, כמעט כמו שרת 2"], ok: 2,
        why: "ה-frames של שרת 2 לא יוצאים מ-Switch A, וממלאים את ה-buffers שלו. כשכולם תפוסים, Switch A לא מחזיר credits ל-Switch B, וה-ISL נעצר. ה-frames של שרת 1 עומדים בתור מאחוריו. התלונה תגיע משרת 1, והתקלה בשרת 2." },
      run: (s) => { s.speed[2] = .12; } },
    { tab: "מי האשם", t: "מוצאים את הפורט הנכון",
      p: "<p>אותה תקלה, ועכשיו מסתכלים רק על המונים. TxWait הוא הזמן שפורט רצה לשלוח ולא היו לו credits.</p>",
      on: (s) => { s.speed[2] = .12; },
      q: { q: "TxWait גבוה גם על ה-ISL וגם על הפורט לשרת 2. מאיפה הבעיה באה?", a: ["מה-ISL, הוא צר מדי", "משרת 2, הוא בקצה השרשרת", "מהמערך, הוא שולח יותר מדי"], ok: 1,
        why: "הולכים עם כיוון הדאטה עד הפורט האחרון שמחכה. ה-ISL מחכה ל-Switch A, ו-Switch A מחכה לשרת 2. אחרי שרת 2 אין עוד מי שמחכים לו, ולכן הוא המקור. הלינק אליו כמעט לא מנוצל, וזה מה שמבדיל slow drain מלינק מלא." } },
    { tab: "נסה בעצמך", t: "תן לשרת 1 לחזור לעבוד",
      p: "<p>שרת 2 איטי. נסה שני פתרונות: להוסיף buffers, או להגביל את הקצב שבו שולחים לשרת 2. איזה מהם באמת עוזר, ואיזה רק דוחה את הבעיה?</p><p>בפרק MDS 4 תפגוש את DIRL, הכלי של הסוויץ' שעושה את אחד מהם לבד.</p>",
      on: (s) => { s.speed[2] = .12; },
      controls: [
        { type: "range", label: "מהירות שרת 2", min: 5, max: 100, step: 5, get: (s) => Math.round(s.speed[2] * 100), set: (s, v) => { s.speed[2] = v / 100; }, fmt: (v) => v + "%" },
        { type: "range", label: "buffers ב-Switch A", min: 4, max: 24, step: 4, get: (s) => s.cap, set: (s, v) => { s.cap = v; }, fmt: (v) => String(v) },
        { btns: [{ label: "הגבל את הקצב לשרת 2", on: (s) => s.limit, do: (s) => { s.limit = !s.limit; } }] }] },
  ],
  tick(s, dt) {
    if (s.mode === "link") { s.anim = Math.min(1, (s.anim || 0) + dt * 1.6); return; }
    /* ISL: one frame every .16s, only when a buffer is free (credits = cap - buffered - on the wire) */
    s.gap -= dt; s.share = (s.share || 0);
    const credits = s.cap - s.buf.length - s.wire.length;
    if (s.gap <= 0) {
      if (credits > 0) {
        let h = 1 + (s.turn++ % 2);
        if (h === 2 && s.limit) { s.share += s.speed[2] * .9; if (s.share >= 1) s.share--; else h = 1; }
        s.wire.push({ h, t: 0 }); s.gap = Math.max(.16 + s.gap, .1);
      } else s.wait += dt;
    }
    s.wire = s.wire.filter((f) => { f.t += dt * 1.7; if (f.t >= 1) { s.buf.push({ h: f.h }); return false; } return true; });
    for (const h of [1, 2]) {
      s.busy[h] -= dt;
      const i = s.buf.findIndex((f) => f.h === h);
      if (i >= 0) { if (s.busy[h] <= 0) { s.buf.splice(i, 1); s.out.push({ h, t: 0 }); s.busy[h] = .15 / s.speed[h]; } else if (s.speed[h] < .5) s.hw[h] += dt; }
    }
    s.out = s.out.filter((f) => { f.t += dt * 1.6; if (f.t >= 1) { s.rate[f.h] += .32 / 4; return false; } return true; });
    for (const h of [1, 2]) s.rate[h] -= s.rate[h] * dt / 4;
    if ((s.win += dt) > 1) {
      for (const h of [1, 2]) { s.htx[h] = ease(s.htx[h], clamp(s.hw[h] / s.win, 0, 1), .6); s.hw[h] = 0; }
      s.txw = ease(s.txw, clamp(s.wait / s.win, 0, 1), .6); s.wait = 0; s.win = 0;
    }
    if ((s.h += dt) > .15) { s.h = 0; s.hist1.push(s.rate[1]); if (s.hist1.length > 120) s.hist1.shift(); }
  },
  meters(s) {
    if (s.mode === "link") { const l = LINK[s.lt]; return [["המונה של A", l[1], l[1] === 0], ["buffers תפוסים ב-B", l[2] + " / 3"], ["A יכול לשלוח?", l[1] ? "כן" : "לא", !l[1]]]; }
    const pc = (v) => Math.round(Math.min(1, v) * 100) + "%", free = Math.max(0, s.cap - s.buf.length - s.wire.length);
    return [["שרת 1 מקבל", pc(s.rate[1]), s.rate[1] < .6], ["שרת 2 מקבל", pc(s.rate[2])], ["credits ל-ISL", free + " / " + s.cap, free === 0], ["TxWait על ה-ISL", pc(s.txw), s.txw > .15], ["TxWait לשרת 2", pc(s.htx[2]), s.htx[2] > .15]];
  },
  chart: (s, g) => s.mode === "link" ? null : { title: "כמה שרת 1 מקבל, לאורך זמן", n: 120, max: 1.25, series: [{ v: s.hist1, color: s.rate[1] < .6 ? g.C.red : g.C.ink }] },
  draw(s, g) {
    const C = g.C;
    if (s.mode === "link") {
      const [txt, cr, used] = LINK[s.lt], a = s.anim == null ? 1 : s.anim;
      g.ground(-8.6, -2.6, 8.8, 2.6);
      g.box(-6, 0, 0, 3, 3.4, 1, { color: C.dark }); g.box(6, 0, 0, 3.2, 3.8, .5, { color: C.dark });
      g.wire([[-4.4, 0, .5], [4.3, 0, .5]], { w: 6 });
      g.label([-6, 0, 1.6], "פורט A", "credits: " + cr, { hot: cr === 0 }); g.label([6, 1.2, 2], "פורט B", "3 buffers");
      for (let i = 0; i < 3; i++) {
        g.box(6, -1.15 + i * 1.15, .5, 1.1, .95, .9, { wire: true, color: C.glass, line: C.glass, lw: 1.8, bias: .6 });
        g.box(-6, -1.15 + i * 1.15, 1, .6, .6, .12, { color: i < cr ? "#ffffff" : C.soft });
        if (i < used && !(i === used - 1 && a < 1 && [1, 2, 3, 6].includes(s.lt))) g.cube([6, -1.15 + i * 1.15, .55], .72, C.red);
      }
      if (a < 1 && [1, 2, 3, 6].includes(s.lt)) g.cube(g.along([[-4.4, 0, .5], [4.6, 0, .5], [6, -1.15 + (used - 1) * 1.15, .55]], a), .72, C.red);
      if (s.lt === 5) { const p = g.along([[4.4, 0, .9], [-4.6, 0, .9]], a); g.label([p[0], p[1], p[2]], "R_RDY", null, { hot: true }); }
      if (s.lt === 4) g.cube([-3.9, 0, .5], .72, C.soft);
      g.label([0, -3.4, 0], txt, null, { dy: -20 });
      return;
    }
    const slow = s.speed[2] < .6, full = s.cap - s.buf.length - s.wire.length <= 0;
    g.ground(-9.9, -3.7, -7.2, 3.7); g.ground(-4.6, -3.7, 6, 3.7); g.ground(7.4, -3.7, 10.6, 3.7);
    g.wire([[XA, 0, .3], [XB, 0, .3]], { w: 4 }); g.wire([[XB, 0, .3], [XE, 0, .3]], { w: 8, color: full ? C.red : C.line });
    g.wire([[XE - 1, 1.6, .3], [XH, 2.2, .3]], { w: 4 }); g.wire([[XE - 1, -1.6, .3], [XH, -2.2, .3]], { w: 4, color: slow ? C.red : C.line });
    for (let n = 0; n < 4; n++) g.box(XA, 0, n * .42, 2, 2.8, .36, { color: C.box });
    g.label([XA, .8, 1.7], "מערך");
    g.box(XB, 0, 0, 2.4, 3, .5, { color: C.dark }); g.label([XB, 1.6, .5], "Switch B");
    g.box(XE, 0, 0, 2.8, 5.2, .5, { color: C.dark }); g.label([XE, 2.6, .9], "Switch A", "buffers: " + Math.min(s.cap, s.buf.length + s.wire.length) + " מתוך " + s.cap, { hot: full });
    g.label([.7, 0, .4], "ISL", full ? "עצור, אין credits" : null, { hot: full, dy: -44 });
    for (const [h, y] of [[1, 2.2], [2, -2.2]]) {
      const ill = h === 2 && slow;
      for (let n = 0; n < 3; n++) g.box(XH, y, n * .46, 2, 1.9, .4, { color: ill ? C.red : C.light });
      g.label([XH, y + .6, 1.4], "שרת " + h, h === 1 ? "בריא" : ill ? "מחזיר credits לאט" : "בריא", { hot: ill });
    }
    const col = (h) => (h === 1 ? C.dark : C.light);
    for (let i = 0; i < Math.min(24, s.cap); i++) {
      const p = [XE + .8 - Math.floor(i / 8) * .75, -2.1 + (i % 8) * .6, .5];
      g.box(p[0], p[1], p[2], .54, .54, .05, { color: C.soft });
      if (s.buf[i]) g.cube([p[0], p[1], .55], .46, col(s.buf[i].h));
    }
    for (const f of s.wire) g.cube(isl(f.t), .5, col(f.h));
    for (const f of s.out) g.cube(toHost[f.h](f.t), .5, col(f.h));
  },
});

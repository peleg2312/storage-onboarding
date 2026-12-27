/* Write cache of a generic two-controller array: mirrored write, destage, write pending limit, write-through. */
const HY = [-3.2, 0, 3.2], CX = 1.2, CY = [-2, 2], DX = 7;
const LIMIT = 100, DRAIN = 14;
Sim({
  title: "ה-cache של המערך: מה קורה לכתיבה",
  note: "המספרים להמחשה. במערך אמיתי התקרה, הקצב וה-latency תלויים בדגם ובעומס.",
  box: [-8.6, -4.6, 0, 9, 4.6, 4], yaw: -.32, pitch: .62,
  init: () => ({ rate: 6, wp: 10, A: true, fly: [], back: [], hist: [], acc: [0, 0, 0], dacc: 0, h: 0, lat: .3, one: null, only: false }),
  steps: [
    { tab: "כתיבה אחת", t: "מתי השרת מקבל \"בוצע\"",
      p: "<p>שרת שולח בלוק אחד למערך. בפנים יש שני בקרים, לכל אחד cache, ומאחוריהם הדיסקים.</p>",
      on: (s) => { s.only = true; s.wp = 0; s.rate = 0; },
      q: { q: "באיזה רגע המערך עונה לשרת ACK?", a: ["כשהבלוק הגיע ל-cache של בקר אחד", "כשהבלוק נמצא ב-cache של שני הבקרים", "כשהבלוק נכתב לדיסק"], ok: 1,
        why: "קודם הבלוק מועתק ל-cache של הבקר השני, ורק אז חוזר ACK. אם בקר אחד ייפול שנייה אחר כך, העותק השני קיים. הכתיבה לדיסק קורית אחר כך, ברקע, והשרת לא מחכה לה." },
      run: (s) => { s.one = 0; },
      controls: [{ btns: [{ label: "שלח עוד בלוק", do: (s) => { s.one = 0; } }] }] },
    { tab: "עומס רגיל", t: "נכנס ויוצא באותו קצב",
      p: "<p>שלושה שרתים כותבים. הבלוקים נכנסים ל-cache, והמערך מוריד אותם לדיסקים ברקע (destage).</p><p>הגובה האדום בתוך הבקרים הוא ה-write pending: דאטה שכבר קיבל ACK ועוד לא ירד לדיסק. כל עוד המערך מספיק להוריד, המפלס נמוך וה-latency קבוע.</p>",
      on: (s) => { s.rate = 9; } },
    { tab: "עומס ממושך", t: "כותבים מהר יותר ממה שיורד",
      p: "<p>עכשיו השרתים כותבים מהר יותר ממה שהמערך מספיק להוריד לדיסקים, ולא מפסיקים.</p>",
      on: (s) => { s.rate = 9; s.wp = 22; },
      q: { q: "איך ייראה גרף ה-latency של הכתיבות?", a: ["יעלה בהדרגה, יחד עם המפלס", "יישאר שטוח, ואז יקפוץ בבת אחת", "לא ישתנה, כי הכול נכתב ל-cache"], ok: 1,
        why: "המפלס עולה, אבל השרתים לא מרגישים כלום: כל כתיבה עדיין נענית מה-cache. כשהמפלס מגיע לתקרה אין מקום פנוי, וכל כתיבה חדשה מחכה שמשהו ירד לדיסק. לכן התלונה מגיעה פתאום, למרות שהבעיה נבנתה הרבה לפני. מי שמסתכל על write pending רואה אותה בדרך." },
      run: (s) => { s.rate = 24; } },
    { tab: "בקר נופל", t: "נשאר בקר אחד",
      p: "<p>העומס רגיל, וה-cache כמעט ריק. עכשיו בקר A נופל.</p>",
      on: (s) => { s.rate = 9; },
      q: { q: "מה יקרה לכתיבות של השרתים?", a: ["ייכשלו עד שהבקר יחזור", "ימשיכו כרגיל, לבקר B יש cache משלו", "ימשיכו, אבל לאט יותר"], ok: 2,
        why: "לבקר B אין לאן להעתיק את הבלוק, ועותק יחיד בזיכרון הוא סיכון. לכן יש מערכים שעוברים אז ל-write-through, וכזה גם המערך שכאן: ACK רק אחרי שהבלוק ירד לדיסק. הוא מעדיף להיות איטי ולא לאבד דאטה." },
      run: (s) => { s.A = false; },
      controls: [{ btns: [{ label: "בקר A למעלה", on: (s) => s.A, do: (s) => { s.A = !s.A; } }] }] },
    { tab: "נסה בעצמך", t: "שנה את העומס",
      p: "<p>מצא את הקצב הגבוה ביותר שבו ה-latency נשאר יציב. אחר כך עבור אותו, חכה לקפיצה, ובדוק כמה זמן לוקח למערך להתאושש אחרי שמורידים את העומס.</p><p>שים לב לשרת 3: הוא כמעט לא כותב, ובכל זאת מקבל את אותו latency. ה-cache משותף לכולם.</p>",
      on: (s) => { s.rate = 9; },
      controls: [
        { type: "range", label: "קצב הכתיבה", min: 2, max: 30, get: (s) => s.rate, set: (s, v) => { s.rate = v; }, fmt: (v) => v + " בלוקים לשנייה" },
        { btns: [{ label: "בקר A למעלה", on: (s) => s.A, do: (s) => { s.A = !s.A; } }] }] },
  ],
  tick(s, dt) {
    const full = s.wp >= LIMIT - .5, wt = !s.A;
    if (s.one != null) { s.one += dt * .55; if (s.one > 5) s.one = null; }
    if (!s.only) {
      const drain = wt ? DRAIN * .7 : DRAIN, inn = wt ? Math.min(s.rate, drain) : full ? Math.min(s.rate, drain) : s.rate;
      const out = Math.min(drain, s.wp > 1 ? Math.max(inn, 4 + s.wp * .12) : inn);
      s.wp = clamp(s.wp + (inn - out) * dt, 0, LIMIT);
      s.in = inn;
      const target = wt ? 2.4 + Math.max(0, s.rate - drain) * .5 : full && s.rate > drain ? 5 + (s.rate - drain) * .35 : .3;
      s.lat = ease(s.lat, target, dt * 5);
      [.46, .46, .08].forEach((f, i) => { s.acc[i] += inn * f * dt * .55; while (s.acc[i] >= 1) { s.acc[i]--; s.fly.push({ h: i, t: 0 }); } });
      s.dacc += out * dt * .4; while (s.dacc >= 1) { s.dacc--; s.back.push({ t: 0, d: s.back.length % 3, c: s.A ? s.back.length % 2 : 1 }); }
      const v = full && s.rate > DRAIN ? .45 : .8;
      s.fly = s.fly.filter((f) => (f.t += dt * v) < 1); s.back = s.back.filter((f) => (f.t += dt * .8) < 1);
      if ((s.h += dt) > .15) { s.h = 0; s.hist.push(s.lat); if (s.hist.length > 140) s.hist.shift(); }
    }
  },
  meters: (s) => s.only
    ? [["הבלוק נמצא", s.one == null ? "עוד לא נשלח" : s.one < 1 ? "בדרך למערך" : s.one < 2 ? "cache A" : s.one < 3 ? "cache A + B" : s.one < 4 ? "ACK חזר לשרת" : "יורד לדיסק"], ["עותקים ב-cache", s.one == null || s.one < 1 ? 0 : s.one < 2 ? 1 : 2]]
    : [["latency כתיבה", s.lat.toFixed(1) + "ms", s.lat > 1], ["write pending", Math.round(s.wp) + "%", s.wp > 80], ["נכנס / יורד", Math.round(s.in || 0) + " / " + Math.round(!s.A ? Math.min(s.rate, DRAIN * .7) : Math.min(DRAIN, Math.max(s.in || 0, s.wp > 1 ? 4 + s.wp * .12 : 0)))], ["ACK אחרי", s.A ? "שני עותקים" : "דיסק", !s.A]],
  chart: (s, g) => s.only ? null : { title: "latency כתיבה לאורך זמן", n: 140, max: 9, series: [{ v: s.hist, color: s.lat > 1 ? g.C.red : g.C.ink }] },
  draw(s, g) {
    const C = g.C;
    g.ground(-8.4, -4.4, -4.6, 4.4); g.ground(-1.2, -4.4, 8.8, 4.4);
    HY.forEach((y, i) => {
      for (let n = 0; n < 3; n++) g.box(-6.6, y, n * .42, 1.9, 1.5, .36, { color: C.light });
      g.label([-6.6, y, 1.3], "שרת " + (i + 1), i === 2 && !s.only ? "כמעט לא כותב" : null);
      CY.forEach((cy, c) => { if (s.A || c) g.wire([[-5.6, y, .5], [-3, y * .3 + cy * .4, .5], [CX - 1.6, cy, .5]], { w: 2 }); });
    });
    CY.forEach((y, c) => {
      const up = s.A || c === 1, lvl = s.only ? 0 : up ? s.wp / LIMIT : 0;
      g.box(CX, y, 0, 3.1, 2.7, .5, { color: up ? C.dark : C.light, a: up ? 1 : .5 });
      if (lvl > .01) g.box(CX, y, .52, 2.7, 2.3, 2.3 * lvl, { color: C.red, a: .85, bias: .05 });
      g.box(CX, y, .52, 2.8, 2.4, 2.35, { color: C.glass, a: up ? .55 : .25, wire: true, line: C.glass, lw: 1.6, bias: .3 });
      g.label([CX, y, 3], "בקר " + "AB"[c], up ? "cache" : "למטה", { hot: !up });
    });
    if (s.A) g.wire([[CX, -.6, 1], [CX, .6, 1]], { w: 5, color: C.dark });
    for (let d = 0; d < 3; d++) {
      const y = -2.6 + d * 2.6;
      for (let n = 0; n < 4; n++) g.box(DX, y, n * .42, 1.8, 1.7, .36, { color: C.box });
      CY.forEach((cy, c) => { if (s.A || c) g.wire([[CX + 1.6, cy, .4], [DX - 1, y, .4]], { w: 2 }); });
    }
    g.label([DX, 0, 1.75], "דיסקים");
    for (const f of s.fly) {
      const cy = CY[s.A ? (f.h + (f.t > 2 ? 1 : 0)) % 2 : 1];
      g.cube(g.along([[-5.6, HY[f.h], .4], [-3, HY[f.h] * .3 + cy * .4, .4], [CX - 1.5, cy, .4]], f.t), .42, s.lat > 1 ? C.red : C.dark);
    }
    for (const f of s.back) g.cube(g.along([[CX + 1.5, CY[f.c], .3], [DX - .9, -2.6 + f.d * 2.6, .3]], f.t), .36, C.soft);
    if (s.one != null) {
      const t = s.one, a = [CX, CY[0], .9], b = [CX, CY[1], .9], h = [-5.6, HY[0], .5], m = [-3, HY[0] * .3 + CY[0] * .4, .5];
      if (t < 1) g.cube(g.along([h, m, [CX - 1.5, CY[0], .5], a], t), .7, C.red);
      else { g.cube(a, .7, C.red); if (t < 2) g.cube(g.along([a, b], t - 1), .7, C.red); else if (t < 4) g.cube(b, .7, C.red); }
      if (t >= 2 && t < 4) { const p = g.along([a, [CX - 1.5, CY[0], .8], m, h], t - 2); g.label([p[0], p[1], p[2] + .3], "ACK", null, { hot: true }); }
      if (t >= 4) { g.cube(g.along([a, [DX, -2.6, 1.8]], t - 4), .7, C.dark); g.cube(b, .7, C.soft); }
    }
  },
});

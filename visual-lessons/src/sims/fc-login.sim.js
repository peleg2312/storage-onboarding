/* The FC login order as an investigation: which stage did it stop at, by what the tables show. Last step: who gets an RSCN. */
const SEQ = [
  { n: "לינק", a: "host", b: "sw" }, { n: "FLOGI", a: "host", b: "sw" }, { n: "רישום", a: "host", b: "ns" }, { n: "שאילתה", a: "host", b: "ns" },
  { n: "PLOGI ו-PRLI", a: "host", b: "tgt" }, { n: "REPORT LUNS", a: "host", b: "tgt" },
];
const AT = { host: [-8.6, 0, 1.2], sw: [-1.4, 0, 1.1], ns: [-1.4, 3, 1.1], tgt: [5, 0, 1.1], lun: [9.2, 0, 1] };
const WHY = ["כבל, SFP או מהירות", "הגדרות הפורט בסוויץ'", "zoning", "masking במערך"];
const fault = (tab, t, p, stop, ok, why, fix) => ({ tab, t, p, on: (s) => { s.stop = stop; s.at = stop; s.on = true; }, q: { q: "איפה זה נעצר?", a: WHY, ok, why }, run: (s) => { s.show = true; },
  controls: [{ btns: [{ label: fix, do: (s) => { s.stop = 9; } }] }] });
Sim({
  title: "השרת לא רואה את הדיסק: באיזה שלב זה נעצר",
  note: "בהמחשה יש fabric אחד. בחיים בודקים את שני ה-fabrics, וכל אחד לבד.",
  box: [-10.4, -3.6, 0, 10.6, 4.4, 2.8], yaw: -.3, pitch: .62,
  init: () => ({ on: false, at: 0, t: 0, stop: 9, rscn: false, wide: true, msgs: [], acc: 0, asks: 0, up: true }),
  steps: [
    { tab: "הרצף", t: "מחברים שרת חדש",
      p: "<p>הכבל מחובר, ועדיין לא הגדרנו לשרת שום zone. המערך מחובר לאותו סוויץ'.</p>",
      q: { q: "עד איפה השרת יגיע לבד, בלי zone?", a: ["לא יקבל אפילו כתובת", "יקבל כתובת ויירשם, אבל לא יראה את המערך", "יראה את המערך, אבל בלי LUNs"], ok: 1,
        why: "FLOGI ורישום ב-name server לא תלויים ב-zoning. רק כשהשרת שואל אילו targets יש, התשובה מסוננת לפי ה-zones, והוא מקבל רשימה ריקה. הוסף zone, וראה את ההמשך." },
      run: (s) => { s.on = true; s.stop = 3; s.show = true; },
      controls: [{ btns: [{ label: "להוסיף zone", do: (s) => { s.stop = 9; } }] }] },
    fault("תקלה 1", "\"חיברנו שרת, ואין לו דיסקים\"", "<p>בודקים בסוויץ': השרת מופיע ב-FLOGI database, והוא רשום ב-name server. בצד השרת לא מופיע אף target.</p>", 3, 2,
      "השרת כבר בתוך ה-fabric, אז הכבל והפורט תקינים. הוא שאל את ה-name server וקיבל רשימה ריקה, וזה מה ש-zone חסר נראה כמוהו. מול המערך הוא עוד לא דיבר, ולכן מוקדם לבדוק masking.", "להוסיף zone"),
    fault("תקלה 2", "\"הוסיפו zone, ועדיין אין דיסקים\"", "<p>הפעם השרת רואה את ה-target ועשה אליו login. גם במערך רואים שה-WWPN של השרת מחובר. REPORT LUNS חוזר ריק.</p>", 5, 3,
      "אם יש login לפורט של המערך, כל הדרך ברשת עובדת. המערך פשוט לא הוגדר להציג לשרת הזה LUNs. אחרי שמתקנים את ה-masking עושים rescan בשרת.", "להוסיף הרשאה במערך"),
    fault("תקלה 3", "\"החליפו כבל, והשרת נעלם\"", "<p>השרת לא מופיע ב-FLOGI database. הפורט בסוויץ' מופעל, אבל הלינק שלו למטה.</p>", 0, 0,
      "בלי לינק אין שום שלב אחריו. ה-zone וה-masking יכולים להיות מושלמים, וזה לא ישנה. מתחילים מלמטה: כבל, SFP, ואם שני הצדדים תומכים באותה מהירות.", "להחליף את הכבל"),
    fault("תקלה 4", "\"הלינק ירוק, אבל השרת לא שם\"", "<p>הלינק למעלה בשני הצדדים. השרת לא מופיע ב-FLOGI database, ולכן גם לא ב-name server.</p>", 1, 1,
      "האור עובר, אז הכבל תקין. השרת לא הצליח להצטרף ל-fabric, ולכן בודקים את הגדרות הפורט: סוג הפורט, והרשת הלוגית שהוא שייך אליה. אחר כך בודקים גם את הכרטיס בשרת.", "לתקן את הגדרת הפורט"),
    { tab: "כבל רופף", t: "שרת אחד שעולה ויורד",
      p: "<p>עכשיו יש שמונה שרתים ומערך אחד, וכולם באותו zone גדול. הכבל של שרת 1 רופף, והוא מתחבר ומתנתק שוב ושוב.</p>",
      on: (s) => { s.rscn = true; s.up = true; },
      q: { q: "מי מקבל הודעה בכל פעם שזה קורה?", a: ["רק המערך", "כל מי שנמצא איתו ב-zone", "אף אחד, זו בעיה של שרת 1"], ok: 1,
        why: "ה-fabric שולח RSCN לכל מי שבאותו zone, וכל אחד מהם שואל שוב את ה-name server. שבעה שרתים תקינים עובדים בגלל כבל של מישהו אחר. עבור ל-zones קטנים, וראה מי עוד מקבל הודעה." },
      run: (s) => { s.bounce = true; },
      controls: [{ btns: [{ label: "zone אחד גדול", on: (s) => s.wide, do: (s) => { s.wide = true; s.asks = 0; s.msgs = []; } }, { label: "zone לכל שרת", on: (s) => !s.wide, do: (s) => { s.wide = false; s.asks = 0; s.msgs = []; } }] }] },
  ],
  tick(s, dt) {
    s.t += dt;
    if (s.rscn) {
      if (s.bounce) { s.acc += dt; if (s.acc > 1.5) { s.acc = 0; s.up = !s.up; for (let i = 0; i < 9; i++) if (i && (s.wide || i === 8)) { s.msgs.push({ i, t: 0 }); } } }
      s.msgs = s.msgs.filter((m) => { m.t += dt * .8; if (m.t >= 1) { s.asks++; return false; } return true; });
      return;
    }
    if (!s.on) return;
    if (s.at < 6 && s.at !== s.stop) { s.acc += dt; if (s.acc > 1.1) { s.acc = 0; s.at++; } }
    else if (s.at === s.stop) s.acc = (s.acc + dt) % 1.6;
  },
  meters(s) {
    if (s.rscn) return [["שרת 1", s.up ? "מחובר" : "מנותק", !s.up], ["שרתים תקינים שמקבלים הודעה", s.bounce ? (s.wide ? "7" : "0") : "?", s.bounce && s.wide], ["שאילתות חוזרות", String(s.asks), s.asks > 20]];
    const d = (n, y, no) => (s.at > n ? y : s.at === s.stop && s.stop <= n ? no : "עוד לא");
    const bad = (n) => s.show && s.on && s.at === s.stop && s.stop === n;
    return [["לינק", d(0, "למעלה", "למטה"), bad(0)], ["FLOGI database", d(1, "מופיע", "לא מופיע"), bad(1)], ["name server", d(2, "רשום", "לא רשום"), bad(2)], ["targets", d(3, "1", "0"), bad(3)], ["LUNs", d(5, "2", "0"), bad(5)]];
  },
  draw(s, g) {
    const C = g.C;
    if (s.rscn) {
      g.ground(-10.3, -3.5, -5.6, 4.3); g.ground(-3.4, -3.5, 1.4, 4.3); g.ground(3.4, -3.5, 10.5, 4.3);
      const pos = (i) => (i === 8 ? [7, .4, 1] : [-8 + (i % 2) * 1.9 - .9, 3.4 - Math.floor(i / 2) * 2.1, .7]);
      for (let i = 0; i < 8; i++) { const p = pos(i), b = i === 0; g.wire([[p[0], p[1], .35], [-1, .4, .35]], { w: 2, back: 3, color: b ? C.red : C.line, dash: b && !s.up ? [5, 6] : null }); g.box(p[0], p[1], 0, 1.4, 1.3, .7, { color: b ? C.red : C.box, a: b && !s.up ? .45 : 1 }); }
      g.wire([[-1, .4, .35], [7, .4, .35]], { w: 4, back: 3 });
      g.box(-1, .4, 0, 2.6, 3, .8, { color: C.dark }); g.box(7, .4, 0, 3, 3, 1, { color: C.light });
      g.label([-8.9, 3.4, .7], "שרת 1", s.up ? null : "מנותק", { hot: true }); g.label([-1, 1.4, .8], "סוויץ'"); g.label([7, 1.4, 1], "מערך");
      for (const m of s.msgs) { const p = pos(m.i); g.cube(g.along([[-1, .4, 1.1], [p[0], p[1], 1], [-1, .4, 1.1]], m.t), .42, m.t < .5 ? C.red : C.dark, null, { bias: 3 }); }
      return;
    }
    const cur = s.on && s.at < 6 ? SEQ[s.at] : null, stuck = s.show && s.on && s.at === s.stop, link = s.at > 0, hot = (id) => stuck && cur.b === id;
    g.ground(-10.3, -2.4, -6.6, 2.4); g.ground(-4.2, -2.4, 1.4, 4.3); g.ground(2.8, -2.4, 10.5, 2.4);
    g.wire([[-8.6, 0, .5], [-1.4, 0, .5]], { w: 5, back: 3, color: s.on && s.stop === 0 && stuck ? C.red : link ? C.soft : C.line, dash: link ? null : [6, 7] });
    g.wire([[-1.4, 0, .5], [5, 0, .5]], { w: 5, back: 3, color: s.at > 4 ? C.soft : C.line, dash: s.at > 3 ? null : [6, 7] });
    g.wire([[-1.4, 0, .4], [-1.4, 3, .4]], { w: 3, back: 3 });
    for (let n = 0; n < 3; n++) g.box(-8.6, 0, n * .42, 2.4, 2.4, .36, { color: C.box });
    g.box(-1.4, 0, 0, 2.8, 2.4, .8, { color: stuck && s.stop < 2 ? C.red : C.dark });
    g.box(-1.4, 3, 0, 2.2, 1.4, .8, { color: hot("ns") ? C.red : C.box });
    g.box(5, 0, 0, 1.4, 2.4, .8, { color: C.box });
    for (const y of [-.8, .8]) g.box(9.2, y, 0, 1.6, 1.2, 1, s.at > 5 ? { color: C.light } : { wire: true, color: C.glass, line: hot("tgt") ? C.red : C.glass, lw: 1.6 });
    g.label([-8.6, .8, 1.2], "שרת", s.at > 1 ? "יש FCID" : null); g.label([-1.4, -1, .8], "סוויץ'", null, { dy: -44 }); g.label([-1.4, 3.4, .8], "name server", hot("ns") ? "רשימה ריקה" : s.at > 2 ? "השרת רשום" : null, { hot: hot("ns") });
    g.label([5, .8, .8], "פורט במערך"); g.label([9.2, 1, 1], "LUNs", hot("tgt") ? "לא מוצגים לשרת" : null, { hot: hot("tgt") });
    if (cur && s.stop !== 0) {
      const a = AT.host, b = AT[cur.b], w = cur.b === "sw" ? [a, b] : [a, AT.sw, b], f = Math.min(1, s.acc / 1.1), q = f < .5 ? f * 2 : 2 - f * 2;
      g.cube(g.along(w, q), .55, stuck && f >= .5 ? C.red : C.dark, null, { bias: 4 });
      g.label([cur.b === "tgt" ? 1.9 : -5, 0, .3], cur.n, null, { dy: -46 });
    }
  },
});

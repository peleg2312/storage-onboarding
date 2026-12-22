/* Four paths to one LUN: two HBAs, two fabrics, two controllers. ALUA (owner controller) or symmetric. */
const H = [-8.6, 0], SWX = -2.2, SWY = [2.3, -2.3], AX = 5.2, AY = [2.3, -2.3];
/* paths: HBA/fabric f, controller c */
const PS = [[0, 0], [0, 1], [1, 0], [1, 1]];
const route = ([f, c]) => [[H[0] + 1, SWY[f] * .35, .6], [SWX - 1.2, SWY[f], .5], [SWX + 1.2, SWY[f], .5], [AX - 1.5, AY[c] + (f ? -.5 : .5), .6], [AX, AY[c], .8]];
const R = PS.map(route);
const up = (s, i) => s.fab[PS[i][0]] && s.ctl[PS[i][1]];
const best = (s, i) => s.sym || PS[i][1] === s.own;
function using(s) { const a = [0, 1, 2, 3].filter((i) => up(s, i)), b = a.filter((i) => best(s, i)); return b.length ? b : a; }
Sim({
  title: "ארבעה נתיבים ל-LUN אחד: מה קורה כשמשהו נופל",
  note: "ה-latency להמחשה. בזמן אמת הזיהוי של נתיב מת לוקח שניות, ולפעמים יותר.",
  box: [-10, -4.2, 0, 9.4, 4.2, 2.6], yaw: -.3, pitch: .72,
  init: () => ({ fab: [true, true], ctl: [true, true], own: 0, sym: false, flap: false, io: [], n: 0, acc: 0, lat: .4, hist: [], h: 0, tr: 0, ft: 0 }),
  steps: [
    { tab: "4 נתיבים", t: "דיסק אחד, ארבע דרכים",
      p: "<p>לשרת שני כרטיסים, כל אחד מחובר ל-fabric אחר, וכל fabric מגיע לשני הבקרים. יחד: 4 נתיבים לאותו LUN.</p><p>המערך הזה עובד ב-ALUA, וה-LUN שייך לבקר A. לכן ה-I/O הולך בשני הנתיבים אליו (קו עבה), והשניים לבקר B מחכים.</p>" },
    { tab: "fabric נופל", t: "Fabric A נופל",
      p: "<p>סוויץ' ב-Fabric A מאבד חשמל. השרת והמערך תקינים.</p>",
      q: { q: "על כמה נתיבים ה-I/O ממשיך?", a: ["על אף אחד, האפליקציה מקבלת שגיאה", "על אחד", "על שניים"], ok: 1,
        why: "נשארו שני נתיבים, שניהם דרך Fabric B: אחד לבקר A ואחד לבקר B. ה-I/O הולך רק בזה שמגיע לבקר הבעלים. השני עדיין non-optimized, ונשמר למקרה שגם זה ייפול. האפליקציה ממשיכה, אבל עכשיו כשל אחד נוסף כבר מסוכן." },
      run: (s) => { s.fab[0] = false; } },
    { tab: "בקר נופל", t: "בקר A נופל",
      p: "<p>שני ה-fabrics תקינים, אבל הבקר שה-LUN שייך לו יורד.</p>",
      q: { q: "מה האפליקציה תרגיש?", a: ["עצירה קצרה, ואז ממשיכים כרגיל", "ה-LUN לא זמין עד שבקר A חוזר", "כלום, בכלל"], ok: 0,
        why: "בקר B לוקח את הבעלות על ה-LUN. בזמן המעבר הנתיבים במצב transitioning והפקודות מחכות כמה שניות. אחר כך הנתיבים לבקר B הופכים ל-optimized, וה-I/O חוזר לקצב רגיל. זה מה שקורה גם בשדרוג מתוכנן, ולכן שרת חייב להיות מחובר לשני הבקרים." },
      run: (s) => { s.ctl[0] = false; s.tr = 3; } },
    { tab: "מערך סימטרי", t: "אותה תקלה, מערך אחר",
      p: "<p>במערך סימטרי כמו PowerMax אין בקר בעלים: כל ארבעת הנתיבים optimized וכולם עובדים.</p><p>הפל עכשיו את Fabric A, והשווה למה שראית ב-ALUA: כמה נתיבים עבדו לפני, וכמה אחרי.</p>",
      on: (s) => { s.sym = true; },
      controls: [{ btns: [{ label: "Fabric A למעלה", on: (s) => s.fab[0], do: (s) => { s.fab[0] = !s.fab[0]; } }] }] },
    { tab: "נסה בעצמך", t: "כמה כשלים אפשר לשרוד?",
      p: "<p>מצא שני כשלים שיחד מנתקים את השרת, ושני כשלים שיחד עדיין משאירים לו נתיב.</p><p>אחר כך החזר הכול, והפעל \"נתיב לא יציב\". הסתכל על הגרף, והשווה אותו לגרף של נתיב שפשוט נפל.</p>",
      controls: [
        { label: "רכיבים", btns: [["Fabric A", "fab", 0], ["Fabric B", "fab", 1], ["בקר A", "ctl", 0], ["בקר B", "ctl", 1]].map(([label, k, i]) => ({ label: label + " למעלה", on: (s) => s[k][i], do: (s) => { s[k][i] = !s[k][i]; } })) },
        { label: "סוג", btns: [{ label: "נתיב לא יציב", on: (s) => s.flap, do: (s) => { s.flap = !s.flap; } }, { label: "מערך סימטרי", on: (s) => s.sym, do: (s) => { s.sym = !s.sym; } }] }] },
  ],
  tick(s, dt) {
    if (!s.sym && !s.ctl[s.own] && s.ctl[1 - s.own]) { s.own = 1 - s.own; if (!s.tr) s.tr = 3; }
    s.tr = Math.max(0, s.tr - dt);
    s.ft += dt; s.bad = s.flap && up(s, 0) && (s.ft % 2.4) < 1.1;
    const u = using(s), wait = s.tr > 0 && !s.sym;
    s.acc += dt * 5;
    while (s.acc >= 1) { s.acc--; if (u.length && !wait) s.io.push({ p: u[s.n++ % u.length], t: 0 }); }
    s.io = s.io.filter((o) => { if (!up(s, o.p)) return false; if (o.p === 0 && s.bad && o.t > .35 && o.t < .5) return true; return (o.t += dt * .8) < 1; });
    const opt = u.length && best(s, u[0]);
    s.lat = ease(s.lat, !u.length ? 9 : wait ? 7 : s.bad && u.includes(0) ? 6 : opt ? (u.length > 1 ? .4 : .5) : .9, dt * 6);
    if ((s.h += dt) > .15) { s.h = 0; s.hist.push(s.lat); if (s.hist.length > 130) s.hist.shift(); }
  },
  meters(s) {
    const n = [0, 1, 2, 3].filter((i) => up(s, i)).length, u = using(s), wait = s.tr > 0 && !s.sym;
    return [["נתיבים חיים", n + " / 4", n < 4], ["נושאים I/O", wait ? 0 : u.length, wait || !u.length], ["הבעלים של ה-LUN", s.sym ? "אין, סימטרי" : "בקר " + "AB"[s.own]], ["latency", !u.length ? "אין נתיב" : wait ? "ממתין" : s.lat > 2 ? "תקיעות" : s.lat.toFixed(1) + "ms", !u.length || wait || s.lat > 2]];
  },
  chart: (s, g) => ({ title: "latency של ה-device, לאורך זמן", n: 130, max: 9.5, series: [{ v: s.hist, color: s.lat > 2 ? g.C.red : g.C.ink }] }),
  draw(s, g) {
    const C = g.C, u = using(s), wait = s.tr > 0 && !s.sym;
    g.ground(-9.9, -3.9, -6.9, 3.9); g.ground(-4.2, .6, -.2, 3.9); g.ground(-4.2, -3.9, -.2, -.6); g.ground(2.9, -3.9, 9.4, 3.9);
    [0, 1, 2, 3].sort((a, b) => u.includes(a) - u.includes(b)).forEach((i) => { const r = R[i]; const live = up(s, i), use = live && u.includes(i) && !wait; g.wire(r.slice(0, 4), { w: use ? 6 : 2.5, color: !live ? C.red : i === 0 && s.flap ? C.red : use ? C.dark : C.line, dash: live ? [] : [5, 6], a: live ? 1 : .6 }); });
    for (let n = 0; n < 4; n++) g.box(H[0], 0, n * .45, 2, 3, .39, { color: C.light });
    g.label([H[0], .8, 1.9], "שרת", "multipathing");
    SWY.forEach((y, f) => { g.box(SWX, y, 0, 2.4, 1.9, .55, { color: s.fab[f] ? C.dark : C.red, a: s.fab[f] ? 1 : .55 }); g.label([SWX, y + (f ? -1 : .9), f ? 0 : .6], "Fabric " + "AB"[f], s.fab[f] ? null : "למטה", { hot: !s.fab[f], dy: f ? -42 : 5 }); });
    AY.forEach((y, c) => { g.box(AX, y, 0, 3, 2.7, .9, { color: s.ctl[c] ? C.box : C.red, a: s.ctl[c] ? 1 : .55 });
      g.label([AX, y + (c ? -1.2 : 1.2), c ? 0 : .95], "בקר " + "AB"[c], !s.ctl[c] ? "למטה" : s.sym ? "optimized" : c === s.own ? (wait ? "לוקח בעלות" : "הבעלים") : "non-optimized", { hot: !s.ctl[c], dy: c ? -46 : 5 }); });
    g.box(8.4, 0, 0, 1.5, 1.8, 1.5, { color: C.light }); g.label([8.4, .4, 1.6], "LUN");
    for (const y of AY) g.wire([[AX + 1.4, y, .4], [8, 0, .4]], { w: 3 });
    for (const o of s.io) g.cube(g.along(R[o.p], o.t), .44, o.p === 0 && s.bad ? C.red : C.dark, null, { bias: 1 });
  },
});

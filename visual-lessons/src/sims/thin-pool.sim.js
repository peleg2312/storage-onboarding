/* Thin provisioning: five 100TB promises on a 120TB pool; writes, deletes without UNMAP, and a full pool. 1 cube = 2TB, no data reduction. */
const N = 60, COLS = 12, LX = [-7.6, -3.8, 0, 3.8, 7.6];
Sim({
  title: "thin: ההבטחה, המקום האמיתי, ומה חוזר אחרי מחיקה",
  note: "כל קובייה היא 2TB, בלי דחיסה ובלי dedup, כדי שהחשבון יהיה פשוט.",
  box: [-9.6, -4.6, 0, 9.6, 4.6, 4.4], yaw: -.26, pitch: .62,
  init: () => ({ fs: [0, 0, 0, 0, 0], pool: [], fly: [], q: 0, target: null, acc: 0, err: 0 }),
  steps: [
    { tab: "ההקצאה", t: "חמישה LUNs על pool אחד",
      p: "<p>יצרנו חמישה LUNs מסוג thin, 100TB כל אחד. ביחד 500TB. ל-pool שמתחתיהם יש 120TB. עוד לא נכתב כלום.</p>",
      q: { q: "כמה מקום ה-LUNs תופסים כרגע ב-pool?", a: ["500TB", "120TB, הכול תפוס", "כמעט כלום"], ok: 2,
        why: "LUN מסוג thin הוא הבטחה. מקום נלקח רק כשכותבים. ה-subscription כבר עומד על 417%, וזה תקין כל עוד עוקבים אחרי מה שנכתב באמת." } },
    { tab: "כותבים", t: "המקום נלקח תוך כדי כתיבה",
      p: "<p>השרתים מתחילים לכתוב. כל קובייה שנכתבת לוקחת מקום פיזי ב-pool. שים לב שהקוביות של כולם מתערבבות: אין אזור ששייך ל-LUN אחד.</p>",
      on: (s) => { s.target = [18, 8, 5, 10, 3]; } },
    { tab: "מוחקים", t: "שרת 1 מחק 20TB",
      p: "<p>שרת 1 מחק קבצים של 20TB. מערכת הקבצים שלו כבר מראה את המקום כפנוי.</p>",
      on: (s) => { fill(s, [18, 8, 5, 10, 3]); },
      q: { q: "מה קרה ב-pool?", a: ["20TB השתחררו", "לא השתנה כלום", "המקום ישתחרר לבד עוד כמה דקות"], ok: 1,
        why: "המחיקה שינתה רק את הרישום במערכת הקבצים. המערך לא יודע שהבלוקים כבר לא נחוצים, והוא ממשיך לשמור אותם: אלה הקוביות האדומות. שלח UNMAP, וראה מה קורה." },
      run: (s) => { s.fs[0] = Math.max(0, s.fs[0] - 10); mark(s, 0, 10); },
      controls: [{ btns: [{ label: "שלח UNMAP", do: (s) => unmap(s) }] }] },
    { tab: "pool מלא", t: "ה-pool מתקרב לסוף",
      p: "<p>נשארו 4TB. שרת 5 כמעט לא כתב: מתוך ה-100TB שלו תפוסים 6TB. שרת 1 ממשיך לכתוב הרבה.</p>",
      on: (s) => { fill(s, [26, 10, 8, 11, 3]); },
      q: { q: "ה-pool התמלא. שרת 5 מנסה לכתוב קובץ. מה קורה?", a: ["הכתיבה מצליחה, יש לו 94TB פנויים", "הכתיבה נכשלת", "המערך לוקח מקום משרת 1"], ok: 1,
        why: "ה-94TB של שרת 5 היו הבטחה, והמקום שמאחוריה נגמר. הכתיבה נכשלת, אצלו ואצל כל מי שיושב על ה-pool. ב-datastore שלו עדיין רואים מקום פנוי, ולכן מנטרים את השכבה התחתונה." },
      run: (s) => { s.target = [28, 10, 8, 11, 3]; s.err = 1; } },
    { tab: "נסה בעצמך", t: "נהל את ה-pool",
      p: "<p>כתוב, מחק ושלח UNMAP. נסה להגיע ל-pool מלא, ואז לחלץ אותו בלי להוסיף דיסקים. מה הדבר הראשון שהיית בודק?</p>",
      on: (s) => { fill(s, [12, 8, 5, 10, 3]); },
      controls: [
        { label: "כתיבה", btns: [0, 1, 2, 3, 4].map((i) => ({ label: "שרת " + (i + 1) + " כותב", do: (s) => { s.target = (s.target || s.fs).slice(); s.target[i] = Math.min(50, s.target[i] + 6); } })) },
        { btns: [{ label: "שרת 1 מוחק", do: (s) => { const n = Math.min(6, s.fs[0]); s.fs[0] -= n; s.target = null; mark(s, 0, n); } }, { label: "שלח UNMAP", do: (s) => unmap(s) }, { label: "מהתחלה", do: (s) => { s.target = null; s.pool = []; fill(s, [12, 8, 5, 10, 3]); } }] }] },
  ],
  tick(s, dt) {
    s.acc += dt * 9;
    while (s.acc >= 1) {
      s.acc--;
      if (!s.target) continue;
      const k = [0, 1, 2, 3, 4].map((j) => (j + s.q) % 5).find((j) => s.fs[j] < s.target[j]);
      if (k == null) { s.target = null; continue; }
      s.q = k + 1;
      if (s.pool.length + s.fly.length >= N) { s.err = 1; s.target = null; continue; }
      s.fs[k]++; s.fly.push({ k, t: 0 });
    }
    s.fly = s.fly.filter((f) => { f.t += dt * 1.5; if (f.t >= 1) { s.pool.push({ k: f.k, dead: false, a: 1 }); return false; } return true; });
    for (const c of s.pool) if (c.go) c.a -= dt * 1.6;
    s.pool = s.pool.filter((c) => c.a > 0);
    if (s.pool.length < N) s.err = 0;
  },
  meters(s) {
    const used = s.pool.length * 2, w = s.fs.reduce((a, b) => a + b, 0) * 2, p = Math.round(used / 1.2);
    return [["הוקצה", "500TB"], ["השרתים חושבים שכתבו", w + "TB"], ["תפוס ב-pool", used + "TB", used > w || p >= 85], ["pool", p + "%", p >= 85]];
  },
  draw(s, g) {
    const C = g.C, full = s.pool.length >= N;
    g.ground(-9.5, -4.5, 9.5, -.5); g.ground(-9.5, 1.4, 9.5, 4.5);
    LX.forEach((x, i) => {
      const f = s.fs[i] / 50;
      g.box(x, 3, 0, 2.6, 2.2, 3, { wire: true, color: C.glass, line: full ? C.red : C.glass, lw: 1.6, bias: .4 });
      if (f) g.box(x, 3, 0, 2.4, 2, 3 * f, { color: C.dark });
      g.label([x, 3.4, 3], "LUN " + (i + 1), full ? "כתיבה נכשלת" : s.fs[i] * 2 + " מתוך 100TB", { hot: full });
    });
    g.box(0, -2.5, 0, 18.4, 3.7, .25, { color: C.dark, bias: -40 });
    const pos = (i) => [-8.25 + (i % COLS) * 1.5, -3.65 + Math.floor(i / COLS) * .58, .25];
    for (let i = s.pool.length; i < N; i++) { const p = pos(i); g.box(p[0], p[1], p[2], 1.1, .42, .04, { color: C.soft }); }
    s.pool.forEach((c, i) => { const p = pos(i); g.box(p[0], p[1], p[2], 1.1, .44, .5, { color: c.dead ? C.red : [C.light, C.box, C.light, C.box, C.light][c.k], a: Math.max(0, c.a), txt: null, bias: .3 }); });
    g.label([0, -4.6, 0], "pool: 120TB", s.pool.some((c) => c.dead) ? "אדום: נמחק בשרת, ועדיין תפוס כאן" : full ? "אין מקום לבלוק הבא" : null, { hot: full, dy: -46 });
    for (const f of s.fly) g.cube(g.along([[LX[f.k], 2, 1], [LX[f.k] * .8, 0, 1.6], pos(Math.min(N - 1, s.pool.length))], f.t), .55, C.dark, null, { bias: 2 });
  },
});
function fill(s, n) { s.fs = n.slice(); const left = n.slice(); s.pool = []; for (let i = 0; left.some((v) => v > 0); i++) if (left[i % 5] > 0) { left[i % 5]--; s.pool.push({ k: i % 5, dead: false, a: 1 }); } }
function mark(s, k, n) { for (const c of s.pool) if (n && c.k === k && !c.dead) { c.dead = true; n--; } }
function unmap(s) { for (const c of s.pool) if (c.dead) c.go = true; }

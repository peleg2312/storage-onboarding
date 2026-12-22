/* RAID 5 (3+1, rotating parity) with real XOR on 4-bit blocks: degraded read, rebuild to a spare, second failure, small write. */
const ROWS = 5, D4 = [[11, 6, 12], [5, 9, 3], [14, 2, 7], [8, 13, 4], [1, 10, 15]], bits = (n) => n.toString(2).padStart(4, "0");
const parCol = (r) => 3 - (r % 4);
function table() { return D4.map((d, r) => { const row = d.slice(); row.splice(parCol(r), 0, d[0] ^ d[1] ^ d[2]); return row; }); }
const XD = [-6, -2.4, 1.2, 4.8], XS = 9.2, zr = (r) => .3 + (ROWS - 1 - r) * .92;
Sim({
  title: "RAID 5: מה קורה כשדיסק נשבר",
  note: "כאן יש 5 שורות. בדיסק אמיתי יש מיליונים, ולכן ה-rebuild ארוך וכל הדיסקים בקבוצה עובדים בזמן הזה.",
  box: [-7.6, -1.6, 0, 10.6, 1.8, 5.6], yaw: -.3, pitch: .4,
  init: () => ({ v: table(), dead: [], reb: -1, prog: 0, read: null, wr: null, ops: 0, spare: false, lost: false }),
  steps: [
    { tab: "parity", t: "בלוק אחד בכל שורה הוא חישוב",
      p: "<p>ארבעה דיסקים. בכל שורה שלושה בלוקים של דאטה, ובלוק אחד אדום של parity: ה-XOR של שלושת האחרים. ה-parity עובר בכל שורה לדיסק אחר, כדי שאף דיסק לא יעבוד יותר מהשאר.</p><p>בדוק את השורה העליונה: <code>1011 ⊕ 0110 ⊕ 1100 = 0001</code></p>" },
    { tab: "דיסק נשבר", t: "דיסק 2 נשבר",
      p: "<p>השרת מבקש עכשיו לקרוא את הבלוק העליון של דיסק 2. הדיסק כבר לא עונה.</p>",
      on: (s) => { s.dead = [1]; },
      q: { q: "מה השרת מקבל?", a: ["שגיאת קריאה", "את הבלוק הנכון, אבל אחרי יותר עבודה", "אפסים, עד שיחליפו את הדיסק"], ok: 1,
        why: "המערך קורא את שלושת הבלוקים האחרים באותה שורה ומחשב: <code>1011 ⊕ 1100 ⊕ 0001 = 0110</code>. השרת לא יודע שמשהו קרה. המחיר: קריאה אחת הפכה לשלוש, ולכן הקבוצה איטית יותר גם לפני שה-rebuild התחיל." },
      run: (s) => { s.read = 0; }, controls: [{ btns: [{ label: "קרא שוב", do: (s) => { s.read = 0; } }] }] },
    { tab: "rebuild", t: "בונים את הדיסק מחדש",
      p: "<p>המערך עובר שורה אחרי שורה: קורא משלושת הדיסקים, מחשב את מה שחסר, וכותב ל-spare.</p>",
      on: (s) => { s.dead = [1]; s.reb = 0; s.spare = true; s.hold = true; },
      q: { q: "באמצע ה-rebuild נשבר גם דיסק 4. מה המצב?", a: ["ממשיכים, יש parity", "מאבדים דאטה", "ממתינים, ואז משלימים מה-spare"], ok: 1,
        why: "בשורות שעוד לא נבנו חסרים עכשיו שני בלוקים, ו-XOR יודע להשלים רק אחד. ה-LUN פרוס על כל השורות, ולכן הפגיעה היא בכולו. לכן השעות של ה-rebuild הן הזמן המסוכן, ולכן בדיסקים גדולים עוברים ל-RAID 6, ששורד שני כשלים." },
      run: (s) => { s.hold = false; s.kill = 2; } },
    { tab: "כתיבה קטנה", t: "המחיר של כתיבה אחת",
      p: "<p>הכול תקין. השרת משנה בלוק אחד קטן בשורה העליונה, בדיסק 1.</p>",
      q: { q: "כמה פעולות בדיסקים זה עולה?", a: ["1", "2", "4"], ok: 2,
        why: "צריך לעדכן גם את ה-parity. המערך קורא את הבלוק הישן ואת ה-parity הישן, ואז כותב את שניהם מחדש: 4 פעולות. שים לב שלא צריך לגעת בשני הדיסקים האחרים. זה ה-write penalty, וה-cache של המערך קיים בין השאר כדי להסתיר אותו." },
      run: (s) => { s.wr = 0; }, controls: [{ btns: [{ label: "כתוב עוד פעם", do: (s) => { s.wr = 0; } }] }] },
    { tab: "נסה בעצמך", t: "שבור ותקן",
      p: "<p>שבור דיסק, התחל rebuild, ונסה לשבור דיסק נוסף אחרי שה-rebuild הסתיים. מה שונה מהפעם הקודמת?</p>",
      controls: [
        { label: "דיסקים", btns: [0, 1, 2, 3].map((i) => ({ label: "שבור דיסק " + (i + 1), on: (s) => s.dead.includes(i), do: (s) => { if (!s.dead.includes(i)) { s.dead.push(i); if (s.dead.length > 1 && !(s.healed != null && s.dead.length === 2)) s.lost = true; } } })) },
        { btns: [{ label: "התחל rebuild", do: (s) => { if (s.dead.length === 1 && s.reb < 0) { s.reb = 0; s.spare = true; } } }, { label: "מהתחלה", do: (s) => { Object.assign(s, { v: table(), dead: [], reb: -1, prog: 0, spare: false, lost: false, healed: null }); } }] }] },
  ],
  tick(s, dt) {
    if (s.read != null) { s.read += dt * .5; if (s.read > 2.4) s.read = null; }
    if (s.wr != null) { const o = s.wr; s.wr += dt * .7; if (o < 2 && s.wr >= 2) { const n = s.v[0][0] ^ 5; s.v[0][3] ^= s.v[0][0] ^ n; s.v[0][0] = n; } if (s.wr > 3.4) s.wr = null; }
    if (s.reb >= 0 && s.reb < ROWS && !s.lost && !(s.hold && s.reb >= 2)) { s.prog += dt * .7; if (s.prog >= 1) { s.prog = 0; s.reb++; if (s.reb === ROWS) s.healed = s.dead[0]; } }
    if (s.kill != null && s.reb >= s.kill) { s.dead = [1, 3]; s.lost = true; s.kill = null; }
  },
  meters(s) {
    const n = s.dead.filter((d) => d !== s.healed).length;
    return [["דיסקים תקינים", (4 - n) + " / 4", n > 0], ["מצב", s.lost ? "אובדן דאטה" : n ? "degraded" : "תקין", n > 0],
      s.wr != null || s.wrote ? ["פעולות", Math.min(4, Math.floor((s.wr == null ? 3 : s.wr) / .75) + 1) + " / 4"] : ["שורות שנבנו", s.reb < 0 ? "0 / 5" : Math.min(ROWS, s.reb) + " / 5"], ["עוד כשל עכשיו", s.lost ? "כבר קרה" : n ? "אובדן דאטה" : "שורדים", n > 0]];
  },
  draw(s, g) {
    const C = g.C; if (s.wr != null) s.wrote = true;
    g.ground(-7.6, -1.5, 6.4, 1.5); g.ground(7.8, -1.5, 10.6, 1.5);
    XD.forEach((x, d) => {
      const dead = s.dead.includes(d);
      g.box(x, 0, 0, 2.4, 2, .22, { color: dead ? C.light : C.dark });
      g.label([x, .4, 5], "דיסק " + (d + 1), dead ? "נשבר" : null, { hot: dead });
      for (let r = 0; r < ROWS; r++) {
        const p = parCol(r) === d;
        if (dead) { g.box(x, 0, zr(r), 1.9, 1.5, .76, { wire: true, color: C.line, line: C.line }); continue; }
        const act = (s.read != null && r === 0) || (s.reb === r && !s.lost && s.prog > 0) || (s.wr != null && r === 0 && (d === 0 || p));
        g.box(x, 0, zr(r), 1.9, 1.5, .76, { color: p ? C.red : act ? "#ffffff" : C.box, line: act ? C.red : null, lw: act ? 2.6 : 1 });
        g.text([x, -.76, zr(r) + .38], bits(s.v[r][d]), p ? "#ffffff" : act ? "#17171a" : C.ink === "#f0f0f2" ? "#f0f0f2" : "#17171a");
      }
    });
    g.box(XS, 0, 0, 2.4, 2, .22, { color: s.spare ? C.dark : C.light }); g.label([XS, .4, 5], "spare", s.spare ? s.reb >= ROWS ? "החליף את דיסק " + (s.dead[0] + 1) : "נבנה" : "ריק");
    const src = s.dead.length ? s.dead[0] : 0;
    for (let r = 0; r < ROWS; r++) {
      if (s.spare && r < s.reb) { const p = parCol(r) === src; g.box(XS, 0, zr(r), 1.9, 1.5, .76, { color: p ? C.red : C.box }); g.text([XS, -.76, zr(r) + .38], bits(s.v[r][src]), p ? "#ffffff" : C.ink); }
      else g.box(XS, 0, zr(r), 1.9, 1.5, .76, { wire: true, color: C.line, line: C.line });
    }
    const fly = (r, to, t) => XD.forEach((x, d) => { if (!s.dead.includes(d)) g.cube(g.along([[x, -1.4, zr(r)], [to, -1.8, zr(r)]], t), .42, C.red, null, { bias: 4 }); });
    if (s.read != null) { if (s.read < 1) fly(0, XD[1], s.read); else g.label([XD[1], -1, zr(0) + .1], "0110", "חושב מהאחרים", { hot: true, dy: -16 }); }
    if (s.reb >= 0 && s.reb < ROWS && s.prog > 0 && !s.lost) fly(s.reb, XS, s.prog);
    if (s.wr != null) {
      const k = Math.min(3, Math.floor(s.wr / .75)), x = XD[[0, 3, 0, 3][k]];
      g.label([x, -1, zr(0) + .2], (k + 1) + ". " + ["קורא בלוק ישן", "קורא parity ישן", "כותב בלוק חדש", "כותב parity חדש"][k], null, { hot: true, dy: -30 });
    }
  },
});

/* PowerFlex MG: every chunk has two copies on two SDS. A failed SDS is rebuilt many-to-many. */
const PER = 12;
function place(n, seed) {
  /* every node holds PER copies; pairs are spread over all node pairs */
  const r = rng(seed), left = Array(n).fill(PER), ch = [];
  for (let id = 0; id < n * PER / 2; id++) {
    const o = [...left.keys()].filter((i) => left[i] > 0).sort((a, b) => left[b] - left[a] || r() - .5), a = o[0];
    const b = o.slice(1).sort((x, y) => ch.filter((c) => c.at.includes(a) && c.at.includes(x)).length - ch.filter((c) => c.at.includes(a) && c.at.includes(y)).length || left[y] - left[x])[0];
    if (b == null) break;
    left[a]--; left[b]--; ch.push({ id, at: [a, b] });
  }
  return ch;
}
function world(n) { return { n, ch: place(n, 5), dead: [], jobs: [], t: 0, dur: null, busy: Array(n).fill(0), lost: 0, sel: null, res: {} }; }
function kill(s, i) {
  if (s.dead.includes(i)) return;
  s.dead.push(i); s.t = 0; s.dur = null; s.peak = 0; s.jobs = s.jobs.filter((j) => j.from !== i && j.to !== i);
  for (const c of s.ch) c.at = c.at.filter((x) => x !== i);
  s.lost = s.ch.filter((c) => !c.at.length).length; s.wait = 1;
}
const pos = (s, i) => { if (s.n > 8) return [(i % 4 - 1.5) * 4.3, (1 - Math.floor(i / 4)) * 3.9]; const a = Math.PI * 2 * i / s.n + Math.PI / 2 + Math.PI / s.n; return [Math.cos(a) * 7, Math.sin(a) * 4.7]; };
Sim({
  title: "rebuild מבוזר: למה כל ה-pool מרגיש, ולמה זה מהיר",
  note: "כל קובייה היא עותק של chunk. הקצב להמחשה: כל SDS קורא או כותב chunk אחד בכל רגע.",
  box: [-9, -6, 0, 9, 6, 3], yaw: -.2, pitch: .74,
  init: () => world(6),
  steps: [
    { tab: "שני עותקים", t: "כל chunk נמצא על שני שרתים",
      p: "<p>שישה שרתי SDS ב-pool אחד. הדאטה מחולק ל-chunks, וכל chunk נשמר פעמיים, תמיד על שני שרתים שונים. אין שרת גיבוי: כולם גם משרתים וגם מגנים.</p><p>בחר chunk וראה איפה שני העותקים שלו.</p>",
      on: (s) => { s.sel = 0; }, controls: [{ btns: [{ label: "chunk אחר", do: (s) => { s.sel = (s.sel + 7) % s.ch.length; } }] }] },
    { tab: "SDS נופל", t: "SDS 1 נופל",
      p: "<p>לכל chunk שהיה על SDS 1 נשאר עותק אחד, ואת העותק השני צריך לבנות מחדש. הקוביות הלבנות הן chunks עם עותק יחיד.</p>",
      q: { q: "מי עובד בזמן ה-rebuild?", a: ["שרת אחד שמחליף את SDS 1", "שני השרתים השכנים שלו", "כל השרתים שנשארו"], ok: 2,
        why: "העותקים ששרדו מפוזרים על כל השרתים, ולכן כולם מעתיקים לכולם. זה מקצר את הזמן שבו לדאטה יש רק עותק אחד. המחיר הוא שכל volume ב-pool יכול להרגיש את זה, גם אם הוא לא קשור לשרת שנפל." },
      run: (s) => kill(s, 0) },
    { tab: "6 מול 12", t: "אותו כשל, pool גדול פי שניים",
      p: "<p>עכשיו 12 שרתים, עם אותה כמות דאטה על כל שרת. שוב נופל שרת אחד.</p>",
      on: (s) => { Object.assign(s, world(12)); },
      q: { q: "כמה זמן ייקח ה-rebuild, לעומת 6 שרתים?", a: ["יותר, יש יותר דאטה ב-pool", "אותו זמן, נפל אותו גודל", "בערך חצי"], ok: 2,
        why: "כמות הדאטה לבנייה זהה, אבל מתחלקת בין 11 שרתים במקום 5. ככל שה-pool רחב יותר, כל שרת עושה פחות, וחלון הסיכון קצר יותר. חזור לחלק הקודם והשווה את המונה של הזמן." },
      run: (s) => kill(s, 0) },
    { tab: "כשל שני", t: "שרת שני נופל באמצע",
      p: "<p>שוב 6 שרתים. SDS 1 נפל וה-rebuild התחיל. לפני שהוא נגמר, נופל גם SDS 4.</p>",
      on: (s) => { kill(s, 0); s.wait = 0; s.jobs = []; s.hold = true; },
      q: { q: "מה קורה לדאטה?", a: ["הכול שורד, יש rebuild", "חלק מה-chunks לא זמינים", "כל ה-pool אובד"], ok: 1,
        why: "chunks שהעותק היחיד שלהם היה על SDS 4 כבר לא זמינים. לכל שאר ה-chunks יש עותק, חלקם עותק יחיד (הקוביות הלבנות). אבל כל volume פרוס על כל ה-pool, ולכן גם מעט chunks חסרים פוגעים בהרבה volumes. לכן לא מוציאים שרת לתחזוקה בזמן rebuild." },
      run: (s) => { s.hold = false; for (let i = 0; i < 28; i++) step(s, .05); kill(s, 3); } },
    { tab: "נסה בעצמך", t: "הפל שרתים",
      p: "<p>הפל שרת, חכה שה-rebuild ייגמר, והפל עוד אחד. האם משהו אבד? עכשיו עשה אותו דבר בלי לחכות.</p>",
      controls: [{ label: "שרתים", btns: [0, 1, 2, 3, 4, 5].map((i) => ({ label: "SDS " + (i + 1), on: (s) => !s.dead.includes(i), do: (s) => { if (s.dead.length < 3) kill(s, i); } })) }, { btns: [{ label: "מהתחלה", do: (s) => { Object.assign(s, world(6)); } }] }] },
  ],
  tick: (s, dt) => step(s, dt),
  meters(s) {
    const need = s.ch.filter((c) => c.at.length === 1).length;
    return [["שרתים", s.n - s.dead.length + " / " + s.n, s.dead.length > 0], ["עותק יחיד", need, need > 0], ["לא זמינים", s.lost, s.lost > 0], ["העתקות במקביל", s.jobs.length], ["משך ה-rebuild", s.dead.length ? s.t.toFixed(1) + " יח'" : "–"]];
  },
  draw(s, g) {
    const C = g.C, w = s.n > 8 ? 2.5 : 3.3, hot = s.sel != null && s.ch[s.sel];
    g.ground(-9, -6, 9, 6);
    const slot = {};
    const cell = (i, j) => { const p = pos(s, i); return [p[0] + (j % 4 - 1.5) * w * .235, p[1] + (Math.floor(j / 4) % 3 - 1) * w * .235, .5 + Math.floor(j / 12) * .55]; };
    for (let i = 0; i < s.n; i++) {
      const p = pos(s, i), dead = s.dead.includes(i);
      g.box(p[0], p[1], 0, w, w * .8, .48, { color: dead ? C.red : C.dark, a: dead ? .55 : 1 });
      g.label([p[0], p[1] + w * .4, dead ? .5 : 1.1], "SDS " + (i + 1), dead ? "נפל" : null, { hot: dead });
      slot[i] = 0;
    }
    for (const c of s.ch) for (const i of c.at) {
      const p = cell(i, slot[i]++), one = c.at.length === 1;
      if (hot && c === hot) { g.cube(p, w * .23, C.red, null, { bias: 1 }); const e = pos(s, i); g.wire([[p[0], p[1], p[2] + .5], [0, 0, .6]], { w: 2.4, color: C.red, back: -9 }); }
      else g.cube(p, w * .2, one ? "#ffffff" : C.box, null, one ? { line: C.red, lw: 1.8 } : {});
    }
    if (hot) g.label([0, 0, .6], "chunk " + (hot.id + 1), "שני עותקים, שני שרתים", { hot: true });
    for (const j of s.jobs) { const a = pos(s, j.from), b = pos(s, j.to); g.cube(g.along([[a[0], a[1], .9], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 1.9], [b[0], b[1], .9]], j.t), .55, C.red, null, { bias: 3 }); }
    if (s.lost) g.label([0, 0, 1.4], (s.lost === 1 ? "chunk אחד לא זמין" : s.lost + " chunks לא זמינים"), "שני העותקים היו על השרתים שנפלו", { hot: true });
  },
});
function step(s, dt) {
  if (s.hold) return;
  if (s.wait > 0) { s.wait -= dt; return; }
  s.jobs = s.jobs.filter((j) => { j.t += dt * .8; if (j.t >= 1) { j.c.at.push(j.to); return false; } return true; });
  const used = new Set(s.jobs.flatMap((j) => [j.from, j.to])), going = new Set(s.jobs.map((j) => j.c));
  const cnt = Array(s.n).fill(0); for (const c of s.ch) for (const i of c.at) cnt[i]++;
  for (const c of s.ch) {
    if (c.at.length !== 1 || going.has(c) || used.has(c.at[0])) continue;
    const to = [...cnt.keys()].filter((i) => !s.dead.includes(i) && !used.has(i) && i !== c.at[0]).sort((a, b) => cnt[a] - cnt[b])[0];
    if (to == null) continue;
    used.add(to); used.add(c.at[0]); s.jobs.push({ c, from: c.at[0], to, t: 0 });
  }
  if (s.dead.length && s.ch.some((c) => c.at.length === 1)) s.t += dt;
}

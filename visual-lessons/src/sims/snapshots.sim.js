/* Snapshots with redirect-on-write: one volume, two LUNs, up to three snapshots. Every logical block points to a physical cell;
   a cell is free only when neither a live LUN nor a snapshot points to it. 1 cube = 10GB. */
const LOG = 24, CELLS = 48, PC = 16, GB = 10;
const A = [0, 1, 2, 3, 4, 5], A8 = [0, 1, 2, 3, 4, 5, 6, 7], B6 = [12, 13, 14, 15, 16, 17], B12 = [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23];
Sim({
  title: "snapshot: מי מחזיק את המקום",
  note: "כל קובייה היא 10GB, בלי דחיסה ובלי dedup. במציאות הבלוקים קטנים בהרבה, והעיקרון זהה.",
  box: [-10.4, -4.6, 0, 10.4, 4.9, 2.4], yaw: -.24, pitch: .86,
  init: () => ({ live: Array.from({ length: LOG }, (_, i) => i), snaps: [], clone: null, h: Array.from({ length: CELLS }, (_, i) => (i < LOG ? 1 : 0)), todo: [], fly: [], acc: 0, n: 0, back: false, full: false }),
  steps: [
    { tab: "לוקחים snapshot", t: "volume אחד, שני LUNs",
      p: "<p>ב-volume יש שני LUNs, וכל אחד מהם מלא ב-120GB. למטה רואים את הבלוקים הפיזיים שהם תופסים. עכשיו לוקחים snapshot של ה-volume.</p>",
      q: { q: "כמה מקום ה-snapshot תופס ברגע שלקחנו אותו?", a: ["עוד 240GB, עותק מלא", "כמעט כלום", "120GB, חצי"], ok: 1,
        why: "ה-snapshot הוא עותק של המצביעים, לא של הדאטה. הוא וה-LUNs מצביעים כרגע על אותם בלוקים בדיוק, ולכן למטה לא נוספה אף קובייה." },
      run: (s) => snap(s) },
    { tab: "דורסים", t: "השרת ממשיך לכתוב",
      p: "<p>יש snapshot אחד. עכשיו השרת דורס 80GB ב-LUN A: אותם קבצים, תוכן חדש.</p>",
      on: (s) => snap(s),
      q: { q: "מה קורה למקום שה-volume תופס?", a: ["לא משתנה, זו דריסה ולא תוספת", "גדל ב-80GB", "גדל ב-240GB"], ok: 1,
        why: "הדאטה החדש נכתב למקום חדש. הבלוקים הישנים היו מתפנים, אבל ה-snapshot עדיין מצביע עליהם: אלה הקוביות האדומות. דרוס שוב את אותם בלוקים, ואז בלוקים אחרים. רק אחת מהפעולות מגדילה את ה-volume." },
      run: (s) => write(s, A8),
      controls: [{ btns: [{ label: "לדרוס שוב את אותם בלוקים", do: (s) => write(s, A8) }, { label: "לדרוס בלוקים אחרים", do: (s) => write(s, [8, 9, 10, 11]) }] }] },
    { tab: "מוחקים קבצים", t: "מנסים לפנות מקום",
      p: "<p>ה-volume מתמלא. השרת של LUN B מוחק קבצים של 60GB, וגם שולח UNMAP. ה-snapshot מאתמול עדיין קיים.</p>",
      on: (s) => { snap(s); now(s, A8); },
      q: { q: "כמה מקום מתפנה ב-volume?", a: ["60GB", "30GB", "כלום"], ok: 2,
        why: "ה-UNMAP עבד, וה-LUN כבר לא מצביע על הבלוקים. אבל ה-snapshot כן, ולכן הם רק עברו להיות אדומים. המקום יחזור כשה-snapshot יימחק. נסה." },
      run: (s) => unmap(s, B6),
      controls: [{ btns: [{ label: "למחוק את ה-snapshot", do: (s) => drop(s, 0) }] }] },
    { tab: "איזה למחוק", t: "שלושה snapshots, 140GB",
      p: "<p>שלושת ה-snapshots מחזיקים ביחד 140GB שאף LUN כבר לא צריך. אתה מוחק רק את snapshot 1, הישן ביותר.</p>",
      on: (s) => three(s),
      q: { q: "כמה מקום יחזור?", a: ["כל ה-140GB", "רק מה שאף אחד אחר לא מצביע עליו", "שליש, בערך 47GB"], ok: 1,
        why: "חזרו 60GB: הבלוקים שרק snapshot 1 החזיק. 20GB מהשאר מוחזקים גם ב-snapshot 2 וגם ב-3, ויחזרו רק כשהאחרון שמצביע עליהם יימחק. לכן מחיקה של snapshot אחד יכולה לפנות הרבה, או כמעט כלום." },
      run: (s) => drop(s, 0),
      controls: [{ btns: [{ label: "למחוק את snapshot 2", do: (s) => dropN(s, 2) }, { label: "למחוק את snapshot 3", do: (s) => dropN(s, 3) }, { label: "מהתחלה", do: (s) => { reset(s); three(s); } }] }] },
    { tab: "שחזור", t: "\"תחזיר לי את LUN B לאתמול\"",
      p: "<p>מישהו הרס את הנתונים ב-LUN B. יש snapshot מאתמול. LUN A תקין, והשרת שלו כתב מאז 80GB.</p>",
      on: (s) => { snap(s); now(s, A8); now(s, B12); },
      q: { q: "מריצים volume snapshot restore. מה קורה ל-LUN A?", a: ["נשאר כמו שהוא, ביקשו רק את B", "חוזר לאתמול גם הוא", "ננעל עד סוף השחזור"], ok: 1,
        why: "ה-snapshot הוא של ה-volume, ולכן כל ה-LUNs שבו חזרו, וה-80GB של LUN A אבדו. לחץ על \"מהתחלה\" ונסה clone: volume חדש מתוך ה-snapshot, שממנו מוציאים רק את B. שום LUN קיים לא משתנה." },
      run: (s) => restore(s),
      controls: [{ btns: [{ label: "volume restore", do: (s) => restore(s) }, { label: "clone מה-snapshot", do: (s) => { if (s.snaps[0]) s.clone = s.snaps[0].map.slice(); } }, { label: "מהתחלה", do: (s) => { reset(s); snap(s); now(s, A8); now(s, B12); } }] }] },
    { tab: "נסה בעצמך", t: "נהל את ה-volume",
      p: "<p>גודל ה-volume הוא 480GB. קח snapshots, כתוב ומחק. נסה למלא אותו בלי להגדיל אף LUN, ואז לפנות מקום בלי למחוק דאטה פעיל.</p>",
      controls: [
        { label: "פעולות של השרתים", btns: [{ label: "A דורס 60GB", do: (s) => write(s, A) }, { label: "B דורס 60GB", do: (s) => write(s, B6) }] },
        { label: "snapshots", btns: [{ label: "לקחת snapshot", do: (s) => { if (s.snaps.length < 3) snap(s); } }, { label: "למחוק את הישן", do: (s) => drop(s, 0) }, { label: "למחוק את החדש", do: (s) => drop(s, s.snaps.length - 1) }, { label: "מהתחלה", do: (s) => reset(s) }] }] },
  ],
  tick(s, dt) {
    s.acc += dt * 6;
    while (s.acc >= 1) { s.acc--; if (s.todo.length) put(s, s.todo.shift(), true); }
    s.fly = s.fly.filter((f) => (f.t += dt * 1.8) < 1);
    const used = usage(s), wait = new Set(s.fly.map((f) => f.p));
    for (let i = 0; i < CELLS; i++) s.h[i] = wait.has(i) ? 0 : ease(s.h[i], used[i] ? 1 : 0, dt * 7);
    if (used.some((u) => !u)) s.full = false;
  },
  meters(s) {
    const u = usage(s), l = u.filter((v) => v === 1).length * GB, h = u.filter((v) => v === 2).length * GB;
    return [["דאטה פעיל", l + "GB"], ["רק ב-snapshots", h + "GB", h > 0], ["תפוס ב-volume", l + h + " / 480GB", l + h >= 440], s.back ? ["LUN A", "חזר לאתמול", true] : ["snapshots", String(s.snaps.length)]];
  },
  draw(s, g) {
    const C = g.C, u = usage(s);
    g.ground(-10.3, 1.1, -1.3, 4.8); g.ground(-.7, 1.1, 10.3, 4.8);
    const plate = (x, y, z, ids, map, w, fn) => ids.forEach((id, k) => {
      const px = x + (k % 4 - 1.5) * w, py = y + (1 - Math.floor(k / 4)) * w, p = map[id];
      g.box(px, py, z, w * .84, w * .84, p == null ? .05 : .4, p == null ? { color: C.ground, line: C.line } : fn(p));
    });
    const idsA = Array.from({ length: 12 }, (_, i) => i), idsB = B12;
    plate(-7.9, 2.9, 0, idsA, s.live, .95, () => ({ color: C.light })); g.label([-7.9, 4.4, .4], "LUN A", "פעיל");
    plate(-3.6, 2.9, 0, idsB, s.live, .95, () => ({ color: C.box })); g.label([-3.6, 4.4, .4], "LUN B", "פעיל");
    s.snaps.forEach((q, i) => {
      const x = 1.2 + i * 3.9, f = (p) => ({ color: u[p] === 2 ? C.red : C.ground, line: C.soft });
      plate(x - .85, 2.9, 0, idsA, q.map, .4, f); plate(x + .85, 2.9, 0, idsB, q.map, .4, f);
      g.label([x, 3.7, .4], "snapshot " + q.n, "מצביעים בלבד");
    });
    if (s.clone) { plate(5.6, 2.9, 0, idsB, s.clone, .95, () => ({ color: C.dark })); g.label([5.6, 4.4, .4], "clone", "LUN B של אתמול", { hot: true }); }
    g.box(0, -2.3, 0, 19.6, 3.9, .25, { color: C.dark, bias: -40 });
    for (let i = 0; i < CELLS; i++) {
      const p = cell(i), own = s.live.indexOf(i);
      if (s.h[i] < .03) g.box(p[0], p[1], .25, .92, .92, .04, { color: C.soft });
      else g.box(p[0], p[1], .25, .92, .92, .7 * s.h[i], { color: u[i] === 2 ? C.red : own >= 12 ? C.box : C.light, bias: .3 });
    }
    g.label([0, -4.3, 0], "הבלוקים הפיזיים ב-volume", s.full ? "אין בלוק פנוי, הכתיבה נעצרת" : u.some((v) => v === 2) ? "אדום: רק snapshot עוד מצביע לכאן" : null, { hot: s.full, dy: -46 });
    for (const f of s.fly) { const q = cell(f.p), x = f.i < 12 ? -7.9 : -3.6; g.cube(g.along([[x, 2, .6], [(x + q[0]) / 2, 0, 1.8], q], f.t), .6, C.dark, null, { bias: 2 }); }
  },
});
function cell(i) { return [-8.85 + (i % PC) * 1.18, -1.1 - Math.floor(i / PC) * 1.18, .25]; }
/* 0 free, 1 a live LUN points here, 2 only a snapshot (or a clone of one) points here */
function usage(s) {
  const u = Array(CELLS).fill(0);
  for (const q of s.snaps) for (const p of q.map) if (p != null) u[p] = 2;
  if (s.clone) for (const p of s.clone) if (p != null) u[p] = 2;
  for (const p of s.live) if (p != null) u[p] = 1;
  return u;
}
function put(s, i, fly) { const p = usage(s).indexOf(0); if (p < 0) { s.full = true; s.todo = []; return; } s.live[i] = p; if (fly) s.fly.push({ i, p, t: 0 }); }
function write(s, ids) { s.todo = s.todo.concat(ids); }
function now(s, ids) { for (const i of ids) put(s, i); s.h = usage(s).map((v) => (v ? 1 : 0)); }
function snap(s) { s.snaps.push({ n: ++s.n, map: s.live.slice() }); }
function drop(s, k) { s.snaps.splice(Math.max(0, k), 1); }
function dropN(s, n) { s.snaps = s.snaps.filter((q) => q.n !== n); }
function unmap(s, ids) { for (const i of ids) s.live[i] = null; }
function restore(s) { if (!s.snaps[0]) return; s.live = s.snaps[0].map.slice(); s.todo = []; s.back = true; s.clone = null; }
function three(s) { snap(s); now(s, A); snap(s); now(s, A); snap(s); now(s, [12, 13]); }
function reset(s) { s.live = Array.from({ length: LOG }, (_, i) => i); Object.assign(s, { snaps: [], clone: null, todo: [], fly: [], n: 0, back: false, full: false }); }

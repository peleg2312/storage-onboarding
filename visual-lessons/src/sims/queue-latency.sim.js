/* Utilisation and latency (latency = service time / (1 - utilisation)) and Little's law, as in the performance chapter. */
const SVC = 1;
Sim({
  title: "למה latency קופץ לפני 100%",
  note: "החישוב לפי הנוסחאות שבפרק, עם זמן שירות של 1ms. במערכת אמיתית הצורה דומה והמספרים אחרים.",
  box: [-10, -2.6, 0, 9.6, 2.6, 3], yaw: -.34, pitch: .6,
  init: () => ({ mode: "open", u: .5, show: .5, n: 1, wait: .5, arr: [], done: [], acc: 0, sv: 0, iops: 1000, cyc: 0, r: rng(7) }),
  steps: [
    { tab: "חצי עמוס", t: "רכיב אחד, ותור לפניו",
      p: "<p>זה יכול להיות פורט, בקר או דיסק. הוא מטפל בפקודה אחת בכל רגע, וכל טיפול לוקח 1ms. מי שמגיע בזמן שהוא עסוק מחכה בתור.</p><p>בניצולת של 50% הפקודה הממוצעת מחכה 1ms ומטופלת 1ms. הגרף למעלה הוא ה-latency לפי הניצולת, והנקודה האדומה היא המצב עכשיו.</p>" },
    { tab: "80% ל-95%", t: "עוד קצת עומס",
      p: "<p>הרכיב נמצא ב-80%. הלקוח אומר: \"יש עוד 20% פנויים\", והעומס עולה ל-95%.</p>",
      on: (s) => { s.u = .8; s.show = .8; },
      q: { q: "פי כמה יגדל ה-latency?", a: ["פי 1.2 בערך", "פי 2", "פי 4"], ok: 2,
        why: "ב-80% ה-latency הוא 5ms, וב-95% הוא 20ms. המקום הפנוי ירד מ-20% ל-5%, פי ארבעה פחות, ולכן ה-latency גדל פי ארבעה. זו הסיבה שמתריעים ב-70% או 80%, ולא כשהרכיב מלא." },
      run: (s) => { s.u = .95; } },
    { tab: "פקודה אחת", t: "אפליקציה ששולחת אחת בכל פעם",
      p: "<p>האפליקציה שולחת פקודה, מחכה לתשובה, ורק אז שולחת את הבאה. כל פקודה חוזרת אחרי 1ms, ולכן היא מגיעה לכל היותר ל-1,000 IOPS.</p>",
      on: (s) => { s.mode = "closed"; s.n = 1; },
      q: { q: "עברו למערך שמסוגל לפי עשרה IOPS, עם אותו latency. כמה IOPS האפליקציה תקבל?", a: ["פי עשרה", "בערך פי שניים", "אותו מספר"], ok: 2,
        why: "IOPS = פקודות בטיסה חלקי latency. האפליקציה מחזיקה פקודה אחת בטיסה, וה-latency לא השתנה, אז גם התוצאה לא. מה שיעזור: latency נמוך יותר, או יותר פקודות במקביל. נסה להוסיף." },
      controls: [{ type: "range", label: "פקודות במקביל", min: 1, max: 8, get: (s) => s.n, set: (s, v) => { s.n = v; }, fmt: (v) => String(v) }] },
    { tab: "נסה בעצמך", t: "איפה היית שם את ההתראה?",
      p: "<p>הזז את הניצולת וקרא את ה-latency. מצא את הניצולת שבה ה-latency כפול מזה של 50%, ואת הניצולת שבה הוא פי עשרה. כמה עומס יש ביניהן?</p>",
      controls: [{ type: "range", label: "ניצולת", min: 10, max: 97, get: (s) => Math.round(s.u * 100), set: (s, v) => { s.u = v / 100; }, fmt: (v) => v + "%" }] },
  ],
  tick(s, dt) {
    s.show = ease(s.show, s.u, dt * 2.2);
    if (s.mode === "closed") { s.iops = s.n * 1000; s.cyc += dt * .45; return; }
    const u = s.show, goal = u * u / (1 - u);
    s.wob = (s.wob || 0) + (s.r() - .5) * dt * 6; s.wob *= .97;
    s.wait = ease(s.wait, Math.max(0, goal * (1 + clamp(s.wob, -.35, .35))), dt * 3);
    s.acc += dt * u * 2.4; if (s.acc >= 1) { s.acc--; s.arr.push(0); s.done.push(0); }
    s.arr = s.arr.map((v) => v + dt * 1.3).filter((v) => v < 1); s.done = s.done.map((v) => v + dt * 1.1).filter((v) => v < 1);
  },
  meters(s) {
    if (s.mode === "closed") return [["פקודות בטיסה", s.n], ["latency", "1.0ms"], ["IOPS", (s.n * 1000).toLocaleString("en")]];
    const l = SVC / (1 - s.show);
    return [["ניצולת", Math.round(s.show * 100) + "%", s.show > .8], ["זמן שירות", "1.0ms"], ["המתנה בתור", (l - SVC).toFixed(1) + "ms", l > 5], ["latency", l.toFixed(1) + "ms", l > 5]];
  },
  chart(s, g) {
    if (s.mode === "closed") return null;
    const v = []; for (let i = 0; i <= 97; i++) v.push(1 / (1 - i / 100));
    return { title: "latency לפי ניצולת, מ-0% עד 97%", n: 98, max: 34, series: [{ v, color: g.C.soft }], dot: [s.show / .97, 1 / (1 - s.show)] };
  },
  draw(s, g) {
    const C = g.C;
    g.ground(-9.8, -2.2, 9.4, 2.2);
    for (let n = 0; n < 3; n++) g.box(-8.6, 0, n * .5, 1.9, 2.4, .43, { color: C.light });
    g.label([-8.6, .6, 1.5], s.mode === "closed" ? "אפליקציה" : "שרתים");
    g.wire([[-7.5, 0, .3], [8.5, 0, .3]], { w: 4, back: 3 });
    for (let n = 0; n < 4; n++) g.box(8.3, 0, n * .5, 1.8, 2.6, .43, { color: C.box });
    g.label([8.3, .6, 2], s.mode === "closed" ? "מערך" : "תשובות");
    if (s.mode === "closed") {
      for (let i = 0; i < s.n; i++) {
        const t = (s.cyc + i / s.n) % 1, y = (i - (s.n - 1) / 2) * .48, back = t > .5;
        g.cube([back ? 7.2 - (t - .5) * 28.4 : -7 + t * 28.4, y, back ? 1.2 : .25], .44, back ? C.soft : C.red);
      }
      g.label([0, 0, 2], "הלוך וחזור: 1ms", s.n === 1 ? "הקו ריק רוב הזמן" : s.n + " פקודות במקביל");
      return;
    }
    const hot = s.show > .8;
    g.box(4.4, 0, 0, 1.9, 2.4, .5, { color: C.dark }); g.box(4.4, 0, .5, 1.7, 2.2, 1.5, { color: hot ? C.red : C.glass, wire: true, line: hot ? C.red : C.glass, lw: 1.8, bias: .5 });
    g.label([4.4, .4, 2.1], "הרכיב", Math.round(s.show * 100) + "% עסוק", { hot });
    if (s.wait > .05 || s.done.length) g.cube([4.4, 0, .55], .9, C.red);
    const q = Math.min(48, Math.round(s.wait));
    for (let i = 0; i < q; i++) { const c = Math.floor(i / 3); g.cube([2.7 - (c % 14) * .66, (i % 3 - 1) * .66, .25 + Math.floor(c / 14) * .6], .54, hot ? C.red : C.dark); }
    for (const a of s.arr) g.cube([-7.2 + a * (9 - Math.min(9, q * .22)), 0, .25], .54, C.dark);
    for (const a of s.done) g.cube([5.6 + a * 1.8, 0, .25], .5, C.soft);
  },
});

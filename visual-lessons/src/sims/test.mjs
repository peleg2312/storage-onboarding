// Real-browser checks of the concept simulations: every step, every answer, every control, and the facts they show.
// Usage: node test.mjs   (needs playwright-core on the module path; CHROME_PATH, default /usr/bin/google-chrome)
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const { chromium } = createRequire(join(process.cwd(), "x.js"))("playwright-core");
const here = dirname(fileURLToPath(import.meta.url)), out = join(here, "..", "..");
let ok = 0, bad = 0;
const check = (name, v) => { if (v) ok++; else { bad++; console.log("FAIL", name); } };
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const open = async (name, opt = {}) => {
  const p = await b.newPage({ viewport: { width: 1000, height: 640 }, ...opt }), errs = [];
  p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => m.type() === "error" && errs.push(m.text()));
  p.on("request", (r) => /^https?:/.test(r.url()) && errs.push("network " + r.url()));
  await p.goto(pathToFileURL(join(out, name + ".html")).href); await p.evaluate(() => __sim.pause());
  return [p, errs];
};
const names = readdirSync(here).filter((f) => f.endsWith(".sim.js")).map((f) => f.slice(0, -7));
for (const n of names) for (const [tag, opt] of [["desktop", {}], ["phone dark", { viewport: { width: 380, height: 700 }, colorScheme: "dark" }]]) {
  const [p, errs] = await open(n, opt), steps = await p.evaluate(() => __sim.def.steps.length);
  for (let i = 0; i < steps; i++) {
    await p.locator("#top [data-s]").nth(i).click();
    if (await p.locator(".q button").count()) {
      check(`${n} ${i}: no answer is given away`, !(await p.locator(".why").count()) && !(await p.locator(".ctl").count()));
      await p.locator(".q button").first().click();
      check(`${n} ${i}: the answer is explained`, (await p.locator(".why").innerText()).length > 60);
    }
    const c = p.locator(".ctl button"), k = await c.count();
    for (let j = 0; j < k; j++) { await p.locator(".ctl button").nth(j).click(); await p.evaluate(() => __sim.advance(2)); }
    for (const r of await p.locator(".ctl input").all()) { await r.focus(); await p.keyboard.press("End"); await p.evaluate(() => __sim.advance(2)); await p.keyboard.press("Home"); await p.evaluate(() => __sim.advance(2)); }
    const m = await p.locator("#nav").innerText();
    check(`${n} ${i} ${tag}: meters are real values`, m.length > 5 && !/NaN|undefined|Infinity/.test(m));
    check(`${n} ${i} ${tag}: no sideways scroll`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check(`${n} ${i}: no em dash, no task times`, !/—|\d+ (דקות|שעות)/.test(await p.locator("#side").innerText()));
  }
  check(`${n} ${tag}: no errors, no network ${errs.slice(0, 2)}`, !errs.length);
  await p.close();
}
const run = async (n, fn) => { const [p] = await open(n), r = await p.evaluate(fn); await p.close(); return r; };
const c = await run("write-cache", () => { __sim.go(2); __sim.answer(1); __sim.advance(3); const early = __sim.state().lat; __sim.advance(30); return [early, __sim.state().lat, __sim.state().wp]; });
check("cache: flat while filling, jumps at the limit " + c, c[0] < .4 && c[1] > 5 && c[2] > 99);
const r = await run("raid-rebuild", () => { const s = __sim.state(); return s.v.every((q) => (q[0] ^ q[1] ^ q[2] ^ q[3]) === 0); });
check("raid: XOR of every row is 0", r);
const w = await run("raid-rebuild", () => { __sim.go(3); __sim.answer(2); __sim.advance(8); return __sim.state().v[0].reduce((a, x) => a ^ x, 0); });
check("raid: parity is right after a small write", w === 0);
const f = await run("fc-credits", () => { __sim.go(1); __sim.advance(40); const a = __sim.state().rate[1]; __sim.go(2); __sim.answer(0); __sim.advance(40); const d = __sim.state().rate[1]; __sim.go(4); __sim.state().limit = true; __sim.advance(50); return [a, d, __sim.state().rate[1]]; });
check("credits: healthy host drops with the slow one, and recovers when it is limited " + f, f[0] > .85 && f[1] < .4 && f[2] > .85);
const m = await run("mirror-rebuild", () => { const t = [1, 2].map((i) => { __sim.go(i); __sim.answer(2); __sim.advance(60); const s = __sim.state(); return [s.t, s.lost, s.ch.every((q) => new Set(q.at).size === 2)]; }); __sim.go(3); __sim.answer(1); return [t, __sim.state().lost]; });
check("rebuild: 12 nodes take about half of 6, nothing lost, second failure loses some " + JSON.stringify(m), m[0][1][0] / m[0][0][0] > .35 && m[0][1][0] / m[0][0][0] < .65 && m[0].every((x) => x[1] === 0 && x[2]) && m[1] > 0);
const u = await run("thin-pool", () => { __sim.go(2); __sim.answer(1); const a = __sim.state().pool.length; document.querySelector(".ctl button").click(); __sim.advance(3); return [a, __sim.state().pool.length]; });
check("thin: only UNMAP frees the pool " + u, u[0] === 44 && u[1] === 34);
const h = await run("multipath", () => { __sim.go(1); __sim.answer(1); __sim.advance(6); const s = __sim.state(); return [s.own, new Set(s.io.map((o) => o.p)).size]; });
check("multipath: one path carries I/O after a fabric fails " + h, h[0] === 0 && h[1] === 1);
const sn = await run("snapshots", () => {
  const st = () => __sim.state(), held = () => usage(st()).filter((v) => v === 2).length * 10, btn = (t) => { [...document.querySelectorAll(".ctl button")].find((x) => x.textContent === t).click(); __sim.advance(4); };
  __sim.go(0); __sim.answer(1); __sim.advance(2); const r = [held()];
  __sim.go(1); __sim.answer(1); __sim.advance(4); r.push(held()); btn("לדרוס שוב את אותם בלוקים"); r.push(held()); btn("לדרוס בלוקים אחרים"); r.push(held());
  __sim.go(3); r.push(held()); __sim.answer(1); __sim.advance(1); r.push(held());
  __sim.go(4); const a = st().live.slice(0, 12).join(), b = st().live.slice(12).join(); __sim.answer(1); r.push(st().live.slice(0, 12).join() !== a && st().live.slice(12).join() !== b);
  btn("מהתחלה"); btn("clone מה-snapshot"); r.push(st().live.slice(0, 12).join() === a && !!st().clone); return r;
});
check("snapshots: free at first, grows with new overwrites only, oldest frees 60 of 140, restore takes both LUNs, clone none " + sn, sn.join() === "0,80,80,120,140,80,true,true");
const fl = await run("fc-login", () => { __sim.go(0); __sim.answer(1); __sim.advance(20); const a = __sim.state().at; document.querySelector(".ctl button").click(); __sim.advance(20); const z = __sim.state().at; __sim.go(5); __sim.answer(1); __sim.advance(10); const w = __sim.state().asks; document.querySelectorAll(".ctl button")[1].click(); __sim.advance(10); return [a, z, w > 30, __sim.state().asks < w / 4]; });
check("fc login: without a zone it stops at the query, then completes; small zones cut the RSCN work " + fl, fl.join() === "3,6,true,true");
const pv = await run("pvc-stuck", () => { __sim.go(0); __sim.advance(20); const a = __sim.state().at; __sim.answer(1); __sim.advance(20); const z = __sim.state().at; __sim.go(4); __sim.answer(1); __sim.advance(20); const m = __sim.state().multi; document.querySelector(".ctl button").click(); __sim.advance(20); return [a, z, m, __sim.state().node, __sim.state().at]; });
check("pvc: no volume before a pod, then runs; a dead node holds the volume until it is released " + pv, pv.join() === "0,5,true,1,5");
await b.close();
console.log(`${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);

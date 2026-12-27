/* Small dependency-free 3D stage for the concept simulations (Canvas 2D, orthographic camera, painter's order).
   A simulation calls Sim({title, note, box, yaw, pitch, init, steps, tick, draw, meters, chart}).
   Works without a graphics card; nothing is loaded from the network. */
"use strict";
function Sim(def) {
  const $ = (id) => document.getElementById(id), root = document.documentElement;
  const el = (tag, attrs, ...kids) => {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === "html") n.innerHTML = attrs[k];
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] != null && attrs[k] !== false) n.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    }
    n.append(...kids.filter((x) => x != null));
    return n;
  };
  const cv = $("cv"), cx = cv.getContext("2d");
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const dark = matchMedia("(prefers-color-scheme: dark)");
  let C, W = 0, H = 0, yaw = def.yaw, step = 0, s, answered = {}, playing = !calm, dirty = true, items = [], labels = [];

  function theme(t) {
    root.dataset.theme = t;
    C = t === "dark"
      ? { ground: "#1d1d20", grid: "#2c2c31", box: "#55555c", light: "#8a8a92", dark: "#d5d5da", ink: "#f0f0f2", red: "#e8202a", pill: "#1b1b1e", line: "#4a4a51", soft: "#b0b0b7", glass: "#9a9aa3" }
      : { ground: "#ebebed", grid: "#dfdfe2", box: "#c9c9ce", light: "#e6e6e9", dark: "#3a3a3f", ink: "#17171a", red: "#e8202a", pill: "#ffffff", line: "#c4c4ca", soft: "#55555c", glass: "#8d8d95" };
    g.C = C; dirty = true;
  }

  /* camera: x right, y away, z up */
  let k = 1, ox = 0, oy = 0;
  const P = def.pitch, sp = Math.sin(P), cp = Math.cos(P);
  function pr(x, y, z, a) {
    const cs = Math.cos(a), sn = Math.sin(a), X = x * cs - y * sn, Y = x * sn + y * cs;
    return [X, -(z * cp + Y * sp), Y * cp - z * sp];
  }
  function at(p) { const q = pr(p[0], p[1], p[2], yaw); return [ox + q[0] * k, oy + q[1] * k, q[2]]; }
  function fit() {
    const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    W = r.width; H = r.height;
    if (!W || !H) return;
    cv.width = Math.round(W * d); cv.height = Math.round(H * d);
    cx.setTransform(d, 0, 0, d, 0, 0);
    const b = def.box; let a = [1e9, 1e9, -1e9, -1e9];
    for (const x of [b[0], b[3]]) for (const y of [b[1], b[4]]) for (const z of [b[2], b[5]]) {
      const q = pr(x, y, z, def.yaw);
      a = [Math.min(a[0], q[0]), Math.min(a[1], q[1]), Math.max(a[2], q[0]), Math.max(a[3], q[1])];
    }
    const px = W < 520 ? 8 : 26, top = def.chart ? (H < 340 ? 64 : 84) : 14;
    k = Math.min((W - 2 * px) / (a[2] - a[0]), (H - top - 14) / (a[3] - a[1]));
    ox = W / 2 - k * (a[0] + a[2]) / 2; oy = top + (H - top - 14) / 2 - k * (a[1] + a[3]) / 2;
    dirty = true;
  }
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  function shade(h, f) { return "rgb(" + rgb(h).map((v) => Math.round(f < 1 ? v * f : v + (255 - v) * (f - 1))).join(",") + ")"; }
  const push = (depth, fn) => items.push([depth, fn]);

  const g = {
    /* box: centre x,y; bottom z; size w,d,h. o: color, a (opacity), line, bias (draw nearer), txt (text on top face) */
    box(x, y, z, w, d, h, o = {}) {
      const c = o.color || C.box, cs = Math.cos(yaw), sn = Math.sin(yaw), v = [];
      for (const zz of [z, z + h]) for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) v.push(at([x + i * w / 2, y + j * d / 2, zz]));
      const faces = [[[4, 5, 6, 7], 1.12]];
      faces.push(cs >= 0 ? [[0, 1, 5, 4], .92] : [[2, 3, 7, 6], .92]);
      faces.push(sn >= 0 ? [[3, 0, 4, 7], .78] : [[1, 2, 6, 5], .78]);
      push(pr(x, y, z + h / 2, yaw)[2] - (o.bias || 0), () => {
        cx.globalAlpha = o.a == null ? 1 : o.a; cx.lineJoin = "round"; cx.lineWidth = o.lw || 1;
        cx.strokeStyle = o.line || shade(c, .62);
        for (const [f, l] of faces) {
          cx.beginPath(); f.forEach((i, n) => cx[n ? "lineTo" : "moveTo"](v[i][0], v[i][1])); cx.closePath();
          if (!o.wire) { cx.fillStyle = shade(c, l); cx.fill(); }
          cx.stroke();
        }
        if (o.txt) {
          const m = at([x, y, z + h]), px = Math.max(8, Math.min(14, w * k * .34));
          cx.fillStyle = o.tc || C.ink; cx.font = '600 ' + px + 'px "Plex Mono",monospace'; cx.textAlign = "center"; cx.textBaseline = "middle"; cx.direction = "ltr";
          cx.fillText(o.txt, m[0], m[1]);
        }
        cx.globalAlpha = 1;
      });
    },
    ground(x0, y0, x1, y1, o = {}) {
      const p = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((q) => at([q[0], q[1], 0]));
      push(1e6, () => {
        cx.beginPath(); p.forEach((q, i) => cx[i ? "lineTo" : "moveTo"](q[0], q[1])); cx.closePath();
        cx.fillStyle = o.color || C.ground; cx.fill(); cx.strokeStyle = C.grid; cx.lineWidth = 1; cx.stroke();
      });
    },
    wire(pts, o = {}) {
      for (let i = 1; i < pts.length; i++) {
        const a = at(pts[i - 1]), b = at(pts[i]);
        push(Math.max(a[2], b[2]) + (o.back || 0), () => {
          cx.beginPath(); cx.moveTo(a[0], a[1]); cx.lineTo(b[0], b[1]);
          cx.lineCap = "round"; cx.lineWidth = o.w || 3; cx.strokeStyle = o.color || C.line; cx.setLineDash(o.dash || []); cx.globalAlpha = o.a || 1; cx.stroke();
          cx.setLineDash([]); cx.globalAlpha = 1;
        });
      }
    },
    /* a unit of data: a small cube */
    cube(p, size, color, txt, o = {}) { g.box(p[0], p[1], p[2], size, size, size, Object.assign({ color: color || C.dark, bias: .4, txt }, o)); },
    /* short text facing the viewer, on a front face */
    text(p, t, color, size = .5) {
      const q = at(p);
      push(q[2] - .8, () => { cx.fillStyle = color; cx.font = "600 " + Math.max(8, size * k) + 'px "Plex Mono",monospace'; cx.textAlign = "center"; cx.textBaseline = "middle"; cx.direction = "ltr"; cx.fillText(t, q[0], q[1]); });
    },
    along(pts, t) {
      const L = []; let sum = 0;
      for (let i = 1; i < pts.length; i++) { const d = Math.hypot(...pts[i].map((v, j) => v - pts[i - 1][j])); L.push(d); sum += d; }
      let r = Math.max(0, Math.min(1, t)) * sum;
      for (let i = 0; i < L.length; i++) { if (r <= L[i] || i === L.length - 1) return pts[i].map((v, j) => v + (pts[i + 1][j] - v) * (L[i] ? r / L[i] : 0)); r -= L[i]; }
    },
    label(p, text, sub, o = {}) { labels.push([p, text, sub, o]); },
  };

  function drawLabels() {
    const small = W < 520;
    for (const [p, text, long, o] of labels) {
      const sub = small && !o.hot ? "" : long;   // on a phone only the marked part keeps its second line
      const q = at(p), fs = small ? 11 : 13.5, he = /[\u0590-\u05ff]/.test(text + (sub || ""));
      cx.font = `600 ${fs}px "Plex Heb","Plex Lat",Arial,sans-serif`; cx.direction = he ? "rtl" : "ltr";
      const w1 = cx.measureText(text).width;
      cx.font = `400 ${fs - 1.5}px "Plex Heb","Plex Lat",Arial,sans-serif`;
      const w2 = sub ? cx.measureText(sub).width : 0, w = Math.max(w1, w2) + 14, h = (sub ? 2 : 1) * (fs + 4) + 5;
      let x = q[0] - w / 2, y = q[1] - h - (o.dy == null ? 5 : o.dy);
      x = Math.max(3, Math.min(W - w - 3, x)); y = Math.max(3, Math.min(H - h - 3, y));
      cx.beginPath(); cx.roundRect(x, y, w, h, 6); cx.fillStyle = o.hot ? C.red : C.pill; cx.globalAlpha = .94; cx.fill(); cx.globalAlpha = 1;
      cx.strokeStyle = o.hot ? C.red : C.line; cx.lineWidth = 1; cx.stroke();
      cx.textAlign = "center"; cx.textBaseline = "alphabetic"; cx.fillStyle = o.hot ? "#fff" : C.ink;
      cx.font = `600 ${fs}px "Plex Heb","Plex Lat",Arial,sans-serif`; cx.fillText(text, x + w / 2, y + fs + 3);
      if (sub) { cx.font = `400 ${fs - 1.5}px "Plex Heb","Plex Lat",Arial,sans-serif`; cx.fillStyle = o.hot ? "#fff" : C.soft; cx.fillText(sub, x + w / 2, y + 2 * fs + 6); }
    }
  }
  /* one small time graph (or any curve) on top of the stage: {title, series:[{v:[], color}], max, dot:[i,v]} */
  function drawChart() {
    const c = def.chart && def.chart(s, g);
    if (!c) return;
    const w = Math.min(W - 24, 420), h = H < 340 ? 46 : 62, x = (W - w) / 2, y = 12;
    cx.beginPath(); cx.roundRect(x, y, w, h, 8); cx.fillStyle = C.pill; cx.fill(); cx.strokeStyle = C.line; cx.lineWidth = 1; cx.stroke();
    for (const e of c.series) {
      const n = c.n || e.v.length; if (e.v.length < 2) continue;
      cx.beginPath();
      e.v.forEach((v, i) => { const X = x + 8 + (w - 16) * i / (n - 1), Y = y + h - 6 - (h - 26) * Math.min(1, v / c.max); cx[i ? "lineTo" : "moveTo"](X, Y); });
      cx.lineJoin = "round"; cx.lineWidth = 2.4; cx.strokeStyle = e.color || C.ink; cx.stroke();
    }
    if (c.dot) {
      const X = x + 8 + (w - 16) * c.dot[0], Y = y + h - 6 - (h - 26) * Math.min(1, c.dot[1] / c.max);
      cx.beginPath(); cx.arc(X, Y, 5.5, 0, 7); cx.fillStyle = C.red; cx.fill(); cx.strokeStyle = C.pill; cx.lineWidth = 2; cx.stroke();
    }
    cx.font = '600 12.5px "Plex Heb","Plex Lat",Arial'; cx.direction = "rtl"; cx.textAlign = "right"; cx.textBaseline = "top"; cx.fillStyle = C.soft; cx.fillText(c.title, x + w - 10, y + 5);
  }
  function render() {
    if (!W) return;
    cx.clearRect(0, 0, W, H); items = []; labels = [];
    def.draw(s, g);
    items.sort((a, b) => b[0] - a[0]); for (const i of items) i[1]();
    drawLabels(); drawChart(); meters(); dirty = false;
  }
  let mkey = "";
  function meters() {
    const m = def.meters(s), key = JSON.stringify(m);
    if (key === mkey) return;
    mkey = key;
    const box = $("nav");
    while (box.children.length > m.length) box.lastChild.remove();
    m.forEach(([n, v, bad], i) => {
      const e = box.children[i] || box.appendChild(el("div", {}, el("span"), el("b")));
      e.className = "m" + (bad ? " bad" : "") + (String(v).length > 12 && !/ /.test(v) ? " long" : "");
      if (e.firstChild.textContent !== n) e.firstChild.textContent = n;
      if (e.lastChild.textContent !== String(v)) { e.lastChild.textContent = v; e.lastChild.dir = /[\u0590-\u05ff]/.test(v) ? "rtl" : "ltr"; }
    });
  }

  function control(c) {
    if (c.type === "range") {
      const out = el("i", {}, c.fmt(c.get(s))), inp = el("input", { type: "range", min: c.min, max: c.max, step: c.step || 1, value: c.get(s), "aria-label": c.label });
      inp.addEventListener("input", () => { c.set(s, +inp.value); out.textContent = c.fmt(+inp.value); inp.setAttribute("aria-valuetext", c.fmt(+inp.value)); poke(); });
      return el("label", {}, c.label + ": ", out, inp);
    }
    return el("div", { class: "row", role: "group", "aria-label": c.label || "פעולות" }, ...c.btns.map((b) => {
      const n = el("button", { type: "button", "aria-pressed": b.on ? String(!!b.on(s)) : null, onclick: () => { b.do(s); poke(); side(n); } }, b.label);
      return n;
    }));
  }
  const poke = () => { if (!playing) settle(); dirty = true; };
  const settle = () => { for (let i = 0; i < 60; i++) def.tick(s, .05); };

  function side(focus) {
    const st = def.steps[step], a = answered[step], box = $("side"), idx = focus && [...box.querySelectorAll("button")].indexOf(focus);
    box.replaceChildren(el("h1", {}, st.t), el("div", { html: st.p }));
    if (st.q) {
      const q = el("div", { class: "q" }, el("b", {}, st.q.q));
      st.q.a.forEach((t, i) => (a == null || i === a || i === st.q.ok) && q.append(el("button", { type: "button", disabled: a != null, class: a == null ? null : (i === st.q.ok ? "ok" : "") + (i === a ? " me" : ""), onclick: () => answer(i) }, t)));
      if (a != null) q.append(el("div", { class: "why", role: "status", tabindex: "-1", html: "<p><b>" + (a === st.q.ok ? "נכון." : "לא מדויק.") + "</b> " + st.q.why + "</p>" }));
      box.append(q);
    }
    if (st.controls && (!st.q || a != null)) { const w = el("div", { class: "ctl" }); st.controls.forEach((c) => w.append(control(c))); box.append(w); }
    if (def.note && step === def.steps.length - 1) box.append(el("p", { class: "note" }, def.note));
    box.append(el("div", { class: "go" },
      el("button", { type: "button", disabled: step === 0, onclick: () => go(step - 1) }, "הקודם"),
      step < def.steps.length - 1 ? el("button", { type: "button", class: "nx", onclick: () => go(step + 1) }, "הבא: " + def.steps[step + 1].tab) : null));
    if (idx >= 0) { const b = box.querySelectorAll("button")[idx]; if (b) b.focus(); }
  }
  function answer(i) {
    answered[step] = i; const st = def.steps[step];
    if (st.run) st.run(s);
    poke(); side(); const w = $("side").querySelector(".why"); if (w) { w.focus({ preventScroll: true }); w.scrollIntoView({ block: "nearest" }); }
  }
  function go(n) {
    step = n; s = def.init(); const st = def.steps[n];
    if (st.on) st.on(s);
    if (answered[n] != null && st.run) st.run(s);
    [...$("top").querySelectorAll("[data-s]")].forEach((b, i) => { if (i === n) { b.setAttribute("aria-current", "step"); if (b.scrollIntoView && document.activeElement !== document.body) b.scrollIntoView({ block: "nearest", inline: "nearest" }); } else b.removeAttribute("aria-current"); });
    side(); $("side").scrollTop = 0; poke();
  }

  /* toolbar */
  const top = $("top");
  def.steps.forEach((st, i) => top.append(el("button", { type: "button", "data-s": i, onclick: () => go(i) }, (i + 1) + ". " + st.tab)));
  const pb = el("button", { type: "button", class: "ic", onclick: () => { playing = !playing; pb.textContent = playing ? "עצור" : "המשך"; } }, playing ? "עצור" : "המשך");
  const tb = el("button", { type: "button", class: "ic", onclick: () => { theme(root.dataset.theme === "dark" ? "light" : "dark"); name(); } });
  const name = () => { tb.textContent = root.dataset.theme === "dark" ? "בהיר" : "כהה"; };
  top.append(el("span", { class: "sp" }), pb, tb);

  /* drag turns the model a little; double click puts it back */
  let drag = null;
  cv.addEventListener("pointerdown", (e) => { drag = [e.clientX, yaw]; cv.setPointerCapture(e.pointerId); cv.classList.add("drag"); });
  cv.addEventListener("pointermove", (e) => { if (drag) { yaw = Math.max(def.yaw - .5, Math.min(def.yaw + .5, drag[1] - (e.clientX - drag[0]) * .005)); dirty = true; } });
  for (const n of ["pointerup", "pointercancel"]) cv.addEventListener(n, () => { drag = null; cv.classList.remove("drag"); });
  cv.addEventListener("dblclick", () => { yaw = def.yaw; dirty = true; });

  theme(dark.matches ? "dark" : "light"); name();
  dark.addEventListener("change", () => { theme(dark.matches ? "dark" : "light"); name(); });
  new ResizeObserver(fit).observe($("stage"));
  let seen = true, last = 0;
  if (window.IntersectionObserver) new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; }).observe(cv);
  function loop(t) {
    requestAnimationFrame(loop);
    if (document.hidden || !seen) { last = t; return; }
    if (t - last < 30) return;
    const dt = Math.min(.08, (t - last) / 1000); last = t;
    if (playing) { def.tick(s, dt); dirty = true; }
    if (dirty) render();
  }
  go(0); fit(); requestAnimationFrame(loop);
  if (document.fonts) document.fonts.ready.then(() => { dirty = true; });
  window.__sim = { def, state: () => s, go, answer, advance: (sec) => { for (let i = 0; i < sec * 20; i++) def.tick(s, .05); render(); }, pause: () => { playing = false; } };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), ease = (v, to, r) => v + (to - v) * Math.min(1, r);
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }

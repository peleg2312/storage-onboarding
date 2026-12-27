#!/usr/bin/env node
// Real-browser click test for the course site (site/index.html).
// Usage: node site/tests/site_clicks.js http://127.0.0.1:8103/   (serve the site/ folder first)
// Needs playwright-core on NODE_PATH and Chrome (CHROME_PATH, default /usr/bin/google-chrome).
// Every check runs twice: on the page itself, and inside <iframe sandbox="allow-scripts allow-popups allow-forms">
// (how claude.ai shows an artifact: no same-origin, so no localStorage, no clipboard permission).
// Prints one line per check; exits 1 if any check fails.
'use strict';
const { chromium } = require('playwright-core');

const BASE = (process.argv[2] || 'http://127.0.0.1:8103/').replace(/index\.html$/, '').replace(/\/?$/, '/');
const URL = BASE + 'index.html';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';

let failed = 0, passed = 0;
function report(ok, name, extra) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? '  (' + extra + ')' : ''}`);
}
async function check(name, fn) {
  try {
    const r = await fn();
    if (r === true || r === undefined) report(true, name);
    else report(false, name, typeof r === 'string' ? r : JSON.stringify(r));
  } catch (e) { report(false, name, String(e.message || e).split('\n')[0]); }
}
const T = { timeout: 4000 };

async function open(browser, { sandbox, width, scheme }) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: scheme || 'light', hasTouch: width < 600 });
  const page = await ctx.newPage();
  const errors = [];
  const onConsole = m => { if (m.type() === 'error' && !/favicon|Blocked autofocusing/.test(m.text())) errors.push(m.text()); };
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', onConsole);
  let f;
  if (sandbox) {
    await page.setContent(`<!DOCTYPE html><html><body style="margin:0"><iframe id="f" src="${URL}" sandbox="allow-scripts allow-popups allow-forms" style="display:block;width:100vw;height:100vh;border:0"></iframe></body></html>`);
    await page.waitForFunction(() => true);
    for (let i = 0; i < 50 && !f; i++) { f = page.frames().find(x => x.url().startsWith(BASE)); if (!f) await page.waitForTimeout(100); }
    await f.waitForLoadState('load');
  } else {
    await page.goto(URL, { waitUntil: 'load' });
    f = page.mainFrame();
  }
  await f.waitForFunction(() => document.querySelector('#parts a'));
  return { ctx, page, f, errors };
}

const visibleChapterFn = () => { const s = [...document.querySelectorAll('section.ch')].find(s => !s.hidden); return s && !document.querySelector('#chapter').hidden ? s.dataset.id : (document.querySelector('#home').hidden ? '?' : 'home'); };
// Wait until the page shows chapter `id` (or 'home'); returns true or what it shows instead.
async function shows(f, id) {
  try { await f.waitForFunction(`(${visibleChapterFn})() === ${JSON.stringify(id)}`, null, { timeout: 2500 }); return true; }
  catch (e) { return 'shows ' + await f.evaluate(visibleChapterFn); }
}
const go = async (f, id) => { await f.evaluate(id => { location.hash = id; }, id); await shows(f, id); };
const visibleChapter = f => f.evaluate(visibleChapterFn);

// Every visible control in the viewport (after scrolling to it) must be the topmost element at its centre.
async function hitTest(f, scopeSel) {
  return f.evaluate(scopeSel => {
    const bad = [];
    const scope = document.querySelector(scopeSel) || document;
    const els = [...scope.querySelectorAll('a[href],button,summary,input,label.done')];
    for (const el of els) {
      const dd = el.closest('details:not([open])');
      if (dd && !(el.tagName === 'SUMMARY' && el.parentElement === dd)) continue;
      if (el.closest('[hidden]')) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      if (!el.getClientRects().length) continue;
      if (el.closest('.scroll, .secs, pre')) continue; // inside horizontal scrollers: checked by their own scrolling
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = el.getClientRects()[0];
      if (r.width < 1 || r.height < 1) continue;
      const x = Math.min(Math.max(r.left + Math.min(r.width / 2, 12), 0), innerWidth - 1), y = r.top + r.height / 2;
      if (y < 0 || y > innerHeight) continue;
      const h = document.elementFromPoint(x, y);
      if (!h || !(el === h || el.contains(h) || (el.tagName === 'INPUT' && h.closest('label') && h.closest('label').contains(el))))
        bad.push(el.outerHTML.slice(0, 70) + ' <- ' + (h ? h.outerHTML.slice(0, 70) : 'null'));
    }
    window.scrollTo(0, 0);
    return bad.length ? bad.slice(0, 3).join(' | ') + ` (${bad.length})` : true;
  }, scopeSel);
}

async function desktopSuite(browser, sandbox) {
  const tag = sandbox ? '[sandbox]' : '[page]   ';
  const { ctx, page, f, errors } = await open(browser, { sandbox, width: 1366 });
  await check(`${tag} loads with no script errors`, () => errors.length ? errors.join(' / ') : true);
  await check(`${tag} home: header controls are on top`, () => hitTest(f, 'header.top'));
  await check(`${tag} home: every home link is on top`, () => hitTest(f, '#home'));

  await check(`${tag} home: hero "start" button opens the chapter`, async () => {
    await f.locator('.cta a').first().click(T);
    return shows(f, 'start');
  });
  await go(f, 'home');
  await check(`${tag} home: path map node opens its chapter`, async () => {
    await f.locator('svg.map a[href="#mds"]').click(T);
    return shows(f, 'mds');
  });
  await go(f, 'home');
  await check(`${tag} home: shows topics, not stages`, async () => {
    const t = await f.evaluate(() => document.querySelector('#home').innerText);
    const n = await f.locator('#topics .tpc').count();
    return (n >= 14 && /הנושאים/.test(t) && /PowerMax/.test(t) && !/שלב/.test(t)) || `tiles ${n}, stage text ${/שלב/.test(t)}`;
  });
  await check(`${tag} home: topic card opens its first chapter`, async () => {
    await f.locator('#topics .tpc', { hasText: 'PowerMax' }).first().click(T);
    return shows(f, 'pmax-family');   // the first PowerMax chapter not read yet (reading counts since loop 5)
  });
  await check(`${tag} chapter: meta line names the topic`, async () => {
    const m = await f.evaluate(() => { const s = [...document.querySelectorAll('section.ch')].find(s => !s.hidden); const e = s && s.querySelector('.meta'); return e ? e.textContent : ''; });
    return /בנושא/.test(m) && !/שלב|בחלק/.test(m) || m;
  });
  await go(f, 'home');
  await check(`${tag} home: chapter card link opens the chapter`, async () => {
    await f.locator('#parts a[href="#fc-phys"]').click(T);
    return shows(f, 'fc-phys');
  });
  await check(`${tag} chapter: page starts at the top`, async () => (await f.evaluate(() => scrollY)) < 5 || 'scrollY ' + await f.evaluate(() => scrollY));

  await check(`${tag} side nav: another chapter link works`, async () => {
    await f.locator('#nav a[href="#fc-names"]').click(T);
    return shows(f, 'fc-names');
  });
  await check(`${tag} side nav: a closed part opens on click`, async () => {
    const s = f.locator('#nav details:not([open]) > summary').first();
    const txt = await s.textContent();
    await s.click(T);
    return await f.evaluate(t => [...document.querySelectorAll('#nav details')].some(d => d.open && d.querySelector('summary').textContent === t), txt);
  });
  await check(`${tag} side nav: links inside the opened part are on top`, () => hitTest(f, '#nav'));

  await go(f, 'mds');
  await check(`${tag} section buttons scroll to their heading`, async () => {
    const btn = f.locator('#c-mds .secs button').nth(2);
    const label = (await btn.textContent()).trim();
    await btn.click(T);
    await f.waitForTimeout(900);
    return await f.evaluate(label => {
      const h = [...document.querySelectorAll('#c-mds h2')].find(h => h.textContent.trim() === label);
      const top = h.getBoundingClientRect().top;
      return (top >= 0 && top < innerHeight / 2) || 'heading top ' + Math.round(top);
    }, label);
  });
  await check(`${tag} chapter: all controls are on top (mds)`, () => hitTest(f, '#chapter'));

  await check(`${tag} task "done" toggles, card and counters follow`, async () => {
    const card = f.locator('#c-mds .ex').first();
    const id = await card.locator('.done input').getAttribute('data-ex');
    await card.locator('.done').click(T);
    const on = await f.evaluate(id => {
      const cb = document.querySelector(`.done input[data-ex="${id}"]`);
      const pg = document.querySelector('#nav a[aria-current] .pg');
      return { checked: cb.checked, ok: cb.closest('.ex').classList.contains('ok'), pg: pg && pg.textContent };
    }, id);
    if (!on.checked || !on.ok || !/^1\//.test(on.pg || '')) return on;
    await card.locator('.done').click(T);
    const off = await f.evaluate(id => document.querySelector(`.done input[data-ex="${id}"]`).checked, id);
    return !off || 'did not uncheck';
  });
  await check(`${tag} task "done" is announced when it cannot be kept`, async () => {
    // In the sandbox there is no storage; the page must say so instead of silently forgetting.
    const note = await f.evaluate(() => { const n = document.querySelector('#store-note'); return n ? !n.hidden : null; });
    if (sandbox) return note === true || 'no visible storage note';
    return note === false || note === null || 'storage note shown although storage works';
  });

  /* loop 5: reading counts, a finished topic, self-check marks, back to the exact place */
  await go(f, 'start');
  await check(`${tag} read: "קראתי את הפרק" marks the chapter and finishes a reading-only topic`, async () => {
    await f.locator('#markread').click(T);
    const r = await f.evaluate(() => ({
      pressed: document.querySelector('#markread').getAttribute('aria-pressed'),
      card: (document.querySelector('#rdbar #tdone') || {}).textContent || '',
      next: (document.querySelector('#tdone a') || {}).getAttribute ? document.querySelector('#tdone a').getAttribute('href') : '',
      mark: !!document.querySelector('#nav a[aria-current] .rk.y'),
      meta: (document.querySelector('#c-start .meta') || {}).textContent || '' }));
    return (r.pressed === 'true' && /סיימת את הנושא פתיחה/.test(r.card) && r.next === '#disks' && r.mark && /נקרא/.test(r.meta) && !/דקות|שעה|שלב/.test(r.card)) || r;
  });
  await go(f, 'home');
  await check(`${tag} home: the finished topic shows once, calmly, and closes`, async () => {
    const t = await f.evaluate(() => { const e = document.querySelector('#tdhome'); return e && !e.hidden ? e.textContent : ''; });
    const reads = await f.evaluate(() => document.querySelector('#hp').textContent);
    if (!/סיימת את הנושא פתיחה/.test(t) || !/קראת 1 מתוך/.test(reads)) return { t: t.slice(0, 80), reads };
    await f.locator('#tdclose').click(T);
    return await f.evaluate(() => document.querySelector('#tdhome').hidden) || 'did not close';
  });
  await check(`${tag} home: the next step names the first chapter not read`, async () => {
    const t = await f.evaluate(() => { const e = document.querySelector('#nextup'); return e && !e.hidden ? e.textContent : ''; });
    return /מה זה אחסון/.test(t) || t;
  });
  await go(f, 'start');
  await check(`${tag} read: the mark can be taken back`, async () => {
    await f.locator('#markread').click(T);
    return await f.evaluate(() => document.querySelector('#markread').getAttribute('aria-pressed') === 'false' && !document.querySelector('#rdbar #tdone')) || 'still marked';
  });
  await go(f, 'disks');
  await check(`${tag} self-check: "לא" stays local and shows "לחזור לזה"`, async () => {
    const d = f.locator('#c-disks details.sc').first();
    await d.locator('summary').click(T);
    await d.locator('.scmark button[data-sc="n"]').click(T);
    await go(f, 'array'); await go(f, 'disks');
    return await f.evaluate(() => { const d = document.querySelector('#c-disks details.sc'), b = d.querySelector('.scback');
      return (!b.hidden && d.querySelector('[data-sc="n"]').getAttribute('aria-pressed') === 'true') || 'not kept'; });
  });
  await check(`${tag} self-check: its controls are on top`, () => hitTest(f, '#c-disks details.sc[open]'));
  await check(`${tag} review: questions of a read chapter, one at a time, to the end`, async () => {
    await f.locator('#markread').click(T);
    await f.evaluate(() => { location.hash = 'review'; });
    await f.locator('#rvshow').waitFor(T);
    let n = 0;
    while (await f.locator('#rvshow').count() && n < 9) { await f.locator('#rvshow').click(T); await f.locator('#rv [data-v="n"]').click(T); n++; }
    const back = await f.locator('#rv .rvback li').count();
    await go(f, 'disks'); await f.locator('#markread').click(T);
    return (n > 0 && back === 1) || 'asked ' + n + ', back ' + back;
  });
  await go(f, 'mds');
  await check(`${tag} resume: home goes back to the same place in the chapter`, async () => {
    const want = await f.evaluate(() => { const els = [...document.querySelectorAll('#c-mds > p')]; const e = els[Math.floor(els.length / 2)]; e.scrollIntoView({ block: 'start' }); scrollBy(0, -150); return e.textContent.slice(0, 40); });
    await f.waitForTimeout(1200);
    await go(f, 'home');
    const name = await f.evaluate(() => (document.querySelector('#resume') || {}).textContent || '');
    if (!/MDS 3/.test(name)) return 'resume names ' + name;
    await f.locator('#resume').click(T);
    await shows(f, 'mds'); await f.waitForTimeout(200);
    return await f.evaluate(w => { const e = [...document.querySelectorAll('#c-mds > p')].find(p => p.textContent.slice(0, 40) === w); const t = e.getBoundingClientRect().top; return (t > 60 && t < 400) || 'top ' + Math.round(t); }, want);
  });

  await go(f, 'gameday');
  await check(`${tag} hint opens and closes`, async () => {
    const d = f.locator('#c-gameday details.hint').first();
    await d.locator('summary').click(T);
    const o1 = await d.evaluate(e => e.open);
    await d.locator('summary').click(T);
    const o2 = await d.evaluate(e => e.open);
    return (o1 && !o2) || `open ${o1} -> ${o2}`;
  });
  await go(f, 'mds');
  await check(`${tag} mentor notes (other details) open`, async () => {
    const d = f.locator('#c-mds .ex details:not(.hint)').first();
    if (!(await d.count())) return true;
    await d.locator('summary').click(T);
    return await d.evaluate(e => e.open);
  });

  await check(`${tag} copy button copies the command`, async () => {
    const box = f.locator('#c-mds .code').first();
    await box.hover();
    await box.locator('.cp').click(T);
    await f.waitForTimeout(150);
    const label = (await box.locator('.cp').textContent()).trim();
    return label === 'הועתק' || 'button says ' + label;
  });

  await go(f, 'fc-design');
  await check(`${tag} lesson: full screen opens, Esc closes`, async () => {
    const fig = f.locator('#c-fc-design figure.lesson').first();
    await fig.scrollIntoViewIfNeeded();
    await fig.locator('.lfs').click(T);
    const on = await fig.evaluate(e => e.classList.contains('max') && e.getBoundingClientRect().height >= innerHeight - 2);
    await f.locator('body').press('Escape');
    const off = await fig.evaluate(e => !e.classList.contains('max'));
    return (on && off) || `on ${on} off ${off}`;
  });
  await check(`${tag} lesson: close button closes full screen`, async () => {
    const fig = f.locator('#c-fc-design figure.lesson').first();
    await fig.locator('.lfs').click(T);
    await fig.locator('.lfs').click(T);
    return await fig.evaluate(e => !e.classList.contains('max') && !document.body.classList.contains('lesson-open'));
  });
  await check(`${tag} lesson iframe loads its page`, async () => {
    const fr = page.frames().find(x => /lessons\/fc-basics\.html/.test(x.url()));
    if (!fr) return 'no lesson frame';
    const n = await fr.evaluate(() => document.body && document.body.innerText.length);
    return n > 50 || 'empty lesson';
  });

  await check(`${tag} the chapter ends with an open question for the next one`, async () =>
    (await f.locator('#c-fc-design .nextq').innerText()).includes('?') || 'no question');

  await check(`${tag} "next chapter" link at the bottom works`, async () => {
    await f.locator('#nav2 a').last().click(T);
    return shows(f, 'ip-storage');
  });

  await check(`${tag} search finds and opens a chapter`, async () => {
    await f.locator('#q').click(T);
    await f.locator('#q').fill('zoneset');
    await f.waitForSelector('#res a[data-i]', T);
    const first = f.locator('#res a[data-i]').first();
    const href = await first.getAttribute('href');
    await first.click(T);
    await f.waitForTimeout(200);
    const vis = await visibleChapter(f);
    const hidden = await f.evaluate(() => document.querySelector('#res').hidden);
    return (('#' + vis) === href && hidden) || `href ${href} vis ${vis} resHidden ${hidden}`;
  });
  await check(`${tag} search: Esc closes the results`, async () => {
    await f.locator('#q').fill('PowerMax');
    await f.waitForSelector('#res:not([hidden])', T);
    await f.locator('#q').press('Escape');
    return await f.evaluate(() => document.querySelector('#res').hidden);
  });
  await check(`${tag} search: keyboard down + Enter opens a result`, async () => {
    await go(f, 'home');
    await f.locator('#q').fill('ALUA');
    await f.waitForSelector('#res a[data-i]', T);
    await f.locator('#q').press('ArrowDown');
    const focused = await f.evaluate(() => document.activeElement && document.activeElement.matches('#res a'));
    await page.keyboard.press('Enter');
    await f.waitForTimeout(200);
    const vis = await visibleChapter(f);
    return (focused && vis !== 'home') || `focused ${focused} vis ${vis}`;
  });

  await check(`${tag} theme button switches dark and back`, async () => {
    const t = f.locator('#theme');
    await t.click(T);
    const a = await f.evaluate(() => document.documentElement.dataset.theme);
    const bg1 = await f.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await t.click(T);
    const b = await f.evaluate(() => document.documentElement.dataset.theme);
    const bg2 = await f.evaluate(() => getComputedStyle(document.body).backgroundColor);
    return (a !== b && bg1 !== bg2) || `${a}/${b} ${bg1}/${bg2}`;
  });

  await check(`${tag} every chapter opens from the side nav list`, async () => {
    const ids = await f.evaluate(() => [...document.querySelectorAll('section.ch')].map(s => s.dataset.id));
    const bad = [];
    for (const id of ids) { await go(f, id); const v = await visibleChapter(f); if (v !== id) bad.push(id); }
    return bad.length ? bad.join(',') : true;
  });
  await check(`${tag} no script errors after the whole run`, () => errors.length ? errors.join(' / ') : true);
  await ctx.close();
}

async function phoneSuite(browser, sandbox, scheme) {
  const tag = `${sandbox ? '[sandbox]' : '[page]   '} phone${scheme === 'dark' ? ' dark' : ''}`;
  const { ctx, f, errors } = await open(browser, { sandbox, width: 390, scheme });
  await check(`${tag}: no horizontal overflow on home`, async () => {
    const w = await f.evaluate(() => document.documentElement.scrollWidth);
    return w <= 391 || 'scrollWidth ' + w;
  });
  await check(`${tag}: home controls are on top`, () => hitTest(f, '#home'));
  await go(f, 'mds');
  await check(`${tag}: no horizontal overflow in a chapter`, async () => {
    const w = await f.evaluate(() => document.documentElement.scrollWidth);
    return w <= 391 || 'scrollWidth ' + w;
  });
  await check(`${tag}: chapter controls are on top`, () => hitTest(f, '#chapter'));
  await check(`${tag}: menu opens the chapter drawer`, async () => {
    await f.locator('#menu').click(T);
    return await f.evaluate(() => document.querySelector('#drawer').classList.contains('open'));
  });
  await check(`${tag}: drawer links are on top`, () => hitTest(f, '#drawer .pn'));
  await check(`${tag}: drawer link opens the chapter and closes the drawer`, async () => {
    const s = f.locator('#drawer details:not([open]) > summary').first();
    await s.click(T);
    const a = f.locator('#drawer details[open] a').first();
    const href = await a.getAttribute('href');
    await a.click(T);
    await shows(f, href.slice(1));
    const st = await f.evaluate(() => ({ open: document.querySelector('#drawer').classList.contains('open'), lock: document.body.classList.contains('lock') }));
    const vis = await visibleChapter(f);
    return ('#' + vis === href && !st.open && !st.lock) || JSON.stringify({ href, vis, ...st });
  });
  await check(`${tag}: drawer closes with its X button`, async () => {
    await f.locator('#menu').click(T);
    await f.locator('#drawer .x').click(T);
    return await f.evaluate(() => !document.querySelector('#drawer').classList.contains('open'));
  });
  await check(`${tag}: drawer closes on the backdrop`, async () => {
    await f.locator('#menu').click(T);
    await f.locator('#drawer .bk').click({ position: { x: 10, y: 400 }, ...T });
    return await f.evaluate(() => !document.querySelector('#drawer').classList.contains('open'));
  });
  await check(`${tag}: task "done" toggles by tap`, async () => {
    await go(f, 'mds');
    const lab = f.locator('#c-mds .done').first();
    await lab.scrollIntoViewIfNeeded();
    await lab.tap(T);
    const on = await lab.evaluate(l => l.querySelector('input').checked);
    await lab.tap(T);
    return on || 'not checked after tap';
  });
  await check(`${tag}: theme button is reachable`, () => hitTest(f, 'header.top'));
  await check(`${tag}: no script errors`, () => errors.length ? errors.join(' / ') : true);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  try {
    for (const sandbox of [false, true]) await desktopSuite(browser, sandbox);
    await phoneSuite(browser, false, 'light');
    await phoneSuite(browser, true, 'dark');
  } finally { await browser.close(); }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });

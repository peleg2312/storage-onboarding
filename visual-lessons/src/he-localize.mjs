// Post-build step for Visualize Studio pages: Hebrew UI labels, RTL text blocks and an
// embedded Hebrew font subset (IBM Plex Sans Hebrew, OFL). The diagram itself stays LTR.
import { readFileSync } from "node:fs";

const FONT_DIR = new URL("../../system/app/onboarding/static/fonts", import.meta.url).pathname;

function fontFace(weight) {
  const b64 = readFileSync(`${FONT_DIR}/plex-sans-hebrew-hebrew-${weight}.woff2`).toString("base64");
  return `@font-face{font-family:"Studio Sans";font-style:normal;font-weight:${weight};font-display:swap;` +
    `src:url(data:font/woff2;base64,${b64}) format("woff2");unicode-range:U+0590-05FF,U+200C-2010,U+20AA,U+25CC,U+FB1D-FB4F}`;
}

const CSS = `
${fontFace(400)}${fontFace(500)}${fontFace(600)}
.sd-subtitle-text,.sd-challenge-prompt,.sd-challenge-status,.sd-about,.sd-title,#sd-evidence-body,.sd-step-pill,.sd-tune label{unicode-bidi:plaintext}
.sd-subtitle-text,.sd-challenge-prompt,.sd-challenge-status,#sd-evidence-body p,#sd-evidence-body li{direction:rtl;text-align:right}
.sd-subtitle{text-align:right}
.sd-title{direction:rtl;text-align:left}
.sd-stage,.sd-callouts{inset:auto 0 auto 0;top:88px;bottom:176px;height:auto;width:100vw}
.sd-callout-chip{unicode-bidi:plaintext}
@media (max-height:600px){.sd-stage,.sd-callouts{top:64px;bottom:132px}}
.sd-subtitle-text{font-size:15px;line-height:1.6}
`;

// [english, hebrew]: each must occur at least once in the built page.
const LABELS = [
  ['<html lang="en"', '<html lang="he"'],
  ['<h1 class="sd-title">', '<h1 class="sd-title" dir="rtl">'],
  ['<span>Tune</span>', '<span>כוונון</span>'],
  ['<span>Challenge</span>', '<span>אתגר</span>'],
  ['title="Explore the model">Interactive</button>', 'title="לשחק עם המודל">אינטראקטיבי</button>'],
  ['title="Follow the guided steps">Studio</button>', 'title="לעבור על השלבים">מודרך</button>'],
  ['<span class="sd-challenge-kicker">Now you try</span>', '<span class="sd-challenge-kicker">עכשיו אתה</span>'],
  ['<span class="sd-challenge-badge">✓ Verified</span>', '<span class="sd-challenge-badge">✓ נבדק</span>'],
  ['aria-controls="sd-evidence">Evidence</button>', 'aria-controls="sd-evidence">מקורות</button>'],
  ['state.soundOn ? "Sound" : "Muted"', 'state.soundOn ? "קול" : "מושתק"'],
  ['"Verified with the live simulation."', '"נבדק מול הסימולציה."'],
  ['"Use the presets or Tune sliders below — verified live."', '"השתמש בפריסטים למטה או בכוונון. הבדיקה רצה בזמן אמת."'],
  ['"Continue →" : "Finish ✓"', '"המשך ←" : "סיום ✓"'],
  ['state.theme === "dark" ? "Light" : "Dark"', 'state.theme === "dark" ? "בהיר" : "כהה"'],
  ['state.playing ? "Pause" : "Play"', 'state.playing ? "השהה" : "נגן"'],
  ['uncertain ? "Evidence · uncertainty" : "Evidence"', 'uncertain ? "מקורות · אי ודאות" : "מקורות"'],
  ['<span class="sd-play-label">Play</span>', '<span class="sd-play-label">נגן</span>'],
];

export function localizeHe(html, search = "") {
  let out = html;
  if (search) out = out.replace(/(<\/title>)/, `$1\n<meta name="claude:search" content="${search.replace(/"/g, "&quot;")}">`);
  const missing = [];
  for (const [en, he] of LABELS) {
    if (!out.includes(en)) { missing.push(en); continue; }
    out = out.split(en).join(he);
  }
  // Theme button initial label in the static HTML.
  out = out.replace(/(id="sd-theme-btn"[^>]*>[\s\S]*?<span>)(Dark|Light)(<\/span>)/, (_, a, w, c) => a + (w === "Dark" ? "כהה" : "בהיר") + c);
  out = out.replace(/(id="sd-sound-btn"[^>]*>[\s\S]*?<span>)Sound(<\/span>)/, "$1קול$2");
  const i = out.indexOf("</style>");
  if (i < 0) throw new Error("no </style> in page");
  out = out.slice(0, i) + CSS + out.slice(i);
  if (missing.length) console.warn("he-localize: not found:", missing);
  return out;
}

// Offline check: the page must not load anything from the network.
export function assertOffline(html) {
  const bad = [];
  const re = /\bsrc\s*=\s*["']?(https?:)?\/\/[^"'\s>]+/gi;
  for (const m of html.matchAll(re)) bad.push(m[0]);
  for (const m of html.matchAll(/<link\b[^>]*href\s*=\s*["']?(https?:)?\/\//gi)) bad.push(m[0]);
  const re2 = /(?:@import|url\()\s*["']?https?:\/\//gi;
  for (const m of html.matchAll(re2)) bad.push(m[0]);
  if (/\bfetch\s*\(\s*["'`]https?:/i.test(html)) bad.push("fetch(http…)");
  return bad;
}

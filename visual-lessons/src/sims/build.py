#!/usr/bin/env python3
"""Builds the concept simulations: engine + fonts + one simulation -> one self-contained offline HTML file.
Writes visual-lessons/<name>.html and the same file into site/lessons/ and system/.../static/lessons/."""
import base64
import glob
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
STATIC = os.path.join(REPO, "system", "app", "onboarding", "static")
OUT = [os.path.join(REPO, "visual-lessons"), os.path.join(REPO, "site", "lessons"), os.path.join(STATIC, "lessons")]
FONTS = [("Plex Heb", 400, "plex-sans-hebrew-hebrew-400"), ("Plex Heb", 600, "plex-sans-hebrew-hebrew-600"),
         ("Plex Lat", 400, "plex-sans-hebrew-latin-400"), ("Plex Lat", 600, "plex-sans-hebrew-latin-600"),
         ("Plex Mono", 600, "plex-mono-latin-600")]


def read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


def font_css():
    css = []
    for fam, weight, name in FONTS:
        with open(os.path.join(STATIC, "fonts", name + ".woff2"), "rb") as f:
            b = base64.b64encode(f.read()).decode()
        css.append('@font-face{font-family:"%s";font-weight:%d;src:url(data:font/woff2;base64,%s) format("woff2")%s}'
                   % (fam, weight, b, ";unicode-range:U+0590-05FF,U+FB1D-FB4F" if fam == "Plex Heb" else ""))
    return "".join(css)


def main():
    fonts, css, engine = font_css(), read(os.path.join(HERE, "engine.css")), read(os.path.join(HERE, "engine.js"))
    for src in sorted(glob.glob(os.path.join(HERE, "*.sim.js"))):
        name, js = os.path.basename(src)[:-7], read(src)
        title = re.search(r'title:\s*"([^"]+)"', js).group(1)
        html = ('<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width,initial-scale=1"><title>%s</title><style>%s%s</style></head><body>'
                '<div id="app"><div id="top" role="toolbar" aria-label="חלקי ההמחשה"></div>'
                '<div id="stage"><canvas id="cv" role="img" aria-label="%s"></canvas></div>'
                '<div id="nav" aria-label="מדדים"></div><main id="side"></main></div>'
                '<script>\n%s\n%s</script></body></html>\n') % (title, fonts, css, title, engine, js)
        assert "</script" not in engine + js and not re.search(r'(src|href)="?https?:', html)
        for d in OUT:
            with open(os.path.join(d, name + ".html"), "w", encoding="utf-8") as f:
                f.write(html)
        print("%-20s %4d KB" % (name, len(html.encode()) // 1024))


if __name__ == "__main__":
    main()

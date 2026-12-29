"""Allow-list HTML sanitiser for imported course content (stdlib html.parser).

Keeps the markup the course uses (text, tables, code, figures, inline SVG diagrams,
embedded data: images) and drops everything that can run code or load from elsewhere.
"""
from html import escape
from html.parser import HTMLParser
import functools
import re

TAGS = {
    "a", "abbr", "b", "blockquote", "br", "caption", "code", "col", "colgroup", "dd", "del", "details", "div",
    "dl", "dt", "em", "figcaption", "figure", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "ins", "kbd",
    "li", "mark", "ol", "p", "pre", "q", "s", "samp", "small", "span", "strong", "sub", "summary", "sup", "table",
    "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul", "var", "section", "header", "footer", "aside",
    # inline SVG diagrams
    "svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "defs",
    "marker", "title", "desc", "use", "lineargradient", "stop", "clippath",
}
VOID = {"br", "hr", "img", "col"}
DROP_WITH_CONTENT = {"script", "style", "iframe", "object", "embed", "noscript", "template", "form", "input",
                     "button", "select", "textarea", "label", "link", "meta", "foreignobject"}
DROP_VOID = {"input", "link", "meta"}  # dropped too, but they have no end tag: nothing to skip after them
ATTRS = {
    "class", "id", "href", "src", "alt", "title", "colspan", "rowspan", "dir", "lang", "role", "open", "start",
    "data-l", "data-lv", "data-task", "data-layer", "loading", "decoding", "width", "height", "style",
    # svg
    "viewbox", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "d", "points", "fill", "stroke",
    "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "text-anchor", "dominant-baseline",
    "transform", "marker-end", "marker-start", "markerwidth", "markerheight", "refx", "refy", "orient",
    "preserveaspectratio", "font-size", "font-weight", "opacity", "offset", "stop-color", "xmlns",
    "markerunits", "paint-order", "dx", "dy", "aria-hidden", "aria-label", "aria-labelledby",
}
SVG_CASE = {"viewbox": "viewBox", "markerwidth": "markerWidth", "markerheight": "markerHeight",
            "refx": "refX", "refy": "refY", "preserveaspectratio": "preserveAspectRatio",
            "lineargradient": "linearGradient", "clippath": "clipPath", "markerunits": "markerUnits"}
SAFE_URL = re.compile(r"^(#[\w\-./:]*|https?://[^\s\"'<>]+|data:image/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+)$", re.I)
BAD_STYLE = re.compile(r"(url\s*\(|expression|javascript:|@import|behavior|binding|image|\\|/\*|&|<|>)", re.I)
# Inline styles keep only presentational properties: nothing that positions, layers or hides an
# element (an imported page must not be able to draw over the app's own buttons), nothing that loads.
STYLE_PROPS = {
    "direction", "text-align", "vertical-align", "color", "background-color", "font-weight", "font-style",
    "font-size", "font-family", "text-decoration", "white-space", "line-height", "letter-spacing", "word-break",
    "width", "height", "min-width", "max-width", "min-height", "max-height", "list-style-type",
    "margin", "margin-top", "margin-bottom", "margin-left", "margin-right", "margin-inline-start", "margin-inline-end",
    "padding", "padding-top", "padding-bottom", "padding-left", "padding-right", "padding-inline-start",
    "padding-inline-end", "border", "border-top", "border-bottom", "border-left", "border-right", "border-color",
    "border-width", "border-style", "border-radius", "border-collapse", "fill", "stroke", "stroke-width", "opacity",
}
STYLE_VALUE = re.compile(r"^[\w\s#%.,()+-]{1,200}$")
# The one iframe kept: a course lesson shipped with the app under /static/lessons/. It is written out fresh
# (sandbox, lazy, no referrer), never copied from the source, and anything else in an iframe is dropped.
LESSON_SRC = re.compile(r"^(?:/static/)?lessons/([a-z0-9][a-z0-9-]{0,60})\.html$")


def clean_style(v):
    """The allowed declarations of a style attribute, or '' when none is left."""
    if BAD_STYLE.search(v):
        return ""
    kept = []
    for decl in v.split(";"):
        if ":" not in decl:
            continue
        prop, val = decl.split(":", 1)
        prop, val = prop.strip().lower(), val.strip()
        if prop in STYLE_PROPS and STYLE_VALUE.match(val):
            kept.append("%s:%s" % (prop, val))
    return ";".join(kept)


class _S(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.out = []
        self.skip = 0
        self.stack = []

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        if t in DROP_VOID:
            return
        if self.skip:
            if t in DROP_WITH_CONTENT:
                self.skip += 1
            return
        if t == "iframe":
            a = dict((k.lower(), v or "") for k, v in attrs)
            m = LESSON_SRC.match(a.get("src", "").strip())
            if m:
                title = a.get("title", "").strip()[:200] or "שיעור אינטראקטיבי"
                self.out.append('<iframe class="lesson-frame" src="/static/lessons/%s.html" title="%s" loading="lazy" '
                                'sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>' % (m.group(1), escape(title, quote=True)))
        if t in DROP_WITH_CONTENT:
            self.skip = 1
            return
        if t not in TAGS:
            return
        if t == "title" and "svg" not in self.stack:
            # outside SVG, <title> is raw text to the browser: markup escaped inside it comes back
            # unescaped when the page's HTML is serialised again (mutation XSS). Keep its text only.
            return
        kept = []
        for k, v in attrs:
            k = k.lower()
            if k.startswith("on") or (k not in ATTRS and not k.startswith("aria-")):
                continue
            v = "" if v is None else v
            if k in ("href", "src"):
                v = v.strip()
                if not SAFE_URL.match(v):
                    continue
                if k == "src" and not v.lower().startswith("data:image/"):
                    continue  # no remote images: the network is offline
                if k == "href" and t != "a" and not v.startswith("#"):
                    continue  # svg <use> and friends: in-document references only
            if k == "style":
                v = clean_style(v)
                if not v:
                    continue
            kept.append((SVG_CASE.get(k, k), v))
        if t == "a":
            href = dict(kept).get("href", "")
            if href.lower().startswith("http"):
                kept += [("rel", "noopener noreferrer"), ("target", "_blank")]
        name = SVG_CASE.get(t, t)
        self.out.append("<%s%s>" % (name, "".join(' %s="%s"' % (k, escape(v, quote=True)) for k, v in kept)))
        if t not in VOID:
            self.stack.append(name)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        t = SVG_CASE.get(tag.lower(), tag.lower())
        if tag.lower() not in VOID and self.stack and self.stack[-1] == t and not self.skip:
            self.stack.pop()
            self.out.append("</%s>" % t)

    def handle_endtag(self, tag):
        t = tag.lower()
        if t in DROP_VOID:
            return
        if self.skip:
            if t in DROP_WITH_CONTENT:
                self.skip -= 1
            return
        name = SVG_CASE.get(t, t)
        if t not in TAGS or t in VOID or name not in self.stack:
            return
        while self.stack:
            top = self.stack.pop()
            self.out.append("</%s>" % top)
            if top == name:
                break

    def handle_data(self, data):
        if not self.skip:
            self.out.append(escape(data, quote=False))

    def handle_entityref(self, name):
        if not self.skip:
            self.out.append("&%s;" % name)

    def handle_charref(self, name):
        if not self.skip:
            self.out.append("&#%s;" % name)

    def handle_comment(self, data):
        pass

    def close(self):
        super().close()
        while self.stack:
            self.out.append("</%s>" % self.stack.pop())


@functools.lru_cache(maxsize=1024)  # a draft checks the whole course again after every edit
def clean(html):
    p = _S()
    p.feed(html or "")
    p.close()
    return "".join(p.out)


def text(html):
    """Plain text of an HTML fragment, for search."""
    s = re.sub(r"<[^>]+>", " ", html or "")
    s = re.sub(r"&nbsp;", " ", s)
    from html import unescape
    return re.sub(r"\s+", " ", unescape(s)).strip()

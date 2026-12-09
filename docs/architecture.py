# Generates docs/architecture.svg. Usage: python docs/architecture.py docs/architecture.svg
# Theme: the homelab "status board" (designs/F-Identity.dc.html): near-black, signal colours only for state and paths.
import json
import os
import sys

W, H = 1090, 1070
BG, ZONE, PANEL, LINE = "#0A0A0A", "#0F0F0F", "#141414", "#2A2A2A"
TEXT, MUTED, DIM = "#F2F2F2", "#A6A6A6", "#6B6B6B"
GREEN, YELLOW, RED = "#39E75F", "#C9A400", "#FF5A4F"
SANS = "Archivo, system-ui, -apple-system, 'Segoe UI', sans-serif"
MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, Consolas, Menlo, monospace"
out = []
add = out.append
TN = "&lt;tailnet&gt;"


def text(x, y, s, fill=TEXT, size=13, weight=400, mono=False, anchor="start"):
    fam = f' font-family="{MONO}"' if mono else ""
    add(f'<text x="{x}" y="{y}" fill="{fill}" font-size="{size}" font-weight="{weight}"{fam} text-anchor="{anchor}">{s}</text>')


def rect(x, y, w, h, fill, stroke=LINE, r=10, dash=None, sw=1):
    d = f' stroke-dasharray="{dash}"' if dash else ""
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{d}/>')


# Single-stroke marks from the design, on a 24 grid.
MARKS = {
    "hub": '<rect x="8" y="8" width="8" height="8" fill="{c}"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
    "compute": '<rect x="5" y="5" width="14" height="14"/><rect x="10" y="10" width="4" height="4" fill="{c}"/>'
               '<path d="M9 2v1M15 2v1M9 21v1M15 21v1M2 9h1M2 15h1M21 9h1M21 15h1"/>',
    "waker": '<path d="M2 20h20"/><path d="M6 20a6 6 0 0 1 12 0"/><path d="M12 3v7M9 6l3-3 3 3"/>',
    "agent": '<rect x="5" y="8" width="14" height="12"/><path d="M12 3v5M9.5 13v2M14.5 13v2M2 12v4M22 12v4"/>',
    "phone": '<rect x="7" y="2" width="10" height="20"/><path d="M11 18h2"/>',
}


def mark(kind, x, y, size=28, color=TEXT):
    body = MARKS[kind].replace("{c}", color)
    add(f'<g transform="translate({x} {y}) scale({size / 24:.3f})" fill="none" stroke="{color}" stroke-width="2" stroke-linecap="square">{body}</g>')


def square(x, y, kind, s=10):
    """Status squares from the design: filled green = awake, hollow yellow = asleep."""
    if kind == "awake":
        add(f'<rect x="{x}" y="{y}" width="{s}" height="{s}" fill="{GREEN}"/>')
    else:
        add(f'<rect x="{x + 1}" y="{y + 1}" width="{s - 2}" height="{s - 2}" fill="none" stroke="{YELLOW}" stroke-width="2"/>')


def status(xr, y, kind, label):
    text(xr, y, label, MUTED, 13, anchor="end")
    square(xr - len(label) * 6.3 - 18, y - 10, kind)


def cross(x, y, s=10):
    add(f'<path d="M{x} {y}l{s} {s}M{x + s} {y}l-{s} {s}" stroke="{RED}" stroke-width="2.4" fill="none"/>')


# Technology logos (Simple Icons, CC0), monochrome so signal colours stay for state.
LOGOS = json.load(open(os.path.join(os.path.dirname(__file__), "architecture-logos.json"), encoding="utf-8"))["icons"]


# Brand colours from Simple Icons; GitHub's near-black is swapped for white on this dark ground.
BRAND = {"cloudflare": "#F38020", "cloudflarepages": "#F38020", "cloudflareworkers": "#F38020", "go": "#00ADD8",
         "homeassistant": "#18BCF2", "claude": "#D97757", "ubuntu": "#E95420", "docker": "#2496ED",
         "grafana": "#F46800", "github": "#F2F2F2"}


def logos(x, y, slugs, size=20, dim=False, right=True):
    """Draws logos in a row; right=True ends the row at x, else starts it there."""
    if right:
        x -= len(slugs) * size + (len(slugs) - 1) * 8
    for i, s in enumerate(slugs):
        op = ' opacity=".45"' if dim else ""
        add(f'<g transform="translate({x + i * (size + 8)} {y}) scale({size / 24:.4f})"{op}><title>{s}</title><path d="{LOGOS[s]}" fill="{BRAND[s]}"/></g>')


def card(x, y, w, h, title, sub=None, mk=None, dash=None, lines=(), tech=()):
    rect(x, y, w, h, ZONE if dash else PANEL, DIM if dash else LINE, dash=dash)
    logos(x + w - 14, y + 14, tech, dim=bool(dash))
    tx = x + 16
    if mk:
        mark(mk, x + 14, y + 12, 26, DIM if dash else TEXT)
        tx = x + 50
    text(tx, y + 31, title, TEXT, 16, 600)
    ty = y + 56
    if sub:
        text(x + 16, ty, sub, MUTED, 13)
        ty += 24
    for s, mono in lines:
        text(x + 16, ty, s, TEXT if mono else MUTED, 12, mono=mono)
        ty += 20


def zone(x, y, w, h, title):
    rect(x, y, w, h, ZONE, LINE, r=14)
    text(x + 20, y + 28, title, TEXT, 15, 600)


def edge(d, color=MUTED, dashed=False, label=None, lx=0, ly=0, anchor="start"):
    m = {GREEN: "g", YELLOW: "y", MUTED: "m"}[color]
    da = ' stroke-dasharray="7 5"' if dashed else ""
    add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="2"{da} marker-end="url(#{m})"/>')
    if label:
        text(lx, ly, label, color, 12, anchor=anchor)


add(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="{SANS}">')
add('<title>homelab architecture</title>')
add('<defs>' + ''.join(
    f'<marker id="{i}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="{c}"/></marker>'
    for i, c in (("g", GREEN), ("y", YELLOW), ("m", MUTED))) + '</defs>')
rect(0.5, 0.5, W - 1, H - 1, BG, LINE, r=20)

# Title: house outline with a status light, then the name.
add(f'<g transform="translate(40 26) scale(1.5)"><path d="M16 5L27 13.5V27H5V13.5Z" fill="none" stroke="{TEXT}" stroke-width="3"/>'
    f'<rect x="17" y="15" width="7" height="7" fill="{GREEN}"/></g>')
text(100, 66, "homelab", TEXT, 30, 700)
text(244, 66, "architecture", MUTED, 17)

# Legend: every signal colour is paired with a line style and a label.
lx, ly = 560, 44
add(f'<path d="M{lx} {ly}h40" stroke="{GREEN}" stroke-width="2" marker-end="url(#g)"/>'); text(lx + 52, ly + 4, "request path", MUTED, 12)
add(f'<path d="M{lx + 175} {ly}h40" stroke="{YELLOW}" stroke-width="2" stroke-dasharray="7 5" marker-end="url(#y)"/>'); text(lx + 227, ly + 4, "waits for compute", MUTED, 12)
add(f'<path d="M{lx + 350} {ly}h40" stroke="{MUTED}" stroke-width="2" marker-end="url(#m)"/>'); text(lx + 402, ly + 4, "connection", MUTED, 12)
ly += 30
rect(lx, ly - 8, 40, 16, ZONE, DIM, r=3, dash="4 3"); text(lx + 52, ly + 4, "planned", MUTED, 12)
cross(lx + 190, ly - 6, 10); text(lx + 227, ly + 4, "blocked", MUTED, 12)
square(lx + 350, ly - 5, "awake"); square(lx + 366, ly - 5, "asleep"); text(lx + 402, ly + 4, "awake / asleep", MUTED, 12)


def group(x, y, w, h, title, tech=()):
    """A titled box of example cards inside a machine panel."""
    rect(x, y, w, h, ZONE)
    text(x + 16, y + 28, title, TEXT, 15, 600)
    logos(x + w - 14, y + 12, tech)


def mini(x, y, w, title, line, mono=True):
    rect(x, y, w, 56, PANEL)
    text(x + 14, y + 23, title, TEXT, 14, 600)
    text(x + 14, y + 43, line, TEXT if mono else MUTED, 12, mono=mono)


# The client.
card(30, 440, 200, 84, "phone / laptop", "on the tailnet", mk="phone")

# Cloudflare.
zone(290, 100, 720, 190, "Cloudflare")
logos(390, 112, ["cloudflare"], right=False)
text(990, 128, "every connection to it starts at home", MUTED, 12, anchor="end")
card(310, 140, 180, 130, "homelab UI", "control page", lines=[("app.js", True)], tech=["cloudflarepages"])
card(520, 140, 240, 130, "homelab-jobs", "Worker + Durable Object", lines=[("holds the Jobs", False), ("/pending  /claim  WebSocket", True)], tech=["cloudflareworkers"])
card(800, 140, 190, 130, "apps", "enqueue Jobs", lines=[("@homelab/jobs", True)], tech=["cloudflarepages"])

# Home LAN: hub above compute.
zone(290, 350, 720, 560, "Home LAN")
rect(310, 392, 680, 180, PANEL)
mark("hub", 326, 400, 28)
text(364, 421, "hub", TEXT, 16, 600)
status(970, 421, "awake", "always on")
card(330, 440, 230, 116, "gateway", mk="waker", lines=[(f"waker.{TN}.ts.net", True), ("/wake  /status  /settings", True), ("Wake-on-LAN, proxy", False)], tech=["go"])
card(580, 440, 200, 116, "Home Assistant", lines=[(f"hub.{TN}.ts.net", True), ("via tailscale serve", False)], tech=["homeassistant"])
card(800, 440, 170, 116, "agent", mk="agent", dash="5 4", lines=[("phase 3", False), ("sandboxed", False), ("Claude Code", False)], tech=["claude"])

rect(310, 620, 680, 270, PANEL)
mark("compute", 326, 628, 28)
text(364, 649, "compute", TEXT, 16, 600)
logos(444, 632, ["ubuntu", "docker"], right=False)
status(970, 649, "asleep", "sleeps when idle")
card(330, 676, 170, 194, "hostd", "outside Docker", lines=[("/suspend  /health", True), ("/routes", True), ("via tailscale serve", False)], tech=["go"])
group(520, 676, 240, 194, "app stacks", ["docker"])
mini(536, 716, 208, "immich", f"immich.{TN}.ts.net")
mini(536, 780, 208, "db", "Postgres, Valkey", mono=False)
square(536, 847, "awake")
text(554, 857, "firewall: only hub connects", MUTED, 12)
group(780, 676, 190, 194, "runner stacks", ["docker"])
mini(796, 716, 158, "unreel", "runner → worker.py")

# Outside, below.
card(330, 950, 230, 84, "GitHub", "deploys repo, releases", tech=["github"])
card(600, 950, 230, 84, "Grafana Cloud", "Loki: events", tech=["grafana"])

# Edges, all in the gutters between blocks.
edge("M130 440V205H308", MUTED, False, "loads the UI", 140, 320)
edge("M232 498H328", GREEN, False, "tailnet", 244, 490)
edge("M130 524V773H328", MUTED, False, "tailnet", 140, 765)
edge("M380 556V618", GREEN, False, "Wake-on-LAN", 390, 598)
edge("M540 556V674", GREEN, False, "proxy", 550, 598)
edge("M510 440V310H600V272", YELLOW, True, "WebSocket: pending Jobs", 520, 336)
edge("M954 744H1040V325H700V272", MUTED, False, "runner claims Jobs", 1030, 316, "end")
edge("M798 205H762", MUTED)
edge("M415 870V948", MUTED, False, "pulls deploys", 425, 930)
edge("M715 890V948", MUTED, False, "events", 725, 930)

add('</svg>')
open(sys.argv[1], "w", encoding="utf-8").write("".join(out) + "\n")

# Generates docs/architecture.svg. Usage: python docs/architecture.py docs/architecture-icons.json docs/architecture.svg
import json, sys

I = json.load(open(sys.argv[1]))
W, H = 1320, 850
BG, CARD, LINE, MUTED, TEXT, HONEY, FRAME = "#15120D", "#221C15", "#3E3527", "#A89B84", "#EFE7D8", "#EBA53A", "#6E6352"
CHIP, CHIPLINE, CHIPTEXT = "#2C251B", "#4A3E2C", "#CFC3AE"
MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
out = []
add = out.append


def icon(name, x, y, color, size=24):
    add(f'<g transform="translate({x} {y}) scale({size / 24})"><path fill="{color}" d="{I[name]}"/></g>')


def hive_icon(x, y, size=24):
    add(f'<g transform="translate({x} {y}) scale({size / 64})"><polygon points="32,9 51.9,20.5 51.9,43.5 32,55 12.1,43.5 12.1,20.5" fill="none" stroke="{TEXT}" stroke-width="5" stroke-linejoin="round"/>'
        f'<polygon points="32,19.5 42.8,25.75 42.8,38.25 32,44.5 21.2,38.25 21.2,25.75" fill="{HONEY}"/></g>')


def chip_w(t):
    return len(t) * 7.2 + 18


def chip(x, y, t, accent=None):
    w = chip_w(t)
    add(f'<rect x="{x}" y="{y}" width="{w:.0f}" height="24" rx="6" fill="{CHIP}" stroke="{accent or CHIPLINE}" stroke-width="1"/>')
    add(f'<text x="{x + 9}" y="{y + 16}" fill="{CHIPTEXT}" font-size="12" font-family="{MONO}">{t}</text>')
    return w


def chips(x, y, w, items, gap=8):
    cx, cy = x, y
    for t in items:
        cw = chip_w(t)
        if cx > x and cx + cw > x + w:
            cx, cy = x, cy + 32
        chip(cx, cy, t)
        cx += cw + gap


def card(x, y, w, h, title, sub=None, stroke=LINE, ic=None, mods=(), path=None):
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="{CARD}" stroke="{stroke}" stroke-width="1.5"/>')
    tx = x + 16
    if ic:
        ic(x + 16, y + 16)
        tx = x + 50
    add(f'<text x="{tx}" y="{y + 33}" fill="{TEXT}" font-size="16" font-weight="600">{title}</text>')
    if path:
        add(f'<text x="{x + w - 16}" y="{y + 33}" fill="{MUTED}" font-size="11" font-family="{MONO}" text-anchor="end">{path}</text>')
    cy = y + 50
    if sub:
        add(f'<text x="{x + 16}" y="{y + 60}" fill="{MUTED}" font-size="13">{sub}</text>')
        cy = y + 72
    if mods:
        chips(x + 16, cy, w - 32, mods)


def frame(x, y, w, h, title, sub, stroke=FRAME, dash=True, ic=None, icw=32):
    d = ' stroke-dasharray="8 6"' if dash else ""
    add(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="18" fill="none" stroke="{stroke}" stroke-width="1.5"{d}/>')
    tx = x + 18
    if ic:
        ic(x + 18, y + 14)
        tx = x + 18 + icw
    add(f'<text x="{tx}" y="{y + 31}" fill="{TEXT}" font-size="15" font-weight="600">{title}</text>')
    add(f'<text x="{tx + len(title) * 9 + 14}" y="{y + 31}" fill="{MUTED}" font-size="13">{sub}</text>')


def edge(d, label=None, lx=0, ly=0, color=MUTED, dashed=False, anchor="start"):
    m = "e" if color == HONEY else "a"
    da = ' stroke-dasharray="6 6"' if dashed else ""
    add(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="1.5"{da} marker-end="url(#{m})"/>')
    if label:
        add(f'<text x="{lx}" y="{ly}" fill="{color}" font-size="12" text-anchor="{anchor}">{label}</text>')


add(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="Inter, -apple-system, Segoe UI, Roboto, sans-serif">')
add('<defs>' + ''.join(
    f'<marker id="{i}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="{c}"/></marker>'
    for i, c in (("a", MUTED), ("e", HONEY))) + '</defs>')
add(f'<rect width="{W}" height="{H}" rx="24" fill="{BG}"/>')

phone = lambda x, y: add(f'<g transform="translate({x} {y})" fill="none" stroke="{HONEY}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10.5 18h3"/></g>')
go = lambda x, y: icon("go", x - 2, y - 6, "#00ADD8", 28)

# Left: you
card(30, 300, 210, 90, "Phone or laptop", "on the tailnet", ic=phone)

# Cloudflare
frame(280, 24, 720, 200, "Cloudflare", "every connection to it starts at home", stroke="#F3802066")
card(300, 64, 250, 140, "hive UI", "the control page, on Pages", stroke="#F3802088", ic=lambda x, y: icon("pages", x, y, "#F38020"),
     mods=["app.js", "status", "Wake", "Suspend"])
card(570, 64, 410, 140, "hive-jobs", "a Worker; holds the Jobs", stroke="#F3802088",
     ic=lambda x, y: icon("cfw", x, y, "#F38020"), path="deployments/hive-jobs",
     mods=["HiveJobs: HTTP + RPC", "Jobs DO: SQLite", "alarm: leases", "WebSocket push"])

# My apps, outside
card(1040, 64, 250, 140, "my apps", "e.g. unreel, on Cloudflare",
     mods=["@hive/jobs", "enqueue", "get", "wait"])

# Home LAN
frame(280, 264, 720, 560, "Home LAN", "one broadcast domain, for Wake-on-LAN")
frame(300, 304, 680, 172, "scout", "Pi Zero W · always on", stroke="#C51A4A", dash=False,
      ic=lambda x, y: icon("rpi", x, y, "#C51A4A", 20))
card(320, 340, 600, 120, "gateway", stroke="#00ADD899", ic=go, path="internal/gateway",
     mods=["router: wake + proxy", "jobs: hive-jobs watch", "status", "settings", "auto-suspend", "self-update", "tsnet nodes"])
frame(300, 526, 680, 274, "comb", "Ryzen, Ubuntu · sleeps until needed", stroke=HONEY, dash=False,
      ic=lambda x, y: icon("amd", x - 4, y - 6, "#ED1C24", 30), icw=48)
card(320, 568, 196, 212, "hostd", "outside Docker", stroke="#00ADD899", ic=go,
     mods=["suspend", "health", "stack sync", "routes", "firewall ports", "self-update"])
card(532, 568, 196, 212, "Stacks", "Docker Compose, sops", stroke="#2496ED99",
     ic=lambda x, y: icon("docker", x, y, "#2496ED"),
     mods=["immich", "db: Postgres", "db: Valkey"])
# bee workers: bee feeds the worker process
bx, by = 744, 568
add(f'<rect x="{bx}" y="{by}" width="216" height="212" rx="12" fill="{CARD}" stroke="{HONEY}99" stroke-width="1.5"/>')
go(bx + 16, by + 16)
add(f'<text x="{bx + 50}" y="{by + 33}" fill="{TEXT}" font-size="16" font-weight="600">bee workers</text>')
add(f'<text x="{bx + 16}" y="{by + 60}" fill="{MUTED}" font-size="13">Stacks that run Jobs</text>')
chip(bx + 16, by + 76, "bee", HONEY + "99")
add(f'<text x="{bx + 62}" y="{by + 92}" fill="{MUTED}" font-size="11" font-family="{MONO}">internal/worker</text>')
edge(f"M{bx + 30} {by + 102} V {by + 132}", "JSON lines", bx + 40, by + 122)
chip(bx + 16, by + 134, "worker process")
add(f'<text x="{bx + 16}" y="{by + 184}" fill="{MUTED}" font-size="12">any language, e.g. unreel</text>')

# Right: outside services
card(1040, 330, 250, 90, "GitHub", "deploys repo, releases", ic=lambda x, y: icon("github", x, y, TEXT))
card(1040, 636, 250, 90, "Grafana Cloud", "Loki: events", ic=lambda x, y: icon("grafana", x, y, "#F46800"))

# Edges
edge("M135 300 V 134 H 298", "loads", 143, 220)
edge("M240 345 H 318", "wake, status", 248, 337)
edge("M240 370 C 280 370, 290 676, 318 676", "suspend", 248, 470)
edge("M1040 134 H 982", None)
edge("M860 340 V 206", "WebSocket", 868, 246)
edge("M950 566 V 206", "claim, done", 942, 516, anchor="end")
edge("M354 460 V 566", "routes, suspend", 362, 502)
edge("M500 460 V 524", "Wake-on-LAN", 508, 502, color=HONEY, dashed=True)
edge("M690 460 V 566", "proxy", 698, 502)
edge("M1000 375 H 1038", "pull", 1006, 367)
edge("M1000 681 H 1038", "events", 1004, 673, dashed=True)
add('</svg>')
open(sys.argv[2], "w", encoding="utf-8").write("".join(out))

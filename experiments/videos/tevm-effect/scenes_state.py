"""Video 1: dated public state of the project. Every figure is read from data/."""
import datetime
import json
import math

from videolib import AMBER, INK, LINE, MUTED, PAPER, ROOT, TEAL, TINT, WARM, CARD, Scene, font

STATE = json.loads((ROOT / "data/state.json").read_text())
CHECKS = json.loads((ROOT / "data/upstream_checks.json").read_text())
DL = {d["name"]: d for d in STATE["downloads"]}
ME = DL["@tevm/effect"]
DAY = STATE["retrieved"][:10]


def intro(c):
    rows = [("Your Effect program", "TypeScript or VibeLang", 0.0),
            ("@tevm/effect", "Services and Layers: Evm, Transport, AbiCodec, StateStorage", 0.35),
            ("ZEVM   +   Voltaire", "Zig execution engine, ABI and crypto library", 0.7)]
    for i, (name, note, delay) in enumerate(rows):
        a = c.on(0, delay)
        y = 130 + i * 142
        c.node((48, y, 748, y + 100), name, note, i == 1, a, 28)
        if i:
            c.arrow((398, y - 42), (398, y - 3), INK, c.on(0, delay))
    a = c.on(1)
    for i, (k, v) in enumerate([("Version", ME["version"]), ("Published", ME["published"]), ("Commit", "9c1616e"),
                                ("License", "MIT"), ("Data read", DAY)]):
        y = 168 + i * 78
        c.text((820, y), k, 22, MUTED, a=a)
        c.text((820, y + 34), v, 32, INK, "bold", a)


def releases(c):
    x0, x1, y0, y1 = 130, 1200, 510, 150
    first, last = datetime.date(2023, 10, 1), datetime.date(2027, 1, 15)
    px = lambda d: x0 + (x1 - x0) * (d - first).days / (last - first).days
    py = lambda b: y0 - (y0 - y1) * b / 2_000_000
    for mb in (0, 1, 2):
        y = py(mb * 1e6)
        c.d.line((x0, y, x1, y), fill=LINE, width=2)
        c.text((x0 - 14, y), f"{mb} MB", 20, MUTED, anchor="rm")
    for year in (2024, 2025, 2026, 2027):
        c.text((px(datetime.date(year, 1, 1)), y0 + 34), str(year), 20, MUTED, anchor="mm")
    c.text((x0, 134), "Unpacked package size at each npm publish", 22, MUTED, a=c.on(0))
    old = [r for r in STATE["releases"] if r["version"] not in ("2.0.0", "2.0.1")]
    new = [r for r in STATE["releases"] if r["version"] in ("2.0.0", "2.0.1")]
    for i, r in enumerate(old):
        if c.on(0, i * 0.06, 0.3) > 0:
            x, y = px(datetime.date.fromisoformat(r["date"])), py(r["unpackedBytes"])
            c.d.ellipse((x - 7, y - 7, x + 7, y + 7), fill=MUTED, outline=PAPER, width=2)
    c.text((px(datetime.date(2024, 6, 15)), py(230_000)), "prereleases: 57 to 118 kB", 24, INK, "bold", c.on(0, 1.8), anchor="mm")
    for i, r in enumerate(new):
        a = c.on(1, i * 0.4)
        if a > 0:
            x, y = px(datetime.date.fromisoformat(r["date"])), py(r["unpackedBytes"] * a)
            c.d.ellipse((x - 9, y - 9, x + 9, y + 9), fill=TEAL, outline=PAPER, width=2)
    a = c.on(1, 0.6)
    c.text((1105, py(1_880_000)), "2.0.0   11 Dec 2026   1.88 MB", 24, TEAL, "bold", a, anchor="rm")
    c.text((1105, py(1_880_000) + 34), "2.0.1   18 Dec 2026   1.90 MB", 24, TEAL, "bold", a, anchor="rm")
    c.text((1105, py(1_880_000) + 80), "Size tracks scope, not users", 24, AMBER, "bold", c.on(2), anchor="rm")


def adoption(c):
    for i, (n, label) in enumerate([(ME["weekly"], "downloads, last week"), (ME["monthly"], "downloads, last month")]):
        a = c.on(0, i * 0.3)
        y = 186 + i * 130
        c.text((48, y), f"{n:,}", 72, INK, "bold", a)
        c.text((48, y + 36), label, 24, MUTED, a=a)
    c.text((48, 446), str(ME["dependents"]), 72, INK, "bold", c.on(3))
    c.text((48, 482), "dependent package on npm", 24, MUTED, a=c.on(3))
    a = c.on(1)
    c.box((560, 126, 1232, 236), WARM, AMBER, a)
    c.text((584, 170), "Index entry dated 18 December 2026", 27, INK, "bold", a, WARM)
    c.text((584, 208), "The day 2.0.1 shipped. It cannot show uptake of 2.0.1.", 24, INK, a=a, bg=WARM)
    a = c.on(2)
    share = ME["weekly"] / ME["monthly"]
    c.text((560, 300), "Last week's share of the month", 24, MUTED, a=a)
    for i, (label, v, color) in enumerate([("Observed", share, TEAL), ("Even pace (7 of 30 days)", 7 / 30, MUTED)]):
        y = 326 + i * 84
        c.text((560, y + 20), label, 23, INK, a=a)
        if a > 0:
            c.d.rectangle((560, y + 30, 560 + 2000 * v * a, y + 54), fill=color)
        c.text((572 + 2000 * v, y + 51), f"{v:.0%}", 25, INK, "bold", a)
    c.text((560, 530), "Includes CI runs and mirrors. Not a user count.", 25, AMBER, "bold", c.on(3))


def unavailable(c):
    rows = [("Number of users", "No public source found", 0),
            ("Stars, forks, open issues", "GitHub API not available to this session", 0),
            ("Daily download trend", "npm downloads host blocked in this session", 1),
            ("Downloads split by version", "Not in the registry data used here", 1),
            ("Stax and Tevm Games as users", "Named downstream in AGENTS.md; not verified", 1)]
    for i, (k, v, cue) in enumerate(rows):
        a = c.on(cue, (i % 2) * 0.25)
        y = 122 + i * 90
        c.box((48, y, 1232, y + 74), CARD, LINE, a)
        c.text((72, y + 46), k, 27, INK, "bold", a, CARD)
        c.text((560, y + 46), v, 25, AMBER if i < 4 else MUTED, a=a, bg=CARD)


def workflows(c):
    rows = [("Local development chain", "@tevm/effect/platform/node", "Native ZEVM, in process or over HTTP"),
            ("Tests that roll back", "withSnapshot", "State reverts on success, error or interruption"),
            ("Fork simulation and replay", "@tevm/effect/replay", "Runs where Node APIs do not exist"),
            ("Unit tests without an engine", "@tevm/effect/testing", "In-memory backend, no EVM execution")]
    for i, (name, api, note) in enumerate(rows):
        a = c.on(0 if i < 2 else 1, (i % 2) * 0.4)
        x, y = 48 + (i % 2) * 604, 124 + (i // 2) * 200
        c.box((x, y, x + 580, y + 176), CARD, LINE, a)
        c.text((x + 24, y + 48), name, 29, INK, "bold", a, CARD)
        c.text((x + 24, y + 92), api, 21, TEAL, "mono", a, CARD)
        c.text((x + 24, y + 138), note, 23, MUTED, a=a, bg=CARD)
    c.text((48, 562), "Documented by the project. Not evidence of who uses them.", 25, AMBER, "bold", c.on(1, 1.0))


def competition(c):
    peers = [("hardhat", 0), ("ganache", 0), ("@viem/anvil", 0), ("@ethereumjs/vm", 0), ("@foundry-rs/anvil", 0),
             ("@tevm/effect", 1), ("tevm", 1), ("@evm-effect/evm", 1)]
    x0, x1 = 330, 1100
    px = lambda v: x0 + (x1 - x0) * (math.log10(v) - 2) / 4
    for e in range(2, 7):
        x = px(10 ** e)
        c.d.line((x, 142, x, 530), fill=LINE, width=2)
        c.text((x, 552), f"{10 ** e:,}", 19, MUTED, anchor="mm")
    c.text((48, 126), "npm downloads, last indexed week. Log scale: each gridline is ten times the one before.", 22, MUTED)
    for i, (name, cue) in enumerate(peers):
        a = c.on(cue, (i % 5) * 0.12)
        y = 166 + i * 48
        mine = name == "@tevm/effect"
        c.text((x0 - 24, y), name, 25, TEAL if mine else INK, "bold" if mine else "sans", a, anchor="rm")
        if a > 0:
            v, r = DL[name]["weekly"], 11 if mine else 8
            x = px(v)
            c.d.ellipse((x - r, y - r, x + r, y + r), fill=TEAL if mine else MUTED, outline=PAPER, width=2)
            left = x + 20
            c.d.rectangle((left - 3, y - 13, left + 3 + font("bold", 24).getlength(f"{v:,}"), y + 13), fill=PAPER)
            c.text((left, y), f"{v:,}", 24, TEAL if mine else INK, "bold", a, anchor="lm")


def checks(c):
    for i, row in enumerate(CHECKS["rows"]):
        a = c.on(0 if i < 3 else 1, (i % 3) * 0.2)
        y = 118 + i * 74
        c.box((48, y, 1232, y + 62), CARD, LINE, a)
        c.text((72, y + 40), row["check"], 25, INK, "bold", a, CARD)
        c.text((1208, y + 40), row["result"], 24, TEAL if row["ok"] else AMBER, "sans", a, CARD, "rs")


def summary(c):
    rows = [("Shipping", "Two stable releases in December 2026, after three years of prereleases", 0),
            ("Usage", "Small and unproven for 2.x. Downloads are the main public signal", 1),
            ("Position", "An Effect-native niche beside much larger Ethereum development tools", 1),
            ("Next to watch", "Dependents, and weekly downloads once the index covers 2.0.1", 1)]
    for i, (k, v, cue) in enumerate(rows):
        a = c.on(cue, 0.3 * (i - 1) if i else 0)
        y = 158 + i * 104
        c.text((48, y), k, 30, TEAL, "bold", a)
        c.text((280, y), v, 27, INK, a=a)


NPM = f"Source: registry.npmjs.org, read {DAY}"
SCENES = [
    Scene("tevm-effect: where the project stands", [
        "tevm-effect is an Ethereum execution node built from Effect services.",
        "This is its public state on 25 December 2026.",
    ], intro, "Source: README.md and package.json at commit 9c1616e"),
    Scene("Three years of prereleases, then a rewrite", [
        "npm lists 29 versions since December 2023. Most were around 60 kilobytes.",
        "Version 2.0.0 arrived on 11 December 2026 at 1.9 megabytes.",
        "That jump shows a larger scope. It says nothing about users.",
    ], releases, NPM),
    Scene("Downloads are the main public usage signal", [
        "npm reports 1,644 downloads in a week and 18,435 in a month.",
        "Those counts date from the day 2.0.1 shipped, so they cannot show its uptake.",
        "The last week made up only 9 percent of that month.",
        "CI and mirrors are included. One npm package depends on this one.",
    ], adoption, NPM),
    Scene("Figures we could not obtain", [
        "User counts are not published. GitHub statistics were not available to us.",
        "Nor were download trends. We did not verify the two named downstream apps.",
    ], unavailable, "Source: AGENTS.md at 9c1616e. Unavailable values are not estimated."),
    Scene("What the project says it is for", [
        "The README covers local development chains and tests that roll back.",
        "It also covers fork replay and engine-free unit tests. Actual use is unknown.",
    ], workflows, "Source: README.md at 9c1616e"),
    Scene("The alternatives are far larger", [
        "Established local EVM tools see about 16,000 to 485,000 weekly downloads.",
        "tevm-effect sits near its sibling tevm, above another Effect-based EVM.",
        "Scopes differ, and Anvil also ships outside npm. Read this as rough scale.",
    ], competition, NPM + "; Foundry README for foundryup"),
    Scene("What we checked ourselves", CHECKS["cues"], checks, CHECKS["source"]),
    Scene("The state in four lines", [
        "The project is shipping again, with two stable releases this month.",
        "Adoption of version 2 is still unproven, in a field of much larger tools.",
    ], summary, "Full citations: data/sources.json"),
]

"""Video 3: one contract read traced through named components, with recorded data."""
import json

from videolib import AMBER, CARD, INK, LINE, MUTED, PAPER, ROOT, TEAL, TINT, Scene, ease

TRACE = json.loads((ROOT / "data/trace.json").read_text())
EX = json.loads((ROOT / "data/excerpts.json").read_text())["excerpts"]
WIRE = TRACE["read"]["wire"][0]
REQ, RES = json.loads(WIRE["request"]), json.loads(WIRE["response"])
ROUTE = ["readContract", "AbiCodec", "Transport", "Evm", "ZevmBackend", "ZEVM"]


def route(c, active, previous=None):
    """The persistent path strip. A dot travels from the previous stop to the active one."""
    w, gap = 172, 30
    x = lambda i: 48 + i * (w + gap + 0.4)
    for i, name in enumerate(ROUTE):
        c.node((x(i), 108, x(i) + w, 156), name, "", i == active, 1, 21)
        if i:
            c.line((x(i) - gap + 2, 132), (x(i) - 3, 132), MUTED, 3)
    if previous is not None:
        a = ease((c.t - 0.2) / 0.9)
        if a < 1:
            c.moving = True
        cx = x(previous) + w / 2 + (x(active) - x(previous)) * a
        c.d.ellipse((cx - 8, 164, cx + 8, 180), fill=AMBER)
    elif active is not None:
        cx = x(active) + w / 2
        c.d.ellipse((cx - 8, 164, cx + 8, 180), fill=AMBER)


def excerpt(c, key, y, size=18, hot=(), a=1.0, lo=0, hi=None, lead=None):
    e = EX[key]
    lines = e["lines"][lo:hi]
    c.text((48, y - 10), f"{e['path']}", 19, MUTED, "mono", a)
    return c.code((48, y), lines, size, 1184, hot, a, lead, e["start"] + lo)


def question(c):
    route(c, 0)
    a = c.on(0)
    c.text((48, 268), 'contract.read("answer")', 40, INK, "monob", a)
    a = c.on(0, 1.2)
    c.text((48, 350), "Six named stops down, the same stops back.", 30, INK, a=a)
    c.text((48, 398), "The first two stops know about contracts. The rest only see JSON-RPC.", 27, MUTED, a=a)
    c.text((48, 480), "Recorded, not simulated", 27, TEAL, "bold", c.on(1))
    c.text((48, 518), "We wrapped the injected ZevmBackend and logged each string that crossed it.", 27, INK, a=c.on(1))


def encode(c):
    route(c, 1, 0)
    excerpt(c, "read", 222, 18, [(0, 1), (2, 7, 11)][c.cue], c.on(0), lead=24)
    c.text((48, 560), "answer()", 24, INK, "mono", c.on(0, 0.4))
    c.arrow((180, 552), (240, 552), TEAL, c.on(0, 0.6))
    c.text((256, 560), REQ["params"][0]["data"], 24, TEAL, "monob", c.on(0, 0.9))
    c.text((430, 560), "4-byte selector", 22, MUTED, a=c.on(0, 0.9))


def wire(c):
    route(c, 4, 2)
    a = c.on(0)
    c.text((48, 226), "Request", 24, TEAL, "bold", a)
    p = REQ["params"][0]
    c.code((48, 238), ["{ \"jsonrpc\": \"2.0\", \"id\": %d, \"method\": \"%s\"," % (REQ["id"], REQ["method"]),
                       "  \"params\": [{ \"to\": \"%s\"," % p["to"],
                       "               \"data\": \"%s\" }, \"%s\"] }" % (p["data"], REQ["params"][1])], 20, 1184,
           (1, 2) if c.cue == 0 else (), a)
    a = c.on(1)
    c.text((48, 398), "Response", 24, TEAL, "bold", a)
    c.code((48, 410), ["{ \"jsonrpc\": \"2.0\", \"id\": %d," % RES["id"], "  \"result\": \"%s\" }" % RES["result"]], 20, 1184,
           (1,) if c.cue == 1 else (), a)
    a = c.on(1, 1.0)
    c.text((48, 536), "Why the id is 3:", 24, INK, "bold", a)
    c.text((230, 536), "1  zevm_setAutomine      2  zevm_setCode      3  eth_call", 24, INK, a=a)


def lock(c):
    route(c, 3, 2)
    excerpt(c, "lock", 222, 18, (1,) if c.cue == 0 else (3, 4, 5), c.on(0), lead=29)
    c.text((48, 546), "One permit", 25, TEAL, "bold", c.on(0))
    c.text((330, 546), "Closed check inside the lock", 25, TEAL, "bold", c.on(1))
    c.text((760, 546), "One engine call at a time", 25, TEAL, "bold", c.on(1, 0.6))


def lockchart(c):
    route(c, 3)
    m = TRACE["lock"]
    c.text((48, 222), "Most requests inside the engine at once, with 8 sent together", 25, MUTED, a=c.on(0))
    for i, (label, value, cue, color) in enumerate([("Sent straight to the backend", m["peakWithoutLock"], 0, MUTED), ("Sent through Evm", m["peakInFlight"], 1, TEAL)]):
        a = c.on(cue)
        y = 256 + i * 120
        c.text((48, y + 24), label, 27, INK, a=a)
        for k in range(8):
            on = c.on(cue, 0.1 * k, 0.3) if k < value else 0
            x = 420 + k * 86
            if a > 0:
                c.d.rounded_rectangle((x, y - 8, x + 70, y + 46), 8, outline=LINE, width=2, fill=color if on > 0 else CARD)
        c.text((1140, y + 32), str(value), 44, color, "bold", a)
    a = c.on(0, 1.0)
    c.text((48, 508), "A 5 ms delay was added to the test backend so calls could overlap.", 25, INK, a=a)
    c.text((48, 546), "The native call itself is synchronous.", 25, INK, a=a)


def native(c):
    route(c, 5, 4)
    if c.cue == 0:
        excerpt(c, "rpc", 222, 19, range(2, 8), c.on(0), lead=29)
        c.text((48, 566), "rawNode is the native addon handle", 25, TEAL, "bold", c.on(0, 0.3))
    else:
        a = c.on(1)
        steps = [("60 2a", "PUSH1 42"), ("60 00", "PUSH1 0"), ("52", "MSTORE"), ("60 20", "PUSH1 32"), ("60 00", "PUSH1 0"), ("f3", "RETURN")]
        c.text((48, 236), "The ten bytes the engine executes", 25, MUTED, a=a)
        for i, (code, op) in enumerate(steps):
            s = c.on(1, i * 0.25)
            x = 48 + i * 200
            c.box((x, 264, x + 180, 374), TINT if i in (0, 5) else CARD, TEAL if i in (0, 5) else LINE, s)
            bg = TINT if i in (0, 5) else CARD
            c.text((x + 90, 304), code, 28, INK, "monob", s, bg, "mm")
            c.text((x + 90, 344), op, 22, MUTED, "sans", s, bg, "mm")
        c.text((48, 450), "Memory now holds 42 in a 32-byte word, and RETURN hands those 32 bytes back.", 27, INK, a=c.on(1, 1.7))


def back(c):
    route(c, 3, 5)
    if c.cue == 0:
        excerpt(c, "response", 222, 18, range(1, 6), c.on(0), lead=28)
        c.text((48, 566), "Errors take a typed exit. Results are published as events and returned.", 25, TEAL, "bold", c.on(0, 0.5))
    else:
        for i, (k, v) in enumerate([("Evm returns", "0x0000...002a"), ("Transport returns", "0x0000...002a"), ("AbiCodec decodes uint256", "42n")]):
            s = c.on(1, i * 0.45)
            y = 226 + i * 112
            c.box((48, y, 1232, y + 84), TINT if i == 2 else CARD, TEAL if i == 2 else LINE, s)
            bg = TINT if i == 2 else CARD
            c.text((76, y + 53), k, 28, INK, "bold", s, bg)
            c.text((620, y + 53), v, 30, TEAL if i == 2 else INK, "monob", s, bg)


def cost(c):
    b = TRACE["timing"]["boundaries"]
    names = [("node.rpc", "Native call only"), ("Evm.request", "plus lock, JSON, events"), ("Transport.request", "plus error mapping"), ("contract.read", "plus ABI encode and decode")]
    x0, scale = 430, 700 / 60
    for v in range(0, 61, 20):
        x = x0 + v * scale
        c.d.line((x, 146, x, 490), fill=LINE, width=2)
        c.text((x, 512), f"{v} µs", 20, MUTED, anchor="mm")
    c.text((48, 128), "Median time to finish the same eth_call, entered at each boundary", 24, MUTED)
    for i, (n, note) in enumerate(names):
        cue = 0 if i == 0 else 1 if i < 3 else 2
        a = c.on(cue, 0.3 * (i == 2))
        y = 160 + i * 84
        c.text((48, y + 22), n, 24, INK, "mono", a)
        c.text((48, y + 50), note, 22, MUTED, a=a)
        if a > 0:
            q = b[n]
            c.d.rectangle((x0, y + 8, x0 + q["p50"] * scale * a, y + 46), fill=TEAL if i in (0, 3) else MUTED)
            if a >= 1:
                lo, hi = x0 + q["p25"] * scale, x0 + q["p75"] * scale
                c.d.line((lo, y + 54, hi, y + 54), fill=INK, width=3)
                c.text((max(hi, x0 + q["p50"] * scale) + 14, y + 36), f"{q['p50']:.1f}", 26, INK, "bold")
    c.text((48, 556), f"{TRACE['timing']['samples']:,} samples each. Thin line: middle half of samples. One shared machine, not a benchmark.", 22, INK, a=c.on(2, 0.5))


def cleanup(c):
    e = EX["finalizer"]
    c.text((48, 126), e["path"], 19, MUTED, "mono")
    c.code((48, 134), e["lines"], 17, 780, (2, 3) if c.cue == 0 else (6,), 1, 23, e["start"])
    a = c.on(1)
    f = EX["close"]
    c.text((48, 424), f["path"], 19, MUTED, "mono", a)
    c.code((48, 432), f["lines"], 17, 780, (1,) if c.cue == 1 else (), a, 23, f["start"])
    c.node((860, 150, 1232, 236), "Scope ends", "success, error or interrupt", c.cue == 0, 1, 25)
    c.arrow((1046, 236), (1046, 296), INK, c.on(0, 0.4))
    c.node((860, 300, 1232, 386), "Evm finalizer", "publishes Closed", c.cue == 0, c.on(0, 0.6), 25)
    c.arrow((1046, 386), (1046, 446), INK, c.on(1))
    c.node((860, 450, 1232, 536), "closeOnce", f"observed close calls: {TRACE['closeCallsAfterScope']}", c.cue >= 1, c.on(1, 0.3), 25)


def summary(c):
    rows = [("Swap", "Codec, Transport, Evm and backend are Layers a test can replace", 0),
            ("Serialise", "One permit protects the synchronous engine handle", 0),
            ("Type", "Engine and protocol failures become tagged errors", 0),
            ("Release", "The Scope closes the node, once", 0)]
    for i, (k, v, cue) in enumerate(rows):
        a = c.on(cue, 0.4 * i)
        y = 170 + i * 100
        c.text((48, y), k, 32, TEAL, "bold", a)
        c.text((260, y), v, 29, INK, a=a)


REC = f"Recorded {TRACE['recordedAt'][:10]}, @tevm/effect 2.0.1, Node {TRACE['node']}, {TRACE['platform']}"
SRC = "Source excerpt from commit 9c1616e, MIT license"
T50 = {name: round(q["p50"]) for name, q in TRACE["timing"]["boundaries"].items()}
SCENES = [
    Scene("What happens when you read a contract?", [
        "One line asks a contract for its answer. We follow that request through six stops.",
        "To see it, we wrapped the backend service and recorded the traffic.",
    ], question, REC),
    Scene("Encode: turn the call into bytes", [
        "readContract asks the injected codec to encode the function name.",
        "tevmCall wraps those bytes in an eth_call. The last line decodes the reply.",
    ], encode, SRC),
    Scene("Observe: what reaches the backend", [
        "This is the recorded request: a contract address and a four-byte selector.",
        "The reply is one 32-byte word. It ends in 2a, which is 42.",
    ], wire, REC),
    Scene("Serialise: Evm lets one request in at a time", [
        "Evm guards the engine handle with a one-permit semaphore.",
        "Inside the lock, a closed node is rejected. Otherwise the JSON goes on.",
    ], lock, SRC),
    Scene("Does the lock hold?", [
        "Sent straight to a slowed backend, eight requests overlapped.",
        "Sent through Evm, no more than one was ever inside.",
    ], lockchart, REC),
    Scene("Execute: cross into the native engine", [
        "The Node adapter calls the native addon, and wraps any exception in a typed error.",
        "ZEVM runs our ten bytes: store 42 in memory, then return it.",
    ], native, SRC),
    Scene("Return: errors and results part ways", [
        "Evm classifies an error reply, publishes it and throws.",
        "A result travels back up, and the codec turns the word into 42.",
    ], back, SRC),
    Scene("What each layer costs", [
        f"Here the native call took a median of {T50['node.rpc']} microseconds.",
        f"Through Evm it took {T50['Evm.request']}, and through Transport {T50['Transport.request']}.",
        f"The whole read, with ABI work, took {T50['contract.read']}. Expect other machines to differ.",
    ], cost, REC),
    Scene("Release: closing the node", [
        "When the Scope ends, a finalizer marks the engine closed, then releases it.",
        "closeOnce guards the native handle. Our wrapper saw exactly one close call.",
    ], cleanup, SRC),
    Scene("Four ideas to take away", [
        "Replaceable services, one lock, typed failures and scoped cleanup.",
    ], summary, "Full citations: data/sources.json"),
]

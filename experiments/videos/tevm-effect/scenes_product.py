"""Video 2: tutorial for example/answer.mjs. Output shown is the recorded run."""
import json

from videolib import AMBER, BAND, CARD, INK, LINE, MUTED, ROOT, TEAL, TINT, WARM, Scene, region

RUN = json.loads((ROOT / "data/example_run.json").read_text())


def goal(c):
    for i, (name, note) in enumerate([("Input", "10 bytes of EVM code"), ("Action", "call answer()"), ("Output", "42n")]):
        x = 48 + i * 414
        c.node((x, 150, x + 356, 270), name, note, i == 1, c.on(0, i * 0.4), 32)
        if i:
            c.arrow((x - 54, 210), (x - 4, 210), INK, c.on(0, i * 0.4))
    a = c.on(1)
    for i, s in enumerate(["Runs inside your Node.js process", "No RPC endpoint, account or key", "Real bytecode execution by the native ZEVM engine"]):
        y = 352 + i * 62
        if a > 0:
            c.d.ellipse((56, y - 16, 70, y - 2), fill=TEAL)
        c.text((90, y), s, 29, INK, a=a)


def install(c):
    c.code((48, 122), ["npm install @tevm/effect@2.0.1 effect@4.2.1", "npm install @evmts/zevm@0.2.0 @tevm/voltaire@0.7.0"], 23, 1184, a=c.on(0),
           hot=(0,) if c.cue == 0 else (1,) if c.cue == 1 else ())
    rows = [("@tevm/effect", "Services, actions and Layers", 0), ("effect", "Runtime. Match the version the package pins", 0),
            ("@evmts/zevm", "Native engine, optional peer", 1), ("@tevm/voltaire", "ABI codec, optional peer", 1),
            ("Node.js", "22.22.3 or later in 22.x, or 24.11.1 and up", 1)]
    for i, (k, v, cue) in enumerate(rows):
        a = c.on(cue, (i % 2) * 0.2 + 0.4 * (i == 4))
        y = 276 + i * 64
        c.text((72, y), k, 25, TEAL, "mono", a)
        c.text((400, y), v, 27, INK, a=a)


def stack(c):
    hot = [range(5, 7), range(8, 12), range(12, 15), range(15, 19)][c.cue]
    c.code((48, 104), region("stack"), 17, 846, hot, c.on(0), lead=24)
    notes = [("Contract", "Address and runtime code"), ("Engine", "Chain settings plus ZEVM"),
             ("Predeploy", "Installs code at startup"), ("Stack", "Transport plus ABI codec")]
    for i, (k, v) in enumerate(notes):
        y = 112 + i * 122
        c.node((914, y, 1232, y + 88), k, v, i == c.cue, c.on(i), 25)


def program(c):
    hot = [range(1, 3), range(4, 8), (8,), range(10, 12)][c.cue]
    c.code((48, 112), region("program"), 20, 800, hot, c.on(0), lead=31)
    notes = [("Read", "Encode, call, decode"), ("Change", "Set a balance to 5 wei"),
             ("Roll back", "Snapshot reverts itself"), ("Mine", "Add two blocks")]
    for i, (k, v) in enumerate(notes):
        y = 120 + i * 116
        c.node((884, y, 1232, y + 88), k, v, i == c.cue, c.on(i), 25)


def terminal(c):
    c.box((48, 116, 1232, 560), BAND, BAND)
    c.text((80, 172), "$ node answer.mjs", 28, (255, 255, 255), "mono", bg=BAND)
    cues = [0, 1, 1, 1, 1]
    for i, line in enumerate(RUN["stdout"]):
        a = c.on(cues[i], 0.5 if i == 0 else 0.3 * i)
        color = (245, 190, 98) if i == 4 else (140, 220, 212)
        c.text((80, 236 + i * 58), line, 28, color, "mono", a, BAND)
    c.text((80, 530), f"exit code {RUN['exitCode']}", 24, (190, 196, 204), "mono", c.on(1, 1.6), BAND)


def verify(c):
    c.text((72, 136), "Line", 22, MUTED)
    c.text((270, 136), "Expect", 22, MUTED)
    c.text((640, 136), "What it proves", 22, MUTED)
    rows = [("answer", "42n", "The engine executed the bytecode", 0), ("inside", "5n", "The write reached the node", 1),
            ("after", "0n", "The snapshot restored the old balance", 1), ("block", "2n", "Both blocks were mined", 2),
            ("bad id", "SnapshotNotFoundError", "tevmRevert(\"0xdead\") failed as it should", 2)]
    for i, (k, v, why, cue) in enumerate(rows):
        a = c.on(cue, (i % 2) * 0.25)
        y = 152 + i * 82
        lit = cue == c.cue
        fill = TINT if lit else CARD
        c.box((48, y, 1232, y + 68), fill, TEAL if lit else LINE, a)
        c.text((72, y + 43), k, 24, INK, "mono", a, fill)
        c.text((270, y + 43), v, 24, TEAL, "monob", a, fill)
        c.text((640, y + 43), why, 26, INK, a=a, bg=fill)


def backends(c):
    a = c.on(0)
    c.node((48, 130, 616, 240), "ZevmBackendNode", "runs the bytecode", c.cue == 0, a, 28)
    c.text((72, 292), "eth_call returns", 23, MUTED, a=a)
    c.text((72, 332), "0x0000...002a", 28, TEAL, "monob", a)
    c.text((72, 372), "42 in hexadecimal", 24, INK, a=a)
    a = c.on(1)
    c.node((664, 130, 1232, 240), "ZevmBackendMemory", "a JavaScript test double", c.cue == 1, a, 28)
    c.text((688, 292), "eth_call returns", 23, MUTED, a=a)
    c.text((688, 332), RUN["memoryBackend"].split()[1], 28, AMBER, "monob", a)
    c.text((688, 372), "the stored code, not executed", 24, INK, a=a)
    a = c.on(1, 1.2)
    c.box((48, 430, 1232, 540), WARM, AMBER, a)
    c.text((72, 476), "Use the memory backend for state, snapshots and error handling.", 27, INK, "bold", a, WARM)
    c.text((72, 516), "Use the native backend whenever a contract's result matters.", 27, INK, "bold", a, WARM)


def recap(c):
    for i, (k, v) in enumerate([("1  Install", "four pinned packages"), ("2  Compose", "engine, contract and codec as Layers"),
                                ("3  Run", "node answer.mjs"), ("4  Check", "five output lines and exit code 0")]):
        a = c.on(0, i * 0.3)
        y = 164 + i * 74
        c.text((48, y), k, 31, TEAL, "bold", a)
        c.text((280, y), v, 29, INK, a=a)
    a = c.on(0, 1.4)
    c.box((48, 462, 1232, 550), CARD, LINE, a)
    c.text((72, 516), "experiments/videos/tevm-effect/example/answer.mjs", 26, INK, "mono", a, CARD)


SCENES = [
    Scene("Call a contract without leaving Node.js", [
        "We will run a tiny contract on an Ethereum node inside one Node.js process.",
        "There is no network and no key. The contract only returns 42.",
    ], goal, "Example recorded with @tevm/effect 2.0.1"),
    Scene("Install four pinned packages", [
        "Install tevm-effect and the exact Effect version it depends on.",
        "Add the native engine and the ABI codec, and check your Node.js version.",
    ], install, "Source: package.json at 9c1616e"),
    Scene("Compose the node from Layers", [
        "The input is an address and ten bytes of code that return 42.",
        "The engine Layer joins local chain settings to the native ZEVM backend.",
        "A predeploy Layer puts our contract on the chain first.",
        "The full stack gives the program a transport and a codec.",
    ], stack),
    Scene("Write the program", [
        "First, bind the contract to its ABI and read the answer.",
        "Next, set a balance to 5 wei inside withSnapshot.",
        "When that block ends, the balance should be zero again.",
        "Finally, mine two blocks and read the block number.",
    ], program),
    Scene("Run it", [
        "Run the file with Node. The contract answers 42.",
        "Four more lines follow, and the process exits with code 0.",
    ], terminal, f"Recorded output, {RUN['recorded']}, Node {RUN['node']}, linux-x64"),
    Scene("How to tell it worked", [
        "42 means the engine really executed the bytecode.",
        "5 then 0 means the write landed and was rolled back.",
        "Reverting to a made-up snapshot ID must fail, and it fails with a typed error.",
    ], verify),
    Scene("Choose the right backend", [
        "Keep the native backend when a contract's result matters.",
        "The in-memory one does not run bytecode. It hands back the stored code.",
    ], backends, "Recorded with example/memory.mjs; behaviour in src/testing/memory-backend.vibe"),
    Scene("Recap", [
        "Install, compose, run, then compare all five lines with the table.",
    ], recap),
]

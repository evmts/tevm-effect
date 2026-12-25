#!/usr/bin/env python3
"""Rerun the bundled example and refresh data/example_run.json and data/trace.json.

Run `npm install --ignore-scripts` in example/ first.
"""
import datetime
import json
import pathlib
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent
EXAMPLE = ROOT / "example"
EXPECTED = ["answer   42n", "inside   5n", "after    0n", "block    2n", "bad id   SnapshotNotFoundError"]


def node(*args):
    return subprocess.run(["node", *args], cwd=EXAMPLE, capture_output=True, text=True)


def main():
    run = node("answer.mjs")
    lines = run.stdout.splitlines()
    assert run.returncode == 0 and lines == EXPECTED, (run.returncode, lines, run.stderr)
    memory = node("memory.mjs").stdout.strip()
    assert memory == "eth_call 0x602a60005260206000f3", memory
    versions = {
        name: json.loads((EXAMPLE / "node_modules" / name / "package.json").read_text())["version"]
        for name in ["@tevm/effect", "effect", "@evmts/zevm", "@tevm/voltaire"]
    }
    data = {
        "recorded": datetime.date.today().isoformat(),
        "node": node("--version").stdout.strip(),
        "versions": versions,
        "command": "node answer.mjs",
        "exitCode": run.returncode,
        "stdout": lines,
        "memoryBackend": memory,
    }
    (ROOT / "data/example_run.json").write_text(json.dumps(data, indent=2) + "\n")
    trace = node("trace.mjs", str(ROOT / "data/trace.json"))
    assert trace.returncode == 0, trace.stderr
    print("recorded", versions)


if __name__ == "__main__":
    main()

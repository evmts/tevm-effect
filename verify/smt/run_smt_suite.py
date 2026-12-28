"""Run from repository root. Both default and --check enforce reviewed hashes."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--check", action="store_true")
parser.parse_args()
root = Path(__file__).resolve().parent
models = {
    "close": ["src/platform/close.ts", "src/platform/wasm.vibe", "src/platform/node.vibe"],
    "fee": ["src/replay/op-stack.vibe"],
    "frame": ["src/replay/call-frames.vibe"],
    "revert": ["src/testing/memory-backend.vibe"],
    "settlement": ["src/testing/transaction-pool.vibe", "src/testing/memory-backend.vibe"],
}
proofs = {p.stem: p for p in (root / "proofs").glob("*.smt2")}
if proofs.keys() != models.keys():
    raise SystemExit("unexpected or missing proof")
expected = json.loads((root / "model_pins.json").read_text())
actual = {}
for name, sources in models.items():
    for path in [*map(Path, sources), proofs[name].relative_to(Path.cwd())]:
        actual[str(path)] = hashlib.sha256(path.read_bytes()).hexdigest()
if expected != actual:
    raise SystemExit("source/model drift: review before updating SHA-256 pins")
for name, proof in sorted(proofs.items()):
    result = subprocess.run(["z3", str(proof)], capture_output=True, text=True, timeout=15)
    if result.returncode or result.stderr or result.stdout.split() != ["sat", "unsat"]:
        raise SystemExit(f"{name}: {result}")
    print(name, "sat witness domain, unsat counterexample")

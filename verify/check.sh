#!/usr/bin/env bash
set -euo pipefail
python3 scripts/check-safety-audit.py
python3 verify/smt/run_smt_suite.py --check
(
  pins=verify/smt/model_pins.json
  backup=$(mktemp)
  cp "$pins" "$backup"
  trap 'cp "$backup" "$pins"; rm "$backup"' EXIT
  echo '{}' > "$pins"
  if python3 verify/smt/run_smt_suite.py --check; then exit 1; fi
)
cd verify/lean
lake build
python3 - <<'PY'
import re, subprocess
from pathlib import Path
sources = [Path("TevmEffectFormal.lean"), *Path("TevmEffectFormal").glob("*.lean")]
queries = ["import TevmEffectFormal"]
for path in sources:
    src = path.read_text()
    if re.search(r"^\s*(?:axiom|sorry|admit)\b", src, re.M):
        raise SystemExit(path)
    queries.extend("#print axioms TevmEffectFormal." + name
                   for name in re.findall(r"^theorem (\w+)", src, re.M))
out = subprocess.check_output(["lake", "env", "lean", "--stdin"],
                              input="\n".join(queries)+"\n", text=True)
for group in re.findall(r"\[([^\]]*)\]", out):
    if set(group.split(", ")) - {"propext", "Classical.choice", "Quot.sound"}:
        raise SystemExit(out)
print(len(sources), "modules,", len(queries)-1, "theorems")
PY

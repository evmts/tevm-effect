"""Check the entire production inventory, including newly added modules."""
from pathlib import Path
import hashlib
import re

files = {str(p): hashlib.sha256(p.read_bytes()).hexdigest()
         for p in Path("src").rglob("*") if p.is_file() and ".test." not in p.name}
seen = {}
for line in Path("SAFETY.md").read_text().splitlines():
    if not line.startswith("| src/"):
        continue
    match = re.fullmatch(r"\| (src/[^ ]+) \| \[(FV|FUZZ|TEST|ARG)\] \| ([^|]+) \| ([a-f0-9]{64}) \|", line)
    if not match or match[1] in seen or len(match[3].strip()) < 20:
        raise SystemExit("invalid or duplicate audit entry: " + line)
    seen[match[1]] = match[4]
if not files or files != seen:
    raise SystemExit("review required: " + str(sorted(k for k in files.keys() | seen.keys()
                                                      if files.get(k) != seen.get(k))))
print(len(files), "audit entries, zero source drift")

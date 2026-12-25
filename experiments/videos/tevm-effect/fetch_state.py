#!/usr/bin/env python3
"""Refresh data/state.json from the public npm registry (anonymous, read only).

Only package facts are kept: names, versions, dates, sizes and download counts.
The committed snapshot is what the videos show; rerunning gives newer numbers.
"""
import datetime
import json
import pathlib
import urllib.parse
import urllib.request

REGISTRY = "https://registry.npmjs.org"
SUBJECT = "@tevm/effect"
PEERS = ["tevm", "@evm-effect/evm", "@ethereumjs/vm", "ganache", "hardhat", "@foundry-rs/anvil", "@viem/anvil", "@evmts/zevm"]


def get(path):
    with urllib.request.urlopen(REGISTRY + path, timeout=60) as response:
        return json.load(response)


def downloads(name):
    query = urllib.parse.urlencode({"text": name, "size": 20})
    for item in get("/-/v1/search?" + query)["objects"]:
        if item["package"]["name"] == name:
            return {
                "name": name,
                "version": item["package"]["version"],
                "published": item["package"]["date"][:10],
                "weekly": item["downloads"]["weekly"],
                "monthly": item["downloads"]["monthly"],
                "dependents": int(item["dependents"]),
                "indexed": item["updated"],
            }
    return {"name": name, "unavailable": "not returned by npm search"}


def main():
    doc = get("/" + urllib.parse.quote(SUBJECT, safe="@"))
    releases = [
        {"version": v, "date": doc["time"][v][:10], "unpackedBytes": doc["versions"][v]["dist"].get("unpackedSize")}
        for v in doc["versions"]
    ]
    state = {
        "retrieved": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
        "source": REGISTRY,
        "distTags": doc["dist-tags"],
        "releases": sorted(releases, key=lambda r: r["date"]),
        "downloads": [downloads(name) for name in [SUBJECT, *PEERS]],
    }
    out = pathlib.Path(__file__).parent / "data" / "state.json"
    out.write_text(json.dumps(state, indent=2) + "\n")
    print("wrote", out)


if __name__ == "__main__":
    main()

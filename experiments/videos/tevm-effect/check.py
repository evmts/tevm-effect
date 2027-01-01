#!/usr/bin/env python3
"""Check the bundle: python3 check.py [--source TEVM_EFFECT_CHECKOUT] [--videos DIR]

Always: layout, captions, figures quoted in captions. With --source: code excerpts
match the repository. With --videos: the rendered MP4s match these sources.
"""
import argparse
import json
import pathlib
import re
import subprocess

from PIL import Image, ImageChops, ImageStat

import scenes_engineering
import scenes_state
from render import NAMES, scenes
from videolib import FPS, H, ROOT, STAGE, W, caption_lines, cue_seconds, font, frame, timeline, vtt

FAILURES = []


def expect(ok, message):
    if not ok:
        FAILURES.append(message)


def overlap(a, b):
    return min(a[2], b[2]) - max(a[0], b[0]) > 1 and min(a[3], b[3]) - max(a[1], b[1]) > 1


def check_layout(name):
    items = scenes(name)
    for i, scene in enumerate(items):
        for k, start in enumerate(scene.starts):
            end = start + cue_seconds(scene.cues[k]) - 1 / FPS
            image, stage = frame(name, i, len(items), scene, end)
            where = f"{name} scene {i + 1} cue {k + 1}"
            expect(not stage.moving, f"{where}: animation unfinished when the cue ends")
            for text, box in stage.boxes:
                inside = box[0] >= STAGE[0] - 2 and box[1] >= STAGE[1] and box[2] <= STAGE[2] + 2 and box[3] <= STAGE[3] + 2
                expect(inside, f"{where}: {text!r} leaves the stage {box}")
            for n, (text, box) in enumerate(stage.boxes):
                for other, second in stage.boxes[n + 1:]:
                    expect(not overlap(box, second), f"{where}: {text!r} overlaps {other!r}")


def check_captions(name):
    items = scenes(name)
    cues = timeline(items)
    total = cues[-1][1]
    expect(45 <= total <= 90, f"{name}: {total:.1f}s is outside 45 to 90 s")
    expect(cues[0][0] == 0, f"{name}: captions start late")
    for (a, b, text), after in zip(cues, cues[1:] + [None]):
        expect(after is None or abs(after[0] - b) < 1e-6, f"{name}: caption gap after {text!r}")
        lines = caption_lines(text)
        expect(len(lines) <= 2 and max(font("sans", 30).getlength(s) for s in lines) <= 1100, f"{name}: caption too long {text!r}")
        expect(len(text) / (b - a) <= 17.01, f"{name}: caption too fast {text!r}")
    expect((ROOT / f"captions/{name}.vtt").read_text() == vtt(items), f"{name}: captions/{name}.vtt is stale")
    return total


def spoken(name):
    return " ".join(cue for scene in scenes(name) for cue in scene.cues)


def check_figures():
    state, me = scenes_state.STATE, scenes_state.ME
    text = spoken("state")
    share = me["weekly"] / me["monthly"]
    for value in (f"{len(state['releases'])} versions", f"{me['weekly']:,} downloads", f"{me['monthly']:,} in a month", f"{share * 100:.0f} percent"):
        expect(value in text, f"state captions do not contain {value!r}")
    local = [scenes_state.DL[n]["weekly"] for n in ("hardhat", "ganache", "@viem/anvil", "@ethereumjs/vm", "@foundry-rs/anvil")]
    expect(f"about {round(min(local), -3):,} to {round(max(local), -3):,}" in text, "state captions: competitor range")
    expect(scenes_state.DL["@evm-effect/evm"]["weekly"] < me["weekly"], "state captions: ordering")
    trace = scenes_engineering.TRACE
    expect(int(scenes_engineering.RES["result"], 16) == 42, "trace result is not 42")
    expect(trace["lock"]["peakInFlight"] == 1 and trace["lock"]["peakWithoutLock"] == 8, "lock measurement")
    expect(trace["closeCallsAfterScope"] == 1, "close count")
    order = [q["p50"] for q in trace["timing"]["boundaries"].values()]
    expect(order == sorted(order) and order[-1] < 58, "timing chart order or range")


def check_excerpts(source):
    doc = json.loads((ROOT / "data/excerpts.json").read_text())
    for key, e in doc["excerpts"].items():
        lines = (source / e["path"]).read_text().split("\n")[e["start"] - 1:][:len(e["lines"])]
        margin = min(len(s) - len(s.lstrip()) for s in lines if s.strip())
        expect([s[margin:] for s in lines] == e["lines"], f"excerpt {key} differs from {e['path']}")


def probe(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-count_frames", "-of", "json", str(path)], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


def grab(path, t):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-threads", "1", "-ss", f"{t:.4f}", "-i", str(path), "-frames:v", "1", "-f", "rawvideo", "-vf", "scale=in_color_matrix=bt709:flags=accurate_rnd+full_chroma_int", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    return Image.frombytes("RGB", (W, H), raw)


def check_video(name, folder):
    path = folder / f"tevm-effect-{name}.mp4"
    items = scenes(name)
    total = timeline(items)[-1][1]
    info = probe(path)
    kinds = [s["codec_type"] for s in info["streams"]]
    expect(kinds == ["video", "subtitle"], f"{name}: streams are {kinds}")
    video = info["streams"][0]
    expect((video["width"], video["height"], video["r_frame_rate"]) == (W, H, f"{FPS}/1"), f"{name}: wrong size or rate")
    expect(video.get("color_space") == "bt709", f"{name}: colour matrix is {video.get('color_space')}")
    expect(int(video["nb_read_frames"]) == round(total * FPS), f"{name}: {video['nb_read_frames']} frames, expected {round(total * FPS)}")
    embedded = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:s:0", "-f", "webvtt", "-"], capture_output=True, text=True, check=True).stdout
    flat = lambda s: re.findall(r"\S+", re.sub(r"(?m)^(WEBVTT|\d+|.*-->.*)$", "", s))
    expect(flat(embedded) == flat(vtt(items)), f"{name}: embedded captions differ from the sidecar")
    expect(embedded.count("-->") == len(timeline(items)), f"{name}: embedded cue count")
    worst, offset = 0.0, 0.0
    for i, scene in enumerate(items):
        for k, start in enumerate(scene.starts):
            t = start + cue_seconds(scene.cues[k]) - 3 / FPS
            image, _ = frame(name, i, len(items), scene, t)
            shot = grab(path, offset + t + 0.25 / FPS)
            worst = max(worst, max(ImageStat.Stat(ImageChops.difference(image, shot)).mean))
        offset += scene.seconds
    expect(worst < 2, f"{name}: decoded frames differ from the source (mean {worst:.2f})")
    print(f"{path.name}: {float(info['format']['duration']):.2f}s, {video['codec_name']} {W}x{H} {FPS}fps, streams {kinds}, "
          f"{len(timeline(items))} cues compared, worst mean difference {worst:.2f}/255")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=pathlib.Path)
    parser.add_argument("--videos", type=pathlib.Path)
    args = parser.parse_args()
    for name in NAMES:
        check_layout(name)
        print(f"{name}: {check_captions(name):.2f}s, {sum(len(s.cues) for s in scenes(name))} caption cues, {len(scenes(name))} scenes")
    check_figures()
    print("source excerpts:", "compared" if args.source else "NOT compared (no --source)")
    if args.source:
        check_excerpts(args.source)
    print("videos:", "checked below" if args.videos else "NOT checked (no --videos)")
    if args.videos:
        for name in NAMES:
            check_video(name, args.videos)
    for failure in FAILURES:
        print("FAIL", failure)
    raise SystemExit(f"{len(FAILURES)} failures" if FAILURES else print("all checks passed"))


if __name__ == "__main__":
    main()

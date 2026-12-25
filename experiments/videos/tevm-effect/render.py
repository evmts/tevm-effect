#!/usr/bin/env python3
"""Render the videos: python3 render.py [state|product|engineering|all] --out DIR

--captions writes captions/*.vtt only. --stills DIR writes one PNG per cue.
"""
import argparse
import importlib
import pathlib
import subprocess

from videolib import FPS, H, ROOT, W, frame, timeline, vtt

NAMES = ["state", "product", "engineering"]


def scenes(name):
    return importlib.import_module(f"scenes_{name}").SCENES


def write_captions(name):
    path = ROOT / "captions" / f"{name}.vtt"
    path.parent.mkdir(exist_ok=True)
    path.write_text(vtt(scenes(name)))
    return path


def stills(name, out):
    out.mkdir(parents=True, exist_ok=True)
    items = scenes(name)
    for i, scene in enumerate(items):
        ends = scene.starts[1:] + [scene.seconds]
        for k, end in enumerate(ends):
            image, _ = frame(name, i, len(items), scene, end - 1 / FPS)
            image.save(out / f"{name}-{i + 1:02}-{k + 1}.png")


def render(name, out):
    out.mkdir(parents=True, exist_ok=True)
    captions = write_captions(name)
    target = out / f"tevm-effect-{name}.mp4"
    command = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-i", str(captions), "-map", "0:v", "-map", "1:s", "-an",
        "-vf", "scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-threads", "1",
        "-c:s", "mov_text", "-metadata:s:s:0", "language=eng", "-disposition:s:0", "0",
        "-movflags", "+faststart", str(target),
    ]
    process = subprocess.Popen(command, stdin=subprocess.PIPE)
    items = scenes(name)
    for i, scene in enumerate(items):
        held = None  # (cue, bytes) once every animation of the cue has settled
        for n in range(round(scene.seconds * FPS)):
            t = n / FPS
            cue = max(k for k, s in enumerate(scene.starts) if t >= s - 1e-6)
            if held is None or held[0] != cue or t - scene.starts[cue] < 3.0:
                image, stage = frame(name, i, len(items), scene, t)
                data = image.tobytes()
                held = None if stage.moving else (cue, data)
            else:
                data = held[1]
            process.stdin.write(data)
    process.stdin.close()
    if process.wait():
        raise SystemExit("ffmpeg failed")
    print(target, f"{timeline(items)[-1][1]:.2f}s")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", nargs="?", default="all", choices=[*NAMES, "all"])
    parser.add_argument("--out", type=pathlib.Path, default=ROOT / "out")
    parser.add_argument("--stills", type=pathlib.Path)
    parser.add_argument("--captions", action="store_true")
    args = parser.parse_args()
    for name in NAMES if args.video == "all" else [args.video]:
        if args.stills:
            stills(name, args.stills)
        elif args.captions:
            print(write_captions(name))
        else:
            render(name, args.out)


if __name__ == "__main__":
    main()

# tevm-effect videos

Sources for three silent, captioned videos about `@tevm/effect` 2.0.1 (commit `9c1616e`):

| Video | Content |
| --- | --- |
| `state` | Releases, downloads, alternatives and what is not known, as of 25 December 2026 |
| `product` | A tutorial that runs `example/answer.mjs` from install to verified output |
| `engineering` | One contract read traced through the source, with recorded traffic and timings |

Each is 1280x720 at 24 fps, H.264, with no audio. Captions are drawn in the picture, included as an optional
`mov_text` track, and written to `captions/*.vtt` for voiceover timing.

## Render

You need Python 3.10 or later, ffmpeg with libx264, and the Carlito and JetBrains Mono fonts. On Debian or Ubuntu the
fonts are `fonts-crosextra-carlito` and `fonts-jetbrains-mono`. Set `VIDEO_FONT_DIR` if they are not under
`/usr/share/fonts/truetype`.

```bash
python3 -m pip install -r requirements.txt
python3 render.py all --out out          # or: state, product, engineering
python3 render.py --stills stills        # one PNG per caption, for review
```

Rendering uses the committed files in `data/` and needs no network.

## Check

```bash
python3 check.py --source ../../.. --videos out
```

This checks text bounds and overlaps, caption timing and reading speed, and the main quoted figures. It compares code
excerpts with the repository, and checks each MP4's streams, frame count, captions and one decoded frame per caption.

## Refresh the evidence

```bash
(cd example && npm install --ignore-scripts)
python3 record.py        # reruns the example and the trace
python3 fetch_state.py   # reads current npm figures
```

Download figures and timings will change. Update the captions in `scenes_*.py` to match, then run
`python3 render.py --captions` and `python3 check.py`. `data/upstream_checks.json` is written by hand from a run of the
repository's own checks.

## Sources and limits

Citations, unavailable figures and caveats are in `data/sources.json`. Code excerpts come from this repository under its
MIT license. Timings come from one shared machine and are not a benchmark.

Recorded with Python 3.13, Pillow 13.0.0, ffmpeg 6.1.1 and Node 22.24.0.

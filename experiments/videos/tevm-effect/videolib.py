"""Small Pillow scene kit: cue-driven scenes, code panels, captions and layout checks."""
import os
import pathlib
import re
from functools import lru_cache

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent
W, H, FPS = 1280, 720, 24
STAGE = (48, 28, 1232, 604)  # nothing but captions may leave this box
CAPTION_TOP = 618

PAPER, INK, MUTED, LINE = (247, 245, 240), (28, 33, 40), (92, 98, 108), (208, 204, 194)
TEAL, AMBER, RED = (0, 112, 116), (176, 92, 0), (178, 44, 44)
CARD, TINT, WARM = (255, 255, 255), (222, 239, 238), (252, 236, 212)
BAND = (28, 33, 40)

FONT_ROOT = pathlib.Path(os.environ.get("VIDEO_FONT_DIR", "/usr/share/fonts/truetype"))
FACES = {
    "sans": "crosextra/Carlito-Regular.ttf",
    "bold": "crosextra/Carlito-Bold.ttf",
    "mono": "jetbrains-mono/JetBrainsMono-Regular.ttf",
    "monob": "jetbrains-mono/JetBrainsMono-Bold.ttf",
}


@lru_cache(None)
def font(face, size):
    # Basic layout keeps programming ligatures off, so code reads as typed.
    return ImageFont.truetype(str(FONT_ROOT / FACES[face]), size, layout_engine=ImageFont.Layout.BASIC)


def mix(color, base, amount):
    return tuple(round(b + (c - b) * amount) for c, b in zip(color, base))


def ease(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def cue_seconds(text):
    """Reading time: 17 characters per second plus a short settle, never under 2.5 s."""
    return round(max(2.5, len(text) / 17 + 0.5) * FPS) / FPS


class Scene:
    def __init__(self, title, cues, draw, source=""):
        self.title, self.cues, self.draw, self.source = title, cues, draw, source
        self.starts, t = [], 0.0
        for cue in cues:
            self.starts.append(t)
            t += cue_seconds(cue)
        self.seconds = t


class Stage:
    """Drawing context for one frame. `on(n)` is the 0..1 reveal of cue n."""

    def __init__(self, scene, t):
        self.scene, self.t = scene, t
        self.image = Image.new("RGB", (W, H), PAPER)
        self.d = ImageDraw.Draw(self.image)
        self.moving = False
        self.boxes = []  # (label, box) of every fully visible text run

    @property
    def cue(self):
        return max(i for i, s in enumerate(self.scene.starts) if self.t >= s - 1e-6)

    def on(self, n, delay=0.0, span=0.5):
        a = ease((self.t - self.scene.starts[n] - delay) / span)
        if self.t >= self.scene.starts[n] - 1e-6 and a < 1:
            self.moving = True
        return a

    def text(self, xy, s, size=24, color=INK, face="sans", a=1.0, bg=PAPER, anchor="ls"):
        if a <= 0:
            return
        f = font(face, size)
        self.d.text(xy, s, font=f, fill=mix(color, bg, a), anchor=anchor)
        if a >= 1 and s.strip():
            self.boxes.append((s, self.d.textbbox(xy, s, font=f, anchor=anchor)))

    def box(self, rect, fill=CARD, outline=LINE, a=1.0, width=2, radius=10):
        if a <= 0:
            return
        self.d.rounded_rectangle(rect, radius, fill=mix(fill, PAPER, a), outline=mix(outline, PAPER, a), width=width)

    def line(self, a, b, color=INK, width=3, amount=1.0):
        if amount > 0:
            end = (a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount)
            self.d.line([a, end], fill=color, width=width)

    def arrow(self, a, b, color=INK, amount=1.0, width=3):
        """Axis-aligned arrow that grows from a to b."""
        if amount <= 0:
            return
        x, y = a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount
        dx, dy = (b[0] > a[0]) - (b[0] < a[0]), (b[1] > a[1]) - (b[1] < a[1])
        self.d.line([a, (x - dx * 9, y - dy * 9)], fill=color, width=width)
        self.d.polygon([(x, y), (x - dx * 13 - dy * 7, y - dy * 13 - dx * 7), (x - dx * 13 + dy * 7, y - dy * 13 + dx * 7)], fill=color)

    def node(self, rect, name, note="", active=False, a=1.0, size=23):
        fill, edge = (TINT, TEAL) if active else (CARD, LINE)
        self.box(rect, fill, edge, a, 3 if active else 2)
        cx, cy = (rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2
        bg = mix(fill, PAPER, a)
        self.text((cx, cy - (13 if note else 0)), name, size, INK, "bold", a, bg, "mm")
        if note:
            self.text((cx, cy + 15), note, 19, MUTED, "sans", a, bg, "mm")

    def code(self, xy, lines, size=19, width=None, hot=(), a=1.0, lead=None, first=None):
        """Code panel. `hot` holds 0-based lines to emphasise; `first` shows real line numbers."""
        if a <= 0:
            return
        x, y = xy
        lead = lead or round(size * 1.5)
        gutter = 0 if first is None else round(size * 0.6 * 4)
        width = width or round(max(font("mono", size).getlength(s) for s in lines)) + gutter + 40
        self.box((x, y, x + width, y + lead * len(lines) + 24), CARD, LINE, a)
        for i, s in enumerate(lines):
            top = y + 12 + i * lead
            lit = i in hot
            bg = TINT if lit else CARD
            if lit:
                self.d.rectangle((x + 3, top, x + width - 3, top + lead - 1), fill=mix(TINT, PAPER, a))
            strength = a * (1.0 if lit or not hot else 0.72)
            base = top + round(lead * 0.72)
            if first is not None:
                self.text((x + gutter + 4, base), str(first + i), size - 3, MUTED, "mono", strength, bg, "rs")
            cx = x + 20 + gutter
            for token, color in highlight(s):
                self.d.text((cx, base), token, font=font("mono", size), fill=mix(color, bg, strength), anchor="ls")
                cx += font("mono", size).getlength(token)
            if s.strip():
                left = x + 20 + gutter
                self.boxes.append((s, self.d.textbbox((left, base), s, font=font("mono", size), anchor="ls")))
        return (x, y, x + width, y + lead * len(lines) + 24)


TOKENS = re.compile(r"(//.*$)|(\"[^\"]*\"|`[^`]*`)|(?<![\w./@])(import|from|const|await|yield|function|new|return|if|throw|effect|try|export|catch)(?![\w@:])")


def highlight(s):
    out, last = [], 0
    for m in TOKENS.finditer(s):
        if m.start() > last:
            out.append((s[last:m.start()], INK))
        out.append((m.group(), MUTED if m.group(1) else AMBER if m.group(2) else TEAL))
        last = m.end()
    out.append((s[last:], INK))
    return out


def wrap(s, f, width):
    lines, line = [], ""
    for word in s.split():
        trial = (line + " " + word).strip()
        if f.getlength(trial) > width and line:
            lines.append(line)
            line = word
        else:
            line = trial
    return lines + [line]


def caption_lines(s):
    return wrap(s, font("sans", 30), 1100)


def frame(video, index, total, scene, t):
    """Render one frame. Returns (image, stage)."""
    c = Stage(scene, t)
    c.text((48, 72), scene.title, 38, INK, "bold")
    c.line((48, 90), (120, 90), TEAL, 4)
    scene.draw(c)
    if scene.source:
        c.text((48, 600), scene.source, 18, MUTED)
    c.text((1232, 600), f"{video}  {index + 1} / {total}", 18, MUTED, anchor="rs")
    c.d.rectangle((0, CAPTION_TOP, W, H), fill=BAND)
    lines = caption_lines(scene.cues[c.cue])
    y = 669 - (len(lines) - 1) * 18
    for i, s in enumerate(lines):
        c.d.text((W / 2, y + i * 36), s, font=font("sans", 30), fill=(255, 255, 255), anchor="mm")
    return c.image, c


def timeline(scenes):
    """Absolute cue times: (start, end, text)."""
    out, t = [], 0.0
    for scene in scenes:
        for start, cue in zip(scene.starts, scene.cues):
            out.append((t + start, t + start + cue_seconds(cue), cue))
        t += scene.seconds
    return out


def stamp(t):
    ms = round(t * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02}.{ms % 1000:03}"


def vtt(scenes):
    blocks = [f"{i}\n{stamp(a)} --> {stamp(b)}\n" + "\n".join(caption_lines(s)) for i, (a, b, s) in enumerate(timeline(scenes), 1)]
    return "WEBVTT\n\n" + "\n\n".join(blocks) + "\n"


def region(name, path="example/answer.mjs"):
    """Lines between `// region: name` and `// endregion` of a bundled example."""
    text = (ROOT / path).read_text()
    return text.split(f"// region: {name}\n")[1].split("\n// endregion")[0].split("\n")

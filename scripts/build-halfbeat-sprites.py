"""
Build the Bot avatar's sprites (`src/builtin-plugins/bot-mode/avatar/sprites/`) from the
半拍 · Halfbeat set as delivered (`Halfbeat.zip`, the 128 px "标准版" GIFs).

    python -I scripts/build-halfbeat-sprites.py D:/temp/codex-work/Halfbeat.zip

Needs Pillow (with WebP) and numpy. Writes, for each character and state:

- `<character>/<state>.webp`: the animation, 2.5x the delivered size (320 px, more than the stage needs at 175%), with soft edges,
  lossless.
- `<character>/<state>-still.webp`: one frame of it (a quarter of the way in), for when
  nothing may move.

Why not ship the GIFs: a GIF pixel is either fully transparent or fully opaque, so its outline
is a staircase, which shows once the 128 px art is drawn on a scaled screen. Here every colour
region is rebuilt at 2.5x from a blurred, re-sharpened mask (see encode_frame), which leaves
smooth curves with a soft one-pixel edge.

Why the colours look wrong in an image viewer: every character is drawn in four colours only,
a dark body, two coat colours and cream, and every pixel is a blend of them (checked: the
largest miss over all frames is 2/255). So the files store how much of each colour a pixel
holds, not the colour: red = the back coat, green = the front coat, blue = the body, and
cream is what is left. `HalfbeatAvatar` turns that back into colour with an SVG colour
matrix, in the character's own coat or any other, which is how a Bot can be recoloured.
"""

import io
import re
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

SCALE = 2.5
# How far, in delivered pixels, outlines are smoothed, and how hard they are made again.
SMOOTHING = 1.6
SHARPEN = 4.0
OUT = Path(__file__).resolve().parent.parent / "src/builtin-plugins/bot-mode/avatar/sprites"

# The artist's order, which numbers the folders and files in the zip.
CHARACTERS = ["bean", "crack", "wave", "bloom", "fish", "bow", "comet", "bell", "shroom", "kite", "fold", "ring"]
STATES = ["idle", "thinking", "working", "waiting", "blocked", "done",
          "curious", "hesitant", "clue", "sprint", "relief", "wink"]

# Keep in step with HALFBEAT_COATS in halfbeatData.ts: (back, front, body).
COATS = {
    "flare": ("#8938FF", "#FF392B", "#281132"),
    "tang": ("#F01E83", "#FF7A0E", "#351126"),
    "sun": ("#FF4B1D", "#FFC400", "#35191F"),
    "citron": ("#00A675", "#B0D907", "#072621"),
    "tide": ("#1E63FF", "#00D0AA", "#0A193A"),
    "bolt": ("#6632F8", "#3296FF", "#181538"),
    "ube": ("#D92470", "#AC70FF", "#300F31"),
    "candy": ("#F23226", "#FF5EAE", "#351427"),
}
CREAM = "#FFFEF2"

# Keep in step with BOT_AVATAR_CHARACTER_COATS in packages/protocol/src/bot-avatar.ts.
OWN_COAT = {
    "bean": "flare", "crack": "sun", "wave": "tide", "bloom": "candy", "fish": "citron", "bow": "ube",
    "comet": "candy", "bell": "bolt", "shroom": "tang", "kite": "tide", "fold": "flare", "ring": "ube",
}


def rgb(hex_colour: str) -> np.ndarray:
    return np.array([int(hex_colour[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255


def fill_under_transparency(colour: np.ndarray, opaque: np.ndarray) -> np.ndarray:
    """Spread the edge colours a few pixels outward, so scaling up does not pull in what lies
    under the transparent pixels."""
    filled = opaque.copy()
    out = colour.copy()
    for _ in range(3):
        total = np.zeros_like(out)
        count = np.zeros(opaque.shape, np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                shifted = np.roll(np.roll(filled, dy, 0), dx, 1)
                total += np.roll(np.roll(out, dy, 0), dx, 1) * shifted[..., None]
                count += shifted
        grow = (~filled) & (count > 0)
        out[grow] = total[grow] / count[grow][:, None]
        filled |= grow
    return out


def encode_frame(frame: Image.Image, toward_cream: np.ndarray, cream: np.ndarray) -> Image.Image:
    """One frame as colour shares and alpha at SCALE, with smooth outlines.

    Each of the four colours is treated as its own layer (how much of the pixel it covers). A
    layer is scaled up, blurred by SMOOTHING source pixels and pushed back towards hard by
    SHARPEN, then averaged down from twice the size, which leaves a clean curve with a soft
    one-pixel edge where the GIF had steps. Done to every layer, it smooths the borders
    between colours inside the figure as well as its outline.
    """
    pixels = np.asarray(frame.convert("RGBA"), np.float32) / 255
    colour, alpha = pixels[..., :3], pixels[..., 3]
    colour = fill_under_transparency(colour, alpha > 0.5)
    shares = np.linalg.solve(toward_cream.T, (colour - cream).reshape(-1, 3).T).T.reshape(colour.shape)
    shares = np.clip(shares, 0, 1)
    rest = np.clip(1 - shares.sum(-1, keepdims=True), 0, 1)
    layers = np.concatenate([shares, rest], -1) * alpha[..., None]

    size = round(frame.width * SCALE)
    smooth = []
    for index in range(layers.shape[-1]):
        layer = Image.fromarray((layers[..., index] * 255).round().astype(np.uint8))
        layer = layer.resize((size * 2, size * 2), Image.BICUBIC)
        layer = layer.filter(ImageFilter.GaussianBlur(SMOOTHING * SCALE * 2))
        hard = np.clip((np.asarray(layer, np.float32) / 255 - 0.5) * SHARPEN + 0.5, 0, 1)
        down = Image.fromarray((hard * 255).round().astype(np.uint8)).resize((size, size), Image.BOX)
        smooth.append(np.asarray(down, np.float32) / 255)
    covered = np.dstack(smooth)
    total = covered.sum(-1)
    out_shares = covered[..., :3] / np.maximum(total, 1e-6)[..., None]
    out_alpha = np.clip(total, 0, 1)
    return Image.fromarray(
        np.dstack([(out_shares * 255).round(), (out_alpha * 255).round()]).astype(np.uint8), "RGBA"
    )


def build(job: tuple[str, str, bytes]) -> str:
    character, state, gif = job
    cream = rgb(CREAM)
    toward_cream = np.stack([rgb(c) for c in COATS[OWN_COAT[character]]]) - cream
    source = Image.open(io.BytesIO(gif))
    frames, durations = [], []
    for index in range(source.n_frames):
        source.seek(index)
        frames.append(encode_frame(source, toward_cream, cream))
        durations.append(source.info.get("duration", 40))
    folder = OUT / character
    folder.mkdir(parents=True, exist_ok=True)
    # Lossless: lossy WebP keeps colour at half resolution, which mixes the shares where two
    # colours meet and shows as a coloured fringe once they are painted.
    options = dict(lossless=True, quality=50, method=4)
    frames[0].save(folder / f"{state}.webp", save_all=True, append_images=frames[1:],
                   duration=durations, loop=0, **options)
    frames[len(frames) // 4].save(folder / f"{state}-still.webp", **options)
    return f"{character}/{state}"


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("usage: build-halfbeat-sprites.py <Halfbeat.zip>")
    jobs = []
    with zipfile.ZipFile(sys.argv[1]) as archive:
        for name in archive.namelist():
            found = re.search(r"128px/(\d+) [^/]+/(\d+) [^/]+\.gif$", name)
            if found:
                jobs.append((CHARACTERS[int(found[1]) - 1], STATES[int(found[2]) - 1], archive.read(name)))
    if len(jobs) != len(CHARACTERS) * len(STATES):
        sys.exit(f"expected {len(CHARACTERS) * len(STATES)} GIFs in the 128 px set, found {len(jobs)}")
    with ProcessPoolExecutor() as pool:
        for done in pool.map(build, jobs):
            print(done)


if __name__ == "__main__":
    main()

"""X/Y/Z grid drawing for the Anima studio: cell boxes, legend text, margins, Z sub-grids and Row Count (PIL only).

Follows the layout of Forge Neo's X/Y/Z plot as the recon memo describes it; the pack carries no Forge code.

- A sub-grid holds the ``nx * ny`` cells of one Z value.  Every cell sits in a box of the largest cell size (a smaller
  image is centred), on a white background; a cell that is ``None`` (or missing) is a black picture of the first
  cell's size.
- Legend: X labels above the columns and Y labels left of the rows, black text on white.  Font size is
  ``(cell_w + cell_h) // 25``, line spacing half of it.  The left padding is ``cell_w * 3 // 4`` (0 when every Y label
  is empty), the top padding the tallest X header block plus two line spacings (0 when every X label is empty).
  Words wrap greedily to the column width (X) or the left padding (Y); a word that is wider than that gets its own
  line and its font shrinks 1 px at a time until it fits.
- A label of more than ``FULL_LABEL_LINES`` lines (a whole prompt as a Prompt S/R value) is cut to ``SHORT_LABEL_LINES``
  lines with its number on the axis in front: ``#2 Prompt S/R: 1boy, solo…``.  The infotext keeps the whole value.
- ``margin`` pixels separate the X/Y cells only (never the outer edge); without the legend neither labels, padding
  nor margin exist.
- Z: the sub-grids sit side by side in one row, each with its Z label as a column title (margin 0, font size from the
  sub-grid size); a single empty Z title adds no padding, so with no Z axis the main grid equals the sub-grid.
- A table (pack 1.37.0, a LoRA axis of epochs and settings): the X values are laid out as rows and columns with heads of
  their own, a place without a picture stays white.  Y then puts one such table beside the other, each under its Y label.
- ``fit_scale``: how much smaller the pictures have to be for the finished grid to stay within a number of pixels.
- Row Count: when only X varies, the finished main grid is cut into strips of ``ceil(nx / rows)`` cells (the header
  strip travels along) which are stacked on a white canvas.  ``row_count`` 0 means ``int(sqrt(nx))``.
- Label font: Roboto (bundled in ``fonts/``) when it has every glyph of the line, otherwise a Korean-capable
  Windows font (Malgun Gothic, then Noto Sans KR), otherwise Pillow's default font.
"""
from __future__ import annotations

import math
import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

BACKGROUND = "#ffffff"
TEXT_COLOR = "#000000"
FULL_LABEL_LINES = 6  # up to here a label is drawn whole: a setting such as a LoRA Mix column can need four or five
SHORT_LABEL_LINES = 3
ROBOTO_PATH = Path(__file__).resolve().parent / "fonts" / "Roboto-Regular.ttf"
FALLBACK_FONT_NAMES = ("malgun.ttf", "NotoSansKR-VF.ttf")
_NOTDEF_PROBE = "￿"  # a noncharacter no font maps: its mask is the font's "missing glyph" box


def _font_dirs() -> list[Path]:
    dirs = []
    windir = os.environ.get("WINDIR") or os.environ.get("SystemRoot")
    if windir:
        dirs.append(Path(windir) / "Fonts")
    local = os.environ.get("LOCALAPPDATA")
    if local:
        dirs.append(Path(local) / "Microsoft" / "Windows" / "Fonts")
    return dirs


@lru_cache(maxsize=1)
def _fallback_path() -> str | None:
    for name in FALLBACK_FONT_NAMES:
        for directory in _font_dirs():
            candidate = directory / name
            if candidate.is_file():
                return str(candidate)
    return None


@lru_cache(maxsize=64)
def _load_font(path: str | None, size: int):
    size = max(1, int(size))
    if path:
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            pass
    try:
        return ImageFont.load_default(size)
    except TypeError:  # Pillow before 10.1 has no sized default font
        return ImageFont.load_default()


@lru_cache(maxsize=4096)
def _roboto_has(char: str) -> bool:
    if char.isspace():
        return True
    font = _load_font(str(ROBOTO_PATH), 24)
    mask, probe = font.getmask(char), font.getmask(_NOTDEF_PROBE)
    return not (mask.size == probe.size and bytes(mask) == bytes(probe))


def font_path_for(text: str) -> str | None:
    """Path of the font that draws ``text``; ``None`` means Pillow's default font."""
    if ROBOTO_PATH.is_file() and all(_roboto_has(char) for char in text):
        return str(ROBOTO_PATH)
    return _fallback_path()


def _height(font) -> int:
    ascent, descent = font.getmetrics()
    return ascent + descent


def layout_label(text: str, font_size: int, allowed_width: int) -> list[tuple[str, object, int]]:
    """Wrap ``text`` into ``(line, font, line_height)`` triples that fit ``allowed_width`` where a line can."""

    def font_for(line: str, size: int):
        return _load_font(font_path_for(line), size)

    lines: list[str] = []
    current = ""
    for word in text.split():
        candidate = f"{current} {word}" if current else word
        if not current or font_for(candidate, font_size).getlength(candidate) <= allowed_width:
            current = candidate
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    result = []
    for line in lines:
        size = font_size
        font = font_for(line, size)
        while size > 1 and font.getlength(line) > allowed_width:
            size -= 1
            font = font_for(line, size)
        result.append((line, font, _height(font)))
    return result


def legend_label(text: str, number: int, font_size: int, allowed_width: int) -> list[tuple[str, object, int]]:
    """``layout_label``, but a very long ``text`` becomes ``#number`` and its first words on a few lines, ending in "…"."""
    lines = layout_label(text, font_size, allowed_width)
    if len(lines) <= FULL_LABEL_LINES:
        return lines
    kept = layout_label(f"#{number} {text}", font_size, allowed_width)[:SHORT_LABEL_LINES]
    last = kept.pop()[0]
    while True:  # drop words until the "…" fits; a single word shrinks to fit
        end = layout_label(last.rstrip(" ,") + "…", font_size, allowed_width)
        if len(end) == 1:
            return [*kept, *end]
        last = last.rsplit(" ", 1)[0]


def _block_height(lines, spacing: int) -> int:
    return sum(h for _t, _f, h in lines) + max(0, len(lines) - 1) * spacing


def _draw_block(draw, lines, center_x: float, top: float, spacing: int) -> None:
    y = top
    for text, font, height in lines:
        draw.text((center_x, y + height / 2), text, fill=TEXT_COLOR, font=font, anchor="mm")
        y += height + spacing


@dataclass(frozen=True)
class _Frame:
    """The legend around ``cols x rows`` boxes, and the size of it all."""

    left: int
    top: int
    spacing: int
    hor: list
    ver: list
    width: int
    height: int


def _frame(cols, rows, box_w, box_h, hor_texts, ver_texts, margin) -> _Frame:
    fs = (box_w + box_h) // 25
    spacing = fs // 2
    left = box_w * 3 // 4 if any(ver_texts) else 0
    hor = [legend_label(t, number, fs, box_w) for number, t in enumerate(hor_texts, start=1)]
    ver = [legend_label(t, number, fs, left) for number, t in enumerate(ver_texts, start=1)]
    top = max((_block_height(lines, spacing) for lines in hor), default=0)
    top = top + 2 * spacing if any(hor_texts) else 0
    return _Frame(left, top, spacing, hor, ver, left + cols * box_w + margin * (cols - 1),
                  top + rows * box_h + margin * (rows - 1))


def _compose(images, cols, rows, box_w, box_h, hor_texts, ver_texts, margin) -> Image.Image:
    """Lay ``images`` (x fastest, None: an empty place) out in ``cols x rows`` boxes of ``box_w x box_h`` with the legend
    around them."""
    frame = _frame(cols, rows, box_w, box_h, hor_texts, ver_texts, margin)
    left, top, spacing = frame.left, frame.top, frame.spacing
    canvas = Image.new("RGB", (frame.width, frame.height), BACKGROUND)
    draw = ImageDraw.Draw(canvas)
    for index, image in enumerate(images):
        if image is None:
            continue
        col, row = index % cols, index // cols
        x0 = left + col * (box_w + margin)
        y0 = top + row * (box_h + margin)
        canvas.paste(image, (x0 + (box_w - image.width) // 2, y0 + (box_h - image.height) // 2))
    for col, lines in enumerate(frame.hor):
        x_center = left + col * (box_w + margin) + box_w / 2
        _draw_block(draw, lines, x_center, (top - _block_height(lines, spacing)) / 2, spacing)
    for row, lines in enumerate(frame.ver):
        y_center = top + row * (box_h + margin) + box_h / 2
        # The block is centred on its height without the line spacing, so a many-line label sits slightly low.
        _draw_block(draw, lines, left / 2, y_center - sum(h for _t, _f, h in lines) / 2, spacing)
    return canvas


def _texts(labels, letter: str, count: int) -> list[str]:
    values = list(labels.get(letter) or [])
    return (values + [""] * count)[:count]


def _stack_rows(main: Image.Image, nx: int, header: int, cell_w: int, margin: int, rows: int) -> Image.Image:
    """Cut a one-row grid into horizontal strips of ``ceil(nx / rows)`` cells and stack them (header on each)."""
    per_row = math.ceil(nx / rows)
    pitch = cell_w + margin
    strips = math.ceil(nx / per_row)
    strip_w = per_row * pitch - margin
    out = Image.new("RGB", (strip_w, strips * main.height), BACKGROUND)
    for index in range(strips):
        left = index * per_row * pitch
        out.paste(main.crop((left, 0, min(main.width, left + strip_w), main.height)), (0, index * main.height))
    return out


@dataclass(frozen=True)
class _Layout:
    """What decides a grid's shape apart from the size of its pictures."""

    nx: int
    ny: int
    nz: int
    x_texts: list
    y_texts: list
    z_texts: list
    margin: int
    strips: int  # Row Count: how many strips a grid with only X is cut into
    table: dict | None  # {"rows": texts, "cols": texts, "at": [(row, column) of each X value]}

    def size(self, box_w: int, box_h: int) -> tuple[int, int]:
        """The finished main grid's size for pictures of this size."""
        if self.table:
            block = _frame(len(self.table["cols"]), len(self.table["rows"]), box_w, box_h, self.table["cols"], self.table["rows"], self.margin)
            sub = _frame(self.ny, 1, block.width, block.height, self.y_texts, [], 0)
        else:
            sub = _frame(self.nx, self.ny, box_w, box_h, self.x_texts, self.y_texts, self.margin)
        if self.strips > 1:
            per_row = math.ceil(self.nx / self.strips)
            return per_row * (box_w + self.margin) - self.margin, math.ceil(self.nx / per_row) * sub.height
        main = sub if self.nz == 1 else _frame(self.nz, 1, sub.width, sub.height, self.z_texts, [], 0)
        return main.width, main.height


def _layout(nx: int, ny: int, nz: int, labels, draw_legend: bool, margin: int, row_count: int, table) -> _Layout:
    legend = bool(draw_legend)
    if table:
        rows, cols = ([str(text) if legend else "" for text in table[key]] for key in ("rows", "cols"))
        table = {"rows": rows, "cols": cols, "at": [tuple(place) for place in table["at"]]}
    x_only = ny == 1 and nz == 1 and not table and not any(_texts(labels, "y", 1)) and not any(_texts(labels, "z", 1))
    rows = int(row_count) if int(row_count) > 0 else int(math.sqrt(nx))
    texts = [_texts(labels, letter, count) if legend else [""] * count for letter, count in (("x", nx), ("y", ny), ("z", nz))]
    return _Layout(nx, ny, nz, *texts, max(0, int(margin)) if legend else 0, min(rows, nx) if x_only else 1, table or None)


def scaled(size: tuple[int, int], scale: float) -> tuple[int, int]:
    return max(1, round(size[0] * scale)), max(1, round(size[1] * scale))


def fit_scale(sizes, nx: int, ny: int, nz: int, labels, limit: int, *, draw_legend: bool, margin: int, row_count: int,
              table=None) -> float:
    """The scale (1.0 at most) at which the finished main grid, its legend included, has no more than ``limit`` pixels.
    ``sizes`` maps the cells to the size of their picture or None.  The margin shrinks with the pictures (``round``)."""
    known = [size for size in sizes.values() if size]
    if not known:
        return 1.0
    largest = (max(width for width, _h in known), max(height for _w, height in known))
    scale = 1.0
    for _ in range(40):
        width, height = _layout(nx, ny, nz, labels, draw_legend, round(margin * scale), row_count, table).size(*scaled(largest, scale))
        if width * height <= limit:
            break
        scale *= 0.995 * math.sqrt(limit / (width * height))
    return scale


def draw_xyz(cells, nx: int, ny: int, nz: int, labels, *, draw_legend: bool, margin: int, row_count: int, table=None):
    """Draw the main grid and the per-Z sub-grids; returns ``(main, [sub_grid for each z])``.

    ``cells`` maps ``(ix, iy, iz)`` to a PIL image or ``None``; ``labels`` maps ``"x"``/``"y"``/``"z"`` to the label
    strings of that axis.  ``margin`` applies between X/Y cells only and is ignored without the legend.  ``table``:
    ``{"rows": texts, "cols": texts, "at": [(row, column), ...]}``, where the picture of each X value goes.
    """
    first = next((im for im in cells.values() if im is not None), None)
    if first is None:
        raise ValueError("no cell image to draw")
    black = Image.new("RGB", first.size, (0, 0, 0))

    def cell(ix: int, iy: int, iz: int) -> Image.Image:
        image = cells.get((ix, iy, iz))
        return black if image is None else image.convert("RGB")

    pictures = {(ix, iy, iz): cell(ix, iy, iz) for iz in range(nz) for iy in range(ny) for ix in range(nx)}
    box_w = max(im.width for im in pictures.values())
    box_h = max(im.height for im in pictures.values())
    plan = _layout(nx, ny, nz, labels, draw_legend, margin, row_count, table)

    def sub_grid(iz: int) -> Image.Image:
        if plan.table is None:
            return _compose([pictures[(ix, iy, iz)] for iy in range(ny) for ix in range(nx)], nx, ny, box_w, box_h,
                            plan.x_texts, plan.y_texts, plan.margin)
        rows, cols, at = plan.table["rows"], plan.table["cols"], plan.table["at"]
        places = {place: ix for ix, place in enumerate(at)}
        blocks = [_compose([pictures[(places[(row, col)], iy, iz)] if (row, col) in places else None
                            for row in range(len(rows)) for col in range(len(cols))],
                           len(cols), len(rows), box_w, box_h, cols, rows, plan.margin)
                  for iy in range(ny)]
        return _compose(blocks, ny, 1, blocks[0].width, blocks[0].height, plan.y_texts, [], 0)

    subs = [sub_grid(iz) for iz in range(nz)]
    if nz == 1:
        main = subs[0].copy()
    else:
        sub_w = max(s.width for s in subs)
        sub_h = max(s.height for s in subs)
        main = _compose(subs, nz, 1, sub_w, sub_h, plan.z_texts, [], 0)
    if plan.strips > 1:
        main = _stack_rows(main, nx, main.height - box_h, box_w, plan.margin, plan.strips)
    return main, subs

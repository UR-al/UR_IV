"""MOSS-Image layout boxes in the studio (pack 1.34.0): where a person, a thing or a line of text goes.

MOSS-Image reads a prompt that is a JSON object as well: the scene's caption and a list of items, each with its own caption
and box (OpenMOSS's USERGUIDE.md, "Layout Prompts (Experimental)"). No extra model, LoRA or node pack takes part. The card
keeps the boxes as parts of a 1000 x 1000 grid, back to front, so they follow the picture's size; ``AIStudioPromptEncode``
gets them with that size (its ``layout`` input) and encodes ``layout_prompt`` in place of the plain text. What the whole picture is (medium and genre, one scene or panels, its colours) goes into the JSON's summary; the
card shows, copies and reads the JSON itself (``web/ai_studio/moss_layout_json.js``).

The boxes are pixels from the canvas centre, so a prompt is right for one size only. The conditioning therefore carries what
it was made of (``CARRIED``): Hires has it encoded again at its own size, and a SAM3 pass, which sees a crop, gets the plain
prompt. Pure Python; the JS twin of the settings is ``web/ai_studio/moss_layout_plan.js``.
"""
from __future__ import annotations

import json
import math
import re

BOX_KINDS = ("character", "object", "text")  # the item labels MOSS knows
GRID = 1000
MIN_SIDE = 20
MAX_BOXES = 50
MAX_COLORS = 5
CANVASES = ("single", "multi_panel", "collage")
MOSS_LAYOUT_DEFAULT = {"on": False, "boxes": [], "meta": "", "canvas": "", "colors": []}  # the last three: the whole picture (1.36.0)
LAYOUT_TEXT_KEY = "MOSS layout"  # the infotext: the boxes of a run with them
CARRIED = "ai_studio_moss_layout"  # a conditioning entry's own key
_RANGE_KEYS = ("start_percent", "end_percent")  # Forge prompt editing: what an entry keeps when it is encoded again
_PLAIN_TEXT_CAPTION = "text"  # a text box without a description
_COLOR = re.compile(r"#[0-9a-f]{6}")
_LORA_TAG = re.compile(r"<lora:[^<>\n]*>", re.I)
_OPEN, _CLOSE = "\ue000", "\ue001"  # a literal parenthesis until the JSON is written


# ---------------------------------------------------------------------------------------------------- the settings

def _grid(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    return max(0, min(GRID, math.floor(value + 0.5)))


def _side(first: int, second: int) -> tuple[int, int]:
    low, high = min(first, second), max(first, second)
    if high - low >= MIN_SIDE:
        return low, high
    high = min(GRID, low + MIN_SIDE)
    return high - MIN_SIDE, high


def _colors(raw: dict) -> list[str]:
    colors = raw.get("colors") if isinstance(raw.get("colors"), list) else []
    return [color.lower() for color in colors if isinstance(color, str) and _COLOR.fullmatch(color.lower())][:MAX_COLORS]


def _box(raw):
    if not isinstance(raw, dict):
        return None
    corners = [_grid(raw.get(key)) for key in ("x0", "y0", "x1", "y1")]
    if None in corners:
        return None
    (x0, x1), (y0, y1) = _side(corners[0], corners[2]), _side(corners[1], corners[3])
    return {"kind": raw.get("kind") if raw.get("kind") in BOX_KINDS else "object", "x0": x0, "y0": y0, "x1": x1, "y1": y1,
            **{key: raw[key] if isinstance(raw.get(key), str) else "" for key in ("desc", "text")}, "colors": _colors(raw)}


def normalize_moss_layout(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    boxes = raw.get("boxes") if isinstance(raw.get("boxes"), list) else []
    return {"on": raw.get("on") is True, "boxes": [box for box in map(_box, boxes) if box][:MAX_BOXES],
            "meta": raw["meta"] if isinstance(raw.get("meta"), str) else "", "canvas": raw.get("canvas") if raw.get("canvas") in CANVASES else "",
            "colors": _colors(raw)}


def layout_scene(layout: dict) -> dict:
    """What a layout says about the whole picture; {} for nothing."""
    scene = {"meta": layout["meta"].strip(" ,\t\r\n"), "canvas": layout["canvas"], "colors": layout["colors"]}
    return {key: value for key, value in scene.items() if value}


def _described(box: dict) -> str:
    return _LORA_TAG.sub("", box["desc"]).strip()


def usable_boxes(boxes: list) -> list:
    """The boxes a run sends: one that says nothing is left out (a text box needs its letters)."""
    return [box for box in boxes if (box["text"].strip() if box["kind"] == "text" else _described(box))]


# ---------------------------------------------------------------------------------------------------- the prompt

def _pixels(low: int, high: int, side: int) -> tuple[int, int]:
    """The edges in pixels from the canvas centre, the box's own pixels all inside."""
    return (math.floor(round(low * side / GRID, 9)) - side // 2, math.ceil(round(high * side / GRID, 9)) - side // 2)


def _held(text: str) -> str:
    return text.replace("\\(", _OPEN).replace("\\)", _CLOSE)


def _literal(text: str) -> str:
    return _held(text).replace("(", _OPEN).replace(")", _CLOSE)


def _worded(text: str) -> str:
    """With NegPiP on, ``(x:1.2)`` is a weight here as in a plain prompt; a smiley's lone parenthesis would open one over
    every box after it, so a text whose parentheses do not pair keeps them all as letters."""
    depth = 0
    for char in _held(text):
        depth += (char == "(") - (char == ")")
        if depth < 0:
            break
    return _literal(text) if depth else _held(text)


def _summary(caption: str, scene: dict) -> dict:
    """In the order of the guide's example."""
    out: dict = {}
    if tags := [_worded(tag.strip()) for tag in scene.get("meta", "").split(",") if tag.strip()]:
        out["meta"] = tags
    if scene.get("canvas"):
        out["canvas"] = scene["canvas"]
    out["caption"] = _worded(caption.strip())
    if scene.get("colors"):
        out["palette"] = scene["colors"]
    return out


def layout_prompt(caption: str, boxes: list, width: int, height: int, scene: dict | None = None) -> str:
    """The model-facing JSON, one compact line. ``scene``: ``layout_scene``. ComfyUI's tokenizer reads ``\\(`` as a parenthesis before anything else, so
    those are put back after the JSON is written (its own escape would leave a stray backslash)."""
    items = []
    for box in boxes:
        item: dict = {"label": box["kind"], "caption": _worded(_described(box)) or _PLAIN_TEXT_CAPTION}
        if box["kind"] == "text":
            item["text"] = _literal(box["text"])
        if box["colors"]:
            item["palette"] = box["colors"]
        (x0, x1), (y0, y1) = _pixels(box["x0"], box["x1"], width), _pixels(box["y0"], box["y1"], height)
        items.append({**item, "bbox": [y0, x0, y1, x1]})
    layout = {"summary": _summary(caption, scene or {}), "items": items, "bbox_coord_space": "abs_centralized", "bbox_format": "yxyx"}
    return json.dumps(layout, ensure_ascii=False, separators=(",", ":")).replace(_OPEN, "\\(").replace(_CLOSE, "\\)")


# ---------------------------------------------------------------------------------------------------- the conditioning

def read_request(text: str) -> dict | None:
    """``AIStudioPromptEncode``'s ``layout``: ``{"width", "height", "boxes"}`` with ``layout_scene``, None for an empty one."""
    if not (text or "").strip():
        return None
    try:
        raw = json.loads(text)
        width, height = int(raw["width"]), int(raw["height"])
    except (ValueError, TypeError, KeyError) as error:
        raise ValueError(f"배치 박스를 읽지 못함: {error}") from error
    layout = normalize_moss_layout(raw)
    boxes = usable_boxes(layout["boxes"])
    return {"width": width, "height": height, "boxes": boxes, **layout_scene(layout)} if boxes and width > 0 and height > 0 else None


def encode_layout(encode, caption: str, request: dict) -> list:
    """``encode(text)`` of the layout prompt; every entry carries what it was made of."""
    made = {"caption": caption, **request}
    conditioning = encode(layout_prompt(caption, request["boxes"], request["width"], request["height"], request))
    return [[tensor, {**meta, CARRIED: made}] for tensor, meta in conditioning]


def _made_of(entry) -> dict | None:
    """What ``encode_layout`` left in an entry; None for anybody else's."""
    meta = entry[1] if isinstance(entry, (list, tuple)) and len(entry) == 2 else None
    return meta.get(CARRIED) if isinstance(meta, dict) else None


def _again(conditioning: list, encode_made) -> list:
    """Every entry that carries a layout, replaced by ``encode_made(what it was made of)`` on the same step range."""
    out, done = [], []
    for entry in conditioning:
        made = _made_of(entry)
        if made is None:
            out.append(entry)
            continue
        steps = {key: entry[1][key] for key in _RANGE_KEYS if key in entry[1]}
        if (made, steps) not in done:  # one prompt may have come back as several entries
            done.append((made, steps))
            out += [[new, {**fresh, **steps}] for new, fresh in encode_made(made)]
    return out


def carries_layout(conditioning, size: tuple | None = None) -> bool:
    """Does an entry carry a layout (of another size than ``size``)?"""
    found = [made for made in map(_made_of, conditioning) if made] if isinstance(conditioning, (list, tuple)) else []
    return any(size is None or (made["width"], made["height"]) != size for made in found)


def layout_for_size(conditioning, encode, width: int, height: int):
    """The same prompt for a canvas of ``width`` x ``height``; as it is without a layout or at its own size."""
    if not carries_layout(conditioning, (width, height)):
        return conditioning
    return _again(conditioning, lambda made: encode_layout(encode, made["caption"], {**made, "width": width, "height": height}))


def without_layout(conditioning, encode):
    """The plain prompt, for a pass that sees only a part of the picture."""
    if not carries_layout(conditioning):
        return conditioning
    return _again(conditioning, lambda made: encode(made["caption"]))


# ---------------------------------------------------------------------------------------------------- the image's text

_ROW = ("kind", "x0", "y0", "x1", "y1", "desc", "text", "colors")


def moss_layout_infotext(boxes: list, layout: dict | None = None) -> dict[str, str]:
    """The key of a MOSS image made with ``boxes`` (those its run sent): one row a box, empty ends left out; with what
    ``layout`` says about the whole picture an object that holds the rows."""
    rows = []
    for box in boxes:
        row = [box[key] for key in _ROW]
        while not isinstance(row[-1], int) and not row[-1]:
            row.pop()
        rows.append(row)
    scene = layout_scene(layout) if layout else {}
    told = {**scene, "boxes": rows} if scene else rows
    return {LAYOUT_TEXT_KEY: json.dumps(told, ensure_ascii=False, separators=(",", ":"))} if rows else {}


def read_moss_layout(params: dict) -> dict:
    """What a MOSS image's text says; without the key it was made without (the panel's boxes stay under the switch)."""
    try:
        told = json.loads(params.get(LAYOUT_TEXT_KEY) or "[]")
    except (ValueError, TypeError):
        told = []
    scene, rows = (told, told.get("boxes")) if isinstance(told, dict) else ({}, told)
    rows = [dict(zip(_ROW, row)) for row in rows if isinstance(row, list)] if isinstance(rows, list) else []
    layout = normalize_moss_layout({**scene, "boxes": rows})
    boxes = usable_boxes(layout["boxes"])
    return {**layout, "on": True, "boxes": boxes} if boxes else {"on": False}

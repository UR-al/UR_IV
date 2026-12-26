"""Optional words for a two-character SnapRef prompt, shared by V3 and the legacy stitched recipe.

SnapRef's official recipe (v1a README, ``snapref_v2s_two_characters.json``): the two pictures side by side in one
reference, and the prompt says how many people there are and who stands left and right, e.g.
``2girls, the girl on the left is a witch girl, the girl on the right is a magical girl, ...``. A ``solo`` the prompt
holds stays (the user's words); the card says to drop it.

Pure Python. ``web/ai_studio/reference_plan.js`` is the twin; the golden ``effective_prompt`` cases bind both. Adding is
idempotent (a count tag part or clause the prompt already holds is not added again), so a prompt that already went
through it (an X/Y/Z cell, a gallery run from an image's parameters) comes out the same.
"""
from __future__ import annotations

import re

REFERENCE_CHARACTERS = ("one", "two")  # 1인 / 2인
PAIR_KINDS = ("girl", "boy", "other")
PAIR_TEXT_MAX = 200  # characters of one side's description
_EDGE = " \t\r\n,"  # what a side's text loses at its ends (a prompt box's edges)
_TOKEN_EDGE = " \t\r\n"
_TOKEN_SPLIT = re.compile(r"[,\r\n]")  # a prompt's tags: comma or line separated
_WRAPPED = re.compile(r"\((.*?)(?::[-+]?(?:\d+\.?\d*|\.\d+))?\)")  # (tag) / (tag:1.2)
_LINES = re.compile(r"[\r\n]+")
_NOUNS = {"girl": "girl", "boy": "boy", "other": "person"}
_COUNT_ORDER = ("boy", "girl", "other")  # danbooru's order: 1boy, 1girl


def pair_text(value) -> str:
    """One side's description as it joins: one line, without its edges, at most ``PAIR_TEXT_MAX`` characters."""
    if not isinstance(value, str):
        return ""
    return _LINES.sub(" ", value).strip(_EDGE)[:PAIR_TEXT_MAX].strip(_EDGE)


def pair_kind(value) -> str:
    return value if value in PAIR_KINDS else PAIR_KINDS[0]


def count_tag(left_kind: str, right_kind: str) -> str:
    """The danbooru count tags of the two people: boys first, then girls, then others (``1boy, 1girl``, ``2girls``)."""
    kinds = [pair_kind(left_kind), pair_kind(right_kind)]
    tags = []
    for kind in _COUNT_ORDER:
        number = kinds.count(kind)
        if number:
            tags.append(f"1{kind}" if number == 1 else f"{number}{kind}s")
    return ", ".join(tags)


def prompt_tags(prompt: str) -> set:
    """The prompt's tags as the count tag check compares them: split on commas and lines, edges off, a plain ``(tag)``
    or ``(tag:1.2)`` unwrapped, lower case."""
    tags = set()
    for token in _TOKEN_SPLIT.split(prompt):
        token = token.strip(_TOKEN_EDGE)
        wrapped = _WRAPPED.fullmatch(token)
        tags.add((wrapped.group(1).strip(_TOKEN_EDGE) if wrapped else token).lower())
    return tags


def missing_count_tag(prompt: str, left_kind: str, right_kind: str) -> str:
    """The parts of the pair's count tag the prompt does not hold yet, in the tag's own order (``1boy`` alone when
    ``1girl`` is already there); "" when it holds every part."""
    tags = prompt_tags(prompt)
    return ", ".join(part for part in count_tag(left_kind, right_kind).split(", ") if part not in tags)


def pair_runs(reference, family: str) -> bool:
    """Does a run send two characters? Anima's SnapRef or MOSS's (by its own mode, pack 1.32.0) in 2인 with at least one
    side's picture. With one side's picture alone the run feeds that one picture and the prompt still describes both
    people, on purpose: the other one comes from the words (the card's empty-side notice says so)."""
    if not isinstance(reference, dict) or not (family == "moss" or (family == "anima" and reference.get("method") == "snapref")):
        return False
    settings = reference.get("moss" if family == "moss" else "snapref") or {}
    return (reference.get("on") is True and reference.get("characters") == "two" and settings.get("mode") != "style_only"
            and bool(reference.get("image") or reference.get("image_right")))


def with_pair(prompt: str, reference, family: str) -> str:
    """``prompt`` with the pair's count tag parts it lacks (when asked for) and one clause per described side in front,
    joined with ``", "``; the prompt as it is when the run sends no pair or every piece is already in it."""
    if not pair_runs(reference, family):
        return prompt
    pair = reference.get("pair") if isinstance(reference.get("pair"), dict) else {}
    pieces = []
    if pair.get("count_tag") is True:
        tag = missing_count_tag(prompt, pair.get("left_kind"), pair.get("right_kind"))
        if tag:
            pieces.append(tag)
    for side in ("left", "right"):
        text = pair_text(pair.get(f"{side}_text"))
        clause = f"the {_NOUNS[pair_kind(pair.get(f'{side}_kind'))]} on the {side} is {text}"
        if text and clause not in prompt:
            pieces.append(clause)
    return ", ".join(pieces + ([prompt] if prompt else []))

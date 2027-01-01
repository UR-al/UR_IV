"""Prompt tag autocomplete by meaning (pack 1.38.0): a Korean phrase finds the tags whose description means the same.

``studio_tags`` compares letters, so "비에 젖은 옷" finds nothing although ``wet_clothes`` exists.  Here the phrase becomes a
vector (google/embeddinggemma-2, its text part as ONNX) and is compared with the stored vectors of the general Danbooru
tags.  Everything runs on the CPU, with two threads and without torch, so a generation keeps its VRAM.

The files are not part of the pack: ``ComfyUI/models/tag_search`` (``FILES``), written by the app repository's
``tools/build_tag_search.py``.  Without them, or when they do not load, ``search_tags`` is the letter search.

- ``search_tags(query, limit)``  what ``GET /tags`` answers; a row found by meaning has ``near: True`` and ``about`` (its
  Korean description).  The order of the two kinds: ``TagIndex.mix``.
- The model loads on the first Korean letter, in the background; a phrase typed meanwhile waits for it (about a second).
- ``MIN_SCORE``: unrelated tags score up to about 0.85 (names, chat), the right ones 0.87 and more.  ``COMMON_BONUS`` is added
  per power of ten of the post count: it lets ``cat_ears`` pass ``cat_helmet``.
"""
from __future__ import annotations

import logging
import re
import threading
from pathlib import Path
from typing import Callable, Sequence

from . import studio_tags
from .compat import folder_paths_module

LOGGER = logging.getLogger("ai_studio_forge_parity")

FOLDER = "tag_search"  # in ComfyUI/models
MODEL_FILE, TOKENIZER_FILE, TABLE_FILE = "model.onnx", "tokenizer.json", "tags.npz"
FILES = (MODEL_FILE, "model_quantized.onnx_data", TOKENIZER_FILE, TABLE_FILE)  # the second holds model.onnx's weights
PROMPT = "task: sentence similarity | query: "  # the stored vectors were made with it
MIN_SCORE = 0.87
COMMON_BONUS = 0.015
MIN_LETTERS, MAX_LETTERS = 2, 40  # longer text is a sentence of a prompt, not a tag
THREADS = 2

_COMPOSING = re.compile(r"[ㄱ-ㆎ\s]+$")  # a lone consonant at the end: the syllable is still being typed
_SYLLABLE = re.compile(r"[가-힣]")


def model_folder() -> Path | None:
    """``ComfyUI/models/tag_search`` when it holds every file, else None."""
    try:
        models = getattr(folder_paths_module(), "models_dir", None)
    except RuntimeError:  # no ComfyUI
        return None
    folder = Path(models, FOLDER) if models else None
    return folder if folder and all((folder / name).is_file() for name in FILES) else None


class TagTable:
    """The tags with their vectors (unit length, one row each)."""

    def __init__(self, names: Sequence[str], counts, labels: Sequence[str], abouts: Sequence[str], vectors):
        import numpy as np

        self.names, self.labels, self.abouts = list(names), list(labels), list(abouts)
        self._counts = np.asarray(counts, np.int64)
        self._vectors = np.asarray(vectors, np.float32)
        self._bonus = (COMMON_BONUS * np.log10(np.maximum(self._counts, 1))).astype(np.float32)

    @classmethod
    def from_file(cls, path: Path) -> "TagTable":
        import numpy as np

        with np.load(path, allow_pickle=False) as data:
            names, labels, abouts = (data[key].tobytes().decode("utf-8").split("\n") for key in ("names", "labels", "abouts"))
            return cls(names, data["counts"], labels, abouts, data["vectors"])

    def near(self, vector, limit: int) -> list[dict]:
        import numpy as np

        scores = self._vectors @ vector
        close = np.flatnonzero(scores >= MIN_SCORE)
        best = close[np.argsort(-(scores[close] + self._bonus[close]), kind="stable")[:limit]]
        return [{"name": self.names[at], "count": int(self._counts[at]), "ko": self.labels[at], "about": self.abouts[at]} for at in best]


class Engine:
    """Turns a phrase into a vector and looks it up."""

    def __init__(self, folder: Path):
        import numpy as np
        import onnxruntime
        from tokenizers import Tokenizer

        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = THREADS
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")  # no busy waiting next to a generation
        self._session = onnxruntime.InferenceSession(str(folder / MODEL_FILE), options, providers=["CPUExecutionProvider"])
        self._tokenizer = Tokenizer.from_file(str(folder / TOKENIZER_FILE))
        # the picture, video and sound inputs of the model: none
        empty = np.zeros((0, 512), np.float32)
        self._unused = {name: empty for name in ("image_features", "video_features", "audio_features")}
        self._table = TagTable.from_file(folder / TABLE_FILE)

    def vector(self, text: str):
        import numpy as np

        ids = np.array([self._tokenizer.encode(PROMPT + text).ids], np.int64)
        feed = {"input_ids": ids, "attention_mask": np.ones_like(ids), **self._unused}
        vector = self._session.run(["sentence_embedding"], feed)[0][0]
        return vector / np.linalg.norm(vector)

    def near(self, text: str, limit: int) -> list[dict]:
        return self._table.near(self.vector(text), limit)


class MeaningSearch:
    """The engine, loaded once when it is first needed; a failure turns it off until ComfyUI restarts."""

    def __init__(self, folder: Callable[[], Path | None] = model_folder, load: Callable[[Path], object] = Engine):
        self._folder, self._load = folder, load
        self._lock = threading.Lock()
        self._engine = None
        self._failed = False

    def _ready(self):
        if self._engine is not None or self._failed:
            return self._engine
        with self._lock:
            if self._engine is None and not self._failed:
                folder = self._folder()
                if folder is None:  # asked again next time: the files may be put there while ComfyUI runs
                    return None
                try:
                    self._engine = self._load(folder)
                except Exception as exc:
                    self._failed = True
                    LOGGER.warning("tag search by meaning is off: %s: %s", type(exc).__name__, exc)
            return self._engine

    def near(self, query: str) -> list[dict]:
        """The general tags closest in meaning to a Korean phrase, best first; none for other text or without the model."""
        if not _SYLLABLE.search(query):
            return []
        text = " ".join(_COMPOSING.sub("", query.replace("_", " ")).split())
        letters = len(text.replace(" ", ""))
        if letters < MIN_LETTERS:
            if self._engine is None and not self._failed:
                threading.Thread(target=self._ready, name="aistudio-tag-search", daemon=True).start()
            return []
        engine = self._ready() if letters <= MAX_LETTERS else None
        if engine is None:
            return []
        try:
            return engine.near(text, studio_tags.NEAR_ROWS)
        except Exception as exc:
            LOGGER.warning("tag search by meaning failed for %r: %s: %s", text, type(exc).__name__, exc)
            return []


MEANING = MeaningSearch()


def search_tags(query: str, limit: int = studio_tags.DEFAULT_LIMIT) -> list[dict]:
    """Up to ``limit`` tags for ``query``: by letters, and for a Korean phrase by meaning too."""
    near = MEANING.near(query) if studio_tags.has_hangul(query) else []
    return studio_tags.mix_tags(query, near, limit) if near else studio_tags.search_tags(query, limit)

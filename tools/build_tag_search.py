# -*- coding: utf-8 -*-
"""Writes the files of the Anima studio's tag search by meaning into ``ComfyUI/models/tag_search``.

Download these first (Hugging Face), all into one folder:

- ``joykst96/danbooru-tags-embeddinggemma-2`` (dataset, CC BY 4.0): ``danbooru-tags-ko-embeddinggemma-2.parquet`` (385 MB)
- ``onnx-community/embeddinggemma-2-ONNX`` (Apache 2.0): ``onnx/model_quantized.onnx``, ``onnx/model_quantized.onnx_data``
  (314 MB), ``tokenizer.json`` (32 MB)

Written (read by the pack's ``studio_tag_meaning.py``):

- ``model.onnx``: the model with ``accuracy_level=4`` on its quantized multiplications.  Without that ONNX Runtime works them
  out in float: 216 ms a phrase instead of 28 on this PC, with the same answers (cosine 0.9998).
- ``model_quantized.onnx_data``, ``tokenizer.json``: copied as they are (model.onnx names the first).
- ``tags.npz``: the general tags (names, use counts, first Korean alias, description) and their vectors as float16.
- ``NOTICE.txt``: where the data comes from (its licence asks for it).

Run: ``venv\\Scripts\\python.exe tools\\build_tag_search.py <download folder> <ComfyUI>\\models\\tag_search``
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path
from typing import Iterator

INDEX = "danbooru-tags-ko-embeddinggemma-2.parquet"
MODEL = "model_quantized.onnx"
COPIED = ("model_quantized.onnx_data", "tokenizer.json")
GENERAL = 0
DIMENSIONS = 768
NOTICE = """tags.npz
  Adapted from "Danbooru tag definitions in English and Korean, with vector indexes" by joykst96
  https://huggingface.co/datasets/joykst96/danbooru-tags-embeddinggemma-2 (CC BY 4.0), which is based on
  "단보루 (danbooru) 태그 한글화" by mengod-hf
  https://huggingface.co/datasets/mengod-hf/danbooru-tags-kr (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/).
  Changes: general tags only, the first alias only, vectors stored as float16.

model.onnx, model_quantized.onnx_data, tokenizer.json
  google/embeddinggemma-2 (Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0), converted to ONNX by
  onnx-community: https://huggingface.co/onnx-community/embeddinggemma-2-ONNX
  Changes: accuracy_level=4 set on the MatMulNBits nodes of model.onnx.
"""


# ---------------------------------------------------------------------------------------------- the model file (protobuf)

def _read_number(data: bytes, at: int) -> tuple[int, int]:
    value = shift = 0
    while True:
        byte = data[at]
        at += 1
        value |= (byte & 0x7F) << shift
        shift += 7
        if byte < 0x80:
            return value, at


def _number(value: int) -> bytes:
    out = bytearray()
    while value > 0x7F:
        out.append(value & 0x7F | 0x80)
        value >>= 7
    out.append(value)
    return bytes(out)


def _block(field: int, payload: bytes) -> bytes:
    return _number(field << 3 | 2) + _number(len(payload)) + payload


def _fields(data: bytes) -> Iterator[tuple[int, bytes | None, bytes]]:
    """``(field number, payload of a length-delimited field or None, the field's own bytes)`` of a protobuf message."""
    at = 0
    while at < len(data):
        start = at
        key, at = _read_number(data, at)
        payload = None
        if key & 7 == 0:
            _, at = _read_number(data, at)
        elif key & 7 == 2:
            size, at = _read_number(data, at)
            payload = data[at:at + size]
            at += size
        elif key & 7 in (1, 5):
            at += 8 if key & 7 == 1 else 4
        else:
            raise ValueError(f"not an ONNX file: wire type {key & 7} at {start}")
        yield key >> 3, payload, data[start:at]


def fast_matmul(model: bytes) -> tuple[bytes, int]:
    """The ONNX file with ``accuracy_level=4`` (integer arithmetic) on every MatMulNBits node, and how many there were.

    ModelProto.graph = 7, GraphProto.node = 1, NodeProto.op_type = 4 / attribute = 5, AttributeProto.name = 1 / i = 3 / type = 20.
    """
    level = _block(5, _block(1, b"accuracy_level") + _number(3 << 3) + _number(4) + _number(20 << 3) + _number(2))
    count = 0
    out = []
    for field, payload, raw in _fields(model):
        if field == 7:
            graph = []
            for part, node, node_raw in _fields(payload):
                if part == 1 and any(number == 4 and value == b"MatMulNBits" for number, value, _ in _fields(node)):
                    node_raw = _block(1, node + level)
                    count += 1
                graph.append(node_raw)
            raw = _block(7, b"".join(graph))
        out.append(raw)
    return b"".join(out), count


# ------------------------------------------------------------------------------------------------------------ the table

def write_table(index: Path, target: Path) -> int:
    """``tags.npz`` from the parquet index; returns the number of tags."""
    import numpy as np
    import pyarrow.parquet as parquet

    table = parquet.read_table(index, columns=["tag", "category", "post_count", "definition_ko", "aliases", "vector"])
    table = table.filter(table["category"].to_numpy() == GENERAL).combine_chunks()
    vectors = table["vector"].combine_chunks().flatten().to_numpy().reshape(-1, DIMENSIONS)

    def lines(texts) -> "np.ndarray":
        return np.frombuffer("\n".join(" ".join((text or "").split()) for text in texts).encode("utf-8"), np.uint8)

    np.savez(
        target, names=lines(table["tag"].to_pylist()), counts=table["post_count"].to_numpy().astype(np.int32),
        labels=lines((aliases or [""])[0] for aliases in table["aliases"].to_pylist()),
        abouts=lines(table["definition_ko"].to_pylist()), vectors=vectors.astype(np.float16),
    )
    return len(vectors)


def build(source: Path, target: Path) -> None:
    missing = [name for name in (INDEX, MODEL, *COPIED) if not (source / name).is_file()]
    if missing:
        raise SystemExit(f"{source} 에 없는 파일: {', '.join(missing)}")
    target.mkdir(parents=True, exist_ok=True)
    model, nodes = fast_matmul((source / MODEL).read_bytes())
    if not nodes:
        raise SystemExit(f"{MODEL}: MatMulNBits 연산이 없음 (다른 모델 파일)")
    (target / "model.onnx").write_bytes(model)
    for name in COPIED:
        shutil.copyfile(source / name, target / name)
    tags = write_table(source / INDEX, target / "tags.npz")
    (target / "NOTICE.txt").write_text(NOTICE, encoding="utf-8")
    size = sum(path.stat().st_size for path in target.iterdir() if path.is_file())
    print(f"{target.resolve()}: 태그 {tags}개, 연산 {nodes}개 수정, {size / 1e6:.0f} MB")


def main() -> int:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    build(Path(sys.argv[1]), Path(sys.argv[2]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

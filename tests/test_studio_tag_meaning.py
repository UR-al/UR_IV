"""Anima studio prompt autocomplete, search by meaning (pack 1.38.0): the mix with the letter search, the lazy model, the builder."""
import importlib.util
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

from comfy_custom_nodes.ai_studio_forge_parity import studio_routes, studio_tag_meaning, studio_tags
from comfy_custom_nodes.ai_studio_forge_parity.studio_tag_meaning import MeaningSearch, TagTable
from comfy_custom_nodes.ai_studio_forge_parity.studio_tags import TagIndex

ROOT = Path(__file__).resolve().parents[1]
BUILDER = ROOT / "tools" / "build_tag_search.py"

# name, category, count, aliases, ko
ROWS = [
    ("wet_clothes", "0", "60000", "", "젖은옷|물에 젖은 옷"),
    ("wet_shirt", "0", "30000", "", "젖은 셔츠"),
    ("pee_stain", "0", "1800", "", "젖은 옷 얼룩"),
    ("hatsune_miku", "4", "300000", "miku", "하츠네 미쿠"),
    ("umbrella", "0", "90000", "", "우산"),
    ("holding_umbrella", "0", "50000", "", "우산 들기"),
    ("red_umbrella", "0", "5000", "", "빨간 우산"),
    ("blue_archive", "3", "200000", "", "블루 아카이브"),
]


def near(*names):
    return [{"name": name, "count": 7, "ko": f"{name} 라벨", "about": f"{name} 설명"} for name in names]


def names(results):
    return [item["name"] for item in results]


class MixTests(unittest.TestCase):
    def setUp(self):
        self.index = TagIndex(ROWS)

    def test_phrase_puts_the_same_words_first_then_three_prefix_hits_then_the_meaning(self):
        # "젖은 옷" is the word "젖은옷" of wet_clothes written with a space; pee_stain's word only starts with it
        results = self.index.mix("젖은 옷", near("wet_shirt", "wet_clothes", "swimsuit"), 12)
        self.assertEqual(names(results), ["wet_clothes", "pee_stain", "wet_shirt", "swimsuit"])
        self.assertEqual([bool(item.get("near")) for item in results], [False, False, True, True])

    def test_one_word_keeps_the_letter_order_and_puts_the_meaning_before_contains(self):
        results = self.index.mix("우산", near("parasol"), 12)
        self.assertEqual(names(results), ["umbrella", "holding_umbrella", "parasol", "red_umbrella"])

    def test_a_full_name_of_a_character_gets_no_meaning_rows(self):
        self.assertEqual(names(self.index.mix("하츠네 미쿠", near("aqua_necktie"), 12)), ["hatsune_miku"])

    def test_the_start_of_a_name_stays_above_the_meaning(self):
        self.assertEqual(names(self.index.mix("블루 아카", near("blue_halo"), 12)), ["blue_archive", "blue_halo"])

    def test_known_tags_keep_their_own_count_and_label_and_new_ones_bring_theirs(self):
        known, new = self.index.mix("비에 젖은 셔츠", near("wet_shirt", "soaked"), 12)
        self.assertEqual(known, {"name": "wet_shirt", "category": 0, "count": 30000, "ko": "젖은 셔츠", "near": True, "about": "wet_shirt 설명"})
        self.assertEqual(new, {"name": "soaked", "category": 0, "count": 7, "ko": "soaked 라벨", "near": True, "about": "soaked 설명"})

    def test_limit_and_at_most_eight_meaning_rows_before_the_rest(self):
        many = near(*[f"tag_{number}" for number in range(12)])
        self.assertEqual(len(self.index.mix("우산", many, 5)), 5)
        self.assertEqual(names(self.index.mix("우산", many, 30))[2:11], [*(f"tag_{number}" for number in range(8)), "red_umbrella"])

    def test_without_meaning_rows_the_letter_search_is_unchanged(self):
        for query in ("우산", "젖은 옷", "하츠네"):
            with self.subTest(query=query):
                self.assertEqual(self.index.mix(query, [], 12), self.index.search(query, 12))


class TableTests(unittest.TestCase):
    def table(self):
        vectors = np.array([[1, 0], [0.95, 0.3122], [0.5, 0.866]], np.float32)
        return TagTable(["rare", "common", "far"], [10, 1000000, 1000000], ["드문", "", "먼"], ["a", "b", "c"], vectors)

    def test_a_common_tag_passes_a_slightly_closer_rare_one_and_far_tags_are_left_out(self):
        rows = self.table().near(np.array([1, 0], np.float32), 8)
        self.assertEqual(names(rows), ["common", "rare"])  # far scores 0.5, under MIN_SCORE
        self.assertEqual(rows[1], {"name": "rare", "count": 10, "ko": "드문", "about": "a"})

    def test_limit(self):
        self.assertEqual(len(self.table().near(np.array([1, 0], np.float32), 1)), 1)


class FakeEngine:
    def __init__(self):
        self.asked = []

    def near(self, text, limit):
        self.asked.append(text)
        return near("swimsuit")


class MeaningSearchTests(unittest.TestCase):
    def search(self, engine=None, *, files=True):
        engine = engine or FakeEngine()
        loads = []

        def load(folder):
            loads.append(folder)
            return engine

        found = MeaningSearch(lambda: Path("models/tag_search") if files else None, load)
        return found, engine, loads

    def test_only_korean_phrases_of_two_letters_to_forty_are_asked(self):
        found, engine, _ = self.search()
        for text in ("wet clothes", "옷", "젖ㅇ", "", "ㅋㅋㅋ", "비" * 41):
            with self.subTest(text=text):
                self.assertEqual(found.near(text), [])
        self.assertEqual(engine.asked, [])
        self.assertEqual(names(found.near("젖은 옷")), ["swimsuit"])

    def test_a_letter_still_being_composed_is_not_part_of_the_question(self):
        found, engine, _ = self.search()
        found.near("젖은 옷ㅇ")
        found.near("비에_젖은  옷 ㅇ")
        self.assertEqual(engine.asked, ["젖은 옷", "비에 젖은 옷"])

    def test_without_the_files_nothing_is_loaded(self):
        found, _, loads = self.search(files=False)
        self.assertEqual(found.near("젖은 옷"), [])
        self.assertEqual(loads, [])

    def test_one_load_for_many_threads_and_the_first_syllable_starts_it(self):
        found, _, loads = self.search()
        self.assertEqual(found.near("젖"), [])
        threads = [threading.Thread(target=found.near, args=("젖은 옷",)) for _ in range(8)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(len(loads), 1)

    def test_a_model_that_does_not_load_is_reported_once_and_the_letter_search_goes_on(self):
        calls = []

        def load(folder):
            calls.append(folder)
            raise ImportError("onnxruntime")

        found = MeaningSearch(lambda: Path("x"), load)
        with self.assertLogs("ai_studio_forge_parity", "WARNING") as log:
            self.assertEqual(found.near("젖은 옷"), [])
            self.assertEqual(found.near("젖은 셔츠"), [])
        self.assertEqual((len(calls), len(log.records)), (1, 1))

    def test_a_question_that_fails_gives_no_rows(self):
        engine = FakeEngine()
        engine.near = mock.Mock(side_effect=RuntimeError("bad"))
        found, _, _ = self.search(engine)
        with self.assertLogs("ai_studio_forge_parity", "WARNING"):
            self.assertEqual(found.near("젖은 옷"), [])


class RouteTests(unittest.TestCase):
    def ask(self, query, rows):
        with mock.patch.object(studio_tags, "_default", TagIndex(ROWS)), \
                mock.patch.object(studio_tag_meaning.MEANING, "near", return_value=rows) as asked:
            return studio_routes.handle_tags({"q": query}), asked

    def test_korean_goes_through_the_meaning_search(self):
        (status, payload), asked = self.ask("젖은 옷", near("swimsuit"))
        self.assertEqual((status, names(payload["items"])), (200, ["wet_clothes", "pee_stain", "swimsuit"]))
        asked.assert_called_once_with("젖은 옷")

    def test_without_the_model_the_answer_is_the_letter_search(self):
        (_, payload), _ = self.ask("우산", [])
        self.assertEqual(payload["items"], TagIndex(ROWS).search("우산"))

    def test_english_never_asks_the_model(self):
        (_, payload), asked = self.ask("wet", near("swimsuit"))
        self.assertEqual(names(payload["items"]), ["wet_clothes", "wet_shirt"])
        asked.assert_not_called()

    def test_importing_the_pack_loads_no_model_library(self):
        source = Path(studio_tag_meaning.__file__).read_text(encoding="utf-8")
        for line in source.splitlines():
            if line.startswith(("import ", "from ")):
                self.assertNotRegex(line, "onnxruntime|tokenizers|torch|numpy")


def _field(number, payload):
    return bytes([number << 3 | 2, len(payload)]) + payload


class BuilderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location("build_tag_search", BUILDER)
        cls.builder = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.builder)

    def test_fast_matmul_marks_only_the_quantized_nodes_and_keeps_every_other_byte(self):
        matmul, other = _field(4, b"MatMulNBits"), _field(4, b"Reshape")
        head, tail = b"\x08\x0a", _field(8, b"opset")
        model = head + _field(7, _field(1, matmul) + _field(1, other) + _field(2, b"graph")) + tail
        mark = _field(5, _field(1, b"accuracy_level") + b"\x18\x04" + b"\xa0\x01\x02")
        expected = head + _field(7, _field(1, matmul + mark) + _field(1, other) + _field(2, b"graph")) + tail
        self.assertEqual(self.builder.fast_matmul(model), (expected, 1))

    def test_table_round_trip_keeps_general_tags_only(self):
        import pyarrow as pa
        import pyarrow.parquet as pq

        vectors = np.eye(3, 768, dtype=np.float32)
        table = pa.table({
            "tag": ["wet_clothes", "hatsune_miku", "^_^"], "category": pa.array([0, 4, 0], pa.int8()),
            "post_count": pa.array([63620, 9, 40], pa.int32()), "definition_ko": ["물에 젖은\n옷임.", "x", None],
            "aliases": [["젖은옷", "젖은 의상"], ["미쿠"], []],
            "vector": pa.FixedSizeListArray.from_arrays(pa.array(vectors.ravel()), 768),
        })
        with tempfile.TemporaryDirectory() as folder:
            source, target = Path(folder) / "ko.parquet", Path(folder) / "tags.npz"
            pq.write_table(table, source)
            self.assertEqual(self.builder.write_table(source, target), 2)
            read = TagTable.from_file(target)
        self.assertEqual(read.names, ["wet_clothes", "^_^"])
        self.assertEqual(read.near(vectors[0], 8), [{"name": "wet_clothes", "count": 63620, "ko": "젖은옷", "about": "물에 젖은 옷임."}])
        self.assertEqual(read.near(vectors[2], 8), [{"name": "^_^", "count": 40, "ko": "", "about": ""}])


if __name__ == "__main__":
    unittest.main()

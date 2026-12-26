"""CPU-only unit tests for CAFormer CPU/unload, WD SwinV2, PixAI v0.9, prompt extractor, and chat_generation upgrades."""

from __future__ import annotations

import base64
import json
import math
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import numpy as np
from PIL import Image

from core.chat_generation import (
    MAX_REFERENCE_IMAGES,
    SUPPORTED_IMAGE_FAMILIES,
    GenerationPlan,
    MediaGenerationJob,
    plan_chat_generation,
)
from core.image_captioning import CAFormerTagger
from core.llm_providers import LLMResponse, OpenAIProvider, ProviderRegistry
from core.taggers import (
    CAFormerBackend,
    PixAITaggerBackend,
    WDSwinV2Backend,
    extract_generation_prompt,
    get_tagger,
    list_taggers,
    preprocess_pixai_image,
    preprocess_wd_image,
)


def _logit(prob: float) -> float:
    return math.log(prob / (1.0 - prob))


def _make_image(path: Path, size: tuple[int, int] = (64, 32), color=(255, 0, 0)) -> Path:
    Image.new("RGB", size, color).save(path)
    return path


def _png_data_url(color="blue") -> str:
    buf = BytesIO()
    Image.new("RGB", (8, 8), color).save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


class _MockOnnxInput:
    def __init__(self, name="input", shape=(1, 3, 448, 448)):
        self.name = name
        self.shape = shape


class _MockOnnxOutput:
    def __init__(self, name="logits", shape=(1, 4)):
        self.name = name
        self.shape = shape


class _MockOnnxSession:
    def __init__(self, values, *, input_name="input", input_shape=(1, 3, 448, 448), output_name="logits"):
        self.input_name = input_name
        self.input_shape = input_shape
        self.output_name = output_name
        self.array = np.asarray([values], dtype=np.float32)
        self.feeds: list[dict[str, np.ndarray]] = []
        self.closed = False

    def get_inputs(self):
        return [_MockOnnxInput(self.input_name, self.input_shape)]

    def get_outputs(self):
        return [_MockOnnxOutput(self.output_name, self.array.shape)]

    def run(self, _outputs, feed):
        self.feeds.append(feed)
        return [self.array]

    def close(self):
        self.closed = True


class CAFormerCpuAndUnloadTests(unittest.TestCase):
    def tearDown(self):
        CAFormerTagger.unload_all_sessions()

    def _make_caformer_dir(self, root: Path) -> Path:
        root.mkdir(parents=True, exist_ok=True)
        (root / "model.onnx").write_bytes(b"onnx")
        (root / "preprocess.json").write_text("{}", encoding="utf-8")
        (root / "selected_tags.csv").write_text(
            "name,category,best_threshold\n1girl,0,0.35\nblue_hair,0,0.35\nchar_a,4,0.50\n",
            encoding="utf-8",
        )
        return root

    def test_caformer_defaults_to_cpu_and_unloads_session_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            model_dir = self._make_caformer_dir(root / "Editor_models" / "caformer_s18.dbv4-full")
            image_path = _make_image(root / "img.png")

            created_sessions: list[_MockOnnxSession] = []
            session_kwargs: list[dict] = []

            class _FakeSessionOptions:
                intra_op_num_threads = 0
                inter_op_num_threads = 0

            class _FakeOrt:
                SessionOptions = _FakeSessionOptions

                @staticmethod
                def get_available_providers():
                    return ["CUDAExecutionProvider", "CPUExecutionProvider"]

                @staticmethod
                def InferenceSession(_path, **kwargs):
                    session_kwargs.append(kwargs)
                    sess = _MockOnnxSession(
                        [_logit(0.92), _logit(0.81), _logit(0.75)],
                        input_name="image",
                        input_shape=(1, 3, 384, 384),
                    )
                    created_sessions.append(sess)
                    return sess

            with mock.patch("core.image_captioning.importlib.import_module", return_value=_FakeOrt):
                backend = CAFormerBackend(search_roots=[root / "Editor_models"])
                self.assertEqual(backend.discover_model(), model_dir.resolve())
                result = backend.tag_image(image_path, device="cpu", unload_after=True)

            self.assertEqual(result.tagger, "caformer")
            self.assertEqual(result.device, "cpu")
            self.assertTrue(result.unloaded)
            self.assertEqual(result.tag_names, ("1girl", "blue_hair", "char_a"))
            self.assertEqual(session_kwargs[0]["providers"], ["CPUExecutionProvider"])
            self.assertLessEqual(session_kwargs[0]["sess_options"].intra_op_num_threads, 4)
            self.assertEqual(len(CAFormerTagger._SESSION_CACHE), 0)
            self.assertTrue(created_sessions[0].closed)


class WDSwinV2BackendTests(unittest.TestCase):
    def _make_wd_dir(self, folder: Path) -> Path:
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "model.onnx").write_bytes(b"wd-onnx")
        (folder / "selected_tags.csv").write_text(
            "tag_id,name,category,count\n"
            "0,general_rating,9,100\n"
            "1,1girl,0,900\n"
            "2,red_dress,0,500\n"
            "3,hatsune_miku,4,400\n",
            encoding="utf-8",
        )
        return folder

    def test_wd_preprocessing_bgr_nhwc_white_square_pad(self):
        with tempfile.TemporaryDirectory() as tmp:
            img = _make_image(Path(tmp) / "wide.png", size=(100, 50), color=(255, 0, 0))
            tensor = preprocess_wd_image(img, size=448, layout="NHWC")

        self.assertEqual(tensor.shape, (1, 448, 448, 3))
        self.assertEqual(tensor.dtype, np.float32)
        # Center is red -> in BGR that is (B=0, G=0, R=255).
        self.assertAlmostEqual(float(tensor[0, 224, 224, 0]), 0.0, delta=1.0)
        self.assertAlmostEqual(float(tensor[0, 224, 224, 2]), 255.0, delta=1.0)
        # Top edge is white square padding -> (255, 255, 255).
        self.assertAlmostEqual(float(tensor[0, 0, 224, 0]), 255.0, delta=1.0)
        self.assertAlmostEqual(float(tensor[0, 0, 224, 1]), 255.0, delta=1.0)

    def test_wd_discovers_strips_character_and_rating_by_default_and_unloads(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            model_dir = self._make_wd_dir(root / "models" / "taggers" / "wd-v1-4-swinv2-tagger-v2")
            img = _make_image(root / "sample.png")
            sessions: list[_MockOnnxSession] = []

            def factory(_path):
                sess = _MockOnnxSession(
                    [0.99, 0.95, 0.62, 0.91],
                    input_name="input_1",
                    input_shape=(1, 448, 448, 3),
                )
                sessions.append(sess)
                return sess

            backend = WDSwinV2Backend(search_roots=[root / "models" / "taggers"], session_factory=factory)
            self.assertEqual(backend.discover_model(), model_dir.resolve())

            default_res = backend.tag_image(img)
            self.assertEqual(default_res.tag_names, ("1girl", "red_dress"))
            self.assertTrue(default_res.unloaded)
            self.assertEqual(default_res.device, "cpu")
            self.assertTrue(sessions[0].closed)
            self.assertIsNone(backend._session)

            full_res = backend.tag_image(img, include_characters=True, include_rating=True)
            self.assertEqual(full_res.tag_names, ("general_rating", "1girl", "hatsune_miku", "red_dress"))
            self.assertTrue(sessions[1].closed)


class PixAITaggerBackendTests(unittest.TestCase):
    def test_pixai_preprocessing_is_448_rgb_minus_one_to_plus_one(self):
        with tempfile.TemporaryDirectory() as tmp:
            img = _make_image(Path(tmp) / "red.png", size=(32, 32), color=(255, 0, 0))
            tensor = preprocess_pixai_image(img)

        self.assertEqual(tensor.shape, (1, 3, 448, 448))
        self.assertEqual(tensor.dtype, np.float32)
        self.assertAlmostEqual(float(tensor[0, 0, 100, 100]), 1.0, places=4)
        self.assertAlmostEqual(float(tensor[0, 1, 100, 100]), -1.0, places=4)
        self.assertAlmostEqual(float(tensor[0, 2, 100, 100]), -1.0, places=4)

    def test_pixai_json_tag_map_categories_sigmoid_and_auto_unload(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            model_dir = root / "Editor_models" / "pixai-tagger-v0.9"
            model_dir.mkdir(parents=True, exist_ok=True)
            (model_dir / "model.onnx").write_bytes(b"pixai-onnx")
            (model_dir / "tags_v0.9_13k.json").write_text(
                json.dumps(
                    {
                        "tag_map": {
                            "1girl": 0,
                            "starry_sky": 1,
                            "frieren": 2,
                            "sousou_no_frieren": 3,
                        },
                        "tag_split": {
                            "gen_tag_count": 2,
                            "character_tag_count": 1,
                        },
                    }
                ),
                encoding="utf-8",
            )
            img = _make_image(root / "scene.png")
            sessions: list[_MockOnnxSession] = []

            def factory(_path):
                sess = _MockOnnxSession(
                    [_logit(0.95), _logit(0.20), _logit(0.90), _logit(0.75)],
                    input_name="input",
                    input_shape=(1, 3, 448, 448),
                )
                sessions.append(sess)
                return sess

            backend = PixAITaggerBackend(search_roots=[root / "Editor_models"], session_factory=factory)
            self.assertEqual(backend.discover_model(), model_dir.resolve())

            res = backend.tag_image(img)
            self.assertEqual(res.tagger, "pixai")
            self.assertEqual(res.tag_names, ("1girl", "frieren", "sousou_no_frieren"))
            self.assertEqual([t.name for t in res.by_category["general"]], ["1girl"])
            self.assertEqual([t.name for t in res.by_category["character"]], ["frieren"])
            self.assertEqual([t.name for t in res.by_category["copyright"]], ["sousou_no_frieren"])
            self.assertTrue(res.unloaded)
            self.assertTrue(sessions[0].closed)

            no_ip = backend.tag_image(img, include_characters=False, include_copyright=False)
            self.assertEqual(no_ip.tag_names, ("1girl",))

    def test_pixai_also_supports_selected_tags_csv_and_hf_cache_discovery(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            snap = root / "models--pixai-labs--pixai-tagger-v0.9" / "snapshots" / "rev1"
            snap.mkdir(parents=True, exist_ok=True)
            (snap / "model.onnx").write_bytes(b"pixai-onnx")
            (snap / "selected_tags.csv").write_text(
                "name,category\n1boy,0\nvocaloid,3\nlen,4\n",
                encoding="utf-8",
            )
            img = _make_image(root / "sample.png")
            backend = PixAITaggerBackend(
                search_roots=[root],
                session_factory=lambda _: _MockOnnxSession([_logit(0.8), _logit(0.7), _logit(0.9)]),
            )
            self.assertEqual(backend.discover_model(), snap.resolve())
            res = backend.tag_image(img)
            self.assertEqual(res.tag_names, ("len", "1boy", "vocaloid"))

    def test_pixai_and_wd_enforce_cpu_only_max_4_threads_via_ort(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pixai_dir = root / "pixai"
            pixai_dir.mkdir()
            (pixai_dir / "model.onnx").write_bytes(b"onnx")
            (pixai_dir / "tag_mapping.json").write_text(
                json.dumps({"0": {"name": "1girl", "category": "general"}, "1": {"name": "miku", "category": "character"}}),
                encoding="utf-8",
            )
            wd_dir = root / "wd"
            wd_dir.mkdir()
            (wd_dir / "model.onnx").write_bytes(b"onnx")
            (wd_dir / "selected_tags.csv").write_text("name,category\n1girl,0\nchar_x,4\n", encoding="utf-8")
            img = _make_image(root / "img.png")

            seen_kwargs = []
            seen_sessions = []

            class _FakeOpts:
                intra_op_num_threads = 0
                inter_op_num_threads = 0

            class _FakeOrt:
                SessionOptions = _FakeOpts

                @staticmethod
                def InferenceSession(_path, **kwargs):
                    seen_kwargs.append(kwargs)
                    sess = _MockOnnxSession([0.9, 0.9], input_shape=(1, 3, 448, 448))
                    seen_sessions.append(sess)
                    return sess

            with mock.patch("core.taggers.base.importlib.import_module", return_value=_FakeOrt):
                p_res = PixAITaggerBackend(model_dir=pixai_dir, max_cpu_threads=16).tag_image(img, device="cuda")
                w_res = WDSwinV2Backend(model_dir=wd_dir, max_cpu_threads=16).tag_image(img, device="cuda")

            self.assertEqual(p_res.device, "cpu")
            self.assertEqual(w_res.device, "cpu")
            self.assertEqual(len(seen_kwargs), 2)
            for kw in seen_kwargs:
                self.assertEqual(kw["providers"], ["CPUExecutionProvider"])
                self.assertEqual(kw["sess_options"].intra_op_num_threads, 4)
                self.assertEqual(kw["sess_options"].inter_op_num_threads, 1)
            for sess in seen_sessions:
                self.assertTrue(sess.closed)


class PromptExtractorEndToEndTests(unittest.TestCase):
    def _make_pixai_backend(self, root: Path):
        model_dir = root / "pixai-tagger-v0.9"
        model_dir.mkdir(parents=True, exist_ok=True)
        (model_dir / "model.onnx").write_bytes(b"pixai")
        (model_dir / "tags_v0.9_13k.json").write_text(
            json.dumps({"tag_map": {"1girl": 0, "rain": 1}, "tag_split": {"gen_tag_count": 2, "character_tag_count": 0}}),
            encoding="utf-8",
        )
        sessions = []

        def factory(_path):
            sess = _MockOnnxSession([_logit(0.95), _logit(0.80)], input_shape=(1, 3, 448, 448))
            sessions.append(sess)
            return sess

        return PixAITaggerBackend(model_dir=model_dir, session_factory=factory), sessions

    def test_end_to_end_fast_and_detailed_modes_across_all_families(self):
        replies = {
            "anima": {
                "prompt": "1girl, rain, wet_hair, masterpiece",
                "negative_prompt": "worst quality",
                "style_tags": ["anime"],
                "aspect_ratio": "2:3",
                "summary": "Girl in rain",
            },
            "moss": {
                "prompt": "A young woman stands in gentle rain under streetlights.",
                "negative_prompt": "blurry",
                "lighting": "cool streetlamp reflections",
                "composition": "medium shot",
                "aspect_ratio": "3:4",
            },
            "krea2": {
                "prompt": "Raindrops glisten on glass beside a lone figure at dusk.",
                "camera": "35mm cinematic",
                "mood": "melancholic blue",
                "aspect_ratio": "3:2",
            },
            "qwen": {
                "prompt": "A girl holding a clear umbrella in falling rain.",
                "edit_instruction": "",
                "negative_prompt": "extra fingers",
                "aspect_ratio": "1:1",
            },
            "h3": {
                "prompt": "Rain falls steadily while the girl tilts her umbrella toward the sky.",
                "camera_motion": "slow tilt up",
                "subject_motion": "umbrella tilt and falling rain",
                "duration_sec": 5,
                "aspect_ratio": "16:9",
            },
        }

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            image_path = _make_image(root / "rain.png", size=(64, 64))

            for family, expected in replies.items():
                for mode in ("fast", "detailed"):
                    with self.subTest(family=family, mode=mode):
                        tagger, sessions = self._make_pixai_backend(root)
                        captured_requests = []

                        class _StubLLM:
                            info = OpenAIProvider.info

                            def list_models(self, **_kw):
                                return ["stub"]

                            def get_model_info(self, *_a, **_kw):
                                return {}

                            def stream_chat(self, req, **_kw):
                                captured_requests.append(req)
                                return LLMResponse(
                                    content=json.dumps(expected, ensure_ascii=False),
                                    done_reason="stop",
                                    provider="openai",
                                    model="gpt-4.1",
                                )

                        stages = []
                        res = extract_generation_prompt(
                            image_path,
                            family,
                            mode=mode,
                            provider="openai",
                            model="gpt-4.1",
                            instruction="Focus on rain lighting",
                            tagger=tagger,
                            llm_registry=ProviderRegistry(providers={"openai": _StubLLM()}),
                            on_progress=stages.append,
                        )
                        self.assertTrue(res.ok)
                        self.assertFalse(res.stopped)
                        self.assertEqual(res.prompt, expected["prompt"])
                        self.assertEqual([t.name for t in res.tags], ["1girl", "rain"])
                        self.assertEqual(
                            [s["label"] for s in stages],
                            ["모델 준비", "이미지 태그 분석", "프롬프트 작성", "완료"],
                        )
                        self.assertTrue(sessions[0].closed)
                        sent_msg = captured_requests[0].messages[0]
                        self.assertIn("1girl, rain", sent_msg["content"])
                        self.assertIn("Focus on rain lighting", sent_msg["content"])
                        if mode == "detailed":
                            self.assertEqual(len(sent_msg.get("images") or []), 1)
                        else:
                            self.assertNotIn("images", sent_msg)

    def test_cancellation_stops_before_llm_and_tagger_registry_helpers(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            image_path = _make_image(root / "cancel.png")
            tagger, sessions = self._make_pixai_backend(root)
            stop_flag = {"stopped": False}
            llm_called = {"count": 0}

            class _FailIfCalledLLM:
                info = OpenAIProvider.info

                def list_models(self, **_kw):
                    return []

                def get_model_info(self, *_a, **_kw):
                    return {}

                def stream_chat(self, *_a, **_kw):
                    llm_called["count"] += 1
                    raise AssertionError("LLM must not be called after cancellation")

            def on_progress(event):
                if event["stage"] == "tagging":
                    stop_flag["stopped"] = True

            res = extract_generation_prompt(
                image_path,
                "anima",
                tagger=tagger,
                provider="openai",
                llm_registry=ProviderRegistry(providers={"openai": _FailIfCalledLLM()}),
                on_progress=on_progress,
                should_stop=lambda: stop_flag["stopped"],
            )
            self.assertTrue(res.stopped)
            self.assertFalse(res.ok)
            self.assertEqual(llm_called["count"], 0)
            self.assertTrue(sessions[0].closed)

            listed = list_taggers(search_roots=[root])
            self.assertEqual([item["id"] for item in listed], ["pixai", "wd_swinv2", "caformer"])
            self.assertTrue(next(item for item in listed if item["id"] == "pixai")["available"])
            self.assertIsInstance(get_tagger("wd_swinv2"), WDSwinV2Backend)


class MultiFamilyAndExtractChatGenerationTests(unittest.TestCase):
    def test_all_six_image_families_and_up_to_four_reference_images_supported(self):
        self.assertEqual(
            SUPPORTED_IMAGE_FAMILIES,
            frozenset({"current", "anima", "moss", "krea2", "qwen", "sdxl"}),
        )
        for family in sorted(SUPPORTED_IMAGE_FAMILIES):
            plan = plan_chat_generation(
                {
                    "generation": {"mode": "image", "family": family},
                    "messages": [{"role": "user", "content": "a portrait"}],
                }
            )
            self.assertEqual(plan.family, family)

        four_refs = [_png_data_url("red"), _png_data_url("green"), _png_data_url("blue"), _png_data_url("white")]
        plan = plan_chat_generation(
            {
                "generation": {"mode": "image", "family": "qwen"},
                "messages": [{"role": "user", "content": "merge all four", "images": four_refs}],
            }
        )
        self.assertEqual(len(plan.images), MAX_REFERENCE_IMAGES)
        self.assertEqual(plan.image, four_refs[0])

        job = MediaGenerationJob("qwen-multi", plan)
        prepared = job.prepare_creator({})
        self.assertEqual(prepared["mode"], "qwen_composite")
        self.assertEqual(len(prepared["sourcePaths"]), 4)
        self.assertEqual(prepared["sourcePath"], prepared["sourcePaths"][0])
        for p in prepared["sourcePaths"]:
            self.assertTrue(Path(p).is_file())
        job.close()
        for p in prepared["sourcePaths"]:
            self.assertFalse(Path(p).exists())

        with self.assertRaisesRegex(ValueError, "최대 4장"):
            plan_chat_generation(
                {
                    "generation": {"mode": "image", "family": "qwen"},
                    "messages": [{"role": "user", "content": "too many", "images": four_refs + [_png_data_url()]}],
                }
            )

    def test_extract_prompt_mode_and_auto_intent_preserve_existing_chat_routing(self):
        ref = _png_data_url("red")
        explicit = plan_chat_generation(
            {
                "generation": {
                    "mode": "extract_prompt",
                    "family": "moss",
                    "extractMode": "detailed",
                    "tagger": "pixai",
                },
                "messages": [{"role": "user", "content": "", "images": [ref]}],
            }
        )
        self.assertEqual(explicit.kind, "extract_prompt")
        self.assertEqual(explicit.family, "moss")
        self.assertEqual(explicit.extract_mode, "detailed")
        self.assertEqual(explicit.tagger, "pixai")
        self.assertEqual(explicit.image, ref)

        with self.assertRaisesRegex(ValueError, "첨부"):
            plan_chat_generation(
                {
                    "generation": {"mode": "extract_prompt", "family": "anima"},
                    "messages": [{"role": "user", "content": "extract"}],
                }
            )

        auto_extract = plan_chat_generation(
            {
                "generation": {"mode": "auto"},
                "messages": [{"role": "user", "content": "이 이미지에서 프롬프트 추출해줘", "images": [ref]}],
            }
        )
        self.assertIsNotNone(auto_extract)
        self.assertEqual(auto_extract.kind, "extract_prompt")

        # Existing chat discussion without image stays None.
        self.assertIsNone(
            plan_chat_generation(
                {"messages": [{"role": "user", "content": "고양이 이미지용 프롬프트를 작성해줘"}]}
            )
        )
        # GenerationPlan direct construction keeps image/images synchronized.
        direct = GenerationPlan(kind="image", family="qwen", prompt="hi", images=("a.png", "b.png"))
        self.assertEqual(direct.image, "a.png")
        self.assertEqual(direct.images, ("a.png", "b.png"))


if __name__ == "__main__":
    unittest.main()

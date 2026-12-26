"""CPU integration tests of the workspace worker with an in-memory ComfyUI server."""
import base64
import io
import tempfile
import unittest
from pathlib import Path

from PIL import Image

from backends.base import GenerationResult
from core.comfy_workflows import build_family_workflow
from core.generation_family import WORKSPACE_FAMILIES
from core.workspace_generation import run_workspace_generation, validated_workspace_params


def png(color):
    stream = io.BytesIO()
    Image.new("RGBA", (128, 128), color).save(stream, format="PNG")
    return stream.getvalue()


class MemoryBackend:
    def __init__(self, family, mode, **preview):
        built = build_family_workflow(family, mode, {"prompt": "preview", **preview})
        self.nodes = dict.fromkeys(built.required_node_types, {})
        self.files = {}
        self.graphs = []
        self.backend_type = "comfyui"

    def get_backend_type(self):
        return self.backend_type

    def get_object_info(self):
        return self.nodes

    def upload_media(self, data, name, mime):
        self.files[name] = bytes(data)
        return name

    def run_workflow(self, graph, callback):
        self.graphs.append(graph)
        return GenerationResult(success=True, image_data=png((4, 5, len(self.graphs), 255)))


def payload(family, **options):
    return {
        "_workspace_params": validated_workspace_params({"workspace_family": family, **options}),
        "prompt": "garden", "negative_prompt": "noise", "seed": 41, "steps": 8,
        "cfg_scale": 2.0, "width": 512, "height": 512,
    }


class WorkspaceGenerationTests(unittest.TestCase):
    def test_snapref_v3_mix_keeps_both_identities_ahead_of_styles_and_preserves_strengths(self):
        with tempfile.TemporaryDirectory() as directory:
            files = [Path(directory, f"ref{i}.png") for i in range(4)]
            for index, path in enumerate(files):
                path.write_bytes(png((10 + index, 42, 7, 255)))
            backend = MemoryBackend("anima", "reference", reference_engine="snapref_mix",
                                    reference_images=[path.name for path in files])
            adapter = r"ANIMA\snapref_v3-3.8B__52b.safetensors"
            backend.nodes["SnapRefMixSockets"] = {"input": {
                "required": {"adapter": [[adapter, "ANIMA\\snapref_v3.safetensors"]]},
                "optional": {"two_characters": ["BOOLEAN"]},
            }}
            job = payload("anima", reference_images=list(map(str, files)), reference_engine="snapref_mix",
                          snapref_mode="cs", two_characters=True, reference_strength=0.9, style_strength=0.45,
                          reference_fidelity=0.75)
            self.assertTrue(run_workspace_generation(backend, "t2i", job).success)
            graph = backend.graphs[0]
            ref, = [n["inputs"] for n in graph.values() if n["class_type"] == "SnapRefMixSockets"]
            self.assertTrue(ref["two_characters"])
            self.assertEqual((ref["character_mode"], ref["character_strength"], ref["style_strength"], ref["fidelity"]),
                             ("Character & Style", 0.9, 0.45, 0.75))
            self.assertEqual(ref["adapter"], "ANIMA\\snapref_v3.safetensors")
            for slot, path in zip(("character", "character_2", "style", "style_2"), files):
                image = graph[ref[slot][0]]["inputs"]["image"]
                self.assertEqual(backend.files[image], path.read_bytes())

    def test_text_to_image_dispatches_every_workspace(self):
        for family in WORKSPACE_FAMILIES:
            with self.subTest(family=family):
                backend = MemoryBackend(family, "t2i")
                result = run_workspace_generation(backend, "t2i", payload(family))
                self.assertTrue(result.success)
                self.assertEqual(len(backend.graphs), 1)
                self.assertEqual(result.info["generation_family"], family)
                self.assertEqual(result.info["seed"], 41)

    def test_sequential_boxes_each_receive_their_caption_and_denoise(self):
        # The transparent source pixel carries nonzero hidden RGB. Comparing RGBA bytes
        # catches compositing implementations that discard this color during the round trip.
        source_pixel = (27, 83, 99, 0)
        original = png(source_pixel)
        rect = {"x": 2, "y": 4, "width": 15, "height": 12}
        protect = {"x": 5, "y": 7, "width": 3, "height": 3}
        boxes = [{**rect, "caption": "red coat", "denoise": .4},
                 {**rect, "x": 45, "caption": "blue boots", "denoise": .8}]
        for family in WORKSPACE_FAMILIES:
            with self.subTest(family=family):
                backend = MemoryBackend(family, "regional_edit", input_image="src.png",
                                        region_boxes=[rect], protected_boxes=[protect],
                                        width=512, height=512, source_size=(128, 128))
                job = {**payload(family), "init_images": [base64.b64encode(original).decode("ascii")],
                       "_inpaint_edit": {"region_boxes": boxes, "protected_boxes": [protect]}}
                result = run_workspace_generation(backend, "i2i", job)
                self.assertEqual(len(backend.graphs), 2)
                for box, graph in zip(boxes, backend.graphs):
                    nodes = [n["inputs"] for n in graph.values()]
                    self.assertTrue(any(box["caption"] in n.values() for n in nodes))
                    self.assertTrue(any(n.get("denoise") == box["denoise"] for n in nodes))
                with Image.open(io.BytesIO(result.image_data)) as final:
                    self.assertEqual(final.getpixel((5, 7)), source_pixel)
                    self.assertEqual(final.getpixel((8, 10)), (4, 5, 2, 255))
                self.assertEqual(len(backend.files), 2)

    def test_reference_upload_preserves_order_and_png_bytes(self):
        colors = [(77, n, 23, 17) for n in range(4)]
        with tempfile.TemporaryDirectory() as directory:
            files = [Path(directory, f"{i}.png") for i in range(4)]
            for path, color in zip(files, colors):
                path.write_bytes(png(color))
            backend = MemoryBackend("qwen", "multi", reference_images=[p.name for p in files])
            result = run_workspace_generation(backend, "t2i", payload("qwen", reference_images=list(map(str, files))))
            self.assertTrue(result.success)
            images = [node["inputs"]["image"] for node in backend.graphs[0].values() if node["class_type"] == "LoadImage"]
            self.assertEqual([backend.files[name] for name in images], [png(color) for color in colors])

    def test_unsupported_backend_or_missing_lanpaint_never_submits(self):
        backend = MemoryBackend("sdxl", "t2i")
        backend.backend_type = "webui"
        with self.assertRaisesRegex(ValueError, "ComfyUI"):
            run_workspace_generation(backend, "t2i", payload("sdxl"))
        backend.backend_type = "comfyui"
        with self.assertRaisesRegex(ValueError, "LanPaint"):
            run_workspace_generation(backend, "i2i", {**payload("sdxl"), "_inpaint_edit": {"lanpaint": True}})
        self.assertFalse(backend.graphs)

    def test_reference_alpha_can_be_disabled_without_modifying_original(self):
        source = png((19, 20, 21, 0))
        with tempfile.TemporaryDirectory() as directory:
            ref = Path(directory, "source.png")
            ref.write_bytes(source)
            backend = MemoryBackend("sdxl", "reference", reference_images=["source.png"])
            result = run_workspace_generation(backend, "t2i", payload("sdxl", reference_images=[str(ref)],
                                                                      preserve_alpha=False))
            self.assertTrue(result.success)
            uploaded, = backend.files.values()
            with Image.open(io.BytesIO(uploaded)) as image:
                self.assertEqual(image.mode, "RGB")
                self.assertEqual(image.getpixel((0, 0)), (19, 20, 21))
            self.assertEqual(ref.read_bytes(), source)

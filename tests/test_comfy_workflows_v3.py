"""CPU-only regressions for the public workspace builder and its API prompts."""
import json
import tempfile
import unittest
from pathlib import Path

from core.comfy_workflows import build_family_workflow
from core.comfy_workflows.graph import WorkflowGraph, resolve_installed_model
from core.comfy_workflows.shared_edits import ProtectedBox, RegionEditBox
from tests._optional_deps import load_torch, requires_torch
from core.model_capabilities import (
    AccelerationPolicy, check_family_availability, get_family_capabilities,
    list_workspace_families,
)


IMAGE_FAMILIES = ("anima", "moss", "krea2", "qwen", "sdxl")
FOUR_IMAGES = ["person.jpg", "coat.jpg", "scene.jpg", "palette.jpg"]
SAGE = "PathchSageAttentionKJ"  # Registered spelling in the KJNodes pack.


def build(family, mode="t2i", *, object_info=None, **params):
    return build_family_workflow(family, mode, {"prompt": "a cyclist", **params}, object_info)


def nodes(graph, class_type):
    return [(key, node["inputs"]) for key, node in graph.items() if node["class_type"] == class_type]


def one(graph, class_type):
    (node,) = nodes(graph, class_type)
    return node


def ancestors(graph, *start_ids):
    found = set()
    stack = list(start_ids)
    while stack:
        key = stack.pop()
        if key not in found:
            found.add(key)
            stack.extend(value[0] for value in graph[key]["inputs"].values() if isinstance(value, list))
    return found


def schema(required, outputs=(), optional=None):
    return {"input": {"required": required, "optional": optional or {}}, "output": list(outputs)}


class CapabilitiesAndModelsTests(unittest.TestCase):
    def test_legacy_late_object_info_uses_installed_models_and_builtin_video_nodes(self):
        from core.comfy_choice_resolver import check_required_nodes, resolve_choices
        from core.creator_workflows import build as creator_build
        params = {"prompt": "snow", "input_video": "uploaded.mp4"}
        built = creator_build("h3_v2v", params)
        available = (set(built.required_node_types) - {"GemmaVideoReferencePreprocessor"}
                     | {"LoadVideo", "GetVideoComponents"})
        check_required_nodes(built, available)
        info = {name: {} for name in available}
        filename = "Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors"
        info["UNETLoader"] = schema({"unet_name": [[filename]]})
        resolve_choices(built, info)
        self.assertEqual(one(built.workflow, "UNETLoader")[1]["unet_name"], filename)
        self.assertEqual(built["metadata"]["models"]["h3_ref_unet"], filename)
        self.assertIn("GetVideoComponents", built.required_node_types)
        with self.assertRaisesRegex(RuntimeError, "specified.safetensors"):
            explicit = creator_build("h3_v2v", {**params, "model_preset": {"h3_ref_unet": "specified.safetensors"}})
            resolve_choices(explicit, info)

    def test_workspace_order_and_video_capabilities(self):
        self.assertEqual(tuple(list_workspace_families()), IMAGE_FAMILIES)
        for family in IMAGE_FAMILIES:
            with self.subTest(family=family):
                cap = get_family_capabilities(family)
                self.assertTrue(cap.regional_box_editing and cap.protected_region_zero_diff and cap.brush_mask)
                self.assertTrue(cap.lanpaint)
                self.assertEqual(cap.clothing_modes, ("contour", "color"))
                self.assertEqual(cap.reference_slots, (1, 2, 3, 4))
                self.assertEqual(cap.acceleration.attention_mode, "sdpa")
                self.assertEqual(cap.acceleration.fp32_stream, family == "moss")
                self.assertEqual(cap.acceleration.qwen2d_vae, family == "anima")
        h3 = get_family_capabilities("MiniMax H3")
        self.assertEqual(set(h3.modes), {"t2v", "i2v", "v2v", "ref2va", "person_swap"})
        self.assertFalse(h3.regional_box_editing or h3.brush_mask or h3.lanpaint)
        self.assertTrue(h3.acceleration.h3_first_block_cache)
        self.assertFalse(h3.acceleration.h3_pdmd_4step or h3.acceleration.h3_motion_booster)
        self.assertEqual(get_family_capabilities("Standard").family, "sdxl")
        self.assertEqual(get_family_capabilities("Qwen Image 2.1").family, "qwen")

    def test_policy_precedence_and_invalid_settings(self):
        policy = AccelerationPolicy(attention_mode="sage", fp32_stream=False)
        graph = build("moss", acceleration=policy, attention_mode="sdpa").workflow
        self.assertFalse(nodes(graph, SAGE) or nodes(graph, "MOSSStreamFP32"))
        self.assertEqual(len(nodes(build("moss", acceleration=policy).workflow, SAGE)), 1)
        for settings in ({"attention_mode": "unknown"}, {"spectrum": "false"}, {"fp32_stream": 1}):
            with self.subTest(settings=settings), self.assertRaises(ValueError):
                build("moss", acceleration=settings)

    def test_sage_opt_in_reaches_sampling_in_every_family(self):
        for family in (*IMAGE_FAMILIES, "minimax_h3"):
            mode = "t2v" if family == "minimax_h3" else "t2i"
            with self.subTest(family=family):
                self.assertFalse(nodes(build(family, mode).workflow, SAGE))
                graph = build(family, mode, attention_mode="sage").workflow
                patch, _ = one(graph, SAGE)
                sampler = "BasicGuider" if family == "minimax_h3" else "KSampler"
                _, inputs = one(graph, sampler)
                self.assertIn(patch, ancestors(graph, inputs["model"][0]))

    def test_torch_compile_opt_in_reaches_sampling_and_supports_dynamic_and_builtin_fallback(self):
        for family in (*IMAGE_FAMILIES, "minimax_h3"):
            mode = "t2v" if family == "minimax_h3" else "t2i"
            with self.subTest(family=family):
                self.assertFalse(nodes(build(family, mode).workflow, "TorchCompileModelAdvanced"))
                graph = build(family, mode, torch_compile="inductor_dynamic").workflow
                compile_id, compile_inputs = one(graph, "TorchCompileModelAdvanced")
                self.assertEqual(compile_inputs["backend"], "inductor")
                self.assertEqual(compile_inputs["dynamic"], "true")
                self.assertEqual(compile_inputs["mode"], "default")
                self.assertTrue(compile_inputs["compile_transformer_blocks_only"])
                self.assertTrue(compile_inputs["disable_dynamic_vram"])
                sampler = "BasicGuider" if family == "minimax_h3" else "KSampler"
                _, inputs = one(graph, sampler)
                self.assertIn(compile_id, ancestors(graph, inputs["model"][0]))

        static_graph = build("anima", "t2i", torch_compile="inductor_static").workflow
        _, static_inputs = one(static_graph, "TorchCompileModelAdvanced")
        self.assertEqual(static_inputs["dynamic"], "false")
        self.assertEqual(static_inputs["mode"], "max-autotune-no-cudagraphs")

        combo_graph = build("moss", "t2i", attention_mode="sage", torch_compile="inductor_dynamic").workflow
        _, sage_inputs = one(combo_graph, SAGE)
        self.assertTrue(sage_inputs["allow_compile"])

        fallback_info = {"TorchCompileModel": {}, "CheckpointLoaderSimple": schema({"ckpt_name": [["sdxl.safetensors"]]})}
        fallback_graph = build("sdxl", "t2i", checkpoint="sdxl.safetensors",
                               torch_compile="inductor_dynamic", object_info=fallback_info).workflow
        _, builtin_inputs = one(fallback_graph, "TorchCompileModel")
        self.assertEqual(builtin_inputs["backend"], "inductor")

        with self.assertRaises(ValueError):
            build("sdxl", "t2i", acceleration={"torch_compile": "invalid"})

    def test_available_nodes_and_missing_models_are_distinguished(self):
        self.assertFalse(check_family_availability("sdxl", None)["checked"])
        missing = check_family_availability("sdxl", {})
        self.assertIn("CheckpointLoaderSimple", missing["missing_nodes"])
        classes = dict.fromkeys(build("sdxl").required_node_types, {})
        self.assertTrue(check_family_availability("sdxl", classes)["available"])
        classes["CheckpointLoaderSimple"] = schema({"ckpt_name": [["unrelated.safetensors"]]})
        invalid = check_family_availability("sdxl", classes)
        self.assertFalse(invalid["available"])
        self.assertIn("ckpt_name", invalid["reason"])

    def test_partial_model_lists_do_not_mix_h3_and_krea_checkpoints(self):
        h3_hybrid = "10Eros_Max_h3_hybrid_beta5_int8.safetensors"
        h3_ref = "Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors"
        krea = "krea2_turbo_bf16.safetensors"
        h3_clip = "qwen3vl_32b_minimax_h3_bf16.safetensors"
        krea_clip = "qwen3vl_4b_bf16.safetensors"
        info = {
            "UNETLoader": schema({"unet_name": [["krea2_raw_bf16.safetensors", "minimax_h3_image_pruned_bf16.safetensors",
                                                  h3_ref, krea, h3_hybrid]]}),
            "CLIPLoader": schema({"clip_name": ["COMBO", {"options": [
                "qwen3vl_32b_minimax_h3_generation_tail_50_63_int8_convrot.safetensors", h3_clip, krea_clip]}]}),
        }
        for family, mode, media, expected, clip in (
            ("h3", "t2v", {}, h3_hybrid, h3_clip), ("h3", "ref2va", {"input_image": "id.png"}, h3_ref, h3_clip),
            ("krea2", "t2i", {}, krea, krea_clip),
        ):
            with self.subTest(mode=mode):
                graph = build(family, mode, object_info=info, **media).workflow
                self.assertEqual(one(graph, "UNETLoader")[1]["unet_name"], expected)
                self.assertEqual(one(graph, "CLIPLoader")[1]["clip_name"], clip)
        with self.assertRaisesRegex(ValueError, "unavailable"):
            build("h3", "t2v", object_info=info, model_preset={"h3_unet": "my-missing-model.safetensors"})

    def test_model_choices_preserve_server_spelling_and_ambiguity(self):
        # Model file names are registered relative to the server. Use empty files
        # so this remains a portable test of folder enumeration and graph wiring.
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            name = "sd_xl_base_1.0.safetensors"
            for folder in ("A", "B"):
                (directory / folder).mkdir()
                (directory / folder / name).touch()
            choices = [str(p.relative_to(directory)) for p in directory.rglob("*.safetensors")]
            with self.assertRaisesRegex(ValueError, "Ambiguous"):
                resolve_installed_model(name, choices)
            picked = resolve_installed_model("a/" + name.upper(), choices)
            self.assertEqual(Path(picked).parts, ("A", name))
            info = {"CheckpointLoaderSimple": schema({"ckpt_name": [choices]})}
            graph = build("sdxl", checkpoint="a/" + name, object_info=info).workflow
            self.assertEqual(one(graph, "CheckpointLoaderSimple")[1]["ckpt_name"], picked)


class GraphSchemaTests(unittest.TestCase):
    def setUp(self):
        self.info = {
            "InputImage": schema({}, ["IMAGE", "MASK"]),
            "Writer": schema({"image": ["IMAGE"], "quality": ["INT"], "method": [["fast", "slow"]]}),
        }
        self.graph = WorkflowGraph()
        self.source = self.graph.add_node("InputImage")
        self.writer = self.graph.add_node("Writer", image=self.graph.link(self.source), quality=80, method="fast")

    def test_prompt_copy_and_stable_links(self):
        prompt = self.graph.to_prompt()
        prompt[self.writer]["inputs"]["quality"] = 0
        self.assertEqual(self.graph.to_prompt()[self.writer]["inputs"]["quality"], 80)
        self.assertEqual(self.graph.required_classes(), ["InputImage", "Writer"])
        self.assertEqual(self.graph.validate_against_object_info(self.info), [])

    def test_reports_bad_links_slots_types_and_options(self):
        for field, value in (("image", ["777", 0]), ("image", [self.source, 2]),
                             ("image", [self.source, 1]), ("method", "turbo"), ("extra", 42)):
            with self.subTest(field=field, value=value):
                graph = WorkflowGraph(self.graph.to_prompt())
                graph.set_input(self.writer, field, value)
                self.assertTrue(graph.validate_against_object_info(self.info))

    def test_reports_missing_required_and_cycles(self):
        prompt = self.graph.to_prompt()
        del prompt[self.writer]["inputs"]["image"]
        self.assertTrue(WorkflowGraph(prompt).validate_against_object_info(self.info))
        self.graph.set_input(self.writer, "image", [self.writer, 0])
        self.assertIn("cyclic", " ".join(self.graph.validate_against_object_info(self.info)).lower())

    def test_scalar_types_and_bounds_match_registered_widgets(self):
        self.info["Writer"]["input"]["required"]["quality"] = ["INT", {"min": 0, "max": 100}]
        for invalid in (True, "sharp", 2.5, -1, 101):
            with self.subTest(value=invalid):
                self.graph.set_input(self.writer, "quality", invalid)
                self.assertTrue(self.graph.validate_against_object_info(self.info))

    def test_v3_autogrow_enforces_child_name_and_link_type(self):
        template = {"names": ["image_1", "image_2"], "min": 0, "input": {"required": {"image": ["IMAGE"]}}}
        info = {**self.info, "Encoder": schema({}, optional={"images": ["COMFY_AUTOGROW_V3", {"template": template}]})}
        for field, slot, valid in (("images.image_1", 0, True), ("images.image_1", 1, False),
                                   ("images.not_a_socket", 0, False), ("images.image_3", 0, False)):
            with self.subTest(field=field, slot=slot):
                graph = WorkflowGraph({"1": {"class_type": "InputImage", "inputs": {}},
                                       "2": {"class_type": "Encoder", "inputs": {field: ["1", slot]}}})
                self.assertEqual(not graph.validate_against_object_info(info), valid)

    def test_nested_v3_codec_is_checked_in_selected_container(self):
        codec = ["COMFY_DYNAMICCOMBO_V3", {"options": [{"key": "auto", "inputs": {}}]}]
        container = ["COMFY_DYNAMICCOMBO_V3", {"options": [
            {"key": "mp4", "inputs": {"required": {"codec": codec}}}]}]
        info = {"SaveVideo": schema({"format": container})}
        graph = WorkflowGraph({"1": {"class_type": "SaveVideo", "inputs": {"format": "mp4", "format.codec": "auto"}}})
        self.assertEqual(graph.validate_against_object_info(info), [])
        graph.set_input("1", "format.codec", "bogus")
        self.assertTrue(graph.validate_against_object_info(info))

    def test_default_prompts_validate_widget_and_output_types_end_to_end(self):
        # Only the fields used by these six baseline paths. Loader menus in an
        # actual /object_info are tested separately with enumerated filenames.
        def sockets(outputs, **fields):
            return schema({name: [kind] for name, kind in fields.items()}, outputs.split())

        cache_mode = ["H3 Safe — 0.08 / max 2", "H3 Fast — 0.10 / max 2",
                      "H3 Aggressive — 0.12 / max 2", "Custom — manual values", "H3 Experimental"]
        empty = sockets("LATENT", width="INT", height="INT", batch_size="INT")
        sampler = sockets("LATENT", model="MODEL", positive="CONDITIONING", negative="CONDITIONING",
                          latent_image="LATENT", cfg="FLOAT", denoise="FLOAT", steps="INT", seed="INT",
                          sampler_name=["euler", "er_sde"], scheduler=["sgm_uniform", "simple", "normal"])
        info = {
            "CheckpointLoaderSimple": sockets("MODEL CLIP VAE", ckpt_name="STRING"),
            "UNETLoader": sockets("MODEL", unet_name="STRING", weight_dtype=["default"]),
            "VAELoader": sockets("VAE", vae_name="STRING"),
            "CLIPLoader": sockets("CLIP", clip_name="STRING", device=["default"],
                                  type=["stable_diffusion", "moss_image", "minimax", "qwen_image", "krea2"]),
            "CLIPTextEncode": sockets("CONDITIONING", text="STRING", clip="CLIP"),
            "ConditioningZeroOut": sockets("CONDITIONING", conditioning="CONDITIONING"),
            "MOSSStreamFP32": sockets("MODEL", model="MODEL"),
            "MOSSCaptionHelper": sockets("STRING", caption="STRING", task=["default"], resolution="INT"),
            "ModelSamplingAuraFlow": sockets("MODEL", model="MODEL", shift="FLOAT"),
            "SkipLayerGuidanceDiTSimple": sockets("MODEL", model="MODEL", double_layers="STRING", single_layers="STRING",
                                                 start_percent="FLOAT", end_percent="FLOAT"),
            "TextEncodeQwenImage21": sockets("CONDITIONING CONDITIONING LATENT", clip="CLIP", prompt="STRING",
                                             negative_prompt="STRING", resolution="INT"),
            "EmptyLatentImage": empty, "EmptyFlux2LatentImage": empty, "KSampler": sampler,
            "VAEDecode": sockets("IMAGE", samples="LATENT", vae="VAE"),
            "SaveImage": sockets("", images="IMAGE", filename_prefix="STRING"),
            "MiniMaxH3ImageToVideo": sockets("CONDITIONING LATENT", clip="CLIP", vae="VAE", prompt="STRING",
                                             width="INT", height="INT", length="INT"),
            "ApplyMiniMaxH3FirstBlockCache": sockets("MODEL", model="MODEL", mode=cache_mode, threshold="FLOAT",
                                                     start_percent="FLOAT", end_percent="FLOAT",
                                                     max_consecutive_hits="INT", temporal_guard="BOOLEAN"),
            "RandomNoise": sockets("NOISE", noise_seed="INT"),
            "BasicGuider": sockets("GUIDER", model="MODEL", conditioning="CONDITIONING"),
            "KSamplerSelect": sockets("SAMPLER", sampler_name=["res_multistep"]),
            "BasicScheduler": sockets("SIGMAS", model="MODEL", scheduler=["simple"], steps="INT", denoise="FLOAT"),
            "SamplerCustomAdvanced": sockets("LATENT LATENT", sampler="SAMPLER", noise="NOISE", sigmas="SIGMAS",
                                             guider="GUIDER", latent_image="LATENT"),
            "CreateVideo": sockets("VIDEO", images="IMAGE", fps="FLOAT"),
            "SaveVideo": schema({"video": ["VIDEO"], "filename_prefix": ["STRING"], "format": [
                "COMFY_DYNAMICCOMBO_V3", {"options": [{"key": "mp4", "inputs": {"required": {
                    "codec": ["COMFY_DYNAMICCOMBO_V3", {"options": [{"key": "auto", "inputs": {}}]}]}}}]}]}),
            "SaveAnimatedWEBP": sockets("IMAGE", images="IMAGE", fps="FLOAT", filename_prefix="STRING",
                                        method=["default"], lossless="BOOLEAN", quality="INT"),
        }
        for family in (*IMAGE_FAMILIES, "h3"):
            with self.subTest(family=family):
                prompt = build(family, "t2v" if family == "h3" else "t2i", object_info=info).workflow
                self.assertEqual(WorkflowGraph(prompt).validate_against_object_info(info), [])


class SharedImageEditingTests(unittest.TestCase):
    def test_all_masked_png_exports_restore_source_alpha(self):
        for family in IMAGE_FAMILIES:
            result = build(family, "regional_edit", input_image="source.png", brush_mask="brush.png")
            graph = result.workflow
            save = graph[result["output_node_ids"][0]]
            join = graph[save["inputs"]["images"][0]]
            self.assertEqual(join["class_type"], "JoinImageWithAlpha", family)
            mask = graph[join["inputs"]["alpha"][0]]
            source_id, slot = mask["inputs"]["destination"]
            self.assertEqual(slot, 1)
            self.assertEqual(graph[source_id]["inputs"]["image"], "source.png")

    @requires_torch
    def test_both_registered_clothing_nodes_preserve_protected_pixels_on_cpu(self):
        # Load only the tensor operator; the pack's registry initializes optional
        # video/model integrations which are unnecessary for CPU image compositing.
        import importlib.util
        torch = load_torch()
        path = Path(__file__).resolve().parents[1] / "comfy_custom_nodes/ur_iv_creator_pack/moss_clothing/__init__.py"
        spec = importlib.util.spec_from_file_location("clothing_cpu", path)
        clothing = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(clothing)
        original = torch.full((1, 96, 96, 3), .1, device="cpu")
        original[:, 20:76, 24:72] = torch.tensor([.15, .25, .85], device="cpu")
        edited = torch.full_like(original, .85)
        edited[:, 20:76, 24:72] = torch.tensor([.9, .1, .2], device="cpu")
        permitted = torch.zeros((1, 96, 96), device="cpu")
        permitted[:, 14:82, 16:80] = 1
        permitted[:, 40:50, 40:50] = 0
        for cls in ("URIVClothingComposite", "GemmaMossClothingComposite"):
            for mode in ("color", "contour"):
                with self.subTest(cls=cls, mode=mode):
                    built = build("sdxl", "regional_edit", input_image="src.jpg", region_boxes=[
                        RegionEditBox(16, 14, 64, 68)], protected_boxes=[ProtectedBox(40, 40, 10, 10)],
                        clothing_mode=mode, object_info={cls: {}})
                    _, inputs = one(built.workflow, cls)
                    kwargs = {k: inputs[k] for k in ("strength", "mode", "auto_resize")}
                    result, _ = clothing.NODE_CLASS_MAPPINGS[cls]().apply(
                        original=original, destination=original, edited=edited, mask=permitted, **kwargs)
                    self.assertTrue(torch.equal(result[permitted == 0], original[permitted == 0]))
                    self.assertGreater((result - original).abs().max().item(), .1)

    def test_advanced_lanpaint_and_unavailable_fallback(self):
        from core.comfy_workflows.shared_edits import apply_lanpaint_sampler
        graph = WorkflowGraph()
        inputs = {"noise": ["1", 0], "guider": ["2", 0], "sampler": ["3", 0],
                  "sigmas": ["4", 0], "latent_image": ["5", 0]}
        for available, expected in ((None, "LanPaint_SamplerCustomAdvanced"), ({}, "SamplerCustomAdvanced")):
            node = apply_lanpaint_sampler(graph, inputs, object_info=available, class_type="SamplerCustomAdvanced")
            self.assertEqual(graph.to_prompt()[node]["class_type"], expected)

    def test_edit_and_hires_reject_subfloor_denoise_and_out_of_replay_range_seeds(self):
        for mode in ("edit", "hires"):
            for field, value in (("denoise", .049), ("seed", 2**32)):
                with self.subTest(mode=mode, field=field), self.assertRaisesRegex(ValueError, field):
                    build("krea2", mode, input_image="source.jpg", **{field: value})

    def edit(self, family, **options):
        return build(family, "regional_edit", input_image="original.jpg",
                     source_size=(736, 512), **options)

    def test_brush_box_union_then_protection_drives_sampler_and_final_composite(self):
        for family in IMAGE_FAMILIES:
            with self.subTest(family=family):
                result = self.edit(family, brush_mask="stroke.png", region_boxes=[RegionEditBox(12, 24, 80, 64)],
                                   protected_boxes=[ProtectedBox(32, 40, 24, 16)])
                graph = result.workflow
                self.assertEqual(one(graph, "LoadImageMask")[1], {"image": "stroke.png", "channel": "red"})
                add, subtract = nodes(graph, "MaskComposite")
                self.assertEqual((add[1]["operation"], add[1]["x"], add[1]["y"]), ("add", 12, 24))
                self.assertEqual(subtract[1]["destination"], [add[0], 0])
                self.assertEqual((subtract[1]["operation"], subtract[1]["x"], subtract[1]["y"]), ("subtract", 32, 40))
                self.assertEqual(graph[subtract[1]["source"][0]]["inputs"], {"value": 1.0, "width": 24, "height": 16})
                _, latent = one(graph, "SetLatentNoiseMask")
                final, compose = one(graph, "ImageCompositeMasked")
                self.assertEqual(latent["mask"], compose["mask"])
                self.assertEqual(compose["mask"], [subtract[0], 0])
                self.assertEqual(graph[compose["destination"][0]]["inputs"]["image"], "original.jpg")
                self.assertIn(final, ancestors(graph, *result["output_node_ids"]))

    def test_protected_only_starts_with_a_full_source_sized_mask(self):
        for family in IMAGE_FAMILIES:
            with self.subTest(family=family):
                graph = self.edit(family, protected_boxes=[ProtectedBox(0, 0, 16, 16)]).workflow
                _, subtract = one(graph, "MaskComposite")
                base = graph[subtract["destination"][0]]["inputs"]
                self.assertEqual(base["value"], 1.0)
                self.assertEqual(graph[base["width"][0]]["class_type"], "GetImageSize")
                self.assertEqual(base["height"], [base["width"][0], 1])

    def test_clothing_modes_use_original_pixels_and_effective_mask(self):
        for family in IMAGE_FAMILIES:
            for mode in ("contour", "color"):
                with self.subTest(family=family, mode=mode):
                    result = self.edit(family, brush_mask="mask.png", protected_boxes=[ProtectedBox(8, 8, 16, 16)],
                                       clothing_mode=mode, clothing_strength=.75)
                    graph = result.workflow
                    final, args = one(graph, "URIVClothingComposite")
                    self.assertIn(final, ancestors(graph, *result["output_node_ids"]))
                    self.assertEqual(args["mode"], mode)
                    self.assertEqual(args["strength"], .75)
                    self.assertEqual(args["destination"], args["original"])
                    self.assertEqual(graph[args["original"][0]]["inputs"]["image"], "original.jpg")
                    self.assertEqual(args["mask"], one(graph, "SetLatentNoiseMask")[1]["mask"])

    def test_lanpaint_consumes_masked_latent_and_falls_back_to_stock(self):
        for family in IMAGE_FAMILIES:
            with self.subTest(family=family):
                params = dict(brush_mask="white.png", lanpaint=True)
                graph = self.edit(family, **params).workflow
                _, sampler = one(graph, "LanPaint_KSampler")
                self.assertEqual(graph[sampler["latent_image"][0]]["class_type"], "SetLatentNoiseMask")
                self.assertEqual(sampler["LanPaint_NumSteps"], 5)
                self.assertFalse(nodes(graph, "KSampler"))
                fallback = self.edit(family, object_info={}, **params).workflow
                self.assertFalse(nodes(fallback, "LanPaint_KSampler"))
                self.assertEqual(one(fallback, "KSampler")[1]["latent_image"][0], one(fallback, "SetLatentNoiseMask")[0])

    def test_oversize_boxes_and_excess_references_rejected_for_every_family(self):
        for family in IMAGE_FAMILIES:
            with self.subTest(family=family), self.assertRaises(ValueError):
                self.edit(family, region_boxes=[RegionEditBox(720, 0, 32, 32)])
            with self.subTest(family=family), self.assertRaises(ValueError):
                build(family, "multi" if family == "qwen" else "reference", reference_images=FOUR_IMAGES + ["fifth.png"])

    def test_every_reference_count_is_reachable_from_image_output(self):
        for family in IMAGE_FAMILIES:
            for count in range(1, 5):
                with self.subTest(family=family, count=count):
                    mode = ("edit" if count == 1 else "multi") if family == "qwen" else "reference"
                    result = build(family, mode, reference_images=FOUR_IMAGES[:count])
                    graph = result.workflow
                    used = ancestors(graph, *result["output_node_ids"])
                    filenames = [args["image"] for key, args in nodes(graph, "LoadImage") if key in used]
                    self.assertCountEqual(filenames, FOUR_IMAGES[:count])


class SnapRefV3Tests(unittest.TestCase):
    v3 = r"ANIMA\LoRA\_downloaded\snapref-v3\snapref_v3.safetensors"
    fp8 = "snapref_v3_fp8.safetensors"
    v2 = "snapref_v2s_pre1.safetensors"
    expanded = r"ANIMA\LoRA\_downloaded\snapref-v3\snapref_v3__52b.safetensors"

    def test_one_character_and_style_prefer_the_correct_v3_layout_and_respect_legacy_picks(self):
        for variant, expected in (("2.9b", self.v3), ("3.8b", self.expanded)):
            for mode in ("cs", "char", "style"):
                info = {"SnapRef": schema({"adapter": [[self.v2, self.expanded, self.fp8, self.v3]]})}
                result = build("anima", "reference", reference_images=["person.png"], anima_variant=variant,
                               object_info=info, snapref_mode=mode, reference_strength=.85)
                _, inputs = one(result.workflow, "SnapRef")
                self.assertEqual((inputs["adapter"], inputs["mode"], inputs["weight_1"]), (expected, mode, .85))
                self.assertFalse(inputs.get("two_characters", False))
                self.assertEqual(result["metadata"]["models"]["anima_snapref"], expected)
        for choices, preset, expected in (([self.v2, self.fp8], {}, self.fp8), ([self.v2], {}, self.v2),
                                          ([self.v2, self.v3], {"anima_snapref": self.v2}, self.v2)):
            result = build("anima", "reference", reference_images=["id.jpg"], model_preset=preset,
                           object_info={"SnapRef": schema({"adapter": [choices]})})
            self.assertEqual(one(result.workflow, "SnapRef")[1]["adapter"], expected)


    def test_uses_the_generated_38_filename_and_allows_original_legacy_previews_on_29(self):
        result = build("anima", "reference", reference_images=["id.jpg"], anima_variant="3.8b")
        self.assertEqual(one(result.workflow, "SnapRef")[1]["adapter"], "snapref_v3-3.8B__52b.safetensors")
        legacy = "ANIMA/snapref_v2s_pre2.safetensors"
        choices = ["snapref_v2s_pre1__52b.safetensors", legacy]
        result = build("anima", "reference", reference_images=["id.jpg"],
                       object_info={"SnapRef": schema({"adapter": [choices]})})
        self.assertEqual(one(result.workflow, "SnapRef")[1]["adapter"], legacy)
        with self.assertRaisesRegex(ValueError, "52"):
            build("anima", "reference", reference_images=["id.jpg"], anima_variant="3.8b",
                  model_preset={"anima_snapref": legacy})

    def test_muted_roles_need_at_least_one_connected_picture_with_nonzero_weight(self):
        with self.assertRaisesRegex(ValueError, "세기"):
            build("anima", "reference", reference_images=["a.png"], reference_strength=0)
        mix = dict(reference_engine="snapref_mix", two_characters=True, reference_strength=0)
        with self.assertRaisesRegex(ValueError, "세기"):
            build("anima", "reference", reference_images=FOUR_IMAGES[:2], **mix)
        with self.assertRaisesRegex(ValueError, "세기"):
            build("anima", "reference", reference_images=FOUR_IMAGES, style_strength=0, **mix)
        graph = build("anima", "reference", reference_images=FOUR_IMAGES[:2], **mix,
                      reference_roles=["character", "style"], style_strength=0.7).workflow
        self.assertEqual(one(graph, "SnapRefMixSockets")[1]["style_strength"], 0.7)

    def test_two_characters_passes_one_or_two_separate_images_to_the_v3_node(self):
        for mode in ("cs", "char"):
            for count in (1, 2):
                graph = build("anima", "reference", reference_images=FOUR_IMAGES[:count], snapref_mode=mode,
                              two_characters=True).workflow
                _, ref = one(graph, "SnapRef")
                self.assertEqual(ref["adapter"], "snapref_v3.safetensors")
                self.assertTrue(ref["two_characters"])
                self.assertEqual(ref["multi_layout"], "separate")
                self.assertEqual(ref["mode"], mode)
                self.assertEqual("image_2" in ref, count == 2)
                self.assertNotIn("image_3", ref)
        style = build("anima", "reference", reference_images=["paint.png"], snapref_mode="style", two_characters=True)
        self.assertFalse(one(style.workflow, "SnapRef")[1].get("two_characters", False))
        with self.assertRaisesRegex(ValueError, "2인"):
            build("anima", "reference", reference_images=FOUR_IMAGES[:3], two_characters=True)
        with self.assertRaisesRegex(ValueError, "V3"):
            build("anima", "reference", reference_images=["a.png"], two_characters=True,
                  model_preset={"anima_snapref": self.v2})
        with self.assertRaisesRegex(ValueError, "V3"):
            build("anima", "reference", reference_images=["a.png"], two_characters=True,
                  object_info={"SnapRef": schema({"adapter": [[self.v3]]})})


class FamilyContractsTests(unittest.TestCase):
    def test_default_image_samplers_and_outputs(self):
        for family, steps, cfg in (("anima", 30, 4.5), ("moss", 50, 3), ("krea2", 8, 1),
                                   ("qwen", 40, 1), ("sdxl", 30, 7)):
            with self.subTest(family=family):
                result = build(family)
                json.dumps(result)
                _, sampler = one(result.workflow, "KSampler")
                self.assertEqual((sampler["steps"], sampler["cfg"]), (steps, cfg))
                self.assertEqual(result["output_node_ids"], [one(result.workflow, "SaveImage")[0]])
                self.assertFalse(any("Spectrum" in name or "TextFusion" in name for name in result.required_node_types))

    def test_anima_variants_and_siglip_adapter(self):
        graph = build("anima").workflow
        self.assertIn("Qwen2D", one(graph, "VAELoader")[1]["vae_name"])
        expanded = build("anima", anima_variant="3.8b", prompt_formatter=True, spectrum=True).workflow
        self.assertEqual(len(nodes(expanded, "ForgeNeoAnima38V2Loader")), 1)
        self.assertEqual(len(nodes(expanded, "ForgeNeoAnima38V2Prompt")), 2)
        self.assertEqual(len(nodes(expanded, "AnimaPromptFormatter")), 2)
        self.assertEqual(len(nodes(expanded, "SpectrumKSampler")), 1)
        result = build("anima", "reference", reference_images=["id.jpg"], reference_engine="siglip2",
                       visualize_reference=True)
        self.assertEqual(len(result["output_node_ids"]), 2)
        for cls in ("GemmaAnimaIPAdapterLoader", "GemmaAnimaIPAdapterApply", "GemmaAnimaIPAdapterVisualize"):
            self.assertEqual(len(nodes(result.workflow, cls)), 1)

    def test_moss_layout_stream_and_i2i_adapter(self):
        graph = build("moss", size="640x320", layout_boxes=[{"x": 64, "y": 32, "width": 320, "height": 160}]).workflow
        key, layout = one(graph, "MOSSImageLayoutStudio")
        box = json.loads(layout["state_json"])["boxes"][0]
        self.assertEqual((box["x"], box["y"], box["w"], box["h"]), (.1, .1, .5, .5))
        self.assertEqual(one(graph, "MOSSCaptionHelper")[1]["caption"], [key, 0])
        self.assertTrue(nodes(graph, "MOSSStreamFP32"))
        graph = build("moss", "i2i", input_image="in.jpg", fp32_stream=False, use_i2i_reference=True,
                      i2i_vision_prompt=True, spectrum=True).workflow
        self.assertFalse(nodes(graph, "MOSSStreamFP32"))
        self.assertTrue(nodes(graph, "MOSSi2iTextEncode"))
        self.assertEqual(one(graph, "MossSpectrumKSampler")[1]["latent_image"], [one(graph, "MOSSi2iReference")[0], 1])

    def test_moss_snapref_prefers_v4_and_keeps_reading_a_character(self):
        v4, v4_fp8, pre1 = "snapref_moss_v4.safetensors", "snapref_moss_v4_fp8.safetensors", "snapref_moss_v1_pre1.safetensors"
        modes = {"mode": [["Auto", "Character", "Style", "Character & Style", "Mix"]]}

        def reference(files, optional=None, **params):
            info = {"SnapRefMossAdvanced": schema({"adapter": [files]}, ["MODEL"], optional)}
            result = build("moss", "reference", reference_images=["id.jpg"], object_info=info, **params)
            return one(result.workflow, "SnapRefMossAdvanced")[1]

        for files, expected in (([pre1, v4_fp8, v4], v4), ([pre1, v4_fp8], v4_fp8), ([pre1], pre1)):
            with self.subTest(files=files):
                inputs = reference(files, modes)
                self.assertEqual(inputs["adapter"], expected)
                # the v4 file is a style adapter to the node's "Auto": a person's picture would only lend its look
                self.assertEqual(inputs["mode"], "Character")
        self.assertEqual(reference([pre1, v4], modes, moss_snapref=pre1)["adapter"], pre1)
        self.assertNotIn("mode", reference([pre1]))                      # the PRE1 node has no such input
        # that node would read a v4 file as a style adapter without a word: keep PRE1, or say what to update
        self.assertEqual(reference([pre1, v4])["adapter"], pre1)
        for files, picked in (([v4], {}), ([pre1, v4], {"moss_snapref": v4})):
            with self.subTest(files=files), self.assertRaisesRegex(ValueError, "SnapRef MOSS v4.*4\\.0"):
                reference(files, **picked)
        offline = one(build("moss", "reference", reference_images=["id.jpg"]).workflow, "SnapRefMossAdvanced")[1]
        self.assertEqual((offline["adapter"], offline["mode"]), (v4, "Character"))

    def test_moss_reference_beside_the_fp32_stream_reads_in_the_models_dtype(self):
        """The stream's fp32 latent and SnapRef Moss's attention stopped a run on a dtype mismatch: the pack's node after
        SnapRef Moss (1.32.0) keeps the read in the model's dtype. It is only needed where both are in the graph."""
        bridge = "AIStudioMossReferenceStream"
        result = build("moss", "reference", reference_images=FOUR_IMAGES)
        graph = result.workflow
        key, inputs = one(graph, bridge)
        self.assertEqual(inputs, {"model": [one(graph, "SnapRefMossAdvanced")[0], 0]})
        self.assertIn(one(graph, "MOSSStreamFP32")[0], ancestors(graph, key))
        self.assertIn(key, ancestors(graph, one(graph, "KSampler")[0]))
        self.assertIn(bridge, result.required_node_types)
        self.assertFalse(nodes(build("moss", "reference", reference_images=["id.jpg"], fp32_stream=False).workflow, bridge))
        self.assertFalse(nodes(build("moss").workflow, bridge))

    def test_moss_works_without_optional_caption_helper_and_uses_aistudio_te_loader(self):
        info = {
            "UNETLoader": schema({"unet_name": [["moss_image_sft_bf16.safetensors"]], "weight_dtype": [["default"]]}, ["MODEL"]),
            "AIStudioTextEncoderLoader": schema({
                "clip_name": [["qwen3.5_9b_moss_image_sft_bf16.safetensors"]],
                "type": [["stable_diffusion", "moss_image", "krea2"]],
            }, ["CLIP"]),
            "VAELoader": schema({"vae_name": [["moss_image_vae_fp32.safetensors"]]}, ["VAE"]),
            "MOSSStreamFP32": schema({"model": ["MODEL"]}, ["MODEL"]),
            "EmptyFlux2LatentImage": schema({"width": ["INT"], "height": ["INT"], "batch_size": ["INT"]}, ["LATENT"]),
            "CLIPTextEncode": schema({"text": ["STRING"], "clip": ["CLIP"]}, ["CONDITIONING"]),
            "ModelSamplingAuraFlow": schema({"model": ["MODEL"], "shift": ["FLOAT"]}, ["MODEL"]),
            "SkipLayerGuidanceDiTSimple": schema({
                "model": ["MODEL"], "double_layers": ["STRING"], "single_layers": ["STRING"],
                "start_percent": ["FLOAT"], "end_percent": ["FLOAT"],
            }, ["MODEL"]),
            "KSampler": schema({
                "model": ["MODEL"], "positive": ["CONDITIONING"], "negative": ["CONDITIONING"],
                "latent_image": ["LATENT"], "cfg": ["FLOAT"], "denoise": ["FLOAT"], "steps": ["INT"], "seed": ["INT"],
                "sampler_name": [["euler"]], "scheduler": [["sgm_uniform"]],
            }, ["LATENT"]),
            "VAEDecode": schema({"samples": ["LATENT"], "vae": ["VAE"]}, ["IMAGE"]),
            "SaveImage": schema({"images": ["IMAGE"], "filename_prefix": ["STRING"]}, []),
        }
        result = build_family_workflow("moss", "t2i", {"prompt": "glass greenhouse"}, object_info=info)
        self.assertFalse(nodes(result.workflow, "MOSSCaptionHelper"))
        self.assertNotIn("MOSSCaptionHelper", result.required_node_types)
        _, te = one(result.workflow, "AIStudioTextEncoderLoader")
        self.assertEqual(te["type"], "moss_image")
        self.assertEqual(te["clip_name"], "qwen3.5_9b_moss_image_sft_bf16.safetensors")
        self.assertEqual(WorkflowGraph(result.workflow).validate_against_object_info(info), [])
        # Non-default caption task still wires MOSSCaptionHelper explicitly.
        layout_result = build_family_workflow(
            "moss", "t2i", {"prompt": "glass greenhouse", "caption_task": "layout"}, object_info=info,
        )
        self.assertTrue(nodes(layout_result.workflow, "MOSSCaptionHelper"))

    def test_krea_guides_concept_slider_and_explicit_textfusion(self):
        graph = build("krea2", "reference", reference_images=FOUR_IMAGES,
                      concept_sliders=[{"description": "brushwork", "value": 2.5}]).workflow
        self.assertEqual(len(nodes(graph, "KGKrea2ImageGuideCardV10")), 4)
        self.assertTrue(nodes(graph, "KGTextEncodeKreaImageReferencesV10"))
        self.assertEqual(one(graph, "KGKrea2ConceptSliderCardV1")[1]["Slider value"], 2.5)
        self.assertTrue(nodes(graph, "KGKrea2ConceptSliderStackV1"))
        default = build("krea2", "edit", input_image="subject.jpg").workflow
        boosted = build("krea2", "edit", input_image="subject.jpg", use_textfusion=True).workflow
        self.assertEqual(len(nodes(default, "LoraLoaderModelOnly")), 1)
        self.assertEqual(len(nodes(boosted, "LoraLoaderModelOnly")), 2)
        self.assertTrue(nodes(build("krea2", "hires", input_image="result.png").workflow, "UpscaleModelLoader"))

    def test_qwen_multi_source_order_alpha_and_clothing_prompt(self):
        graph = build("qwen21", "multi", input_image="wearer.png", reference_images=["coat.jpg"],
                      clothing_scope="top", custom_note="retain buttons").workflow
        _, enc = one(graph, "TextEncodeQwenImage21")
        src = graph[enc["images.image_1"][0]]
        self.assertEqual(src["class_type"], "JoinImageWithAlpha")
        self.assertEqual(src["inputs"]["alpha"], [src["inputs"]["image"][0], 1])
        self.assertEqual(graph[enc["images.image_2"][0]]["inputs"]["image"], "coat.jpg")
        for term in ("upper-body", "<image1>", "<image2>", "retain buttons"):
            self.assertIn(term, enc["prompt"])
        _, save = one(graph, "SaveImage")
        alpha = graph[save["images"][0]]["inputs"]["alpha"]
        if alpha != src["inputs"]["alpha"]:
            # Stock PNG writer truncates floats. The correction subtracts a small
            # bias from the inverted source alpha immediately before writing.
            correction = graph[alpha[0]]
            self.assertEqual(correction["class_type"], "MaskComposite")
            self.assertEqual(correction["inputs"]["operation"], "subtract")
            self.assertEqual(correction["inputs"]["destination"], src["inputs"]["alpha"])

    def test_sdxl_revision_preserves_negative_text_and_blends_references(self):
        graph = build("sdxl", "reference", reference_images=FOUR_IMAGES, negative_prompt="haze").workflow
        _, sampler = one(graph, "KSampler")
        self.assertEqual(graph[sampler["negative"][0]]["inputs"]["text"], "haze")
        self.assertEqual([args["strength"] for _, args in nodes(graph, "unCLIPConditioning")], [.25] * 4)
        self.assertEqual(len(nodes(graph, "CLIPVisionLoader")), 1)


class H3ContractsTests(unittest.TestCase):
    def test_all_modes_have_real_cache_and_aligned_video_output(self):
        for mode, inputs in (("t2v", {}), ("i2v", {"input_image": "first.png"}),
                             ("v2v", {"input_video": "move.mp4"}), ("ref2va", {"input_image": "id.png"}),
                             ("person_swap", {"input_image": "id.png", "input_video": "move.mp4"})):
            with self.subTest(mode=mode):
                result = build("h3", mode, frames=121, **inputs)
                graph = result.workflow
                self.assertEqual(result["metadata"]["frames"] % 17, 5)
                _, cache = one(graph, "ApplyMiniMaxH3FirstBlockCache")
                self.assertEqual(set(cache), {"model", "mode", "threshold", "start_percent", "end_percent",
                                             "max_consecutive_hits", "temporal_guard"})
                self.assertEqual(one(graph, "BasicScheduler")[1]["steps"], 20)
                self.assertEqual(one(graph, "SaveVideo")[1]["format.codec"], "auto")
                self.assertEqual(one(graph, "KSamplerSelect")[1]["sampler_name"], "res_multistep")

    def test_four_step_pdmd_stock_fallback_and_reference_lora(self):
        graph = build("h3", "i2v", input_image="id.jpg", acceleration={"h3_pdmd_4step": True}).workflow
        self.assertEqual(one(graph, "BasicScheduler")[1]["steps"], 4)
        self.assertEqual(one(graph, "ApplyMiniMaxH3FirstBlockCache")[1]["model"], [one(graph, "GemmaH3PDMDLoRA")[0], 0])
        graph = build("h3", "t2v", quality="fast", object_info={}, block_cache=False,
                      model_preset={"h3_turbo_lora": "native-fast.safetensors"}).workflow
        self.assertFalse(nodes(graph, "ApplyMiniMaxH3FirstBlockCache"))
        self.assertEqual(one(graph, "LoraLoaderModelOnly")[1]["lora_name"], "native-fast.safetensors")
        graph = build("h3", "ref2va", input_video="ref.mp4", quality="fast").workflow
        self.assertIn("singularity", one(graph, "UNETLoader")[1]["unet_name"].lower())
        self.assertIn("ref2v_turbo_4step", one(graph, "LoraLoaderModelOnly")[1]["lora_name"])

    def test_stock_video_components_and_legacy_codec(self):
        info = {"SaveVideo": schema({"format": [["mp4"]], "codec": [["auto"]]})}
        graph = build("h3", "v2v", object_info=info, input_video="move.mp4", include_reference_audio=True).workflow
        components, inputs = one(graph, "GetVideoComponents")
        self.assertEqual(inputs["video"], [one(graph, "LoadVideo")[0], 0])
        _, cond = one(graph, "MiniMaxH3ReferenceToVideo")
        self.assertEqual(cond["ref_videos.ref_video_0"], [components, 0])
        self.assertEqual(cond["ref_video_audios.ref_video_audio_0"], [components, 1])
        self.assertEqual(one(graph, "SaveVideo")[1]["codec"], "auto")
        self.assertNotIn("format.codec", one(graph, "SaveVideo")[1])

    def test_person_swap_trims_geometry_audio_and_pose_across_cache_stages(self):
        result = build("h3", "person_swap", input_image="id.png", input_video="ref.mp4", refine_pose=True,
                       identity_priority=True, conditioning_cache=True, h3_motion_booster=True)
        encode, sample = [s["workflow"] for s in result["stages"]]
        video = one(encode, "GemmaPersonSwapVideo")[0]
        prompt = one(encode, "GemmaPersonSwapAutoPrompt")[0]
        _, cond = one(encode, "MiniMaxH3ReferenceToVideo")
        self.assertEqual(cond["prompt"], [prompt, 0])
        self.assertEqual(cond["length"], [video, 4])
        self.assertEqual(cond["ref_videos.ref_video_0"], [one(encode, "SDPoseDrawKeypoints")[0], 0])
        self.assertTrue(nodes(encode, "GemmaH3RefinePose"))
        self.assertFalse(nodes(sample, "CLIPLoader"))
        self.assertTrue(nodes(sample, "GemmaH3MotionBooster") and nodes(sample, "GemmaH3IdentityPriority"))
        self.assertEqual(one(sample, "EmptyMiniMaxH3LatentAV")[1]["length"], [video, 4])
        self.assertEqual(one(sample, "CreateVideo")[1]["audio"], [video, 1])
        ancestors(sample, *result["output_node_ids"])

    def test_manual_conditioning_uses_cache_filename_and_replaces_encoder(self):
        result = build("h3", "t2v", save_conditioning="shot")
        save, args = one(result.workflow, "GemmaH3SaveConditioning")
        self.assertEqual(args["filename"], "shot")
        self.assertIn(save, result["output_node_ids"])
        graph = build("h3", "t2v", prompt="", load_conditioning="shot").workflow
        self.assertEqual(one(graph, "GemmaH3LoadConditioning")[1], {"file_name": "shot.cond.pt"})
        self.assertFalse(nodes(graph, "CLIPLoader"))
        self.assertTrue(nodes(graph, "EmptyMiniMaxH3LatentAV"))


if __name__ == "__main__":
    unittest.main()

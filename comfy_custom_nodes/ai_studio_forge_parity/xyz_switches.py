"""The panel's on/off switches as X/Y/Z axes (pack 1.33.0), and what the planner does for them.

The rule (the user's): whatever the panel can switch on and off can be compared in X/Y/Z. ``SWITCHES`` holds every switch
that has no axis elsewhere (the extensions' come from their table, ``xyz_axes.EXT_AXES``), ``WITHOUT_AXIS`` the ones left
out and why; ``tests/test_xyz_switches.py`` fails for a new switch in neither.

Most of them are a plain value of the cell's state. ``bake`` marks those that decide the prompt's words (its boxes, the
negative, the camera card, a reference's two people, the Routed card's tags): the planner writes the prompt into a cell
before any axis runs, so for these it writes one prompt per side (``xyz_plan``). Pure Python; the JS list of the ids and
labels is ``web/ai_studio/xyz_switch_axes.js``.
"""
from __future__ import annotations

from dataclasses import dataclass

from .studio_moss_layout import usable_boxes
from .studio_post_schema import POST_SCHEMA
from .studio_state import PROMPT_SWITCHES, effective_moss_pose

SWITCH_GROUP = "켜기 / 끄기"
ID_PREFIX = "sw."
NEGPIP = "negpip"
MOSS_FP16 = "moss_fp16"
MOSS_LAYOUT = "sw.moss_layout.on"
MOSS_POSE = "sw.moss_pose.on"

# Switches that no two columns would show, or that another axis has already.
WITHOUT_AXIS = {
    "moss_layer_skip": "[MOSS] 레이어 스킵 축의 '끔'",
    "moss_negpip": "[NegPiP] 켜기 축이 MOSS 에서는 이 스위치를 쓴다",
    "sam3.unload_after": "메모리 설정이라 그림이 같다",
    "sam3.keep_in_ram": "메모리 설정이라 그림이 같다",
    "sam3.save_artifacts": "마스크 파일을 남길지만 정한다",
    "sam3.overlay": "Mask only 에서 무엇을 보여 줄지만 정한다",
}


@dataclass(frozen=True)
class Switch:
    field: str
    label: str
    families: tuple = ()  # the model families it acts on; () = all
    needs: tuple = ()     # switches it lies under: ((dotted path, value), ...)
    cost: float = 0.0
    bake: bool = False

    @property
    def id(self) -> str:
        return ID_PREFIX + self.field


_PATCH, _WORDS, _LORAS, _FILE = 0.2, 0.1, 0.5, 1.5  # a model patch to redo, a prompt to encode, LoRAs to merge again, the model file to load again
_BOX_LABELS = {"prompt_prefix": "선행 고정", "prompt_char_count": "인물 수", "prompt_character": "캐릭터", "prompt_copyright": "작품",
               "prompt_artist": "작가", "prompt": "프롬프트", "prompt_suffix": "후행 고정"}
_FORGE = (("forge_like.master", True),)
_FORGE_LABELS = {"noise": "노이즈", "prompt_syntax": "프롬프트 편집", "dora": "DoRA", "attention": "어텐션"}
_MIX = (("lora_mix.on", True),)
_REFERENCE = (("reference.on", True),)
_CAMERA = (("camera.on", True),)
_POSE = (("moss_pose.on", True),)


def _post_switches(section: str, label: str) -> list[Switch]:
    """The on/off fields of a post-processing section's table, under the section's own switch."""
    out = []
    for field in POST_SCHEMA[section]:
        path = f"{section}.{field['key']}"
        if field["kind"] != "bool" or path in WITHOUT_AXIS:
            continue
        needs = [(f"{section}.on", True)]
        if field["key"].startswith("cn_") and field["key"] != "cn_enable":
            needs.append((f"{section}.cn_enable", True))
        part = f" {field['section']}" if field.get("section") else ""
        out.append(Switch(path, f"[{label}{part}] {field['label']}", needs=tuple(needs)))
    return out


SWITCHES: tuple[Switch, ...] = (
    *(Switch(PROMPT_SWITCHES[box], f"[프롬프트] {label} 칸", cost=_WORDS, bake=True) for box, label in _BOX_LABELS.items()),
    Switch("negative_on", "[프롬프트] 네거티브 칸", cost=_WORDS, bake=True),
    Switch(NEGPIP, "[NegPiP] 켜기", ("anima", "moss"), cost=_PATCH),
    Switch("moss_stream", "[MOSS] fp32 stream", ("moss",), cost=_PATCH),
    Switch(MOSS_FP16, "[MOSS] FP16 연산", ("moss",), (("moss_stream", True),), _FILE),
    Switch("moss_layout.on", "[MOSS] 배치 박스", ("moss",), cost=_WORDS),
    Switch("moss_pose.on", "[MOSS] 구도 제어", ("moss",), cost=_LORAS),
    Switch("moss_pose.hands", "[MOSS] 구도 포즈: 손", ("moss",), _POSE, _WORDS),
    Switch("moss_pose.face", "[MOSS] 구도 포즈: 얼굴", ("moss",), _POSE, _WORDS),
    Switch("reference.on", "[레퍼런스] 켜기", cost=_PATCH, bake=True),
    Switch("reference.pair.count_tag", "[레퍼런스] 인원 태그 넣기", ("anima", "moss"), _REFERENCE, _WORDS, bake=True),
    Switch("reference.snapref.guidance_on", "[레퍼런스] SnapRef 가이던스", ("anima",), _REFERENCE, _PATCH),
    Switch("camera.on", "[카메라] 켜기", ("anima",), cost=_LORAS, bake=True),
    Switch("camera.weights", "[카메라] 태그 가중치", ("anima",), _CAMERA, _WORDS, bake=True),
    Switch("camera.lora.on", "[카메라] 카메라 LoRA", ("anima",), _CAMERA, _LORAS, bake=True),
    Switch("routed.on", "[Routed] 켜기", ("anima",), cost=_LORAS, bake=True),
    Switch("lora_mix.apply_all", "[LoRA Mix] 전체 자동 묶기", needs=_MIX, cost=_LORAS),
    Switch("lora_mix.steps_on", "[LoRA Mix] 스텝 구간 켜기", needs=_MIX, cost=_LORAS),
    Switch("hires.on", "[Hires] 켜기"),
    Switch("upscale.on", "[업스케일] 켜기"),
    *_post_switches("upscale", "업스케일"),
    *_post_switches("sam3", "SAM3"),
    Switch("forge_like.master", "[Forge처럼] 켜기", cost=_PATCH),
    *(Switch(f"forge_like.{key}", f"[Forge처럼] {label}", needs=_FORGE, cost=_PATCH) for key, label in _FORGE_LABELS.items()),
)
_BY_ID = {switch.id: switch for switch in SWITCHES}
_TAKE_FP16_AWAY = ("sw.moss_stream", "sw.reference.on", "sw.moss_pose.on")  # studio_state.effective_moss_fp16
_BOX_OF = {f"{ID_PREFIX}{path}": box for box, path in PROMPT_SWITCHES.items()}
_ROUTED_AXES = ("routed_artist", "routed_limit")
MIX_AXIS_IDS = frozenset(switch.id for switch in SWITCHES if switch.field.startswith("lora_mix."))


def bakes(axis_id: str) -> bool:
    return axis_id in _BY_ID and _BY_ID[axis_id].bake


def run_cost(axis_id: str, cost: float, state: dict, family: str) -> float:
    """``cost``, or a file load where the axis moves a MOSS run between bf16 and fp16: the dearer an axis, the further out it loops."""
    return max(cost, _FILE) if family == "moss" and state["moss_fp16"] and axis_id in _TAKE_FP16_AWAY else cost


def set_path(state: dict, path: str, value) -> None:
    *parents, last = path.split(".")
    node = state
    for part in parents:
        node = node[part]
    node[last] = value


def write(state: dict, axis_id: str, value: bool, family: str) -> None:
    """One column of a switch axis, with the switches it lies under."""
    switch = _BY_ID[axis_id]
    for path, needed in switch.needs:
        set_path(state, path, needed)
    set_path(state, "moss_negpip" if switch.field == NEGPIP and family == "moss" else switch.field, bool(value))


def pose_refusal(state: dict) -> str:
    """Why no column of a control axis could have a control picture on this panel."""
    if not state["moss_pose"]["image"]:
        return "구도 제어 카드에 그림이 없음"
    return "레퍼런스와 같이 못 씀: 레퍼런스를 끄기" if state["reference"]["on"] else ""


def refusal(axis_id: str, state: dict, family: str, axis_ids: list) -> str:
    """Why an axis would draw the same picture in every column on this panel ("" = it would not)."""
    switch = _BY_ID.get(axis_id)
    if switch is None:
        return ""
    if switch.families and family not in switch.families:
        return "이 모델 계열에서는 못 씀"
    box = _BOX_OF.get(axis_id)
    if (box and not (state.get(box) or "").strip()) or (switch.field == "negative_on" and not (state.get("negative") or "").strip()):
        return "칸이 비어 있어서 켜도 꺼도 같음"
    if switch.field == MOSS_FP16 and (state["reference"]["on"] or effective_moss_pose(state)):
        return "레퍼런스나 구도 제어를 켜면 늘 bf16 이라 켜도 꺼도 같음"
    if switch.field.startswith("moss_pose."):
        if (reason := pose_refusal(state)) or switch.id == MOSS_POSE:
            return reason
        if state["moss_pose"]["kind"] != "pose":
            return "구도 제어의 종류가 포즈일 때만 다름"
        return "뼈대 그림을 그대로 쓰는 중이라 켜도 꺼도 같음" if state["moss_pose"]["source"] == "skeleton" else ""
    if switch.id == MOSS_LAYOUT and not usable_boxes(state["moss_layout"]["boxes"]):
        return "배치 박스 카드에 설명을 적은 박스가 없음"
    if switch.field == "hires.on" and state["tab"] == "i2i":
        return "i2i 탭에는 Hires 가 없음"
    if switch.field == "routed.on":
        if not any(file.get("on") for file in (state.get("routed") or {}).get("files") or []):
            return "Routed LoRA 카드에 켜진 파일이 없음"
        if any(other in axis_ids for other in _ROUTED_AXES):
            return "[Routed] 작가·상한 축과 같이 못 씀"
    return ""

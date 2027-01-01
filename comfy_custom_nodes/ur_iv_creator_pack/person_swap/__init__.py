"""Pika Person Swap adapter; AusBoss prompt writer retained under MIT."""
from .node_h3_prompt_writer import AusBossH3PromptWriter
from .video import GemmaPersonSwapVideo
from .auto_prompt import GemmaPersonSwapAutoPrompt

NODE_CLASS_MAPPINGS = {
    "GemmaPersonSwapPrompt": AusBossH3PromptWriter,
    "GemmaPersonSwapVideo": GemmaPersonSwapVideo,
    "GemmaPersonSwapAutoPrompt": GemmaPersonSwapAutoPrompt,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "GemmaPersonSwapPrompt": "Gemma Person Swap Prompt Writer",
    "GemmaPersonSwapVideo": "Gemma Person Swap Video Loader",
    "GemmaPersonSwapAutoPrompt": "Gemma Person Swap Auto Prompt",
}

__all__ = [
    "AusBossH3PromptWriter",
    "GemmaPersonSwapVideo",
    "GemmaPersonSwapAutoPrompt",
    "NODE_CLASS_MAPPINGS",
    "NODE_DISPLAY_NAME_MAPPINGS",
]

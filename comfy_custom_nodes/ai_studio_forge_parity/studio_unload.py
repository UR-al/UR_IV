"""모델 내리기 (``POST /unload``): ComfyUI's image models, or the LLMs of this PC (Ollama, Strata), out of VRAM.

MOSS-Image and a 24 GB LLM do not fit one card together, so going from one to the other takes an unload first.

- ComfyUI's models go the way its own ``/free`` takes them out: the prompt worker does it between two prompts, never during
  one. They stay in RAM, so the next picture reads no file again.
- Ollama drops a model on a request with ``keep_alive: 0``, Strata (one server a model) on ``POST /unload``, with that
  server's API key if it has one; both after the answer they are writing.
"""
from __future__ import annotations

import importlib
import json
import os
import socket
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit

from .compat import require_torch

GIB = 1024 ** 3
POLL_S = 0.05
SETTLE_S = 2.0  # a picture that just reached the page may still be in the worker's hands
UNLOAD_S = 30.0
LLM_S = 5.0  # an unload takes one or two; longer than this and the LLM is writing an answer
CONNECT_S = 0.25  # an open port of this PC answers in a millisecond; a closed one Windows refuses only after two seconds
HTTP_S = 10.0
ANSWER_S = 3600  # the longest Strata waits for an answer that is being written
_DIRECT = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # this PC, whatever proxy the system has


def _management():
    return importlib.import_module("comfy.model_management")


def _prompt_queue():
    return sys.modules["server"].PromptServer.instance.prompt_queue


def vram_used() -> float | None:
    """GiB in use on ComfyUI's card, other programs' share too; None where the driver's own count (NVML) cannot be read.

    CUDA's count (``mem_get_info``) will not do: on Windows it leaves the other programs out, and so the LLM.
    """
    device = _management().get_torch_device()
    if device.type != "cuda":
        return None
    try:
        return round(require_torch().cuda.device_memory_used(device) / GIB, 1)
    except Exception:  # no nvidia-ml-py, or an older torch
        return None


def _wait(done, seconds: float, each=lambda: None) -> bool:
    """Poll ``done`` for up to ``seconds``, calling ``each`` before every look."""
    end = time.monotonic() + seconds
    while True:
        each()
        time.sleep(POLL_S)
        if done():
            return True
        if time.monotonic() > end:
            return False


# ---------------------------------------------------------------------------------------------- ComfyUI's image models

def _worker_takes(queue, flag: str) -> bool:
    """Wake the prompt worker with ``flag`` until it has taken it: a wake-up that finds it at work is lost."""
    return _wait(lambda: flag not in queue.get_flags(reset=False), UNLOAD_S, each=lambda: queue.set_flag(flag, True))


def unload_image_models() -> dict:
    """``{loaded}``, or ``{loaded, later: True}`` while ComfyUI makes a picture: they go when that one is done."""
    queue = _prompt_queue()
    loaded = bool(_management().current_loaded_models)
    if not _wait(lambda: not queue.get_tasks_remaining(), SETTLE_S):
        queue.set_flag("unload_models", True)
        return {"loaded": loaded, "later": True}
    if _worker_takes(queue, "unload_models"):
        _worker_takes(queue, "aistudio_unloaded")  # means nothing to ComfyUI: taken on the worker's next round, so the unload is over
    return {"loaded": loaded}


# ---------------------------------------------------------------------------------------------- the LLMs of this PC

def _url(address: str, default_port: int) -> str:
    """``host:port`` as a URL to ask; an address that means "every network card" is this PC."""
    scheme, _, address = address.rpartition("://")
    host, _, port = address.partition(":")
    return f"{scheme or 'http'}://{'127.0.0.1' if host in ('', '0.0.0.0') else host}:{port or default_port}"


def ollama_url() -> str:
    """Where Ollama listens, from its own ``OLLAMA_HOST``."""
    return _url((os.environ.get("OLLAMA_HOST") or "").strip().rstrip("/"), 11434)


def _strata_configs() -> list[Path]:
    """Strata's run configs: of the models registered on this PC, and of those its app has started.

    The app runs a copy of a model's config, with a port of its own (18500 and up) and an API key it makes up.
    """
    local = os.environ.get("LOCALAPPDATA")
    home = os.environ.get("STRATA_HOME") or os.path.expanduser("~/.strata")
    registered = sorted(Path(local, "Strata", "install").glob("strata-*.json")) if local else []
    return [*registered, *sorted(Path(home, "data", "native-instances").glob("*.json"))]


def _first_key(value) -> str:
    """One of the keys in a config's ``api_key``, which may hold several (a list, or commas): the server takes any of them."""
    keys = value if isinstance(value, list) else str(value or "").split(",")
    return next((key.strip() for key in map(str, keys) if key.strip()), "")


def strata_servers() -> dict[str, str]:
    """``{address: API key, "" without one}`` of the servers in Strata's run configs, running or not."""
    servers = {}
    for path in _strata_configs():
        try:
            config = json.loads(path.read_text(encoding="utf-8"))
            url = _url(f"{config.get('host') or ''}:{int(config['port'])}", 0)
            servers[url] = _first_key(config.get("api_key")) or servers.get(url, "")
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue  # not a run config, or one without an address
    return servers


def _ask(url: str, body: dict | None = None, timeout: float = HTTP_S, key: str = "") -> dict:
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(url, data, {"Content-Type": "application/json", **({"Authorization": f"Bearer {key}"} if key else {})})
    with _DIRECT.open(request, timeout=timeout) as answer:
        return json.load(answer)


class _Ollama:
    def __init__(self, url: str):
        self.url = url

    def loaded(self) -> list[str]:
        return [model["name"] for model in _ask(f"{self.url}/api/ps").get("models") or []]

    def drop(self, names: list[str]) -> None:
        for name in names:
            _ask(f"{self.url}/api/generate", {"model": name, "keep_alive": 0})


class _Strata:
    def __init__(self, url: str, key: str):
        self.url, self.key = url, key

    def loaded(self) -> list[str]:
        health = _ask(f"{self.url}/health")
        return [health["model"]] if health.get("service") == "strata" and health.get("loaded") else []

    def drop(self, names: list[str]) -> None:
        _ask(f"{self.url}/unload?wait={ANSWER_S}", {}, ANSWER_S + HTTP_S, self.key)  # answers when it is done


def _listens(url: str) -> bool:
    address = urlsplit(url)
    try:
        socket.create_connection((address.hostname, address.port), CONNECT_S).close()
        return True
    except OSError:
        return False


def _loaded(server) -> list[str]:
    try:
        return server.loaded()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return []  # gone since, or another program on that port


def unload_llms() -> dict:
    """``{names, later}``: the models that were loaded, and whether one is still busy with an answer (it goes after that)."""
    known = [_Ollama(ollama_url()), *(_Strata(url, key) for url, key in strata_servers().items())]
    with ThreadPoolExecutor(len(known)) as pool:
        held = {server: names for server, names in zip(known, pool.map(lambda server: _loaded(server) if _listens(server.url) else [], known)) if names}
    failed = []

    def drop(server, names):
        try:
            server.drop(names)
        except Exception as exc:
            failed.append(exc)

    for server, names in held.items():  # Strata's answer may take as long as the LLM's own: nobody waits for it here
        threading.Thread(target=drop, args=(server, names), daemon=True).start()
    gone = not held or _wait(lambda: failed or not any(set(names) & set(_loaded(server)) for server, names in held.items()), LLM_S)
    if failed:
        raise failed[0]
    return {"names": [name for names in held.values() for name in names], "later": not gone}


_UNLOADS = {"image": unload_image_models, "llm": unload_llms}


def handle_unload(body) -> tuple[int, dict]:
    """``{what: "image" | "llm"}`` -> ``{what, before, after, ...}``: GiB in use on the card before and after, and what that unload says."""
    what = body.get("what") if isinstance(body, dict) else None
    if what not in tuple(_UNLOADS):
        return 400, {"error": 'what must be "image" or "llm"'}
    before = vram_used()
    done = _UNLOADS[what]()
    return 200, {"what": what, "before": before, "after": vram_used(), **done}

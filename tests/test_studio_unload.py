"""모델 내리기 (pack 1.40.0): ComfyUI's image models, and the LLMs in Ollama and Strata, out of VRAM on a press.

With ``AISTUDIO_COMFY_TEST_ROOT`` set (portable python, as ``tests/test_studio_moss_fp16_runtime.py`` says) the queue is
ComfyUI's own ``PromptQueue``; without it a copy of the few methods the unload uses.
"""
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

_COMFY_ROOT = os.environ.get("AISTUDIO_COMFY_TEST_ROOT")
if _COMFY_ROOT:  # force --cpu before anything loads ComfyUI's model management
    if _COMFY_ROOT not in sys.path:
        sys.path.append(_COMFY_ROOT)
    from comfy.cli_args import args as _comfy_args  # noqa: E402

    _comfy_args.cpu = True

from comfy_custom_nodes.ai_studio_forge_parity import studio_routes, studio_unload  # noqa: E402


class _Queue:
    def __init__(self, server):
        self.not_empty = threading.Condition()
        self.queue, self.currently_running, self.flags = [], {}, {}

    def get(self, timeout=None):
        with self.not_empty:
            self.not_empty.wait(timeout)

    def get_tasks_remaining(self):
        return len(self.queue) + len(self.currently_running)

    def set_flag(self, name, data):
        with self.not_empty:
            self.flags[name] = data
            self.not_empty.notify()

    def get_flags(self, reset=True):
        with self.not_empty:
            flags = dict(self.flags)
            if reset:
                self.flags = {}
            return flags


def _prompt_queue():
    queue = _Queue
    if _COMFY_ROOT:
        from execution import PromptQueue as queue
    return queue(SimpleNamespace(queue_updated=lambda: None))


class ImageModelsTests(unittest.TestCase):
    """The prompt worker is main.py's: it sleeps until it is woken, then takes every flag there is at once."""

    def setUp(self):
        self.used, self.unloads, self.stopped = 24.0, 0, False
        self.queue = _prompt_queue()
        management = SimpleNamespace(current_loaded_models=["MOSSImage"])
        for patch in (
            mock.patch.object(studio_unload, "_prompt_queue", lambda: self.queue),
            mock.patch.object(studio_unload, "_management", lambda: management),
            mock.patch.object(studio_unload, "vram_used", lambda: self.used),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        self.worker = threading.Thread(target=self.work, daemon=True)

    def work(self):
        while not self.stopped:
            self.queue.get(timeout=20)
            if self.queue.get_flags().get("unload_models"):
                time.sleep(0.3)  # moving the weights; what wakes the worker meanwhile is lost on it
                self.used, self.unloads = 2.0, self.unloads + 1

    def start(self):
        self.worker.start()
        time.sleep(0.05)
        self.addCleanup(self.stop)

    def stop(self):
        self.stopped = True
        self.queue.set_flag("end", True)
        self.worker.join(5)

    def test_it_answers_when_comfyui_is_through_with_it(self):
        self.start()
        started = time.monotonic()
        status, done = studio_unload.handle_unload({"what": "image"})
        self.assertEqual((status, done), (200, {"what": "image", "before": 24.0, "after": 2.0, "loaded": True}))
        self.assertEqual(self.unloads, 1)
        self.assertLess(time.monotonic() - started, 3)

    def test_during_a_picture_it_is_left_to_the_end_of_it(self):
        self.queue.currently_running[0] = ("a picture",)
        with mock.patch.object(studio_unload, "SETTLE_S", 0.1):
            status, done = studio_unload.handle_unload({"what": "image"})
        self.assertEqual((status, done["later"], done["after"]), (200, True, 24.0))
        self.assertTrue(self.queue.get_flags().get("unload_models"))

    def test_a_picture_that_is_just_being_put_away_is_waited_for(self):
        self.start()
        self.queue.currently_running[0] = ("a picture",)
        threading.Timer(0.2, self.queue.currently_running.clear).start()
        self.assertEqual(studio_unload.handle_unload({"what": "image"})[1]["after"], 2.0)


class _Llm(BaseHTTPRequestHandler):
    """An LLM server of this PC: what it has loaded, what it was asked, and the models that are in the middle of an answer."""

    def answer(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        return json.loads(self.rfile.read(int(self.headers["Content-Length"])))

    def log_message(self, *args):
        pass


class _Ollama(_Llm):
    """/api/ps lists what is loaded; keep_alive 0 takes one out a moment later, or when its answer is done."""

    def do_GET(self):
        models = [{"name": name, "model": name, "size_vram": 24_000_000_000} for name in self.server.loaded]
        self.answer({"models": models} if self.path == "/api/ps" else {})

    def do_POST(self):
        body = self.body()
        self.server.asked.append((self.path, body))
        if body["model"] not in self.server.busy:
            threading.Timer(0.15, self.server.loaded.remove, [body["model"]]).start()
        self.answer({"model": body["model"], "response": "", "done": True, "done_reason": "unload"})


class _Strata(_Llm):
    """One server a model: /health says whether it is loaded, /unload?wait= answers when the answer being written is done."""

    def do_GET(self):
        self.answer({"status": "ok", "model": "muse-glimmer", "loaded": bool(self.server.loaded), "service": self.server.service})

    def do_POST(self):
        self.server.asked.append((self.path, self.body()))
        if self.server.key and self.headers["Authorization"] != f"Bearer {self.server.key}":
            return self.answer({"error": {"message": "missing or wrong API key"}}, 401)
        if self.headers["Content-Type"] != "application/json" or self.headers["Origin"]:
            return self.answer({"error": {"message": "refused"}}, 403)
        while self.server.busy:
            time.sleep(0.02)
        time.sleep(0.15)
        self.server.loaded.clear()
        return self.answer({"status": "unloaded"})


class LlmTests(unittest.TestCase):
    """No address of this PC's own Ollama or Strata is ever asked: both are looked for where the test says."""

    def setUp(self):
        self.ollama, self.strata = self.serve(_Ollama), self.serve(_Strata)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name, "home")
        self.install = Path(folder.name, "Strata", "install")
        self.install.mkdir(parents=True)
        self.register("muse", self.strata.server_port)
        for patch in (
            mock.patch.dict(os.environ, {"OLLAMA_HOST": f"127.0.0.1:{self.ollama.server_port}", "LOCALAPPDATA": folder.name,
                                         "USERPROFILE": str(self.home), "HOME": str(self.home), "http_proxy": "http://127.0.0.1:9"}),
            mock.patch.object(studio_unload, "vram_used", lambda: 2.0 + 24 * len(self.ollama.loaded) + 28 * len(self.strata.loaded)),
        ):
            patch.start()
            self.addCleanup(patch.stop)
        os.environ.pop("STRATA_HOME", None)  # back when the patch stops

    def serve(self, handler):
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        server.loaded, server.asked, server.busy, server.service, server.key = [], [], set(), "strata", ""
        server.daemon_threads = True
        threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return server

    def register(self, name, port, host="127.0.0.1", **more):
        self.install.joinpath(f"strata-{name}.json").write_text(json.dumps({"model_name": name, "host": host, "port": port, **more}), encoding="utf-8")

    def start_in_app(self, name, port, key, home=None):
        """Strata's app runs a copy of the run config, with a port and an API key of its own."""
        folder = Path(home or self.home / ".strata", "data", "native-instances")
        folder.mkdir(parents=True, exist_ok=True)
        folder.joinpath(f"{name}.json").write_text(json.dumps({"model_name": name, "host": "127.0.0.1", "port": port, "api_key": key}), encoding="utf-8")

    def unload(self):
        status, done = studio_unload.handle_unload({"what": "llm"})
        self.assertEqual(status, 200)
        return done

    def test_every_model_ollama_has_loaded_goes_and_the_answer_waits_for_it(self):
        self.ollama.loaded = ["qwen3.8:27b-q6", "toriigate:latest"]
        self.assertEqual(self.unload(), {"what": "llm", "before": 50.0, "after": 2.0, "names": ["qwen3.8:27b-q6", "toriigate:latest"], "later": False})
        self.assertEqual(self.ollama.asked, [("/api/generate", {"model": name, "keep_alive": 0}) for name in ("qwen3.8:27b-q6", "toriigate:latest")])
        self.assertEqual(self.strata.asked, [])  # nothing loaded there

    def test_so_does_the_one_strata_has_loaded(self):
        self.strata.loaded = ["muse-glimmer"]
        self.assertEqual(self.unload(), {"what": "llm", "before": 30.0, "after": 2.0, "names": ["muse-glimmer"], "later": False})
        self.assertEqual(self.strata.asked, [("/unload?wait=3600", {})])

    def test_one_that_is_still_answering_goes_when_it_is_done(self):
        self.ollama.loaded, self.ollama.busy = ["qwen3.8:27b-q6"], {"qwen3.8:27b-q6"}
        self.strata.loaded, self.strata.busy = ["muse-glimmer"], {"muse-glimmer"}
        with mock.patch.object(studio_unload, "LLM_S", 0.2):
            done = self.unload()
        self.assertEqual((done["names"], done["later"]), (["qwen3.8:27b-q6", "muse-glimmer"], True))
        self.strata.busy.clear()
        time.sleep(0.5)
        self.assertEqual(self.strata.loaded, [])  # asked once, it still went

    def test_nothing_loaded_asks_for_nothing(self):
        done = self.unload()
        self.assertEqual((done["names"], done["later"], self.ollama.asked, self.strata.asked), ([], False, [], []))

    def test_servers_that_are_off_are_passed_over_quickly(self):
        # Windows refuses a closed port of its own only after two seconds; these are looked at side by side, a quarter of a second each
        for port in (1, 2, 3, 4):
            self.register(f"off{port}", port)
        self.install.joinpath("strata-broken.json").write_text("{", encoding="utf-8")
        self.strata.loaded = ["muse-glimmer"]
        started = time.monotonic()
        with mock.patch.dict(os.environ, {"OLLAMA_HOST": "127.0.0.1:9"}):
            self.assertEqual(self.unload()["names"], ["muse-glimmer"])
        self.assertLess(time.monotonic() - started, 2)

    def test_another_program_on_a_strata_port_is_left_alone(self):
        self.strata.service, self.strata.loaded = "something else", ["x"]
        self.assertEqual((self.unload()["names"], self.strata.asked), ([], []))

    def test_a_model_that_strata_s_app_started_goes_too(self):
        self.register("muse", 1)  # nobody listens where it is registered
        self.start_in_app("c63ee0d4", self.strata.server_port, "the app's key")
        self.strata.loaded, self.strata.key = ["muse-glimmer"], "the app's key"
        done = self.unload()
        self.assertEqual(done, {"what": "llm", "before": 30.0, "after": 2.0, "names": ["muse-glimmer"], "later": False})
        self.assertEqual(self.strata.asked, [("/unload?wait=3600", {})])

    def test_a_key_in_a_registered_config_is_used(self):
        self.strata.key = "first"
        for key in ("first", " first ", "first,second", ["first", "second"]):
            self.register("muse", self.strata.server_port, api_key=key)
            self.strata.loaded = ["muse-glimmer"]
            self.assertEqual((self.unload()["names"], self.strata.loaded), (["muse-glimmer"], []), key)

    def test_a_refusal_is_told(self):
        self.strata.loaded, self.strata.key = ["muse-glimmer"], "set"
        with self.assertRaisesRegex(Exception, "401"):
            self.unload()

    def test_the_addresses(self):
        for text, url in (("", "http://127.0.0.1:11434"), ("0.0.0.0", "http://127.0.0.1:11434"), ("0.0.0.0:5000", "http://127.0.0.1:5000"),
                          (":5000", "http://127.0.0.1:5000"), ("http://localhost:5000/", "http://localhost:5000"), ("pc.lan", "http://pc.lan:11434")):
            with mock.patch.dict(os.environ, {"OLLAMA_HOST": text}):
                self.assertEqual(studio_unload.ollama_url(), url, text)
        self.register("lan", 8084, "0.0.0.0")
        self.register("same", self.strata.server_port)
        registered = {"http://127.0.0.1:8084": "", f"http://127.0.0.1:{self.strata.server_port}": ""}
        self.assertEqual(studio_unload.strata_servers(), registered)
        self.start_in_app("one", 18500, "k1")
        self.start_in_app("same", 8084, "k2")  # the app was told to use the port it is registered with
        self.assertEqual(studio_unload.strata_servers(), {**registered, "http://127.0.0.1:18500": "k1", "http://127.0.0.1:8084": "k2"})
        elsewhere = self.home / "elsewhere"
        self.start_in_app("two", 18501, "k3", home=elsewhere)
        with mock.patch.dict(os.environ, {"STRATA_HOME": str(elsewhere)}):
            del os.environ["LOCALAPPDATA"]  # not Windows
            self.assertEqual(studio_unload.strata_servers(), {"http://127.0.0.1:18501": "k3"})


class RouteTests(unittest.TestCase):
    def test_it_is_mounted(self):
        self.assertIn(("POST", "/unload"), studio_routes._HANDLERS)

    def test_anything_else_is_refused(self):
        for body in (None, [], {}, {"what": "all"}, {"what": []}):
            self.assertEqual(studio_unload.handle_unload(body)[0], 400, body)

    def test_the_memory_in_use_is_the_whole_card_s(self):
        # on Windows CUDA's own count (mem_get_info) leaves the other programs out: 2.9 GiB with an LLM of 29 in the card
        gib = 1024 ** 3

        def no_nvml(device):
            raise ModuleNotFoundError("nvidia-ml-py does not seem to be installed")

        for kind, reading, used in (("cuda", lambda device: int(30.73 * gib), 30.7), ("cuda", no_nvml, None), ("cpu", no_nvml, None)):
            torch = SimpleNamespace(cuda=SimpleNamespace(device_memory_used=reading, mem_get_info=lambda device: (29 * gib, 32 * gib)))
            management = SimpleNamespace(get_torch_device=lambda: SimpleNamespace(type=kind))
            with mock.patch.object(studio_unload, "_management", lambda: management), mock.patch.object(studio_unload, "require_torch", lambda: torch):
                self.assertEqual(studio_unload.vram_used(), used)


if __name__ == "__main__":
    unittest.main()

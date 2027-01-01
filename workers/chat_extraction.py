"""Run one cancellable chat extraction request off the UI thread."""
from __future__ import annotations

import tempfile
from pathlib import Path

from core.chat_generation import MediaGenerationJob, read_reference_image
from core.error_handler import sanitize_for_ui
from core.secrets_store import redact_secrets


def run_prompt_extraction(job: MediaGenerationJob, provider: str, model: str, url: str) -> None:
    plan = job.plan
    results = []
    count = len(plan.images)
    try:
        from core.taggers.prompt_extractor import extract_generation_prompt
        with tempfile.TemporaryDirectory(prefix='aistudio-chat-extract-') as temporary:
            # The extractor decodes by file signature. Reuse one private file for this request.
            source = Path(temporary) / 'source'
            for index, ref in enumerate(plan.images):
                job.check_cancelled()
                source.write_bytes(read_reference_image(ref))

                def progress(stage):
                    if job.cancelled.is_set() or stage['stage'] in ('complete', 'stopped'):
                        return
                    label = stage['label']
                    if count > 1:
                        label = f'{index + 1}/{count} · {label}'
                    job.event(stage['stage'], message=label,
                              progress=(index * 100 + stage['percent']) // count)

                result = extract_generation_prompt(
                    source, plan.family, tagger_id=plan.tagger, mode=plan.extract_mode,
                    provider=provider, model=model, base_url=url, instruction=plan.prompt,
                    device='cpu', on_progress=progress, should_stop=job.cancelled.is_set,
                )
                if result.stopped:
                    job.cancel()
                job.check_cancelled()
                results.append(result.to_dict())
        job.terminal(results=results)
    except Exception as exc:
        job.terminal(error=sanitize_for_ui(redact_secrets(exc), max_len=2000))

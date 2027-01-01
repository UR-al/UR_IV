"""Expose sampler steps for image editors without touching their originals, masks or previews."""


def connect_image_steps(mw, worker, job: str) -> None:
    progress = getattr(worker, 'progress', None)
    push = getattr(getattr(mw, 'vue_bridge', None), 'pushWidgetProperty', None)
    if progress is None or not callable(push):
        return
    widget = f'{job}_job'
    push(widget, 'steps', None)
    last = None

    def publish(step: int, total: int, _preview) -> None:
        nonlocal last
        if getattr(mw, f'_vue_{job}_worker', None) is not worker or getattr(worker, f'_{job}_finished', False):
            return
        if total <= 0 or step < 0 or (step, total) == (0, 100) or (step, total) == last:
            return
        last = (step, total)
        push(widget, 'steps', {'step': step, 'total': total})

    progress.connect(publish)

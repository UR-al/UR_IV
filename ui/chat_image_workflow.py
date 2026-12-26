"""MOSS and Qwen chat generation on the selected ComfyUI server."""
from __future__ import annotations

import re
from pathlib import Path


def _server_model(info, node, field, pattern):
    definition = info.get(node, {}).get('input', {}).get('required', {}).get(field, [])
    choices = definition[0] if definition else []
    if choices == 'COMBO' and len(definition) > 1:
        choices = definition[1].get('options', [])
    if isinstance(choices, (list, tuple)):
        for choice in choices:
            if isinstance(choice, str) and re.fullmatch(pattern, Path(choice.replace('\\', '/')).name, re.I):
                return choice
    label = {'unet_name': '확산 모델', 'clip_name': '텍스트 인코더', 'vae_name': 'VAE'}[field]
    raise ValueError(f'ComfyUI의 {node} 목록에서 이 계열에 맞는 {label} 파일을 찾을 수 없습니다.')


def build_chat_image_graph(params, images, info):
    """Resolve only files offered by the server's loaders. References are upload names."""
    mode = params['mode']
    if mode not in {'moss_t2i', 'moss_edit', 'qwen_t2i', 'qwen_edit', 'qwen_composite'}:
        raise ValueError('지원하지 않는 채팅 이미지 생성 모드입니다')
    from core.chat_generation import MAX_REFERENCE_IMAGES
    needs_reference = mode.endswith(('_edit', '_composite'))
    if len(images) > MAX_REFERENCE_IMAGES or bool(images) != needs_reference:
        raise ValueError('이미지 생성 모드와 참조 이미지 수가 일치하지 않습니다')
    moss = mode.startswith('moss_')
    graph = {}

    def node(kind, **inputs):
        identifier = str(len(graph) + 1)
        graph[identifier] = {'class_type': kind, 'inputs': inputs}
        return [identifier, 0]

    clip_loader = 'CLIPLoader'
    unet_loader = 'UNETLoader'
    if moss:
        if 'MOSSImageUNETLoader' in info and 'MOSSImageCLIPLoader' in info:
            unet_loader, clip_loader = 'MOSSImageUNETLoader', 'MOSSImageCLIPLoader'
        unet_pattern = r'moss[-_ ]image[-_ ](?:sft|base)(?:[-_ ].*)?\.safetensors'
        clip_pattern = r'qwen[-_ ]?3[._]5[-_ ]9b.*(?:moss|sft).*\.safetensors'
        vae_pattern = r'moss[-_ ]image[-_ ]vae.*\.safetensors'
    else:
        unet_pattern = (r'qwen[-_ ]image[-_ ]edit[-_ ](?:2509|2511).*\.safetensors' if images else
                        r'qwen[-_ ]image(?:[-_ ](?:2512|fp8|bf16|fp16).*)?\.safetensors')
        clip_pattern = r'qwen[-_ ]?2[._]5[-_ ]vl[-_ ]7b.*\.safetensors'
        vae_pattern = r'qwen[-_ ]image[-_ ]vae.*\.safetensors'

    model = node(unet_loader, unet_name=_server_model(info, unet_loader, 'unet_name', unet_pattern),
                 weight_dtype='default')
    clip_inputs = {'clip_name': _server_model(info, clip_loader, 'clip_name', clip_pattern), 'device': 'default'}
    if clip_loader == 'CLIPLoader':
        clip_inputs['type'] = 'moss_image' if moss else 'qwen_image'
    clip = node(clip_loader, **clip_inputs)
    vae = node('VAELoader', vae_name=_server_model(info, 'VAELoader', 'vae_name', vae_pattern))
    width, height = params.get('width', 1024), params.get('height', 1024)
    positive, negative = params['prompt'], params.get('negative', '')
    references = [node('LoadImage', image=image) for image in images]
    denoise = 1.0
    if references and not moss:
        # Qwen Edit Plus sees three images in its vision encoder. Its edit DiT
        # can also consume further VAE references through ReferenceLatent.
        slots = {f'image{i}': image for i, image in enumerate(references[:3], 1)}
        pos = node('TextEncodeQwenImageEditPlus', clip=clip, vae=vae, prompt=positive, **slots)
        neg = node('TextEncodeQwenImageEditPlus', clip=clip, vae=vae, prompt=negative, **slots)
        latent = node('VAEEncode', vae=vae, pixels=node('FluxKontextImageScale', image=references[0]))
        if len(references) == 4:
            fourth = node('VAEEncode', vae=vae, pixels=node('FluxKontextImageScale', image=references[3]))
            pos = node('ReferenceLatent', conditioning=pos, latent=fourth)
            neg = node('ReferenceLatent', conditioning=neg, latent=fourth)
    else:
        pos = node('CLIPTextEncode', clip=clip, text=positive)
        neg = node('CLIPTextEncode', clip=clip, text=negative)
        if references:
            # MOSS base img2img edits each reference in one equal-sized batch.
            scaled = [node('ImageScale', image=image, upscale_method='lanczos', crop='center',
                           width=width, height=height) for image in references]
            batch = scaled[0]
            for image in scaled[1:]:
                batch = node('ImageBatch', image1=batch, image2=image)
            latent = node('VAEEncode', vae=vae, pixels=batch)
            denoise = params.get('denoise', .65)
        else:
            latent = node('EmptyFlux2LatentImage' if moss else 'EmptySD3LatentImage',
                          width=width, height=height, batch_size=1)
    if not moss:
        model = node('ModelSamplingAuraFlow', model=model, shift=3.1)
    samples = node('KSampler', model=model, positive=pos, negative=neg, latent_image=latent,
                   seed=params['seed'], steps=params.get('steps', 50 if moss else 40),
                   cfg=params.get('cfg', 3.0 if moss else 4.0), sampler_name=params.get('sampler', 'euler'),
                   scheduler='sgm_uniform' if moss else 'simple', denoise=denoise)
    node('SaveImage', images=node('VAEDecode', samples=samples, vae=vae), filename_prefix='AIStudio/chat')
    return {'workflow': graph, 'required_node_types': sorted({n['class_type'] for n in graph.values()})}


def run_chat_image_workflow(host, payload):
    from backends import BackendType, get_backend, get_backend_type

    if get_backend_type() != BackendType.COMFYUI:
        raise RuntimeError('MOSS·Qwen 이미지 생성에는 ComfyUI 백엔드가 필요합니다.')
    backend = get_backend()
    mode = payload['mode']
    params = dict(payload)
    if params['seed'] < 0:
        params['seed'] = host._creator_random_seed(mode)
    paths = payload.get('sourcePaths') or ([payload['sourcePath']] if payload.get('sourcePath') else [])
    info = host._creator_object_info(backend, host._creator_cancel_event.is_set)
    built = build_chat_image_graph(params, paths, info)
    host._creator_check_nodes(built, set(info))
    host._creator_resolve_comfy_choices(built, info)
    with host._creator_reserve(backend, mode, host._creator_should_unload_ollama()):
        for entry in built['workflow'].values():
            if entry['class_type'] == 'LoadImage':
                host._creator_check_cancelled()
                inputs = entry['inputs']
                inputs['image'] = host._creator_upload_file(backend, Path(inputs['image']), 'chat_reference')
        result = host._creator_run_workflow(backend, built, host._creator_progress_callback)
    host._creator_check_cancelled()
    artifacts = host._creator_save_artifacts(result.artifacts, mode)
    host._creator_emit('creatorResult', {'requestId': payload['requestId'], 'mode': mode,
                                        'ok': bool(artifacts), 'artifacts': artifacts})

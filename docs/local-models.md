# Local models

Local ComfyUI model rows are data, not code. Each row is a directory holding a JSON manifest and the ComfyUI API-format graphs it names. The api reads and validates every manifest once at startup (`api/src/providers/comfyui/catalog.ts`); any failure stops the start with an error that names the offending file path and a fixed reason, never the file's contents.

Local rows register only when `COMFYUI_BASE_URL` is set. Video rows also need `VIDEO_MODELS_ENABLED`, and every local row is visible only to users in `LOCAL_MODELS_USERS`.

## Directory layout

```text
<models dir>/
  <model id>/
    model.json       manifest
    workflow.json    base graph
    reference.json   optional reference-image graph
    extend.json      optional video continuation graph
  _graphs/           ignored by the loader
```

The directory name must equal the manifest `id`. The loader skips directories whose names start with `_` or `.`; `_graphs/` holds graphs no row binds. Graph file names are relative to the manifest's directory and cannot contain a path. Symbolic links are never followed: a symlink or special file at the top of a models directory or inside a model directory stops the start.

The built-in rows live in `api/src/providers/comfyui/models/` and ship with the api image.

## Bundled rows

| Id | Family | State | Weights |
|---|---|---|---|
| `moss-base` | `moss` | enabled | MOSS Image Base INT8 ConvRot DiT, `qwen3.5_9b_int8_convrot` encoder, `flux2-vae` |
| `moss-image-edit` | `moss` | disabled | SFT edit adapter, 1–4 source pictures |
| `moss-depth` | `moss` | disabled | SFT control adapter, one precomputed depth map |
| `moss-color` | `moss` | disabled | SFT control adapter, flat region map first and optional depth map second |
| `minimax-h3-image` | `h3image` | enabled | `minimax_h3_image_pruned_int8_convrot` DiT, `qwen3vl_32b_minimax_h3_nvfp4_awq` encoder, `minimax_h3_image_vae_fp16`; the reference graph loads the same three files |
| `ideogram-4-6` | `ideogram` | enabled | `ideogram_4.6_int8_convrot` DiT, `qwen3vl_8b_int8_convrot` encoder, `flux2-vae` (shared with `moss-base`); the reference graph loads the same three files |
| `ideogram-4-6-ck` | `ideogram` | disabled | Same weights as `ideogram-4-6`, with Comfy Kitchen attention for 8 MP text-to-image. See [setup and compatibility](providers.md#ideogram-46-ck). |
| `minimax-h3-i2v` | `video` | disabled template | see below; includes the extend graph |
| `minimax-h3-t2v` | `video` | disabled template | see below |

`minimax-h3-image` is MiniMax's open-weights image model (released 2026-11-10); one checkpoint does text-to-image, editing and composition from reference pictures. The graph runs the core `MiniMaxH3ImageConditioning` node, which encodes the prompt through the `minimax` `CLIPLoader` and emits both the positive conditioning and the latent, into one `SamplerCustomAdvanced`: core `SamplerLCM` with its per-step noise multiplier ramped from 1.1 to 0.9, `BasicScheduler` on `simple`, `RandomNoise`, and a guidance-free `BasicGuider`, so the graph has no negative branch. The checkpoint is step-distilled and LCM re-noises between steps. In a matched-seed comparison on 2026-11-11 (four prompts with people, 16 MP) Euler on the same sigmas over-sharpened skin, added moles and blotches and rendered people visibly older than prompted; LCM gave even skin with fine texture and the stated age at the same speed. A constant multiplier of 1.0 was nearly indistinguishable from the ramp, and rendering at 20 MP instead of 16 MP gave no visible gain. Text-to-image runs in edit mode: the base graph feeds one black 512x512 core `EmptyImage` to the conditioning node's `images.image_1`, with the VAE left off so the picture only adds vision tokens to the encoder and anchors no latent. Plain text conditioning renders crusty skin, spurious moles and blocky hair, and the sampler is tuned for the edit path. In a matched-seed comparison on 2026-11-22 (one adult nude scene, three seeds, 16 MP) edit mode gave cleaner skin, slimmer bodies and ages closer to the prompt at about the same speed (22 s against 20 s warm), with less variety between seeds; KJNodes' `MiniMaxH3PromptWeight` in its empty-image mode (vision tokens over the first 25% of sampling only) looked the same, so the row uses the core nodes. It needs ComfyUI 0.45.0 or later. The row renders one image per roll (`batched: false`, `defaultCount: 1`) because the model's ComfyUI implementation supports batch size 1 only. The checkpoint is distilled onto a fixed 6-step sigma grid, so `defaultSteps` is 6 and the row should stay at 6 steps: the per-model step override is still offered, as for every local row, but the stock schedulers only land on the distilled grid at that count. It renders about 16 MP, the size the model card recommends, on the `h3image-16mp` map, and delivers a 2048 px long edge (`outputLongEdge: 2048`): the decoded frame passes through one `ImageScaleBy` (`lanczos`) before the save node, so the stored image is a supersampled 1536x2048 at 3:4. The reduction costs about half a second and replaces a 20 to 34 MB PNG with one of 3 to 7 MB (measured per ratio on 2026-11-10). Verified by live render 2026-11-10 on ComfyUI 0.45.0 (RTX 4090): 2048x2048 in 8 s warm, 2880x2880 in 17 s, 4096x4096 in 22 s. The LCM recipe was verified through these graphs on 2026-11-11 on the same host: 3552x4736 in 23 s, 2496x3328 in 14 s, 1728x2304 in 8 s, and reference renders with one picture at 1728x2304 in 14 s and at 2496x3328 in 18 s and with two pictures at 1728x2304 in 21 s. It keys residency on its own id. The only file it shares with the video rows below is the `qwen3vl_32b_minimax_h3_nvfp4_awq` text encoder.

Its `reference.json` is the base graph with three `LoadImage` nodes wired to the conditioning node's `images.image_1` to `images.image_3` inputs (`maxReferenceImages: 3`) in place of the black placeholder; real pictures already select edit mode. The prompt names them `<Picture 1>` to `<Picture 3>`; with the VAE connected, as here, each picture conditions the Qwen3-VL encoder and is also anchored as a reference latent. Reference requests render on the `h3image-4mp` map (`referenceRatioMap`), about 4 MP, the area the model is tuned for and the size of its official edit workflow, and are delivered at the same 2048 px long edge. Verified by live render 2026-11-10 on the same host through this graph: one, two and three pictures at 1728x2304 in 17 s, 30 s and 46 s. At the base graph's 16 MP a one-picture edit took about 95 s, came out over-sharpened, and a new scene around a referenced person failed.

The row declares `resolutionMaps` (`h3image-4mp`, `h3image-8mp`, `h3image-16mp`), so a user can pick 4, 8 or 16 MP for each mode under **Settings → Image models** (**Size** and **Size with reference pictures**); the defaults stay 16 MP without pictures and 4 MP with them. `h3image-8mp` keeps the 16 MP map's aspect exactly on the 32 px grid (2496x3328 at 3:4), and every size is delivered at the same 2048 px long edge unless the user turns "Downsize to 2K" off, which delivers the rendered size.

`ideogram-4-6` is Ideogram 4.6 (open weights, released 2026-12-09): one 9.3B flow-matching DiT for text-to-image and for editing and composition from reference pictures, with a Qwen3-VL-8B text encoder loaded through `CLIPLoader` type `ideogram4` and the FLUX.2 VAE. The model runs one pass per step with no CFG and no negative prompt, so the base graph is `CLIPTextEncode` into a guidance-free `BasicGuider` and one `SamplerCustomAdvanced` on an `EmptyFlux2LatentImage`. The sampler is the official recipe from ComfyUI's two Ideogram 4.6 templates and the vendor's inference guide: `KSamplerSelect` `euler` and `Ideogram4Scheduler` at 12 steps (`defaultSteps: 12`) with `mu` 1.25, `std` 2.25 and `alpha` 0.25; the scheduler takes the render width and height to shift the schedule. Neither official template sets an attention backend, and ComfyUI issue 18334 reports crashes with a non-default one on this model, so the graphs carry no `ModelAttentionBackend`. The row renders at about 4 MP by default on `ideogram-4mp` and offers 8 and 16 MP (`resolutionMaps`: `ideogram-4mp`, `ideogram-8mp`, `ideogram-16mp`) for both modes. The model takes every side as a multiple of 16 from 256 to 8192 px, at most 4096x4096 px in total and an aspect of at most 6:1; every size in these maps is a multiple of 32, so a tile from this row is a valid reference picture as rendered, and the 16 MP map stays at or under the model's ceiling and the worker's PNG cap. It delivers the rendered size (no `outputLongEdge`). The row renders one image per roll (`batched: false`, `defaultCount: 1`): batches of several images at 8 and 16 MP are an unmeasured VRAM risk on a 24 GB card.

Its `reference.json` takes one to three pictures (`maxReferenceImages: 3`). As in the official edit template, each `LoadImage` passes through a `ResizeImageMaskNode` (`stretch to multiple`, 32, `lanczos`), and one `ReferenceMultiLatent` (`keep resolution`, VAE connected; without the VAE the pictures are silently ignored) appends the reference latents to the positive conditioning. The output keeps the user's ratio and render size; the node's third output, a latent the size of the first picture, is unused. The decode then passes through `Ideogram46Snapback` (`change_threshold` 15, `blur` 8, `feather` 60, `shade_match` on) against the first picture as uploaded, which restores the pixels the edit left unchanged; it passes the image through untouched when the sizes differ, so editing a tile at its own ratio and size is the case it improves. When a request leaves a slot empty, its loader and its resize node are removed and `ReferenceMultiLatent` keeps the supplied pictures only. The model accepts at most 4096x4096 px per picture and 20,480 reference tokens (one per 32x32 px tile) across all pictures of a render, so the manifest declares `referencePixelLimits` (`each` 16,777,216, `total` 20,971,520) and the adapter fits the pictures to it before upload.

Ideogram accepts prose and structured captions. [Scene planning](providers.md#ideogram-composition-and-review) prepares a caption by default and preserves the original brief in history. Compose new image bypasses Snapback on the reference graph. It needs ComfyUI 0.48.0 or later, which added `Ideogram46Snapback`, `ReferenceMultiLatent` and Ideogram 4.6 support. Weight files (all stock): `ideogram_4.6_int8_convrot.safetensors` (`diffusion_models`), `qwen3vl_8b_int8_convrot.safetensors` (`text_encoders`) and `flux2-vae.safetensors` (`vae`). It keys residency on its own id.

The two MiniMax H3 video rows are templates derived from ComfyUI's official H3 workflow: the stock transformer `minimax_h3_fl2va_pruned_int8_convrot.safetensors` (`UNETLoader`, `weight_dtype: default`) through `LoraLoaderModelOnly` with the official 8-step turbo LoRA `minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors` at strength 1, the `qwen3vl_32b_minimax_h3_nvfp4_awq` encoder, the `minimax_h3_video_vae_int8_convrot` video VAE and the `minimax_h3_audio_vae_fp32` audio VAE. The i2v, t2v and extend graphs load the same weights, so the pair shares the `minimax-h3` residency key. **These templates are unverified on a live host.** They ship with `"enabled": false`; render through each graph against a real ComfyUI before enabling them with `COMFYUI_ENABLE_MODELS=minimax-h3-i2v,minimax-h3-t2v` or an external override manifest, and record the verification date with that change. If you enable local video outside Docker, install `ffmpeg` first (see [Getting started](getting-started.md#1-install-the-prerequisites)).

## Manifest schema

The Zod schema is `api/src/providers/comfyui/manifest.ts`. Unknown keys are rejected.

| Field | Required | Meaning |
|---|---|---|
| `id` | yes | Wire model id, `^[a-z0-9-]+$`. |
| `name` | yes | Display name. |
| `family` | yes | `moss`, `h3image`, `ideogram` or `video`. An image family must match the prompt family the id classifies to (`classifyImageModelTarget`: an id containing `moss` is `moss`, one containing `h3-image` is `h3image`, one containing `ideogram` is `ideogram`). |
| `order` | yes, except on an override | Integer sort key. Rows sort by `order`, then `id`. Orders are unique across the merged catalog. |
| `enabled` | no | Defaults to `true`. See below. |
| `overrides` | no | `true` on an external manifest that replaces a built-in. |
| `residencyKey` | no | Rows sharing a key load identical loader nodes, so switching between them skips VRAM eviction. Defaults to `id`. |
| `saveImageNodeId` | yes | Terminal output node id; it must exist in every graph. `SaveImageWebsocket` for images, `SaveVideo` for video. |
| `requiredPlaceholders` | yes | Placeholders the base graph must contain, such as `{{prompt}}`, `{{seed}}`, `{{width}}`, `{{height}}`, `{{count}}` and `{{steps}}`. A reference graph (and `graphs.base` when `requiresReferenceImages` is `true`, where both keys point to the same file) must also contain `{{referenceImage}}`, plus `{{referenceImage2}}`, `{{referenceImage3}}` and `{{referenceImage4}}` when `maxReferenceImages` declares those slots; no other graph may contain a reference slot. |
| `defaultSteps` | yes | Base-sampler steps substituted into `{{steps}}`. Users may override them per model. |
| `ratioMap` | yes | Name of a render-size map in `api/src/providers/comfyui/ratioMaps.ts`: `moss-1mp`, `moss-2mp`, `moss-turbo-1.5mp`, `moss-hires-1.66mp`, `h3image-16mp`, `h3image-8mp`, `h3image-4mp`, `ideogram-4mp`, `ideogram-8mp`, `ideogram-16mp` or `h3-768p`. No built-in row uses `moss-turbo-1.5mp` or `moss-hires-1.66mp`; they exist for custom graphs. |
| `supportedRatios` | yes | Ratios offered on the wire. |
| `defaultRatio` | no | Must be a supported ratio. |
| `supportedDurations`, `defaultDuration` | video only | Clip lengths in frames. Each must be a member of `VIDEO_DURATION_FRAMES` in `shared`; the default must be supported. |
| `size` | yes | Display label for size and precision. |
| `latency` | yes | `fast`, `medium` or `slow`. |
| `batched`, `defaultCount` | yes | Whether one job renders several images, and the default count (capped by `COMFYUI_BATCH_MAX`). |
| `outputKind` | no | `image` (default) or `video`. A `video` family manifest must say `video`; an image family cannot. |
| `promptFormat` | no | `h3-motion` for rows whose prompts go through motion enhancement. |
| `graphs` | yes | `{ "base": ..., "reference"?: ..., "extend"?: ... }`. Only video rows may declare `extend`. A reference graph makes the row accept reference images. |
| `mossTrigger` | no | Exact positive prefix including whitespace. Use a direct positive encoder. The provider puts the prefix inside `summary.caption` for layouts. |
| `mossProfile` | no | Photographic expansion guidance for `phone`, `film`, `snapshot`, `detail` or `amateur`. |
| `requiresReferenceImages` | no | Set to `true` for reference-only MOSS. Both graph keys must name the same file. At least one upload is mandatory. |
| `maxReferenceImages` | no | Reference images the reference graph accepts, 1 to 4, one `LoadImage` slot each. Defaults to 1. Four is the private worker's per-job input cap. The loader of a slot the request leaves empty is removed from the submitted graph together with every link that read from it, and so is every node whose link inputs all come from removed nodes (such as a per-slot resize). |
| `referencePixelLimits` | no | `{ "each": ..., "total": ... }`, positive integers; requires a reference graph. Before the pictures are validated and uploaded, one over `each` pixels is scaled down to fit it, then all of them are scaled by one factor when together they still exceed `total`. Scaling keeps the aspect, rounds down, uses a Lanczos kernel and re-encodes as 8-bit RGB PNG without alpha; pictures already inside both limits are sent byte-identical. |
| `referenceRatioMap` | no | Ratio map the reference graph renders at, when it differs from `ratioMap`. |
| `resolutionMaps` | no | `{ "4mp": ..., "8mp": ..., "16mp": ... }`, exactly those three keys, each a ratio map name. Image rows only. Offers the render size as a per-user setting (Settings → Image models), chosen separately for text-to-image and for requests with reference pictures. `ratioMap` must be one of the three maps and is the text-to-image default; with a reference graph, `referenceRatioMap` (or `ratioMap` when unset) must be one too and is the reference default. |
| `outputLongEdge` | no | Long edge in pixels of the delivered image, image rows only. Every graph of the row must then end in an `ImageScaleBy` whose `scale_by` is `{{outputScale}}`; the adapter fills it with `outputLongEdge` over the long edge the request renders at, never above 1, or with 1 when the user turned the per-user "Downsize to 2K" switch off (Settings → Image models; offered only on rows that set this field). At 1 `buildWorkflow` removes that `ImageScaleBy` and points its consumer at the node's `image` source. A graph may carry `{{outputScale}}` only when the manifest sets this field. |
| `extendRequiredPlaceholders` | no | Placeholders the continuation graph requires, when they differ from the base. |
| `requiredModelFiles` | yes | Weight files the host must have registered before the row is available. |
| `referenceRequiredModelFiles` | no | Extra weights needed only by the reference graph. |
| `requiredClipType` | no | `CLIPLoader` type the host must advertise. |

## External directory and overrides

`COMFYUI_MODELS_DIR` names an optional extra directory with the same layout, read after the built-ins. A deployment can mount it read-only.

- An external manifest with a new id adds a row. It needs its own `order`.
- An external manifest with a built-in's id must set `"overrides": true`. It then replaces the built-in entirely: manifest and every graph come from the external directory, with no field merge. It keeps the built-in's `order` unless it sets its own. The api logs `local_model_override` with the id at info.
- A duplicate id without `"overrides": true`, or `"overrides": true` on an id with no built-in, stops the start.

## Enabling and disabling

A manifest with `"enabled": false` is validated but not registered, and the api logs `local_model_disabled` with the id at info. `COMFYUI_ENABLE_MODELS` (comma-separated ids, default empty) registers listed ids despite `"enabled": false`. An override's own `enabled` applies, so an external manifest can enable a disabled built-in.

Enable a model only after a live render through its graphs against a real ComfyUI, and record that date with the change.

## Validation

Startup checks every manifest against the schema, resolves and parses every graph, checks the required placeholders and the save node, rejects any `{{token}}` that is not a known placeholder, and checks the ratio map name, the frame grid, the family rules, and unique ids and orders. A row's reference and extend graphs must load the same weight-bearing nodes as its base graph; a reference graph may add LoRA loaders. Registered rows that share a `residencyKey` must load identical weight-bearing nodes in their base graphs and declare the same `requiredModelFiles`, because switching between them skips VRAM eviction.

`api/scripts/validate-models.ts` runs the same checks over every manifest, disabled ones included, and adds the recipe invariants:

- every graph class is in the worker allowlist (`infra/comfyui/atelier_private/allowed_nodes.json`), the save node has the right class, every required weight file appears in the graph, and every `CLIPLoader` uses `requiredClipType`;
- a graph with `{{outputScale}}` has exactly one `ImageScaleBy` carrying it, with `upscale_method` `lanczos`, reading the final `VAEDecode` and feeding the save node. Lanczos runs through Pillow and is anti-aliased; `bilinear` and `bicubic` call `torch.nn.functional.interpolate` without anti-aliasing and alias when reducing by more than 2x, and `area` is alias-free but softer;
- MOSS layouts need no manifest key: a row whose base graph hands `{{prompt}}` to a `CLIPTextEncode` as its whole text gets queue-time layout conversion and pixel boxes at dispatch, and a graph that wraps the prompt first (a `StringConcatenate` joining a trigger word, say) keeps prose (`promptIsEncoderText`);
- MOSS reference-only graphs use the [ComfyUI reference adapters](https://github.com/Comfy-Org/docs/blob/main/tutorials/image/moss-image/moss-image.mdx) over SFT with the full FLUX.2 VAE and INT8 Qwen encoder. Edit uses Euler/normal at CFG 4, skipping layer 22, and the same `Moss-Image-Edit` format on both branches. Keep instructions short and identify each picture's purpose. Control uses ER-SDE/simple at CFG 3, skipping layer 24. Provide actual depth or flat region maps in the selected aspect ratio. The graph resizes them to the canvas and conditions both branches at strength 1 through 60% of sampling. A normal photo does not supply depth. Verify each template on the worker before enabling it.
- MOSS text-to-image: `requiredClipType` `moss_image`, every `KSampler` in a graph on the same sampler (a hires pass keeps a literal step count), and exactly one base sampler, either a `KSampler` at `{{steps}}` or a `SamplerCustom` with `add_noise` on and `noise_seed` `{{seed}}` whose sampler is a `SamplerER_SDE` on `ER-SDE` at `s_noise` 1.0 to 1.1 and whose sigmas come from a `BasicScheduler` on `simple` at `{{steps}}` and denoise 1.0 for the same model (any `KSampler` beside it uses `er_sde`); a `ConditioningZeroOut` negative and no skip-layer guidance at CFG 1.0 on the base sampler, a real `CLIPTextEncode` negative above it, and skip-layer guidance only on single blocks `22` or `22, 24`, with `er_sde` in either form;
- H3 Image: `requiredClipType` `minimax`, exactly one `SamplerCustomAdvanced` and no `KSampler`; its sampler is `SamplerLCM` at `s_noise` 1.1, `s_noise_end` 0.9 and `noise_clip_std` 0, its sigmas the one `BasicScheduler` on `simple` at `{{steps}}` and denoise 1.0, its noise the one `RandomNoise` seeded by `{{seed}}`, its guider the one `BasicGuider` (no `CFGGuider`) on output 0 of the single `MiniMaxH3ImageConditioning`, and its latent that node's output 1; no `CLIPTextEncode`, and no `{{count}}` or `RepeatLatentBatch` (the model supports batch size 1 only); in the reference graph each slot's `LoadImage` feeds `images.image_N` of the conditioning node directly and in order with the VAE connected and no `EmptyImage`; the base graph loads no image and instead feeds one black 512x512 `EmptyImage` (batch 1, color 0) to `images.image_1` with no VAE on the conditioning node (edit mode);
- Ideogram: `requiredClipType` `ideogram4`; exactly one `Ideogram4Scheduler` feeding the sigmas at `{{steps}}`, `{{width}}` x `{{height}}`, with `mu`, `std` and `alpha` numbers inside the node's own input ranges (`mu` -10 to 10, `std` 0.1 to 5, `alpha` 0 to 2; the bundled row uses the official 1.25, 2.25 and 0.25, and a LoRA row may follow its creator's schedule); one `SamplerCustomAdvanced` on one `KSamplerSelect` `euler` and no `KSampler`; one `BasicGuider` (no `CFGGuider`) reading the `UNETLoader` directly or through `LoraLoaderModelOnly` nodes for standard rows; exactly one `CLIPTextEncode` (no negative branch) reading the `CLIPLoader` directly; only the `ideogram-4-6-ck` base graph uses `ModelAttentionBackend`. That graph requires one `comfy kitchen attention` node between `UNETLoader` and `BasicGuider` and the fixed `ideogram-8mp` map. The base guider reads the `CLIPTextEncode`. In the reference graph the guider reads the one `ReferenceMultiLatent`, which has the VAE connected, `resolution` `keep resolution` and the `CLIPTextEncode` as `positive`; its `images.image0` to `images.imageN` are each fed by a `ResizeImageMaskNode` (`stretch to multiple`, multiple 32) reading the `LoadImage` of the matching slot, in slot order; one `Ideogram46Snapback` sits between the `VAEDecode` and the save node with the first slot's `LoadImage` as `reference`; and the row declares `referencePixelLimits` with `each` at most 16,777,216 and `total` at most 20,971,520;
- video: `requiredClipType` `minimax`, one guidance-free `BasicGuider`, no step-reuse cache, `MiniMaxH3SigmaShift` at video 12 and audio 7 feeding `BasicScheduler`, and `MiniMaxH3AddGuide` in continuation graphs.

```bash
bun run api/scripts/validate-models.ts api/src/providers/comfyui/models
bun run api/scripts/validate-models.ts <external dir> --builtin api/src/providers/comfyui/models
```

Exit 0 means clean, 1 means failures (printed as file path and reason), 2 means a usage error. The api test suite runs it over the built-in directory.

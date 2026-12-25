# Atelier documentation

Pick the guide that matches what you are doing. This repository includes everything specific to Atelier; you provide your own hosting, provider keys, and any local model weights.

## Install and use

| Guide | What it covers |
|---|---|
| [Getting started](getting-started.md) | Run Atelier locally with one command, try a mock generation, then connect a real model |
| [Using Atelier](user-guide.md) | Generate and edit images, organize batches, use the Prompt Library, and work with video |
| [Admin guide](admin-guide.md) | Become a text-model admin, connect providers, set defaults, and manage server settings |
| [Connect a text model](connect-a-text-model.md) | Step-by-step setup for Ollama, LM Studio, OpenAI, Anthropic, OpenRouter, and custom servers |
| [Deployment](deployment.md) | Run Atelier in Docker behind an auth proxy with encrypted storage, backups, and upgrades |
| [ComfyUI worker](../infra/comfyui/README.md) | Provision the authenticated, in-memory ComfyUI worker on Windows portable ComfyUI |
| [Local models](local-models.md) | Understand bundled local models, enable disabled graphs, and mount custom model manifests |

## Technical references

- [`architecture.md`](./architecture.md): system topology, API routes, SSE protocol, storage layout, auth, and configuration. Locked contract; read before cross-layer changes.
- [`providers.md`](./providers.md): `Provider` interface, CLIProxyAPI, Google Gemini, ComfyUI transport and workflows, text providers and routing, error mapping, and Ephemera integration.
- [`local-models.md`](./local-models.md): manifest schema, external models directory, overrides, `COMFYUI_ENABLE_MODELS`, and `validate-models`.
- [`prompt-library-authoring.md`](./prompt-library-authoring.md): template, variable-list, and tag-dimension grammar, coherence checks, and per-model prompting contracts (`gpt-image-2.6-sunburst`, MOSS, MiniMax H3 Image, Ideogram 4.6).
- [`design.md`](./design.md): visual language, colour tokens, typography, motion, silk loading states, and creature artwork.
- [`web-conventions.md`](./web-conventions.md): web UI rules, shared component owners, and the phone breakpoint contract.
- [`native-anchors.md`](./native-anchors.md): CSS anchor positioning, popovers, browser support, and fallback layouts.

## Subdirectories

- [`handoff/`](./handoff/README.md): the original UI design handoff and prototype. `web/src/styles/tokens.css` mirrors the `:root` block in `handoff/design/index.html` verbatim.

## Gitignored working folders

- `specs/`, `plans/`, `audit/`, and `spikes/`: local notes and scratch work, excluded from Git.

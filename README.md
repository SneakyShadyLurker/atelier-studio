<p align="center">
  <img src="web/art/mark.webp" width="96" height="96" alt="Atelier">
</p>

<h1 align="center">Atelier</h1>

<p align="center">
  <strong>Self-hosted web app for AI image and video generation.</strong><br>
  Run cloud APIs, bring-your-own-key Google Gemini, and local ComfyUI models from one interface.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-006667"></a>
  <img alt="Runtime: Bun" src="https://img.shields.io/badge/runtime-Bun-1b1d20">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-1b1d20">
  <img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-yes-c77f1e">
</p>

<p align="center">
  <a href="#quick-start"><strong>Quick start</strong></a> ·
  <a href="docs/getting-started.md">Getting started</a> ·
  <a href="#set-up-with-your-ai-agent">Set up with AI</a> ·
  <a href="docs/deployment.md">Deploy a server</a> ·
  <a href="docs/user-guide.md">User guide</a> ·
  <a href="docs/admin-guide.md">Admin guide</a>
</p>

<p align="center">
  <img src="docs/assets/atelier-hero.webp" alt="Atelier: a canvas of generated images above the prompt composer, with the Library sidebar of collections and history on the left" width="900">
</p>

---

Atelier gives you one prompt bar and shared server-side history across multiple image and video backends. It sits behind your own authentication proxy, keeps each user's library separate, and encrypts every stored image and clip per user.

Everything needed to run Atelier is in this repository: the web app, API server, Docker setup, reverse-proxy examples, and ComfyUI worker. You bring your own provider keys or local model weights, and production hosting needs an authentication proxy such as SWAG with Authelia.

## Quick start

You can try Atelier on your own computer in under a minute without API keys, model weights, or a GPU. It starts with Mock Fast, a built-in test provider that returns small coloured PNGs so you can check the setup before spending credits.

Requires [Bun 1.5.0](https://bun.sh/docs/installation#installing-older-versions) and Git (or a downloaded ZIP of this repository):

```sh
git clone https://github.com/SneakyShadyLurker/atelier-studio.git
cd atelier-studio
bun install --frozen-lockfile
bun run dev
```

Open [http://localhost:5173](http://localhost:5173). On first run, `bun run dev` creates a local `api/.env` and `data/` folder, signs you in locally as `alice` on loopback only, and starts the API, local sign-in proxy, and web app together. Press Ctrl+C to stop.

Once that works, follow [Getting started](docs/getting-started.md#connect-a-real-model) to connect Google Gemini, GPT Image, local ComfyUI models, or a text model. For a shared or internet-facing server, follow [Deployment](docs/deployment.md) instead.

## Pick a guide

| What you want to do | Guide |
|---|---|
| Run locally and connect your first real model | [Getting started](docs/getting-started.md) |
| Deploy a server with login and encrypted storage | [Deployment](docs/deployment.md) |
| Learn the everyday app workflow | [Using Atelier](docs/user-guide.md) |
| Set up text models as an admin | [Admin guide](docs/admin-guide.md) |
| Connect Ollama, LM Studio, OpenAI, Anthropic, or OpenRouter | [Connect a text model](docs/connect-a-text-model.md) |

## Set up with your AI agent

If you use Codex or Claude Code with terminal access, paste this prompt on the machine where you want Atelier to run:

```text
Set up https://github.com/SneakyShadyLurker/atelier-studio locally. Reuse a
matching checkout or clone it. Read docs/getting-started.md and follow it with
the pinned Bun version, preserving existing configuration and data. Keep the
installation on loopback. Start it with `bun run dev`; verify Mock Fast
generation, saved history and a downloaded PNG. Then ask which real provider I
want, configure it using secure credential entry and verify a real image when
access is available. Ask before setting up a shared/public server, following
docs/deployment.md. Finish with the app URL, start/stop commands, verification
results and any remaining requirements. Distinguish mock checks from
real-provider verification.
```

## What Atelier includes

### Multiple image and video backends in one place

Use GPT Image through a CLIProxyAPI-compatible upstream, Google Gemini with each user's own API key, and local MOSS, MiniMax H3 Image, and Ideogram 4.6 models on ComfyUI from the same composer and history. Providers that support partial previews stream them as they render, requests queue when workers are busy, and you can cancel active batches or individual tiles.

### Prompt Library and text helpers

Build reusable templates with weighted variable lists and tag dimensions that keep random rolls consistent. `{{ai-fill: …}}` blanks let a text model fill specific parts of a prompt at generate time without changing your surrounding text, and Brainstorm streams character concepts into the roll queue.

Enhance rewrites your prompt for the selected image model and generates right away, or puts the rewrite in the composer for you to edit first, with Undo (Settings → Text models). Short prompts for MiniMax H3 Image and MOSS expand automatically, and Ideogram 4.6 converts prose into its structured caption format. Text features use any model an admin connects under Settings → Providers (local Ollama or LM Studio, OpenAI, Anthropic, OpenRouter, or compatible servers). Every user can pick their own model per feature under Settings → Text models, except Caption writer (admin-only) and any image model whose prompt writer an admin has locked.

### Local models configured as data

Local ComfyUI models are defined as JSON manifests and workflow graphs, validated at startup and extendable from a mounted directory without rebuilding the Docker image. Local jobs run through the included ComfyUI worker, which enforces bearer-token TLS, per-job leases, a strict node allowlist, and in-memory inputs and outputs.

MOSS and Ideogram 4.6 include scene layout previews where you can drag subject boxes and generate matching front-and-back views. Ideogram 4.6 also supports photographic treatments and reference-image roles. History keeps your original prompt alongside the model input, and you can review completed images and re-roll the ones you want to retry.

### Video, Extend, and AI Storytelling

MiniMax H3 generates video clips with audio from a still image or text prompt. Extend continues a clip from its ending frames and audio and stitches the sequence into one video, while Tell Story plans a multi-segment outline and renders each clip in order. The bundled MiniMax H3 video graphs ship disabled until you test them on your own ComfyUI host.

### Per-user encryption at rest

Every stored image, video, thumbnail, and uploaded reference is encrypted with `age` to its owner's key. Production servers start sealed until they receive the root identity over a local socket. Stored provider keys are encrypted separately with AES-256-GCM. Prompts and metadata live in SQLite and rely on your volume's encryption.

### Everyday features

- Attach up to 4 reference pictures for GPT Image, 10 for Gemini, and 3 for MiniMax H3 Image or Ideogram 4.6 (optional MOSS Edit takes up to 4). AVIF, GIF, and TIFF uploads convert on the server automatically, and HEIC converts automatically in Docker (or locally with `heif-convert` installed).
- Sort batches into collections, pin favourites, search prompts, and restore archived work for 30 days.
- Let each user save their own Google AI Studio key for Gemini, encrypted on the server.
- Optionally send a finished image to [Ephemera](#sister-project-ephemera) to create a character card.
- Switch between light, dark, and system themes, zoom in the lightbox, use keyboard shortcuts, and work on desktop, tablet, or phone.

## Sister project: Ephemera

[Ephemera](https://github.com/SneakyShadyLurker/ephemera) is a self-hosted roleplay chat app by the same author, also AGPL-3.0 and built on Bun. Characters, personas, and lorebooks are encrypted per user while chats stay ephemeral in the browser tab.

The two apps run independently and connect optionally:

- Send a finished Atelier image to Ephemera to generate a character card ([setup](docs/deployment.md#ephemera-character-cards-optional), [details](docs/providers.md#ephemera-character-cards)).
- Point Ephemera at Atelier as its image backend for portraits and scene pictures.

## Documentation

[Getting started](docs/getting-started.md) · [Using Atelier](docs/user-guide.md) ·
[Admin guide](docs/admin-guide.md) · [Connect a text model](docs/connect-a-text-model.md) ·
[Deployment](docs/deployment.md) · [Local models](docs/local-models.md) ·
[Prompt Library authoring](docs/prompt-library-authoring.md) ·
[Architecture](docs/architecture.md) · [Providers](docs/providers.md) ·
[Design](docs/design.md) · [Web conventions](docs/web-conventions.md) ·
[All docs](docs/README.md)

## License

[GNU AGPL v3.0 only](LICENSE). For commercial licensing without AGPL obligations, open an issue titled `Commercial license`. Issues are welcome; pull requests are not accepted right now. Atelier is intended for adults; each operator decides who has access to their server.

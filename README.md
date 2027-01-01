<p align="center">
  <img src="web/art/mark.webp" width="96" height="96" alt="Atelier">
</p>

<h1 align="center">Atelier</h1>

<p align="center">
  <strong>Self-hosted web app for AI pictures and video.</strong><br>
  One prompt box, one private history, and random prompts that still make sense.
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
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/atelier-hero.webp">
    <img src="docs/assets/atelier-hero-light.webp" alt="Atelier desktop workspace showing the Library sidebar of collections and history on the left, four-image batches in the centre feed, and the prompt composer with Templates, model, ratio, Enhance, and Generate controls at the bottom" width="900">
  </picture>
</p>

---

AI image work often means scattered text files, separate tabs per model, and random rolls that put a fur parka in a desert. Atelier puts your cloud and local models behind one prompt box and one searchable history. Write a template once, tag what fits, and roll variations that make sense. Rewriting, queues, and per-user libraries are built in, with no plugins to install or wildcard files to maintain.

## Roll random prompts that still make sense

Keep the variety of random rolls without fixing clashing outfits, weather, and places by hand. Four real rolls of one template:

```text
A candid 35mm photograph of {{var::traveller}} in {{var::outfit}},
{{var::place}}, with {{var::weather}} and {{var::light}}.
{{ai-fill: one small thing they are busy with that fits this exact place}}
```

<table>
  <tr>
    <td align="center" width="25%">
      <img src="docs/assets/roll-beach.webp" alt="A marine biologist in a yellow oilskin coat and wool beanie kneeling on an Icelandic black-sand beach in blowing snow at sunrise, measuring kelp with a wooden ruler">
      <br><sub>Marine biologist, yellow oilskin coat and wool beanie, black-sand beach in Iceland, blowing snow, sunrise</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/assets/roll-market.webp" alt="A mountain guide in a linen shirt and straw hat sitting in a wooden boat at a floating flower market in warm rain by lantern light, tying a bundle of marigolds">
      <br><sub>Mountain guide, linen shirt and straw hat, floating flower market, warm rain, lantern light</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/assets/roll-desert.webp" alt="A retired sea captain in a cotton scarf and dusty boots leaning against a wooden post at a desert railway halt in midday sun, checking a pocket watch">
      <br><sub>Retired sea captain, cotton scarf and dusty boots, desert railway halt, heat shimmer, midday sun</sub>
    </td>
    <td align="center" width="25%">
      <img src="docs/assets/roll-greenhouse.webp" alt="A silver-haired photographer in a wool coat and leather gloves inside a rooftop greenhouse at blue dusk, taking a photo through a cleared circle in the misted glass">
      <br><sub>Silver-haired photographer, wool coat and leather gloves, rooftop greenhouse, mist on the glass, blue dusk</sub>
    </td>
  </tr>
</table>

Three pieces keep those rolls consistent:

- **Variable lists** hold the choices behind each slot, with weights: 3 comes up about three times as often as 1; 0 only when picked by hand.
- **Dimensions** are tags such as Climate (`snow`, `tropics`, `desert`, `city`). Two options tagged on the same dimension stay apart unless they share a tag; options on different dimensions, or untagged, can pair freely. When Atelier cannot find a matching combination, it warns you and still gives a prompt.
- **Checked on this template:** 400 random rolls over its five demo lists produced zero mismatches.

<p align="center">
  <img src="docs/assets/prompt-library.webp" alt="Prompt Library showing the outfit variable list with numeric weights on the right and the tag panel open for a loose linen shirt and a straw hat, tagged tropics and desert under Climate" width="900">
</p>

Roll again, or lock a seed to repeat. Pin a slot while the rest roll, sweep a list into queued rolls, or stash rolls and press **Generate** once. The Prompt Library starts empty, so write your own lists or ask a text model to draft them. Inline choices also work in any prompt: `{{random::a::b}}`, `{{pick::a::b}}`, or `{{roll::1d6}}`.

<p align="center">
  <img src="docs/assets/roll-queue.webp" alt="Travel portrait template preview with a rolled prompt and a highlighted AI-fill blank, above a queue of three stashed rolls waiting to generate" width="900">
</p>

## Let a text model do the repetitive writing

Add a provider and models under Settings → Providers (local Ollama or LM Studio with no key, or cloud), then pick a Default model under Settings → Shared setup.

**AI fill** writes one gap after the prompt rolls, leaving surrounding words untouched. In the four prompts above, that gap became measuring kelp, tying marigolds, checking a pocket watch, and photographing through cleared glass. **Simulate** shows an example prompt without making a picture; on a paid cloud model an AI fill still uses a small text request, and Generate rolls again.

**Draft Template**, **Draft List**, and **Draft New List** take plain-English descriptions. Edits return as tracked changes with numbered reasons; accept or reject each before saving. **Propose Dimensions** suggests matching tags for review.

<p align="center">
  <img src="docs/assets/ai-review.webp" alt="Template review in the Prompt Library showing three inline tracked changes to Product on stone, numbered reasons for each edit, Reject buttons, and an Apply 3 changes button" width="900">
</p>

**Enhance** rewrites your prompt for your chosen picture model (GPT Image, Gemini, MOSS, MiniMax H3 Image, or Ideogram 4.6) and generates, while your own words stay in the box. Turn on **Enhance without generating** in Settings → Text models to edit first, with **Undo** to restore yours. With a text model connected, most short MOSS and MiniMax H3 Image prompts expand automatically, and Ideogram 4.6 converts prose into structured captions.

<p align="center">
  <img src="docs/assets/enhance.webp" alt="Prompt composer before and after Enhance: the top box holds a short line about a lighthouse keeper repotting orchids, and the bottom box shows the expanded scene description with an Undo arrow beside Enhance" width="900">
</p>

**Brainstorm** streams character concepts from a short idea into your queue (1 to 30, default 12).

## Keep cloud and local models in one place

- **Google Gemini:** Nano Banana Pro, Nano Banana 2, and Nano Banana 2 Lite, using each person's own Google AI Studio key.
- **GPT Image 2.6:** via a CLIProxyAPI-compatible server plus an OpenRouter key for its input check, with partial previews while rendering.
- **Local ComfyUI:** MOSS Base, MiniMax H3 Image (up to 16 MP), and Ideogram 4.6 (4, 8, or 16 MP) on your GPU via the included worker (Windows portable ComfyUI), with step progress and your own weights.
- **Text models:** Ollama or LM Studio, or OpenAI, Anthropic, OpenRouter, Groq, Gemini (OpenAI-compatible), or any OpenAI- or Anthropic-compatible server. One default turns helpers on; most features and each person can pick another (vision features need a model that accepts images, and admins can lock a picture model's writer).

## Built for everyday work on desktop and phone

Pictures carry the colour while the interface stays quiet in cool lilac paper or deep plum, with marigold saved for creation. Tiles cast soft shadows tinted by each picture, and waiting tiles hang as slow folds of silk that draw aside when the picture arrives.

- **History:** up to four pictures side by side, collections, pinned favourites, prompt search, and 30-day archive restore.
- **Reference edits:** click **Edit** on a finished picture to reuse it (limits: Gemini 10, GPT Image 4, MiniMax H3 Image 3, Ideogram 4.6 3, optional MOSS Edit 4).
- **Queues:** up to 60 batches by default. Once a batch is in the feed, close the tab and the server finishes it, or cancel single tiles and batches.
- **Every screen:** light, dark, and system themes, keyboard shortcuts, and touch swipes on phone and tablet. On iPhone, **Add to Home Screen** opens full screen.

<p align="center">
  <img src="docs/assets/phone.webp" alt="Three phone screens of Atelier: the Unsorted image feed with a collapsed prompt bar, the full-screen lightbox showing a single photo with download and edit buttons, and the expanded prompt composer sheet" width="900">
</p>

## Place subjects by hand and animate stills

- **Scene layout (MOSS and Ideogram 4.6, local GPU):** drag boxes to place people, objects, and lettering before rendering. Build front-and-back views, then review finished pictures and re-roll only the ones you want.
- **Video (MiniMax H3, local GPU):** animate a still or start from text, with sound. **Extend** continues a clip from its last frames and sound and joins the parts. **Tell Story** plans and renders segments in order. Bundled video models stay off until you test and switch them on.

## Keep your stored files encrypted per user

- **Stored files:** pictures, clips, thumbnails, and references are encrypted per owner; API keys separately.
- **Unlock key:** a deployed server keeps it apart from the data; local quick start puts it in `data/`, so copying that folder copies the key.
- **SQLite:** prompts and details live in SQLite, so use an encrypted disk to protect them.
- **Cloud models:** cloud picture models receive what you send. Cloud text models receive prompts, and references when a feature reads them; with local MiniMax H3 Image, MOSS, and Ideogram 4.6, that can happen automatically on Generate during expansion or captioning.

To keep everything on your hardware, connect only local models with no cloud provider configured, and leave request screening off.

## What works at each step

| Level | What you need | What you get |
|---|---|---|
| **1. Works at once** | Nothing beyond install (no key, no GPU, no weights) | Full interface, history, Prompt Library, inline `{{random::…}}` slots, and **Mock Fast**, a test model that returns small solid-colour squares and ignores your prompt so you can check the setup. |
| **2. Connect one text model** | Free local Ollama or LM Studio, or a cloud key; add the provider under Settings → Providers, then pick a Default model under Settings → Shared setup | Enhance, AI fill, Brainstorm, and Draft / Rework / Propose buttons. |
| **3. Connect a picture model** | Google AI Studio key for Gemini (easiest), CLIProxyAPI + OpenRouter for GPT Image, or a GPU with ComfyUI and weights | Real pictures and reference edits. With local ComfyUI picture models plus any text model: scene layout, automatic prompt expansion for MOSS and MiniMax H3 Image, and Ideogram captions. Local video and Tell Story also need the bundled video models switched on. |

## Quick start

Runs on your computer in a few minutes, with no API key, GPU, or model download.

1. **Install Bun 1.5.0.** Runs on macOS and Linux; on Windows, use WSL and keep the project in the Linux filesystem (not `/mnt/c`). You also need Git (or a ZIP).

   On Linux and WSL, Bun's installer needs `curl` and `unzip`, and cloning needs `git` (`sudo apt install curl git unzip` on Ubuntu/Debian; skip `git` if you download a ZIP). Then install Bun 1.5.0:

   ```sh
   curl -fsSL https://bun.com/install | bash -s "bun-v1.5.0"
   ```

   If you already use Bun from its official installer, this replaces it with 1.5.0. Open a new terminal, then `bun --version` should print `1.5.0`.

2. **Download Atelier and install its packages:**

   ```sh
   git clone https://github.com/SneakyShadyLurker/atelier-studio.git
   cd atelier-studio
   bun install --frozen-lockfile
   ```

   For a ZIP instead of Git, extract it, open a terminal in that folder, and start from the third command.

3. **Start Atelier:**

   ```sh
   bun run dev
   ```

   Wait for `Atelier is ready for local use`, then open [http://localhost:5173](http://localhost:5173). First start creates `api/.env` and `data/` and signs you in as `alice`, on this computer only.

4. **Try this first (no key needed).** Leave the model on Mock Fast, paste this into the prompt box, and press **Generate** four times:

   ```text
   a {{random::red::gold::striped}} kite over {{random::a beach::a mountain lake::a rooftop}}
   ```

   Each press rolls the choices again and shows the chosen words above each result.

5. **Stop:** press `Ctrl+C` in the terminal.

**Next:** Google Gemini is the easiest first real model ([Getting started](docs/getting-started.md#google-gemini-byok)). Saving any cloud key (Google, OpenAI, Anthropic, and so on) needs `BYOK_ENCRYPTION_KEY` in `api/.env` and a restart, as shown there; Ollama and LM Studio do not. For local writing helpers, see [Connect a text model](docs/connect-a-text-model.md). For a shared or public server, follow [Deployment](docs/deployment.md) (needs Docker and a login proxy such as SWAG with Authelia; a full server project).

## Set up with your AI agent

If you use Codex or Claude Code with terminal access, paste this prompt on the machine where you want Atelier installed:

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

## Sister project: Ephemera

[Ephemera](https://github.com/SneakyShadyLurker/ephemera) is a self-hosted roleplay chat app by the same author (AGPL-3.0, Bun) with per-user encrypted characters, personas, and lorebooks and ephemeral browser-tab chats. Both run independently and connect optionally: send an Atelier picture to Ephemera as a character card ([setup](docs/deployment.md#ephemera-character-cards-optional), [details](docs/providers.md#ephemera-character-cards)), or use Atelier as Ephemera's image backend.

## Documentation

[Getting started](docs/getting-started.md) · [Using Atelier](docs/user-guide.md) ·
[Connect a text model](docs/connect-a-text-model.md) · [Admin guide](docs/admin-guide.md) ·
[Deployment](docs/deployment.md) · [Local models](docs/local-models.md) ·
[Prompt Library authoring](docs/prompt-library-authoring.md) ·
[Architecture](docs/architecture.md) · [Providers](docs/providers.md) ·
[Design](docs/design.md) · [Web conventions](docs/web-conventions.md) ·
[All docs](docs/README.md)

## License

[GNU AGPL v3.0 only](LICENSE). For commercial licensing without AGPL obligations, open an issue titled `Commercial license`. Issues are welcome; pull requests are not accepted right now. Atelier is intended for adults; each operator decides who has access to their server.

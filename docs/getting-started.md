# Getting started

This guide gets Atelier running on your own computer in a few minutes. The first test needs no API key, model download, or GPU: it uses Mock Fast, a built-in test provider that returns small coloured PNGs. Once that works, [connect a real model](#connect-a-real-model).

For a shared or internet-facing server, follow [Deployment](deployment.md) instead. The local launcher below signs every request in as `alice` on your own computer only (`127.0.0.1`), so it is only for personal local use.

## 1. Install the prerequisites

- **Operating system:** macOS or Linux. **On Windows, use WSL** and keep the project and its data folder inside the Linux filesystem (not `/mnt/c`).
- **[Bun 1.5.0](https://bun.sh/docs/installation#installing-older-versions)** (pinned in `package.json` and Docker builds). On Linux and WSL, Bun's installer needs `curl` and `unzip`, and cloning needs `git` (on Ubuntu or Debian, run `sudo apt install curl git unzip`; skip `git` if you download a ZIP). Then install the exact version (this replaces an existing Bun installed the same way):

  ```sh
  curl -fsSL https://bun.com/install | bash -s "bun-v1.5.0"
  ```

- **[Git](https://git-scm.com/downloads)**, or download the repository as a ZIP from GitHub and extract it.
- **Optional (HEIC uploads):** `heif-convert` (from `libheif`) on your PATH if you want to upload HEIC reference photos locally (Docker builds bundle it; AVIF, GIF, and TIFF work without extra packages).
- **Optional (local video):** `ffmpeg` on your PATH for video thumbnails, Extend, Tell Story, and joining clips outside Docker (Docker builds include it). Install with `brew install ffmpeg` on macOS or `sudo apt install ffmpeg` on Ubuntu or Debian.

Open a new terminal, then check that `bun --version` prints `1.5.0`:

```sh
bun --version
```

## 2. Download and install dependencies

```sh
git clone https://github.com/SneakyShadyLurker/atelier-studio.git
cd atelier-studio
bun install --frozen-lockfile
```

If you downloaded a ZIP, extract it, open a terminal in the folder containing `package.json`, and run `bun install --frozen-lockfile`. Use Bun rather than npm, pnpm, or Yarn so the lockfile stays intact.

## 3. Start Atelier locally

From the project root:

```sh
bun run dev
```

On first run, `bun run dev` automatically:

1. Creates a `data/` directory inside the project (already gitignored) for SQLite, encrypted files, and the development encryption identity.
2. Creates a starter `api/.env` (readable only by your user) that enables Mock Fast and grants `alice` both the Prompt Library and the admin sections of Settings. If you already have an `api/.env`, `bun run dev` leaves it untouched.
3. Starts the API (`127.0.0.1:8786`), a loopback-only local sign-in proxy (`127.0.0.1:8787`, injecting `Remote-User: alice`), and the web app (`http://localhost:5173`).

Wait until the terminal prints `Atelier is ready for local use`, then keep that terminal open.

If you prefer separate terminals, run `bun run dev:api`, `bun run dev:proxy`, and `bun run dev:web` from the project root. `bun run dev:api` creates the starter `api/.env` and `data/` folder on first run if missing, binds the API to `127.0.0.1`, and shares the data-directory lock and API port check with `bun run dev`. `dev:proxy` and `dev:web` bind ports `8787` and `5173` separately. To sign in locally under a different username, pass `ATELIER_DEV_USER=yourname` to `bun run dev` (or to both `bun run dev:api` and `bun run dev:proxy` when running separate terminals).

## 4. Generate a test image

Open [http://localhost:5173](http://localhost:5173) in your browser:

1. Check the model chip in the composer at the bottom. With no real provider configured yet, it already shows `Mock` (otherwise open it and select Mock Fast). Hover the chip to see the full model name.
2. Type a short prompt, such as `A blue ceramic cup on a wooden table`.
3. Click the count chip (`×2`), pick **1 image** (the chip then shows `×1`), and press **Generate**.
4. Click the finished tile to open it in the lightbox and download the PNG.
5. Refresh the page and confirm the batch is still in your history, with Mock Fast and `×1` still selected.

Mock Fast returns a 32 × 32 solid-colour PNG regardless of the prompt. That checks the web app, API, local sign-in proxy, encrypted storage, and download path.

You can also try random prompt slots right away, before connecting any model. Paste `a {{random::red::gold::striped}} kite over {{random::a beach::a mountain lake::a rooftop}}` into the prompt box and press **Generate** a few times. Each press rolls the choices again and shows the chosen words above the tile in the feed.

Text actions such as Enhance and Brainstorm need a text model before they work. With no text models connected yet, clicking one opens a short notice (`Enhance needs a text model.`) with a **Set up text models** button because `alice` is a text-model admin. Adding `{{ai-fill: …}}` to a prompt also notes `AI fills need a text model` in the composer until you [connect a text model](connect-a-text-model.md).

Read [Using Atelier](user-guide.md) to learn the rest of the interface.

## Stop, restart, and keep your data

Press Ctrl+C in the terminal running `bun run dev` to stop everything cleanly. Run `bun run dev` again whenever you want to start back up. After editing `api/.env`, stop and restart `bun run dev` so the API loads the new settings.

Your batches and images live in `DATA_DIR` (by default the `data/` folder in the project root), not in browser storage. Development mode stores its encryption identity at `DATA_DIR/.storage-root.dev.txt`. Keep that file with your local data: deleting it makes your encrypted local images unreadable. Never commit `api/.env`, `.storage-root.dev.txt`, or your data directory.

## Connect a real model

Atelier is the interface and server, not a hosted model service. Cloud providers may bill your account, and local models require a GPU and model weights. Pick whichever backend you want; you only need to configure what you plan to use.

| Path | What you need | Where to set it up |
|---|---|---|
| Google Gemini (BYOK) | A Google AI Studio API key with image model access | Set `BYOK_ENCRYPTION_KEY` in `api/.env`, then add your Google key in the app |
| GPT Image | A CLIProxyAPI-compatible upstream supporting Atelier's GPT image contract, plus an OpenRouter key for input screening | Set `CLIPROXY_BASE_URL`, `CLIPROXY_TOKEN`, and `OPENROUTER_API_KEY` in `api/.env` |
| Local ComfyUI | A GPU host running Windows portable ComfyUI with the included Atelier worker and model weights | Set `COMFYUI_BASE_URL`, `COMFYUI_ATELIER_TOKEN`, `COMFYUI_ATELIER_CA`, and `LOCAL_MODELS_USERS` in `api/.env` |
| Text models (Enhance, AI fill, Brainstorm, stories, captions) | Local Ollama or LM Studio, or an API key for OpenAI, Anthropic, OpenRouter, or another compatible service | Set `TEXT_PROVIDER_ADMINS` (already set to `alice` by `bun run dev`), then add providers in Settings → Providers. See [Connect a text model](connect-a-text-model.md) |

### Google Gemini (BYOK)

1. If `BYOK_ENCRYPTION_KEY` is not already set in `api/.env`, generate it once and add it. If you already set one for a cloud text provider, reuse that same key; replacing an existing key makes stored keys unreadable and prevents boot:

   ```sh
   openssl rand -hex 32
   ```

   ```dotenv
   BYOK_ENCRYPTION_KEY=<64-character hex value from above>
   ```

   Keep a backup of this key. It encrypts saved provider keys in SQLite and is separate from your Google API key.
2. Restart `bun run dev`.
3. Create a Google API key at [Google AI Studio](https://aistudio.google.com/apikey).
4. In Atelier, open Settings → Image models, click **Add key**, paste your Google key, and click **Save Key**. The server checks the key before saving it.
5. Pick a Gemini image model in the composer and generate one test image.

Each user brings their own Google key. Direct Gemini image generation does not need CLIProxyAPI.

### GPT Image

Set up [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI) or a compatible upstream first. Atelier requests `gpt-image-2.6-sunburst` using its image generation, edit, and streaming contract (a chat-only OpenAI endpoint will not work). See [Providers](providers.md#cliproxyapi-cloud) for the full contract.

Add these to `api/.env`, then restart `bun run dev`:

```dotenv
CLIPROXY_BASE_URL=http://127.0.0.1:8317
CLIPROXY_TOKEN=<token accepted by your upstream>
OPENROUTER_API_KEY=<your OpenRouter key>
```

`CLIPROXY_BASE_URL` must be a bare origin with no `/v1` path; set both `CLIPROXY_BASE_URL` and `CLIPROXY_TOKEN`, or neither. `OPENROUTER_API_KEY` powers GPT Image's input-screening check, and GPT requests are refused when that check cannot run.

On new installations, `CLIPROXY_BASE_URL` and `CLIPROXY_TOKEN` only serve GPT Image (upgraded installations that keep a schema-58 migrated CLIProxyAPI text provider still read `CLIPROXY_TOKEN`; see [Releasing an update](deployment.md#releasing-an-update)). `OPENROUTER_API_KEY` is also used if you enable "Screen requests first" on any text model. If your CLIProxyAPI also serves chat models and you want to use them for Enhance or AI fill, add it in Settings → Providers as a Custom OpenAI-compatible provider with `/v1` at the end of its URL. See [Connect a text model](connect-a-text-model.md#other-servers).

### Local ComfyUI

Follow the [ComfyUI worker guide](../infra/comfyui/README.md) and check [Local models](local-models.md) for the weights each model needs. The included provisioning scripts target Windows portable ComfyUI; plain ComfyUI without the Atelier worker is not supported. ("Private" in the worker's name refers to its authenticated, in-memory transport; all of its code is in this public repository.)

Add your worker details and local username to `api/.env`, preserving certificate newlines (`\n`), then restart `bun run dev`:

```dotenv
COMFYUI_BASE_URL=https://<worker-address>:7860
COMFYUI_ATELIER_TOKEN=<worker token>
COMFYUI_ATELIER_CA="-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"
LOCAL_MODELS_USERS=alice
```

Atelier does not download model weights or auto-import arbitrary ComfyUI workflows. Bundled MiniMax H3 video graphs ship disabled until you test them on your host; see [Bundled rows](local-models.md#bundled-rows). If you enable local video outside Docker, install `ffmpeg` first (see [Step 1](#1-install-the-prerequisites)).

## Troubleshooting

| Symptom | What to check |
|---|---|
| `bun run dev` or `bun run dev:api` refuses to start | Read the printed error. It refuses `NODE_ENV=production`, `TRUSTED_PROXY_KEY`, `STORAGE_ROOT_RECIPIENT`, `API_HOST` other than `127.0.0.1`, custom `AUTH_HEADER_USER`, `API_PORT=8787`, relative or `~` `DATA_DIR`, a `DATA_DIR` containing `.atelier-data-volume`, or an active session, stale `.atelier-dev.lock`, or port conflict. If a crashed session left `DATA_DIR/.atelier-dev.lock` behind, confirm no Atelier process is running and delete that file. |
| API exits with `ConfigError` | Read the named variable in the error, check `api/.env`, and make sure `DATA_DIR` is a full path to an existing writable directory (do not use `~`). |
| App opens but API requests return 401 | If running terminals separately, make sure `bun run dev:proxy` is running on `127.0.0.1:8787`. |
| Port 5173, 8787, or 8786 is busy | Stop your other local Atelier session before starting a new one. Do not kill processes you do not recognize. |
| Mock Fast is missing from the model menu | Set `ENABLE_MOCK_PROVIDER=true` in `api/.env` and restart. When unset, `NODE_ENV=production` disables Mock Fast by default. |
| Google key panel says the server cannot store keys | Set a 64-character hex `BYOK_ENCRYPTION_KEY` in `api/.env` and restart. |
| Text buttons say `"<Action> needs a text model."` or `"No text model is set up"` | Open Settings → Providers to add a text provider and models, then choose a Default model under Settings → Shared setup. See [Connect a text model](connect-a-text-model.md#troubleshooting). |
| No local models appear | Check `COMFYUI_*` in `api/.env` and confirm your exact signed-in username (case-sensitive, default `alice`) is in `LOCAL_MODELS_USERS`. |
| A real provider returns an error | Check the terminal log along with your API key, model access, and account quota. Mock Fast does not test external providers. |

## Development checks

From the project root:

```sh
bun run typecheck   # TypeScript checks across all workspaces and scripts
bun run lint        # Fast Bun linter over eslint.config.mjs (~1 s)
bun run lint:eslint # Full ESLint rule set (run before a release)
bun run test        # Workspace, infra, script, and ComfyUI tests (requires Python 3.11+ as python3)
```

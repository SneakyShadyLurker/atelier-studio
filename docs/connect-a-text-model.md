# Connect a text model

Atelier uses a text model (an LLM) for every feature that writes text: Enhance, `{{ai-fill: …}}`, Brainstorm, Tell Story planning, the video motion writer, automatic expansion of short MiniMax H3 Image and MOSS prompts (uses the Enhance route), Caption writer for Ideogram 4.6 structured captions and MOSS layouts, and Prompt Library draft helpers.

Image generation works without a text model. Before any text model is connected, clicking interactive text buttons opens a short dialog (`"<Action> needs a text model."`); if models exist but no default or personal pick applies, requests return `"No text model is set up"`. Automatic background rewrites (MiniMax H3 Image and MOSS expansion, MOSS automatic layout, Ideogram 4.6 automatic captioning, and video motion rewriting) fall back to the original prompt text.

This guide assumes Atelier is already running from [Getting started](getting-started.md) or [Deployment](deployment.md).

## Providers and models

A provider is a server endpoint (Ollama on your computer, OpenAI, Anthropic, or OpenRouter) plus optional credentials. A model is a specific model ID on that provider, such as `llama3.2` on Ollama. You can add as many providers and models as you like.

Atelier speaks two protocols: OpenAI-compatible (OpenAI, OpenRouter, Groq, Google Gemini's OpenAI-compatible endpoint, Ollama, LM Studio, vLLM, and most proxies) and Anthropic (Claude models via Anthropic's API).

## Before you start

Check these environment variables in `api/.env` (local) or `infra/docker/.env` (Docker), then restart the API:

1. Grant admin access to the exact signed-in usernames that should manage text providers (comma-separated, case-sensitive). Once models are added, every user can still choose their own model under Settings → Text models; admin endpoints return 404 to non-admins. (`bun run dev` already sets this to `alice` locally.)

   ```dotenv
   TEXT_PROVIDER_ADMINS=alice
   ```

2. Set an encryption key if any provider uses an API key (production already requires this):

   ```sh
   openssl rand -hex 32
   ```

   ```dotenv
   BYOK_ENCRYPTION_KEY=<64-character hex output>
   ```

   Keyless local servers like Ollama and LM Studio work without this key. Without it, the API key field in the provider dialog is disabled with an explanation. Back this key up: changing it makes stored keys unreadable.

3. Optionally add `OPENROUTER_API_KEY` only if you plan to turn on Screen requests first ([details below](#screen-requests-first)):

   ```dotenv
   OPENROUTER_API_KEY=<your OpenRouter key>
   ```

After restarting, sign in as an admin and open Settings → Providers (see the screenshot in the [Admin guide](admin-guide.md#2-open-the-admin-panel)). An empty setup shows "No text model yet" and an **Add provider** button.

## Connect a local model

Local models have no per-request API cost and keep prompts on your own hardware, though smaller models produce simpler rewrites.

In the Add provider form, Base URL starts blank until you pick a preset or type an address. **Save provider** stays disabled until **Test connection** passes for the current URL, credentials, and Advanced settings (changing any of them requires testing again).

### Ollama

1. Install [Ollama](https://ollama.com) and pull a model, for example `ollama pull llama3.2`.
2. In Atelier, open Settings → Providers and click **Add provider**.
3. Pick the Ollama preset. Atelier fills in the name `Ollama` and Base URL `http://localhost:11434/v1`.
4. Leave API key blank unless you configured authentication on Ollama.
5. If Atelier runs in Docker, update the Base URL first ([see below](#when-atelier-runs-in-docker)).
6. Click **Test connection**. A working server reports `"Connection works."` and the number of listed models.
7. Click **Save provider**. The "Add models from Ollama" dialog opens right away; continue with [Add models](#add-models).

### LM Studio

1. Install [LM Studio](https://lmstudio.ai), download a model, and start its local server from the Developer tab (default port `1234`).
2. In Settings → Providers, click **Add provider** and select LM Studio (Base URL `http://localhost:1234/v1`).
3. Leave API key blank, adjust the URL for Docker if needed, click **Test connection**, then **Save provider**.
4. Select your models in the dialog that follows.

### When Atelier runs in Docker

Inside a Docker container, `localhost` refers to the container itself, not your host computer. Pointing a containerized Atelier at `http://localhost:11434/v1` fails with `"Could not reach the server"`. Use an address the container can reach instead:

- On Docker Desktop (macOS or Windows), use `http://host.docker.internal:11434/v1` for Ollama or `http://host.docker.internal:1234/v1` for LM Studio.
- On Linux, or when the model runs on another machine, use that machine's LAN IP such as `http://192.168.1.20:11434/v1`.

Make sure the model server listens beyond loopback: start Ollama with `OLLAMA_HOST=0.0.0.0`, or enable local-network serving in LM Studio's server settings. Keep both off the public internet because neither requires a key by default.

When running locally with `bun run dev` (outside Docker), the `localhost` preset URLs work directly.

## Connect a cloud provider

Cloud providers require an API key and bill per request. Set `BYOK_ENCRYPTION_KEY` first ([Before you start](#before-you-start)). Atelier encrypts the key in SQLite, never sends it back to the browser, and displays only the last four characters of an HMAC fingerprint (`••••xxxx`) to help tell keys apart.

A saved key is tied to its host. If you change a provider's scheme, host, or port in Edit provider, enter the key again in the same save (or remove the key first). Changing only the path on the same host keeps the saved key. A provider whose key comes from the server environment cannot move to another host; add a new provider instead.

### OpenRouter

OpenRouter gives access to models from many providers under one key and advertises capabilities such as image input in its model list.

1. Create an API key at [openrouter.ai](https://openrouter.ai) under Keys.
2. Click **Add provider** and choose OpenRouter (`https://openrouter.ai/api/v1`).
3. Paste your key into API key (click Show to double-check it).
4. Click **Test connection**, then **Save provider**.
5. Search the model list in "Add models from OpenRouter" and tick the models you want. Hints (`image input, JSON, reasoning`) come from OpenRouter's metadata.

### OpenAI

1. Create an API key at [platform.openai.com](https://platform.openai.com).
2. Click **Add provider**, choose OpenAI (`https://api.openai.com/v1`), and paste the key.
3. Click **Test connection**, then **Save provider**, and tick the models you want from your account's list.

### Anthropic

1. Create an API key at [console.anthropic.com](https://console.anthropic.com).
2. Click **Add provider** and choose Anthropic (`https://api.anthropic.com/v1`, protocol set to Anthropic automatically).
3. Paste your key, click **Test connection**, then **Save provider**, and tick the Claude models you want.

### Other servers

The Groq and Google Gemini (OpenAI-compatible) presets work the same way. For anything else (including vLLM or a chat-capable CLIProxyAPI), pick Custom OpenAI-compatible or Custom Anthropic-compatible and enter the full base URL including any path such as `/v1`. The URL must start with `http://` or `https://` and must not include embedded credentials, `?query`, or `#fragment`. Local network addresses are allowed.

Expand **Advanced** in the provider form for five optional settings:

| Setting | What it does |
|---|---|
| Protocol | Switches between OpenAI-compatible and Anthropic. |
| Output limit field | OpenAI-compatible only. OpenAI expects `max_completion_tokens`; most local and older servers expect `max_tokens`. Presets pick the right default. |
| Check the model list | Queries the server's `/models` endpoint to test connectivity and track status. Uncheck for servers with no model list; "Model to test with" then appears so the connection test sends one short probe to that model instead. |
| Requests at once | Optional integer (`1–64`) capping concurrent requests to this server (useful for local GPUs) while prioritizing short prompt rewrites ahead of bulk jobs. |
| Unloads after idle seconds | Optional integer (`30–86400`) telling Atelier when a local server unloads idle models so it can send a quiet warm-up ping while someone writes a prompt. |

If Test connection reports that a server has no model list, **Save anyway** appears so you can save the provider and enter model IDs manually.

## Add models

The Add models dialog opens right after you save a provider. For an existing provider, click **Add models** in its section header. You can search the provider's list, tick the models you want, and click **Add N models** (already-added models show `Added`), or type an exact model ID into "Not listed? Enter a model id" and click **Add**.

Each row shows the model's display name, ID, icons for image input / JSON output / reasoning, an on/off toggle, and its status (`checking…` briefly for up to 10 seconds after adding a provider, then `available`, `offline`, or `unknown`). Atelier skips `offline` models automatically (except locked prompt writers and an assigned Caption writer) and continues using `unknown` models. Lists refresh every minute; whenever any model under a provider is not `available`, **Check again** appears in the provider header for an immediate recheck.

## Test a model

Imported models start with capabilities inferred from the provider's list; manually entered models start with plain defaults. Any untested model displays **Untested** on its row. Testing confirms what the model actually supports:

1. Click **Untested** (or open the row's More menu and click Test). Edit model opens and starts the test automatically; inside the dialog, the button is **Test model**.
2. Wait for the four checks (up to 20 seconds each).
3. Review the findings, click **Apply findings**, then click **Save**.

| Check | What Atelier sends | What it verifies |
|---|---|---|
| Plain reply | `"Reply with exactly: OK"` | Basic reachability. If this fails, the other checks are skipped. |
| JSON output | A small JSON object request (strict schema first, then plain JSON mode) | Structured output support needed by Prompt Library helpers. Refusal turns JSON output off. |
| Image input | A tiny test image | Vision support for Enhance and motion prompts with reference pictures. Refusal turns Image input off. |
| Reasoning | Reasoning effort `low`, then `high` | Whether reasoning effort choices work. Refusal clears reasoning levels. |

"Confirmed by the test" lists verified capabilities. "Reported by the provider" lists extra claims from provider metadata (such as additional reasoning levels) and starts unticked so you decide what to trust. Apply findings never overwrites fields you already changed in the dialog, and nothing saves until you click Save. Tested models show a `Last tested` timestamp.

Because the probe only checks tiny test calls, run Enhance on a real prompt afterwards to check output quality.

### Other model settings

Edit model also shows the read-only Model id and lets you edit Display name, Image input (which enables Max images, the per-request reference image cap), JSON output, Reasoning levels, and Default effort (when no reasoning levels are checked, this changes to Fixed effort so you can send a fixed level or `Not sent`).

Under **Advanced**, you can optionally override Temperature, Top P, Presence penalty (ignored for Anthropic providers), and Fixed output tokens, plus separate `(reasoning)` overrides for Temperature, Top P, and Presence penalty that apply whenever a call runs with reasoning effort other than `none`. Leaving a base sampling field blank keeps the provider's default; leaving a `(reasoning)` field blank inherits the base value above; leaving Fixed output tokens blank keeps each task's built-in output budget. You can also toggle Slow model (longer timeouts and larger reply caps for slow reasoning models), switch Prompt style between Standard and Kimi-tuned (an AI fill prompt variant for Kimi models), and configure [Screen requests first](#screen-requests-first).

## Choose which model writes what

Open Settings → Shared setup to configure text models for everyone. Every model dropdown has an effort chip beside it when that model offers reasoning levels.

1. Pick a **Default model** at the top of Features first. Every unassigned feature uses it, so one choice switches on all text features at once.
2. Optionally assign dedicated models to individual tasks under Composer (Enhance, Motion writer), Stories (Story planner, Story segments), Prompt Library (AI fill, Brainstorm, Template drafts, List drafts, Dimension inference, Dimension rescue), or Prompt formatting (Caption writer). Unassigned rows show the default after a `↳`; choose `Default model (…)` to clear an override.

   Caption writer is admin-only and writes both Ideogram 4.6 structured captions and MOSS layouts. When assigned, it overrides everyone's picks and never falls back (if switched off or missing Image input when references are attached, requests fail). Left unassigned, it reads `Same as Enhance` and follows Enhance's route.
3. Optionally assign a prompt writer for a specific image model under Prompt writers, then pick how firmly it applies: **Always** locks every prompt rewrite for that image model (overriding personal picks and never falling back), while **Unless someone picked their own** overrides shared assignments and the default while letting personal picks win.

See the [Admin guide](admin-guide.md#how-atelier-picks-a-model-for-a-request) for the full precedence and effort rules.

## Let users pick their own model

Every user can set personal overrides per task in Settings → Text models (Prompt Library tasks appear only for users in `PROMPT_LIBRARY_USERS`). Unset rows follow the shared setup after a `↳`, and `Shared setup (…)` resets a row back to it. Users can pick any enabled model that is not offline, plus a reasoning effort if offered (models without levels show `Fixed effort`).

A picked effort applies only while that picked model serves the task. If a user's chosen model goes offline, Text models notes it and falls back to the shared setup until it recovers. Admins see how many users picked a model before deleting it.

## Screen requests first

Under Advanced in Edit model, Screen requests first has three choices: Off (no check), "Block nudity, minors and graphic violence" (blocks explicit nudity including adults, sexual content involving minors or anyone not clearly adult, and graphic violence), and "Block minors only" (checks only the age requirement; adult nudity and graphic violence pass).

Screening sends only prompt text (never image pixels) to a classifier on OpenRouter, so it requires `OPENROUTER_API_KEY` on the server. GPT Image always runs the full check. Without `OPENROUTER_API_KEY`, screened models refuse requests and the provider shows a warning. See [Providers](providers.md#gpt-only-input-moderation).

Turn screening on for third-party providers whose terms forbid that content so refusals happen locally before hitting your upstream account. When Brainstorm retries on another model, it only picks one that screens at least as strictly. Leave it Off for local models you control.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No Providers section in Settings | Add your exact signed-in username to `TEXT_PROVIDER_ADMINS` and restart the API. |
| `"Could not reach the server: …"` | Confirm the server is running and check the Base URL and port. Under Docker, replace `localhost` ([see above](#when-atelier-runs-in-docker)). |
| `"The server refused the key (401)"` or `(403)` | Check key access and credits, then open Edit provider (pencil icon) and click Replace key. |
| `"The server answered with a redirect. Enter the address it redirects to instead."` | Atelier does not follow redirects. Enter the final URL (often `https://` or with `/v1`). |
| `"The server has no model list at this address (404/405)"` | Verify the URL first. If it is right, uncheck Check the model list under Advanced and set Model to test with, or click Save anyway and enter model IDs manually. |
| Model is missing from the provider list | Enter its exact ID in "Not listed? Enter a model id". Some providers only list models your key can access. |
| API key field is disabled | Set a 64-character hex `BYOK_ENCRYPTION_KEY` in `.env` and restart the API. |
| `"The server refused the image"` during Test model | The model does not accept images. Atelier turns Image input off; pick a vision-capable model for Enhance or motion prompts with references. |
| `"The server refused both JSON modes"` | Atelier turns JSON output off and asks for JSON in the prompt instead, which is less reliable. Use a model that passes this check for Prompt Library helpers. |
| Requests time out or replies truncate | Enable Slow model under Advanced or select a lower reasoning effort. |
| `"No text model is set up. An admin can add one in Settings, under Providers."` (HTTP 409) | Choose a Default model under Shared setup and make sure that model's toggle is switched on under Providers. |
| `"None of the available text models accepts images…"` (HTTP 409) | Remove the reference images, or enable Image input on a verified vision model. |
| `"The text model set for this image model is turned off or unavailable…"` (HTTP 409) | A locked prompt writer or assigned Caption writer is off or lacks Image input. Turn it back on, enable Image input if needed, pick another model, or clear it to No writer / Same as Enhance. |
| A screened model refuses every request | Set `OPENROUTER_API_KEY`, or change Screen requests first to Off. |
| A model shows `offline` | The provider answered without listing that ID. Check the ID (or load the model in your local server), then click Check again. |

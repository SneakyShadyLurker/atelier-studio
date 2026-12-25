# Admin guide

Atelier has one in-app admin role: managing the text models that power Enhance, AI fill, Brainstorm, story planning, prompt expansion, caption writing, and Prompt Library draft helpers.

Image generation does not need an in-app admin. Image backends, encryption keys, and user allowlists live in the server's environment file (`api/.env` locally or `infra/docker/.env` in Docker), managed by the server operator. On a personal install, that is also you. See [Server settings outside the app](#server-settings-outside-the-app).

## Overview

| Step | Where | Required? |
|---|---|---|
| [1. Make yourself an admin](#1-make-yourself-an-admin) | Server `.env` file | Required to see admin sections |
| [2. Open the admin panel](#2-open-the-admin-panel) | Sidebar → Settings | Required for everything below |
| [3. Connect a text model](#3-connect-a-text-model) | Settings → Providers | Required for text features |
| [4. Set a default model](#4-set-a-default-model) | Settings → Shared setup | Required for shared text features |
| [5. Optional fine-tuning](#5-optional-fine-tuning) | Settings → Shared setup and Edit model | Optional |

## 1. Make yourself an admin

List admin usernames in `api/.env` (local) or `infra/docker/.env` (Docker):

```dotenv
TEXT_PROVIDER_ADMINS=alice,bob
```

- Usernames must match what your authentication proxy sends in `Remote-User`, and matching is case-sensitive (`Alice` and `alice` differ).
- Separate multiple names with commas (spaces around commas are trimmed).
- Leave empty for no admins. There is no wildcard.
- Restart the API after editing `.env` (in Docker, recreate the container with `docker compose up -d --force-recreate atelier-api`).

If any text provider requires an API key, also set `BYOK_ENCRYPTION_KEY` (already required in production). Generate it once with `openssl rand -hex 32` and back it up: changing it makes stored keys unreadable. Keyless local servers like Ollama and LM Studio work without it.

## 2. Open the admin panel

Sign in as an admin and click **Settings** near the bottom of the left sidebar.

<img src="assets/admin-open-panel.webp" alt="Atelier's main screen with the Settings row selected in the lower-left sidebar, below Prompt Library and Archive" width="900">

If the sidebar is collapsed, click Expand sidebar at the top left first. On a phone, tap Open menu at the top left, then Settings.

Settings has two groups on the left. **For you** is visible to every user (Image models for personal Gemini keys and local steps/sizes, Text models for personal per-feature picks, and Appearance). **Text models for everyone** is the admin panel: Shared setup assigns models across features and image models, and Providers manages the connected servers and models.

If Text models for everyone is missing, check that your exact username is in `TEXT_PROVIDER_ADMINS` and that the API was restarted. Non-admins never see these sections, and admin API routes return 404 to them.

On a fresh install, open **Providers** first. While empty, it displays "No text model yet" and an **Add provider** button (once you add a provider, Add provider sits at the top of the page).

<img src="assets/admin-panel.webp" alt="Settings on a fresh installation: the sections For you and Text models for everyone on the left, and the empty Providers section showing 'No text model yet' and an Add provider button" width="900">

Click Back to Unsorted at the top to return to your images.

## 3. Connect a text model

A provider is a text-model server (local Ollama or LM Studio, or a cloud API like OpenAI, Anthropic, or OpenRouter). A model is one model exposed by that server. You can connect as many providers and models as you need.

1. Click **Add provider** and pick a preset. Atelier fills in the base URL and protocol automatically.
2. For a cloud provider, paste its API key. Atelier encrypts the key and never sends it back to the browser. The four characters shown afterwards (`••••xxxx`) are the end of an HMAC fingerprint for telling keys apart, never characters from the key itself.
3. Click **Test connection**, then **Save provider**.
4. In the Add models dialog that opens, tick the models you want and click **Add N models**.
5. Click **Untested** on a model row to run the four capability checks (plain reply, JSON output, image input, reasoning), then click **Apply findings** and **Save**.

If Atelier runs in Docker and Ollama or LM Studio runs on the Docker host, replace `localhost` in the URL with `host.docker.internal` or the host's LAN IP. See [Connect a text model](connect-a-text-model.md) for every preset, Docker networking, and every model option.

## 4. Set a default model

Adding models does not activate text features on its own. Until you set a default, text features work only for users who explicitly choose a model under Settings → Text models.

Open **Settings → Shared setup** and select a **Default model** at the top of Features. That single choice turns on all text features for everyone as the fallback whenever no feature assignment or personal pick applies. If the model supports reasoning levels, use the chip beside it to choose an effort (Default effort lets the model decide).

<img src="assets/admin-shared-setup.webp" alt="Shared setup in Settings: the Features panel with the Default model and its effort, then Enhance, Motion writer and the other features grouped under Composer, Stories and Prompt Library, unassigned rows showing the default model after a ↳" width="900">

Pick a model that passed Image input if users attach reference images to Enhance or the video motion writer. Try Enhance on a real prompt afterwards to confirm the output reads well.

| What is missing | What users see |
|---|---|
| No text models added yet | Clicking Enhance, Brainstorm, draft helpers, or Tell Story opens a dialog (`"<Action> needs a text model."`) instead of running |
| Models exist, but no default model (or it is off) and no pick applies | `"No text model is set up"` (HTTP 409) |
| No eligible model accepts images | `"None of the available text models accepts images"` when references are attached |
| `BYOK_ENCRYPTION_KEY` is unset | Image generation and keyless local text providers still work, but the API key field is disabled and saving keyed providers fails |

Without an available text model, automatic background rewrites (MiniMax H3 Image and MOSS short-prompt expansion, MOSS automatic layout, Ideogram 4.6 automatic captioning, and automatic video motion rewriting) fall back to the original prompt text. Short MiniMax H3 Image and MOSS prompts then render unexpanded.

## 5. Optional fine-tuning

One default model is enough for a complete setup. Everything below is optional.

| Setting | What it controls |
|---|---|
| Feature assignments | Under Features, assign a specific model to one task (for example, a fast model for AI fill and a stronger one for Brainstorm). Unassigned rows show the default after a `↳`; choose `Default model (…)` to clear an override. |
| Prompt writers | Under Prompt writers, bind a text model to one image model. **Always** overrides everyone's personal picks and never falls back (if it is turned off or lacks image input, requests for that image model fail). **Unless someone picked their own** yields to personal picks and falls back normally. |
| Reasoning effort | The default model, feature assignments, and prompt writers each have an effort chip when the chosen model offers reasoning levels; models without levels read `Fixed effort`. Unrecognized levels are ignored. |
| Model switch | Disables a single model without deleting it. Atelier skips disabled models except when locked as an Always prompt writer or assigned Caption writer. |
| Slow model | Raises timeouts and reply size caps for slow reasoning models. |
| Screen requests first | Screens text prompts via OpenRouter before sending them to that model (`OPENROUTER_API_KEY` required). "Block nudity, minors and graphic violence" blocks explicit nudity (including adults), sexual content involving minors or anyone not clearly adult, and graphic violence. "Block minors only" checks only the age requirement. |

Every user can also choose their own model and effort per task under Settings → Text models. When you have a personal pick for a task, its row in Shared setup notes `"Your own pick here is …"` with a "Use the shared model" link to clear it.

### How Atelier picks a model for a request

For normal tasks, Atelier checks these sources in order and uses the first eligible model:

1. A prompt writer set to Always for the target image model.
2. A model ID named directly on the API request (supported only by the character Brainstorm API; the web UI never sends one).
3. The user's personal pick in Settings → Text models.
4. A prompt writer set to "Unless someone picked their own" for the target image model.
5. The feature assignment in Shared setup.
6. The Default model.

If a candidate model is switched off, offline, or cannot accept attached reference images, Atelier skips to the next step, except for a writer set to Always: Atelier still tries it when offline, and fails the request if it is switched off or cannot read attached images.

Caption writer (used for Ideogram 4.6 structured captions and MOSS layouts) is admin-only and has one extra rule: when assigned in Shared setup, it acts like an Always lock (tried while offline; fails if switched off or missing image input) and ignores personal picks. When left unassigned (`Same as Enhance`), captions follow the normal order above as Enhance does.

The winning step brings its reasoning effort. If it has none (for example, an Always prompt writer with no effort set), the user's own effort applies when their personal pick is that exact same model, except for an assigned Caption writer, which ignores personal picks and falls back straight to the model's default effort.

Before deleting a model or provider, Atelier lists every assignment and tells you how many users picked it. Deleting a model makes affected features fall back to the next step in line.

## Ongoing maintenance

Newly added providers briefly show `checking…` (up to 10 seconds), then each model shows `available`, `offline`, or `unknown`. Atelier rechecks provider lists every minute. Whenever any model under a provider is not `available`, a **Check again** button appears in the provider header for an immediate recheck. Offline models are skipped automatically except for locked prompt writers and an assigned Caption writer.

To rotate an API key, click the pencil icon next to the provider name and use **Replace key**. To add more models later, click **Add models** in the provider header, then test and save the new rows.

## Server settings outside the app

These live in the server's `.env` file and require an API restart (or container recreate in Docker). They cannot be edited in the admin panel.

| Variable | Purpose | Details |
|---|---|---|
| `TEXT_PROVIDER_ADMINS` | Who sees Text models for everyone in Settings | [Above](#1-make-yourself-an-admin) |
| `PROMPT_LIBRARY_USERS` | Who sees Prompt Library (templates, lists, dimensions, AI fill, Brainstorm, draft helpers). Does not restrict Settings → Text models for Composer and Stories | [Deployment](deployment.md#3-configure-the-environment) |
| `LOCAL_MODELS_USERS` | Who can see and use local ComfyUI image and video models | [Deployment](deployment.md#3-configure-the-environment) |
| `EPHEMERA_USERS` | Who sees the Ephemera character-card action on images | [Deployment](deployment.md#ephemera-character-cards-optional) |
| `BYOK_ENCRYPTION_KEY` | Encrypts saved text-provider API keys and personal Gemini keys | [Deployment](deployment.md#3-configure-the-environment) |
| `OPENROUTER_API_KEY` | Required for GPT Image and for text models with Screen requests first enabled | [Providers](providers.md#gpt-only-input-moderation) |
| `CLIPROXY_BASE_URL`, `CLIPROXY_TOKEN` | GPT Image upstream connection | [Getting started](getting-started.md#gpt-image) |
| `COMFYUI_*` | Local ComfyUI worker connection and custom model directory | [Local models](local-models.md) |

Every username allowlist is comma-separated, case-sensitive, and defaults to empty (nobody). The lists are independent: being a text-model admin does not grant Prompt Library or local model access.

## Troubleshooting

| Problem | Fix |
|---|---|
| Text models for everyone is missing in Settings | Add your exact signed-in username to `TEXT_PROVIDER_ADMINS` and restart the API. |
| `"Could not reach the server"` | Check the URL and port. Under Docker, replace `localhost` with `host.docker.internal` or the host LAN IP. |
| `"The server refused the key (401)"` | Verify key access and credits, then use Replace key in Edit provider. |
| Text actions say `"No text model is set up"` | Set a Default model in Shared setup and make sure that model's switch is turned on in Providers. |

See the full troubleshooting table in [Connect a text model](connect-a-text-model.md#troubleshooting).

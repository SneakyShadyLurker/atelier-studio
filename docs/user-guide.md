# Using Atelier

Atelier saves your generations in server-side history tied to your signed-in username. If you have not installed Atelier yet, start with [Getting started](getting-started.md) for local use or [Deployment](deployment.md) for a server.

## Generate your first image

1. Pick a model using the model chip in the composer at the bottom. The chip shows a short family name such as `GPT`, `Banana`, or `Mock`; hover it to see the full name. The menu groups available models into Local and Cloud and marks models that require your own key with a lock and "Needs your API key".
2. Write a prompt describing what you want to see.
3. Choose an aspect ratio with the ratio chip (such as `1:1`) and how many images to generate with the count chip (`×1` to `×4`). Available options depend on the model. MiniMax H3 Image and Ideogram 4.6 render one image per roll, so press Generate again for more variations. Leave MiniMax H3 Image at its default 6 steps in Settings → Image models because the checkpoint is distilled for 6 steps.
4. Press **Generate** (or Cmd+Enter on macOS / Ctrl+Enter elsewhere). Each press queues another batch without waiting for the last one. Once 60 batches are waiting on the server (the default cap), extra clicks stay in the browser's roll queue and submit as slots open; a Stop button appears beside Generate while that queue drains.
5. Watch progress on the tiles. Providers that stream previews show partial images as they render; others show the finished result when ready. Local models show sampler steps (`12/25`), estimated time left after a few steps, `Refine 3/8` for a second pass, and `Finishing` while saving. Cloud models show elapsed time instead.

When you press Generate for a local still image with `{{ai-fill: …}}` blanks, the batch appears in the feed as "Preparing prompt…". Once a batch appears in the feed, you can switch apps, reload, or close the tab; the server finishes filling the prompt and rendering. If you queued several batches, wait until each one appears in the feed before closing the tab.

If you see "Submission not confirmed", keep the tab open and click **Resume queue**. Atelier retries the same request safely so an accepted batch is not created twice, then submits any remaining rolls. Waiting rolls survive a reload in the same tab when session storage is available, but closing the tab can lose them.

Atelier remembers your model, aspect ratio, and count per browser, starting on a keyless model when nothing is saved yet. Use Mock Fast only to check a local setup; its 32 × 32 solid-colour PNGs ignore your prompt.

Before using Gemini models, open Settings → Image models, click **Add key**, paste your Google AI Studio key, and click **Save Key** (picking a locked Gemini model in the composer opens the same dialog). If Settings says the server cannot store keys yet, the operator needs to set `BYOK_ENCRYPTION_KEY`.

Text actions such as Enhance, Brainstorm, and `{{ai-fill: …}}` need a text model connected by an admin in Settings → Providers. Before any text model is connected, clicking a text button opens a short notice (`Enhance needs a text model.`) pointing admins to Settings → Providers and everyone else to their admin. If models exist but no default or personal pick applies, the request returns `"No text model is set up"`. See [Connect a text model](connect-a-text-model.md) if you run the server yourself.

## View, download, and reuse results

On wide screens, up to four images from a batch sit side by side (2 columns for 2 tiles, 3 for 3, 4 for 4). On narrower screens, images stack vertically. Hover an image on desktop to reveal its actions; on touchscreens, actions stay visible along the bottom edge.

Click any finished image to open the lightbox. Use the arrow keys to step across the batch, zoom in or out, download the finished file, and press Escape to close. On a touchscreen, swipe sideways to step and down to close. A download saves a decrypted copy on your device. On iPhone and iPad it opens the share sheet, where Save Image puts the picture in Photos; if a large file takes a while to arrive, a **Save** button appears when it is ready.

Clicking **Edit** on a tile or in the lightbox loads that finished image as a reference for a new request while leaving the original batch untouched in history. Edit appears only when that batch's own source model accepts reference images.

On desktop, the composer tucks into a compact bar when you click a batch, scroll the feed, or leave it idle for a few seconds while images generate. Your prompt, references, and roll queue stay intact, and the bar keeps Generate, Enhance (in image mode when a prompt is present), and Stop (while a queue drains). Click the bar, press Enter, or start typing while focused to open it again. On phones, tap the bottom prompt bar to open the composer above the keyboard, scroll inside it if needed to reach Generate, and swipe the sheet down or tap the handle at its top to collapse it. Every other sheet closes the same way, and the menu closes with a swipe to the left.

On iPhone, Share → Add to Home Screen gives Atelier its own icon and opens it full screen, without Safari's bars.

New batches land at the bottom of the feed. The view auto-scrolls only if you are already at the bottom; scroll up more than a screen and a Jump to latest button appears above the composer with a coloured dot when new results arrive below. Batches started on another device show up within about a minute while the tab is visible. If refreshing fails, a "Couldn't refresh" row with Retry appears at the bottom without clearing results already on screen. Video clips play on hover (desktop) or when mostly on screen (touch), and pause while the lightbox is open.

Refreshing the page reconnects to your server history. Closing the tab does not cancel running work; use the batch or tile cancel button to stop a generation.

## Work with reference images

Click **Attach reference images** (or the paperclip icon when space is tight or a picture is already attached), then describe what to change or combine. AVIF, GIF, and TIFF uploads convert on the server automatically; HEIC converts automatically in Docker (local non-Docker installs need `heif-convert` from `libheif` on PATH).

| Model | Reference limit | Notes |
|---|---|---|
| GPT Image | Up to 4 | Standard editing and reference composition |
| Google Gemini | Up to 10 | Uses your own Google API key |
| MiniMax H3 Image | Up to 3 | Refer to attached images in order as `<Picture 1>`, `<Picture 2>`, and `<Picture 3>` |
| Ideogram 4.6 | Up to 3 | Edit the first picture or compose a new scene, with per-image roles |
| MOSS Base | None | Text-to-image only |
| MOSS Edit *(optional)* | 1 to 4 | Enabled by the operator; state what to change and what to keep |
| MOSS Depth *(optional)* | 1 | Takes a precomputed depth map |
| MOSS Color *(optional)* | 1 or 2 | Takes a flat colour map first, then an optional depth map |

With MiniMax H3 Image, you can edit a photo ("remove the newspaper"), place a person from one picture into a new scene, or combine a person, setting, and outfit from three pictures. By default, text-to-image renders at about 16 MP, reference requests render at about 4 MP, and both downsize to a 2048 px long edge. You can change Size, Size with reference pictures (4, 8, or 16 MP), and Downsize to 2K under Settings → Image models. With reference pictures, 4 MP and 8 MP give cleaner results; 16 MP can look over-sharpened. Turning Downsize to 2K off saves the full rendered PNG (roughly 20–34 MB at 16 MP). Clicking Reset restores the model's defaults.

Under Settings → Image models, Ideogram 4.6 defaults to 4 MP for both text-to-image and reference requests, with 8 MP and 16 MP selectable. Results save at their rendered size (there is no Downsize to 2K toggle).

Uploaded references stay with your user data. Removing a reference from the composer affects only future requests and leaves finished batches alone. Delete stored uploads inside the app rather than editing files in `DATA_DIR`.

## Organise your work

In the Library sidebar, Unsorted holds batches not filed into a collection, and folders list your collections. Once you pin at least one batch, Pinned (with a star icon) appears too. Click New collection to add a folder, or create one right inside the Move to collection menu by typing a name and clicking Move (or pressing Enter). Use the search button to filter by prompt text; on a phone the field is always at the top of the menu, and matches replace the collections until you tap Cancel.

Each batch header offers Re-roll, Move to collection, and Archive batch. Copy prompt sits beside them on wider screens and inside the More (`⋯`) menu on phones. Long prompts truncate in the header: open More (`⋯`) and select **Show full prompt** to read the full text (press Escape or click outside to close; hovering does not open a popup). In Archive, Show full prompt sits beside Restore.

Archiving hides finished images from active views for 30 days before expiry. Archive lists individual archived tiles: Restore brings back that tile (and makes its batch visible again), while Delete permanently removes that tile. If you archived a multi-image batch, restore every tile you want to keep before using Empty archive. Permanent deletion and Empty archive cannot be undone, so download anything you want to keep first.

Multiple Atelier tabs in the same browser stay in sync when you generate, archive, move, pin, or cancel. Other browsers and devices pick up changes when you return to them. History lives on the server: switching browsers or clearing browser storage does not erase it, and signing in under a different username starts a separate library.

## Settings

Click **Settings** near the bottom of the left sidebar. Personal settings live in three sections under For you:

| Section | What it controls |
|---|---|
| Image models | Your Google API key for Gemini, per-model step counts and render sizes for local models, Reset per model, and MOSS fast mode (caps MOSS renders at 16 steps without erasing saved counts) |
| Text models | Which text model and reasoning effort each feature uses for you, and whether Enhance generates or puts its rewrite in the composer |
| Appearance | System (follows your OS), Light, or Dark theme |

The sun/moon button at the bottom of the sidebar toggles quickly between Light and Dark; use Settings → Appearance to return to System. Step counts, sizes, and MOSS fast mode belong to your account and apply when a batch starts (including batches already queued). Theme and Enhance without generating apply only to the current browser. Text-model admins also see Text models for everyone below these sections; see the [Admin guide](admin-guide.md).

## Prompt Library and text assistance

If Prompt Library is missing from the sidebar, ask the server operator to add your exact signed-in username to `PROMPT_LIBRARY_USERS`. Fresh installations start with an empty library.

The library has three building blocks: templates hold reusable prompt text with placeholders, variable lists hold weighted choices to roll into a template, and dimensions define tags that keep choices across lists coherent. Open Templates in the composer to pick a template and build a roll queue before generating. Dragging to reorder templates or variable lists (or tags inside a dimension) keeps the open editor and unsaved draft intact; dimensions themselves keep their creation order.

Read [Prompt Library authoring](prompt-library-authoring.md) for full template syntax, weights, tag polarity, and worked examples.

### Drafting templates and variable lists with AI

In the template editor, **Draft Template** writes or edits a template body using a text model. On an empty template, describe the subject, mood, and style for a first draft. On an existing template, describe what to change and the model proposes targeted edits while keeping untouched text and tokens intact.

In the variable list editor, **Draft List** does the same for list options. On an existing list, choose **Add options** to append new items in the same vein without editing current rows (leave the prompt blank for more of the same), or **Rework** to edit, remove, add, or reweight options according to your instructions. In the Lists pane, **Draft New List** names and populates a brand-new list from a description such as `"twenty weather conditions, from clear to stormy"`; the list is created right away while its options stay unsaved until you click Save list.

Proposed edits open inline for review before anything changes:

- Added words appear underlined on a tinted background; removed text is struck through. Long rewrites show as Removed and Proposed blocks, weight changes read `weight 1 to 5`, and untouched runs fold behind "Show N unchanged words" or "Show N unchanged options".
- Every edit starts accepted with a numbered note below it. Click Reject or Accept on individual edits, or use Reject all / Accept all.
- Step through edits using the Previous change and Next change caret buttons (or J and K on the keyboard), accept with A, reject with R, and apply with Cmd+Enter / Ctrl+Enter.
- Click **Apply N changes** to update the editor, **Discard** to cancel (both offer Undo until you edit manually), or **Rework again** to re-run with your last instructions. Unmatched suggestions list under `"1 suggestion could not be placed"`.
- Applying updates only the unsaved draft; press Save template or Save list when satisfied. Reworked list options keep their tags, added options start untagged, and only weights typed directly into a row save immediately.

Both draft dialogs include Model and Reasoning selectors synced with your Template drafts / List drafts picks in Settings → Text models. If an admin locked a prompt writer for the image model selected in the composer, the dialog displays that locked model instead.

### Enhance, AI fill, and Brainstorm

**Enhance** (beside Generate, or Shift+Cmd+Enter / Shift+Ctrl+Enter) rolls any template tokens in the composer, rewrites the prompt for the selected image model, and starts one batch immediately. Your composer text stays intact and queued rolls wait for Generate. To see the rewrite before anything is generated, turn on [Enhance without generating](#enhance-without-generating). For GPT Image, Gemini, and MiniMax H3 Image, the rewritten text becomes the batch's prompt (use Copy prompt to keep it). For Ideogram 4.6, the batch keeps your original prompt and saves the rewritten caption under Review Ideogram images → Prompt and generation details.

#### Enhance without generating

Turn on **Enhance without generating** in Settings → Text models, under Enhance. Enhance (and its shortcut) then replaces the text in the composer with the rewrite and starts nothing; press Generate when you are happy with it.

- The undo arrow at the button's side brings your own prompt back, template tokens included. It is dimmed until there is something to undo, and it still works after you generate or reload the page.
- Pressing Enhance again on a rewrite you have not edited rolls and rewrites your own prompt once more. If you edited the rewrite, Enhance starts from your edited text, and Undo steps back through both.
- Your text stays until the whole rewrite has arrived. Editing it, or changing the model, ratio or references meanwhile, stops the rewrite.
- For Ideogram 4.6 the rewrite is its structured caption, so that is what the composer shows.
- Clear, a template's Use prompt, or typing into the emptied field starts a new prompt and ends Undo.

`{{ai-fill: instruction}}` blanks ask a text model to fill in a specific span at generate time. **Brainstorm** streams character concepts into the roll queue, and adds a "Front and back in one diptych" checkbox when MOSS Base (or another text-to-image MOSS model) or Ideogram 4.6 is selected. Reference-only MOSS models (MOSS Edit, Depth, Color) do not show that option.

Atelier retries transient text-model errors up to five times automatically. If AI Fill completes only some blanks on an attempt, the next retry sees the completed blanks and fills only the missing ones. A cloud writer's refusal stops that prompt immediately, while local writers retry within the same five attempts. If a writer still refuses, Atelier stops that prompt (and in a story, stops remaining segments while keeping completed clips).

### Choosing your own text models

Open Settings → Text models to pick a model and reasoning effort for each feature under Composer, Stories, and (if enabled for you) Prompt Library.

- Any row left unset follows the admin's shared setup, shown after a `↳` arrow; pick `Shared setup (…)` to reset a row back to it.
- Models with reasoning levels let you pick an effort (Default effort lets the model decide); models without levels read `Fixed effort`.
- Offline models cannot be picked. If a model you chose goes offline, Atelier falls back to the shared setup until it returns.
- If an admin assigned a prompt writer for an image model, a note at the top of Text models states whether it always overrides your pick or applies only when you have no pick of your own.

<img src="assets/your-picks.webp" alt="Text models in Settings: a note naming image models with their own prompt writer, then the features by area including the Enhance without generating switch under Composer, one feature with its own model and the rest showing the inherited model after a ↳" width="900">

### Automatic prompt expansion and local scene tools

MiniMax H3 Image automatically expands prompts shorter than 60 words (except reference edits that already name `<Picture N>`) unless the operator disables expansion, and saves the expanded text as the batch prompt. MOSS also expands sparse prompts shorter than 60 words unless disabled, keeping your original prompt on the batch and storing the expanded input in the batch's generation details.

#### Composing and reviewing MOSS images

When using MOSS Base (or another text-to-image MOSS model; reference-only MOSS Edit, Depth, and Color do not use layout composition), click **MOSS / Auto** in the composer to open MOSS composition options. Auto looks for placement cues and expands short sketches when needed; Original renders your text verbatim; Enhance expands prose without boxes; Preserve keeps your wording while allowing boxes; Layout plans subject boxes; and Front and back renders the same subjects from front (left) and rear (right) views in one diptych.

For multi-subject scenes, give each person one clear sentence naming who they are, where they stand, what they wear, and what they are doing. Put exact text to render in quotes, then click **Preview prompt**. In the box editor, drag boxes to move them, pull the bottom-right handle to resize, or type edges on a 0–1,000 scale. Editing a subject updates both views in a diptych; box descriptions apply only to that box. Click **Apply layout** (or **Apply mode**) to keep your changes. Changing the prompt, ratio, or model clears the previewed plan.

To inspect or score finished MOSS batches, open the batch's More (`⋯`) menu and choose **Review MOSS images**. You can read Prompt and generation details (including the exact Model input sent to ComfyUI), select images manually, or click **Send for review** to score each image against a criterion using the configured vision model (which may be external; identity checks consistency within one image, not against an external face photo). Re-rolling selected images starts a new batch with fresh seeds while keeping the originals.

#### Composing and reviewing Ideogram 4.6 images

By default, Ideogram 4.6 converts prose prompts into its structured caption format before rendering while keeping your original prompt on the batch header. A structured caption you write or paste yourself is normalized and used directly. Operators can turn automatic conversion off, or you can pick Original mode for a single request.

Click **Ideogram / Auto** in the composer for Ideogram's controls:

- Choose Auto, Original (sends your prompt verbatim on Generate; Enhance still rewrites), Layout, or Front and back (diptych).
- Pick a Photographic treatment profile or leave it on Automatic.
- Toggle Send box coordinates if you want numeric layout boxes sent alongside descriptions (off by default; positions go in words).
- When reference pictures are attached, choose Edit first picture (restores unchanged pixels when the output matches the first image's size) or Compose new image (skips Snapback restoration), and optionally assign a role to Image 1 through Image 3.
- Click **Preview prompt** to inspect the Model input and editable layout boxes (with reference images, previewing sends the pictures to the caption writer, which may be external), then click **Apply layout** or **Apply mode**.

Open the batch's More (`⋯`) menu and choose **Review Ideogram images** to compare your original prompt with the Model input sent to Ideogram, run vision review, or re-roll selected tiles.

## Video, Extend, and stories

Video controls appear only when the operator has enabled verified local video models (`VIDEO_MODELS_ENABLED` and `COMFYUI_ENABLE_MODELS`). Bundled MiniMax H3 video graphs ship disabled until verified on the ComfyUI host. (MiniMax H3 Image is a separate still-image model.)

- To animate a still, click **Animate** on a finished image (or pick an image-to-video model and attach a still), write a Motion prompt, choose a duration, and click Animate. Text-to-video models start from a prompt alone.
- To continue a clip, click **Extend** on a finished video (on the tile, in the lightbox, or in the batch More menu). Atelier continues from the ending frames and audio and stitches completed segments into a downloadable sequence master.
- To generate a multi-clip sequence from an outline, click **Tell Story** to plan segments and render them in order.

Video jobs take much longer than still images. If a video model is offline or absent, the operator needs to check the ComfyUI worker and enabled models; see [Local models](local-models.md).

If the operator connects [Ephemera](deployment.md#ephemera-character-cards-optional) and adds your username to `EPHEMERA_USERS`, finished images also show an action to create a character card.

## Common issues

| Symptom | What to do |
|---|---|
| A model shows as offline | Ask the operator to check the ComfyUI worker, required weights, and allowlist. |
| API key or quota error | Check your provider account, model access, and billing/credits, then retry after the wait time. |
| GPT input check unavailable | Ask the operator to check `OPENROUTER_API_KEY`; GPT Image refuses requests while screening is unavailable. |
| Images fail to load after a server restart | Ask the operator whether encrypted storage has been unsealed. |
| Local models or Prompt Library are missing | Ask the operator to check `LOCAL_MODELS_USERS` and `PROMPT_LIBRARY_USERS` for your exact username. |
| History looks empty | Confirm you are on the same server and signed in with the same username. |

When reporting a bug, include what you tried, the model name, and the error text. Never share API keys, private prompts, images, or a populated `.env` file.

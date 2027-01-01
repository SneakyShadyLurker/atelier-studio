# Handoff: Atelier — Unified AI Image Generation Frontend

## Overview

**Atelier** is a minimalist single-pane web interface for generating images via AI models. The defining product idea is **backend agnosticism**: the user picks a model from a unified list and writes a prompt — they don't need to know or care whether that model runs on a local GPU or a remote cloud API. The frontend is a single point of entry; the backend routes to the appropriate provider transparently.

Core flow: user types a prompt → picks a model + aspect ratio + count → presses Generate → animated placeholder tiles appear → tiles resolve to images (or to a dismissable failure state) → user can click any image to expand fullscreen, download, or delete.

## About the Design Files

The `design/` folder contains an HTML/JSX prototype (`index.html` + `app.js`) created as a **design reference**. It is not production code — the image-generation backend is mocked (it returns deterministic SVG placeholders after a simulated delay, with a 6% random failure rate to exercise the failure state). The prototype demonstrates intended visual design, layout, animation, and interaction patterns.

**Your task is to recreate this design in the target codebase's existing environment** (React + your styling solution, Vue, SvelteKit, etc.), wiring it to the real image-generation backends. If no frontend environment exists yet, React + Vite + a CSS-in-JS or CSS-modules approach is a reasonable default — the design is light enough that any modern component framework works.

## Fidelity

> **The look is defined in [Design: Grain](../design.md).** This document keeps the structure, behaviour and component contracts. Where the prototype still draws an older surface, the app and that document win; the prototype's tokens stay in step with the app.

**High-fidelity.** Final colors, typography, spacing, and motion are all in the prototype. Reproduce it pixel-faithfully. The animations (the silk while a tile renders, tile entrance, the picture resolving, lightbox expand, hover overlays, toast) are part of the design, not decoration — keep them. Where this document and the prototype disagree on a shipped surface, this document and `web/src` win.

## Architecture

The UI is one page with three regions:

```
┌─────────────┬───────────────────────────────────────────┐
│             │                                           │
│  Sidebar    │           Canvas (scrollable)             │
│  (history)  │                                           │
│  240px      │           Batches stacked                 │
│             │                                           │
│             ├───────────────────────────────────────────┤
│             │           Composer (floating)             │
└─────────────┴───────────────────────────────────────────┘
```

- **Sidebar** (left, fixed 240px): brand mark and title, generation history list, clear-all action, footer status line.
- **Canvas** (main): vertically stacked **batches**. Each batch is one prompt+model+settings+timestamp + a grid of **tiles**.
- **Composer** (floating, anchored bottom-center, max-width 920px, 24px from bottom): prompt textarea + model/ratio/count chips + Generate button.

When the canvas is empty, the canvas region shows a centered empty state: a creature drawn in grain and a wide heading.

## Backend Contract

The frontend should call a backend that exposes:

1. **`GET /models`** — returns the unified model list. Each entry:
   ```ts
   {
     id: string,            // stable id, e.g. "sdxl-local"
     name: string,          // human label, e.g. "SDXL 1.0"
     backend: 'local' | 'cloud',
     tag: string,           // freeform locator: "GPU-0", "us-central1", "azure", etc.
     latency: 'instant' | 'fast' | 'medium' | 'slow',  // for UX hints
     size?: string,         // optional, displayed in tooltips
   }
   ```
   The frontend groups by `backend` in the dropdown (`<optgroup label="Local">`, `<optgroup label="Cloud">`).

2. **`POST /generate`** — body `{ prompt, modelId, ratio, seed, count }`. Returns either streamed per-image results (preferred — SSE or websocket so each tile resolves independently) or a job id you poll. Each per-image result is `{ tileIndex, status: 'done'|'failed', url?, error? }`.

The prototype fans out **N independent generation calls in parallel** (one per requested image), so each tile loads/fails on its own timeline. Preserve this — it's why you see staggered resolution and why one failure doesn't take down the batch.

## Screens / Views

There is one screen with overlay states. Below, every visible component documented.

### Sidebar

**Container:** `background: var(--bg)`, flex column, no edge: the rail stands on the feed's own ground. The phone drawer is the same rail as a panel of its own (project-side change): 8px clear of every edge, `--radius-sheet` corners, `--shadow-3`, a ground lifted 38% of the way to `--bg-elev`, and one bar at its foot (Prompt Library, Archive, Settings as icon over label, then the theme button; the model count is left out), which stays in view while the rest scrolls.



**Header** — `min-height: var(--app-header-h)` (60px), 18px sides; flex row with gap 11; no rule under it.
- **Brand mark**: `components/icons/Mark` at 32×32, an A whose left leg is grain and whose right leg is whole. Its grain falls into line once, when the app opens.
- **Title** "Atelier": the wide cut at `--text-lg`, margin-right auto. The brand stands alone: no version or other label beside it.

**Section headers** use the shared sentence-case label for "Library" or the history scope, with 14px 18px 8px padding. When batches exist, the "Archive all" icon on the right moves every live item to the archive. Users can restore them there.

**History list**: flex 1, vertically scrollable, with the 14px scroll-edge fade (top edge open at rest, see Canvas). Rows drop in once per batch id (`seenBatches`), never on a virtual remount. Empty state: `--text-xs` copy in `var(--ink-3)` reading "Nothing here yet."

**History item**: 10px padding, 13px corners, grid `44px 1fr` with 11px gap, 1px transparent border. Hover: a soft `--bg-sunk` wash. Active (the current batch: the one last generated or chosen on the rail, not the one in view): the raised slip (`railActiveBar`: `--bg-elev` with `--lift`) and a heavier prompt, `aria-current="true"` and a "Current batch" tip.
- **Thumbnail**: 44×44, 9px corners, overflow hidden. Shows the first ready image of the batch, `object-fit: cover`. With no image ready it shows the batch's silk (`components/Silk`): moving while the batch runs, at rest otherwise, and drawn off once its first picture has loaded.
- **Prompt text** uses `--text-sm` at 92% width, a 1.24 line height and a two-line clamp.
- **Meta line**: a `Meta` list (`{count}×`, `{ratio}`, `{modelLabel}`): sans `--text-xs`, `var(--ink-3)`, tabular figures, fields separated by a 10px gap, no punctuation.

**Footer**: no rule above it, `var(--ink-3)`. Contains a 6×6 green dot (`var(--good)`) with a 3px ring of `--good` at 18%, then a `Meta` list "{N} models", "{M} backends" (singular for one), then the theme icon button (26×26 `buttons.iconAction`, 44px under the touch gate). Above it stand the labelled rows Prompt Library (for people with access), Archive and Settings.

**Limited-height fallback**: the sidebar header stays fixed so Collapse or Close remains reachable. Everything below it, through the footer, shares one flex-column rail body with vertical overflow only when needed. The history list keeps its own scrolling and a one-row content minimum (`--rail-history-min-h: 73px`, matching its virtual row estimate), plus the unchanged host bottom padding (18px in production, 80px in the prototype); scrolling can chain to the rail body. Managed views may shrink their empty spacer to zero. When content fits, the rail body does not scroll and the footer keeps its usual position. In a short window or with many collections, navigation and footer controls scroll with the body, retaining their order, touch targets, keyboard navigation, focus restoration, reorder behavior and phone safe-area padding. Collapse and drawer motion are unchanged; no automatic scroll-follow is added. The prototype demonstrates this with its existing history and footer content.

#### Library rail

A second section above the history section. Main, Archive, and Prompt Library all keep the same Library rail *chrome* (position, row geometry, section header, active-bar, keyboard model); full-screen managed views hide the feed list below the rail, but the rail itself remains present. Collapsing, restructuring, or jumping the rail chrome between modes is not an option in v1. The rail *content* adapts to context: in Archive, rows route to archive-scoped views and use archived counts, collection rows with no archived content are hidden (gated like Pinned), and New collection is omitted — Archive is a terminal 30-day deletion bin, not a place to organize live work.

**Library search** uses a 14×14 search icon with a 1.5px stroke on the right of the section header. On desktop it toggles the inline search input below the header. Mobile keeps the full-width search row open.

**Library row**: 36px tall, 44px on touch devices (HIG/MD touch target). 10px horizontal padding, `--radius-control`, 1px transparent border. Layout: leading 16×16 inbox, star or folder glyph in `var(--ink-3)`, name, trailing count as a sans tabular numeral (`--text-xs`, `var(--ink-3)`).
- **Hover**: a soft `--bg-sunk` wash, no accent.
- **Active**: one raised slip lies under the selected row and glides to the next one (CSS anchor positioning; without it the row carries the slip itself), and the words get heavier. Nothing moves in the row. `aria-current="page"` + `aria-pressed="true"`.

**Conditional rows** (driven by `LibrarySummary` returned by `GET /api/collections`):

| Row | Shown when |
|---|---|
| `Unsorted` | Always (main: the default scope; Archive: the archived-unsorted scope) |
| `Pinned` | Main: `summary.pinnedCount > 0`; Archive: `summary.archivedPinnedCount > 0` |
| `<name>` | Main: one per user collection, sorted by `sort_order, name`. Archive: only collections with `archivedCount > 0` |
| New collection (plus glyph) | Main only (a quiet row in `--ink-3`); omitted in Archive |

**Inline create + rename + delete** (no modal, no context menu):
- New collection row (plus glyph and label): click → swaps in place to `<input>` with visually-hidden `<label>Collection name</label>`. Enter or blur commits; Esc cancels.
- Double-click on a collection row name → swaps to inline rename input (same pattern). Enter/blur commits; Esc cancels.
- Hover on a collection row reveals a right-side `╳` (lucide `x`). Click → `ConfirmDialog` with title **Delete “{name}”?** (fallback "Delete collection?" only when the name is unavailable), body "Batches will return to Unsorted.", and unchanged Cancel / Delete collection actions, without a count. Names render as text and wrap anywhere, including unbroken names, without truncation. Confirmation → idempotent DELETE; batches' `collection_id` is set NULL by FK cascade.

**Per-scope history label** (the history section title changes per active scope): it is the scope title, `scopeTitle(view, collections)` in `web/src/lib/viewChrome.ts`, the same words as the active rail row and the Canvas title.

Labels use sentence case.

| view | Section label | Empty-state copy |
|---|---|---|
| `unsorted` | `Unsorted` | "Nothing here yet." with no batches at all, otherwise "No unsorted batches." |
| `pinned` | `Pinned` | "No pinned batches yet. Click the star on any generation to pin it." |
| `collection: <name>` | `<Name>` | "No generations in `<Name>` yet. Move batches here from the Move menu." |
| any + `q !== ''` and no matches | (unchanged) | `"No prompts match \"<q>\"."` |

When `useCollections()` returns `items: []`, the rail renders only `Unsorted` + New collection.

**Pin star on history items**: A 14×14 lucide `star` button in the top-right of each history item card. Hover-revealed when unpinned (opacity 0 default; 1 on item-card hover or star focus); always visible when pinned (filled via `data-pinned="true"` → CSS `fill: currentColor`). Click stops propagation and toggles `pinned` server-side.

**Keyboard**: roving tabindex within the rail. Tab enters at the active row; ↑/↓ navigates within the rail (wraps); Home/End jumps to first/last; Enter activates. Inline-input states (rename, create, search) pause the model and restore focus to the triggering row on commit/cancel.

**Live region**: a single rail-level `aria-live="polite"` region announces count changes (e.g. "Logo concepts, 13 batches"), debounced 300ms so rapid changes don't spam screen readers.

**Mobile (≤767px)**: search is always-expanded as a full-width row with 16px font (avoids iOS auto-zoom). The drawer header gains a `Cancel` text button in non-idle inline-input states (creating / renaming / searching) — clears the active state and returns to idle. While searching, the matches take the drawer: the collection rows and the foot bar step aside, because under them the list was behind the keyboard. Views without a history list (Archive, Prompt Library, Settings) show no field.

### Template Editor

At widths of 768px and above, the Template Editor panel scrolls vertically only when its content exhausts the available height, with overscroll contained in the panel. The body, field and textarea grow without shrinking; the textarea keeps at least six lines plus its existing padding and border (`--template-body-min-h: calc(6lh + 22px)`) and cannot be manually resized. Labels, help text, the Referenced lists disclosure and actions remain in normal flow without overlap. In ordinary tall layouts the body fills the available space and the header and footer retain their usual positions. When exhausted, the complete panel scrolls, so the header and Save can scroll away and the footer remains reachable. Phone scrolling, touch and keyboard behavior, disclosure motion and reduced motion remain unchanged. Opening the disclosure grows downward; closing may naturally clamp the scroll position. The prototype has no Template Editor; its CSS records this scoped size and behavior without adding a new surface.

### Variable List and Dimension editors

At widths of 768px and above, only these two editor panels gain an overflow-only fallback with contained overscroll. The header, Save and toolbar stay in normal flow and scroll with the panel when fixed chrome plus the usable body minimum cannot fit. Their existing list body remains the ordinary scroller and keeps flex shrinking, so long content does not force the entire panel to scroll in normal-height layouts. The body minimum (`--list-dimension-body-min-h: 72px`) reserves one complete 44px control row plus its existing 14px top and bottom padding and mask clearance. Matching 14px body scroll padding keeps native scrolling and focus reveals clear of the retained fade. Header and toolbar positions in normal-height layouts, phone geometry and scrolling, touch targets, keyboard and reorder behavior, local drafts and motion remain unchanged. The prototype has neither editor; its CSS records this scoped fallback without adding surfaces.

### Canvas

**Container (`.canvas`)**: the table (`var(--bg)`), vertical scroll with a 14px fade at both edges; where scroll-driven animations exist the top fade opens at scroll 0 and returns over the first 28px of scroll, padding `28px 36px 180px` (the bottom 180 reserves space under the floating composer).

**Empty state**: `StateView` (`web/src/components/StateView`), a flex column with gap 18px. Passive Canvas states centre above a stable bottom reserve: 241px on desktop and 77px plus the safe-area inset on phone. Composer resizing and view remounts leave the artwork in place. Populated feeds and actionable history errors retain the live Composer reserve so their controls remain reachable by scrolling. When the Canvas is at least 560px wide but shorter than 440px above that reserve, an actionable illustrated state becomes one centred row: the artwork at 64px, the heading over the body (4px apart, start-aligned, type unchanged), then the action, with 18px between columns, starting at the top of the content box. Passive states, narrower Canvases and taller ones keep the stacked state. Without body text, the heading centres beside the artwork. Long error text can grow the row and remains scrollable. The state fades in as one over `--dur-overlay`; the navigation stage owns spatial motion.
- **Artwork** (`components/GrainArt`): the state's creature stands on the ground itself, with no frame. Its box is held before the dot file arrives, its grain gathers in about a second, and it parts around the pointer.
- **Heading** "What would you like to make?": the wide cut at `--text-display`, weight 620, line-height 1.12, `text-wrap: balance`, color `var(--ink)`, max-width 560px.
- **No body** on the first run: the Composer below shows the rest. Other states have one (sans `--text-md`, line-height 1.55, max-width 420px, `var(--ink-3)`) only when it says how to fill the place or what follows.
- **Scope-aware empty states** (same artwork, heading and body styles): an empty Pinned view reads "Nothing pinned yet" with "Pin a batch from its menu to keep it here."; an empty collection reads "This collection is empty" with "Move batches here from Unsorted." Neither shows the generate hint; only the empty Unsorted feed keeps the invitation above.
- A search with no matches shows `empty-search` art, "No results found"; a history error shows `state-error` art with a Retry secondary button; loading shows grain gathering (`gathering`: the mark's leg, lit from its smallest grain up).

### Batch

**Container (`.batch`)**: no card. The header and the pictures sit on the ground; a 44px margin above (32px on phones, none on the first batch) is the break between batches. Entrance once per batch id (`seenBatches`), never replayed.

**Header**: flex row, baseline-aligned, 14px gap, 12px bottom margin; no rule under it. Below 768px the prompt takes the first row alone and the meta line and actions share the second, centred on each other.
- **Prompt**: the batch heading uses sans `--text-base`, weight 550, line-height 1.45, color `var(--ink)`, flex 1, single-line ellipsis. While the prompt is truncated, the batch More menu offers Show full prompt (first in its Prompt group), which opens the `BatchPrompt` prose card under the prompt (`--bg-elev`, `--radius-panel`, `--shadow-3`); hovering, focusing or tapping the prompt opens nothing.
- **Meta cluster**: a `Meta` list with `lead` (the narrow cut at `--text-xs`, `var(--ink-3)`, tabular figures, 10px gaps, no separators): model name (first field in `--ink`, weight 600), ratio, an optional sequence or story chip (`Part 2 of 3, 0:10`, `Part 2 of 3, stitching…`, `Story failed`; a `--bg-sunk` fill, `var(--ink-2)`), the queue state while queued (`Queued, 3 ahead`, `Queued, next`), relative time ("just now", "5m ago", "2h ago", or locale date), then, when `batch.collectionId` is set, a borderless folder-glyph + collection-name button that opens the Move popover, and the template provenance (gathering-grain icon + template name, seed in its tooltip). The relative-time field is hidden below 768px to prevent meta wrap on phones.
- **Actions**: 28×28 `buttons.iconAction` buttons (44×44 under the touch gate; transparent at rest in `var(--ink-3)`; hover a soft ink fill and `var(--ink)`), 2px apart, in order: a filled pin star only while pinned (`aria-pressed`, "Unpin batch"), Play master on a sequence tail with a ready master, Copy prompt (below 768px it moves into More), Re-roll, Move to collection (folder-plus, filled while the batch is in a collection; opens the Move popover anchored to itself), Archive batch, and More (⋯) with the remaining actions, omitted when empty. None uses `--accent`. At viewport widths at least 768px, the one-line prompt reserves `max(240px, 50% of the header)` before meta and actions wrap below, with actions end-aligned. The intrinsic flex layout keeps one row when the cluster fits; below 768px the meta list keeps 96px before the actions wrap. Re-roll and Move honor read-only actions; Copy stays enabled. More retains Reopen in picker, sequence/story actions, Save to templates and Pin with their existing availability. The archive button uses the archive (box-with-slot) icon; main-feed removals are soft deletes that move tiles to the Archive view for 30 days before permanent deletion.

**Grid (`.grid`)**: At a feed width of 920px or more, pairs and triples fill their own row with a 12px gap and a height cap of `max(200px, 50dvh)`. Larger batches use four columns. On tablets, pairs drop unused tracks. Keep [the height estimate](../../web/src/lib/feedEstimate.ts) in sync with [the grid](../../web/src/components/Batch/index.module.css).

### Move popover

Anchored to the batch-header Move icon. Opens on Move-icon click or collection-meta-token click; each anchors to the trigger that opened it.

**Desktop (≥768px)** — popover layer:
- The shared menu panel (`styles/menuShell.module.css`): 220px wide, `--radius-panel`, `var(--bg-elev)` background, no border (`--shadow-2` draws its edge), 6px padding; rows `--radius-control`, 36px, `var(--accent-soft)` on hover and focus. Destructive actions use `--danger` on `--danger-soft` in those states.
- Placed by native anchor positioning (`hooks/useNativeAnchor.ts`, `styles/anchors.module.css`; see [Native anchors](../native-anchors.md)): below the trigger by default, flipping above when there isn't enough room.
- Enter: opacity and `translateY(var(--m-shift))` → 0 over `--dur-overlay` `--ease-out`; leave: fades and settles 2px over `--dur-overlay` `--ease-exit`.
- `--z-popover: 50` (between canvas content and the lightbox layer at 100).

**Mobile (≤767px)** — bottom sheet:
- The shared sheet (`styles/sheet.module.css`): full-width, `--radius-sheet` top corners, max-height 60dvh, slides up over `--dur-sheet` `--ease-out` and back down over `--dur-overlay` `--ease-exit`; rows grow to 44px.
- Backdrop: `var(--scrim)` + `backdrop-filter: blur(8px)`; tap dismisses. Esc also dismisses.
- A grabber (36×4px, `--line-2`) and swipe-down dismiss (`hooks/useDragDismiss`): the sheet follows the finger and leaves past 35% of its height (160px at most) or on a flick of 0.5px/ms. A drag starts only where nothing under the finger can still scroll up, and never on a focused text field. The Composer sheet and the phone dialogs do the same; the drawer leaves to the left.

**Every bottom sheet obeys three rules** (they read as details and behave as bugs when missed — the Move popover, the Prompt Picker and its axis sheet, the batch overflow menu, the Prompt Library help panel, the chip menus and the shared dialog sheet all follow them):

- **The backdrop dismisses on a completed tap, never on `pointerdown`.** A tap fires `pointerdown` first; dismissing there unmounts the backdrop mid-tap and the click lands on whatever is underneath — WebKit dispatches it on the element now under the finger, so the tap bleeds into the layer below (closing a parent sheet, collapsing the composer, opening a tile). Wherever a sheet renders a backdrop, `useOutsidePointer` is disabled and the backdrop's own click is the dismissal path.
- **The sheet's bottom padding carries `env(safe-area-inset-bottom)`.** `viewport-fit=cover` lets a flush-bottom sheet run under the home indicator, putting its last action row in the OS gesture strip.
- **The box stands on the bottom of the screen and its content on the keyboard.** The sheet's bottom padding is the larger of the safe area and `--keyboard-inset` (`hooks/useKeyboardInsets`), never a raised `bottom`: iOS floats its field bar above the keys, and a raised sheet showed the page through that gap.

**Markup**:
- `role="dialog"`, `aria-label="Move to collection"`.
- Header label "Move to collection" in the sentence-case label (the menu group label).
- `<ul role="list">` of rows. **`(Unsorted)` is ALWAYS the first list item.** Each row is a `<button>` with the same geometry as Library rail rows. ✓ (lucide `check`) marks the row matching `batch.collectionId` — including the `null` / Unsorted case.
- Divider, then a New collection row (plus glyph and label).

**Behaviour**:
- Click a collection row → `useMoveBatch` with that id → popover closes; the optimistic cache update flips ✓ to the new row before the server response.
- Click `(Unsorted)` row → `useMoveBatch` with `collectionId: null` → popover closes.
- Double-click on a collection row name → swap to inline rename input within the popover (sr-only `<label>`, Enter commits, Esc cancels). The focus trap continues to apply; focus returns to the row button on commit/cancel.
- New collection: click → inline input below with a visible **Move** button beside it in a flex row, gap 6px, aligned center. Input flexes with `min-width: 0`; Move composes ink-primary, height 36px, padding 0 12px, `--text-xs`; input and button have 44px minimum height under the touch gate. Move and Enter share `useInlineEdit.commit` → `useCreateCollection` → `useMoveBatch({ batchId, collectionId: newId })`; success closes the popover. Empty trimmed names disable Move; empty Enter retains cancellation. A synchronous local guard spans both mutations, disabling Move (`aria-busy`) and draft editing while displaying the entered name. Failure shows the actual error toast and permits deliberate retry. Tab or pointer focus within the create row retains the draft; leaving it cancels without stealing focus. Esc cancels to the remounted New collection button, then closes on the next Escape; IME, rename, dismissal and late mutation semantics remain unchanged. The prototype Move mock has no create input and records this production-only exception in its CSS comments.

**Focus + dismiss**:
- Focus trap reuses the Lightbox recipe (no library). Tab cycles within the popover; Shift+Tab cycles backward.
- Esc closes; click-outside closes; focus returns to the trigger captured at open time. If the collection token disappears after a move to Unsorted, focus falls back to the persistent Move icon.
- Reduced motion: the shared rule set (see Motion) turns enter and leave into an 80ms opacity change; the sheet swaps its slide for the same fade.

### Tile (Image)

**Container**: the shared tile shell (`web/src/components/tile/shell.module.css`, also composed by loading, failed and Archive tiles): `--radius-tile`, overflow hidden, no border, `cursor: zoom-in`. Its shadow is `--picture-light`, the picture's own colour (`lib/pictureLight`), neutral until it is known. A failed tile casts none. In the Archive the media box carries the shadow and the words sit on the ground below it.
- **Entrance**: `atelier-tile-in` over `--dur-entrance` `--ease-out` — opacity 0→1, `translateY(var(--m-shift))` → 0. Once per batch (`data-seen`).
- **Hover** (and keyboard focus on the frame): `transform: translateY(-2px)`, a deeper shadow in the same colour, and the picture leans in by `--m-zoom` inside its frame; focus adds the 2px `--focus-ring` outline.

**Frame**: aspect-ratio set to `{w} / {h}` from the ratio definition (e.g. `1024/1024` for 1:1). Background `var(--bg-sunk)`.

**Image**: object-fit cover. Pixels stay transparent until native load/decode readiness. History, cached and remounted pictures fade over `--dur-hover` (a cache hit appears at once).

**Mat**: every still-image tile keeps a sibling layer until its pixels are ready. History gets a plain `--bg-sunk` mat that fades. A picture that was being made on this very tile (`entered`, decided once at mount) keeps its loading tile's silk, in the same pose. When the picture has decoded it stands at full strength under the silk at once and sharpens from `blur(var(--m-blur))`, while the silk is drawn off over `--dur-unveil`; the canvas then leaves. A tile that streamed a partial preview cross-fades that preview, and only the sheen of the silk is drawn off it. Nothing is decided by timestamps, so navigation never replays an arrival.

**Hover overlay**: absolute fill, gradient `linear-gradient(180deg, transparent 60%, var(--scrim-tile) 100%)`, opacity 0 → 1 on hover and focus-within over `--dur-overlay`.
- **Bottom row**: on the left a `Meta` list of the tile number and ratio (`1`, `1:1`; sans `--text-2xs` 500 in `--glass-on-dark-85`, text shadow), with a film glyph on video; on the right the `buttons.tileAction` buttons in one glass tray (`--scrim-control`, blur 16px) that rises 4px with the overlay; under the touch gate they are separate 44px buttons. Icons: download, archive, expand, plus the optional edit, animate and extend actions. (The archive icon — box-with-slot — replaces the conventional trash because main-feed removals soft-delete to the Archive view; reserve the trash icon for the Archive view's "Delete permanently" action.) Below 768px the gradient, the number and ratio and the Expand button are left out (a tap on the picture expands it) and the 44px actions share the tray.

### Tile (Loading)

Replaces the image while `status === 'loading'`. Aspect ratio matches the requested ratio.

**The silk** inside the frame (`web/src/components/Silk`, placed by `tile/LoadingTile/media.tsx`):
1. **Cloth**: broad folds that drift slowly. The batch id seeds the sheet and each tile shows its own part of it.
2. **Light**: a lamp behind the cloth, rose at its edge, amber, then pale gold; folds that lie double stay dark.
3. **Progress**: the sampler's real progress widens and brightens the lamp. Under reduced motion the cloth hangs still and only the light changes.
4. **Status line** (`.text`): bottom-left on a `--scrim-panel` glass pill, sans `--text-2xs` 500 in white: a 56×3px marigold progress bar, then a `Meta` list `{modelName}`, `{elapsed}s`. Elapsed updates once a second (sub-second updates churn React state with no UX gain).

**Queued tile**: the same silk hanging still, without the light, with the queue state bottom-left (`Queued, 3 ahead` or `Queued, next`) on the same pill.

**Veiled mode (preview present)** — When the upstream emits partial previews mid-generation (e.g. cliproxy `image_generation.partial_image` SSE frames), the developing image is rendered **behind** the placeholder, not in place of it:

1. **Preview** (`.preview`): absolute fill, `object-fit: cover`, `transform: scale(1.06)` (overscan to hide blur halo), `z-index: 0`. Heavy initial blur sharpens with each new partial — a CSS variable `--pass-blur` keyed off `data-pass="1..5"` maps the upstream `partial_image_index` to `12 → 8 → 4 → 2 px`; index `0` (or absent) uses the default `16px`. Filter transitions over `600ms cubic-bezier(.2,.8,.2,1)` so each new pass reads as "sharpening into focus" rather than a hard repaint. Entrance `preview-in` 320ms ease-out (opacity 0→1).
2. **Silk**: turns sheer, so only its sheen passes over the picture.
3. **Status line** stays at full opacity on its own pill, so the model and elapsed fields remain legible over bright partials.

At the handoff the last partial holds until the final image has decoded, then cross-fades into it.

### Tile (Failed)

**Frame**: the tile ratio is the preferred size and the content the floor (the automatic minimum of an aspect-ratio box that is not a scroll container), so a shallow tile (16:9 in a narrow column) grows to its message and actions instead of clipping them.
**Body**: in flow, filling the frame, 18px padding, on a flat fill tinted towards `--danger-soft`; no artwork. A failure that replaces its loading tile in place fades its body in over `--dur-overlay` `--ease-out` without a second shell entrance.
- **Icon**: alert-triangle, color `var(--danger)`.
- **Title** "Generation failed": the sentence-case label in `var(--danger)`.
- **Message**: sans `--text-xs`, `var(--ink-2)`, line-height 1.5. Categorized copy chosen from the failure category (content safety, rejected, connection, server, unavailable), never the raw provider or backend text.
- **Actions**: two compact buttons (Retry, Dismiss) — sans `--text-xs` 500 with an icon, raised (`--bg-elev`, `--lift`), `--radius-control`, 5px 9px padding (44px tall on touch devices). Hover: invert to `var(--ink)` bg, `var(--bg)` text.
- **Phone** (`width < 768px`): no image footprint; the tile is as tall as its content: icon and title on one line, the message, then the actions in one row.

**Behavior**: Retry calls generate again with a new random seed (preserves prompt/model/ratio); Dismiss removes that single tile. If all tiles in a batch are dismissed, the batch is removed.

### Video (I2V) — project-side extension

Image-to-video (animate a still into a clip of user-chosen length — 5 / 10 / 15 s) is a post-handoff feature, gated behind `VIDEO_MODELS_ENABLED`. It reuses the existing tile/composer vocabulary rather than introducing new chrome.

**Animate action.** A first-class tile-overlay action (film glyph, alongside Download/Archive/Expand) and a Lightbox bottom-bar action, shown only on image tiles when an I2V model is available. Clicking it shows an on-glass pending spinner while the still is fetched + uploaded as the source, then opens the Composer in video mode (shared `useAnimateFromTile` hook). Reachable on touch (always-visible overlay), not hover-only.

**Composer (video mode).** When the selected model does I2V: the generic prompt textarea and the Templates/Enhance controls are hidden, and a `.videoPanel` animates in (opacity + 6px rise, `--dur-sheet`). It holds (1) the **source still as a 64px framed thumbnail** — click to replace, corner `×` to clear, an overlay spinner during a replace that keeps the prior frame until the new one resolves (never an id string), and (2) the **motion prompt** as the single hero textarea. The motion prompt is **required** (Generate stays disabled, statusline reads "Describe the motion to animate", until set). The count chip locks to ×1 and a **Duration** chip (`DurationChip`, 5 / 10 / 15 s off `VIDEO_DURATION_FRAMES`) picks the clip length; Generate is labelled **"Animate"** and the statusline shows the `~12 min` render estimate (a flat display hint, `web/src/lib/i2v.ts`, not scaled by duration). A quiet **"‹ Images"** exit chip (the composer `.chip` vocabulary, `chevronLeft` glyph, `aria-label`/tooltip "Back to image generation") sits in the panel's top-right corner — clicking it restores the last image model the user was on (falling back to the first image model) which is what leaves video mode, so the exit is discoverable without adding new chrome. The bottom-row Model chip remains an equivalent exit.

**Tile (Video).** A done clip renders via `ClipFrame`: `<video muted playsInline loop preload="none">` + a centred glass play badge. On pointer devices it **autoplays muted on hover** (paused + rewound to the poster on leave); on touch it plays while in view (IntersectionObserver, paused off-screen) — the energy-correct pattern, never audio, never off-screen. The badge fades out while playing; a clip-duration chip (`0:05`, top-left on `--scrim-control` glass, sans tabular numerals, `--radius-control`) appears once metadata loads; the overlay index token carries a film glyph so video reads as video at a glance in a mixed grid. `prefers-reduced-motion` keeps a static poster + badge. Entrance: `clip-in` (fade + blur + scale, `--dur-reveal`).

**Loading (Video).** A render runs ~11–13 min, so the loading tile is video-aware: the `{model}`, `{elapsed}s` fields become `{model}`, `m:ss / ~12:00` with tabular figures (a 13-min render must never read "740s"), the determinate progress bar is given more presence (88×2px), and the **uploaded source still is veiled behind the loading layer** (the `.preview` veil vocabulary at a fixed gentle blur, `data-source`) so the user watches the frame being animated. 

### Video sequences (Extend) — project-side extension

Longer videos are built by extending: a done video tile grows a clip-chain, one segment at a time, and the server keeps a stitched master.

**Extend action.** Sibling of Animate on done video tiles (distinct extend glyph in `I.tsx`), in the tile overlay, the Lightbox bottom bar, and the sequence overflow menu — shown only when the tile is standalone or its sequence's tail and an I2V model exists. Click shows the on-glass pending state (duplicate clicks ignored, abort on unmount, failure → toast) while the server extracts the last frame, then opens the Composer in extend mode (`useExtendFromTile`).

**Composer (extend mode).** Video mode variant: the handoff frame is the source thumbnail, Generate is labelled **"Extend"**, the Ratio chip is locked to the sequence's ratio (disabled with tooltip, never hidden), Duration stays live. Leaving video mode or Clear wipes the extend draft fields (`extendsTileId`, `extendPrevPrompt`). Submit passes `extendContext` to motion enhancement so the rewrite continues the previous clip's motion, identity block, and soundscape.

**Sequence chrome.** Segment batch headers carry a chip — `Part k of n, M:SS` (24 fps total), `Part k of n, stitching…` while the master rebuilds, `Part k of n, master failed` on error. The overflow menu gains a grouped sequence section: Play master (Lightbox viewer plane, native video controls), Download master (both gated on `masterStatus === 'ready'`), Extend (tail only), Discard tail (danger confirm; 409 while a linked render runs → "wait for the render" toast). Master status converges by polling — any visible stitching sequence keeps the adaptive history cadence alive; there is no sequence SSE.

### Composer

**Wrapper (`.wrap`)**: position absolute, bottom 24px, centred with auto inline margins between zero left/right insets, `width: calc(100% - 72px)`, `max-width: 920px`, `z-index: var(--z-composer)`. The wrapper owns the surface, shadow and radius; its `::before` edge follows the live animated footprint through collapse and reversal.

**Card (`.composer`)**: padding `14px 14px 10px`, flex column gap 10, with a transparent border reserving the edge's space. The wrapper paints ground glass (`--glass-surface` + `--glass-blur`, opaque `var(--bg-elev)` fallback), a 1px `--line-2` edge, `--radius-sheet` and `--shadow-3`. Focus within the expanded form changes that edge to `--focus-ring`. On phone the wrapper is a fixed-bottom sheet with `--radius-sheet` top corners and `--shadow-2-up`; the form retains safe-area bottom padding.

**Textarea**: borderless, transparent bg, no resize handle, sans `--text-base`, line-height 1.5, min-height 48, max-height 180. Grows with its content (`field-sizing: content` where supported). Placeholder "Describe an image…" in `var(--ink-3)`.

**Limited-height image Composer**: only `@media (width >= 768px) and (height <= 620px)` compacts the image-mode body, excluding inventory/error-only cards and video mode. Top padding becomes 10px; horizontal padding, the 10px row gap, 10px bottom padding, 10px footer-to-status gap and 22px status rail stay unchanged, keeping Generate anchored. A grid uses `auto minmax(0, 1fr)` columns with all flow children spanning both. Without reference chips, Attach and the image prompt share the first row; the textarea's actual width reserves the existing absolute Minimize hit region by subtracting its canonical 28px width plus 16px from the grid cell's end, using 44px plus 16px under the touch gate. With references, when the Composer content box is at least 640px, the reference row (Attach and chips) takes the first column, top-aligned, capped at 40cqi and wrapping inside it, with 4px end padding so 44px coarse-pointer remove targets keep clear of the prompt. The prompt takes the second column with the same Minimize reservation. Narrower Composers keep separate rows. Chip part motion and footprint animation are unchanged. The prompt has a 32px minimum, raised to 44px under `@media (hover: none), (any-pointer: coarse)`, and `max-height: calc(3lh + 10px)` with natural vertical scrolling beyond three lines. Minimize position, handlers, focus and the existing mode ViewTransition remain. Phone widths below 768px retain their layout. The prototype has only the image textarea and footer, so it mirrors the matching padding and textarea rules without adding Attach, reference, Minimize, video or dock surfaces; the target reservation applies only to production's compact shared row. The approved reference, Move and copy exceptions are recorded in matching root comments across all three CSS owners; existing token values are unchanged. These scoped extensions reuse existing sizes and introduce no tokens; the root comment is synchronized across all root owners.

**Chip row (`.composer-row`)**: flex row, 8px gap, wraps.

**Chip (`.chip`)**: no visible edge, `--radius-control`, a 7% ink fill, padding 6px 9px, sans `--text-sm` 500 in sentence case with tabular lining figures, `var(--ink-2)`; the value span in `var(--ink)`. Press scales; hover and selection change colour over `--dur-hover`. The chip wraps a hidden absolute-positioned `<select>` (opacity 0, fills the chip) so the native dropdown appears on click. Hover: a 12% ink fill, `var(--ink)` text. While its menu is open the chip is filled with `--ink`.

Three chips: Model (grouped by `<optgroup>` for Local/Cloud), Ratio (1:1, 4:5, 3:4, 16:9, 9:16), Count (1–4).

**In-flight indicator (`.inFlight`)**: a small neutral badge at the right of the status rail while tiles are in flight: sans `--text-2xs` 500 tabular numerals, `var(--ink-2)` on `var(--bg-sunk)` with a 1px `var(--line-2)` edge, `--radius-control`, 3px 6px padding, format `N/cap` plus `M queued` when batches wait (an AI fill or burst preparation shows the text model's name instead). Hidden when nothing runs. At capacity it fills `var(--danger)` with `var(--bg)` text. The per-click rejection (toast) carries the exact failure reason, so the indicator stays a simple capacity gauge instead of trying to predict which click will fail (re-roll and retry use derived counts, not the Composer's count chip). Colour changes over `--dur-transform` `--ease-out`; a polite live region carries the full sentence ("3 of 4 tile slots in use, 1 queued").

**Help line**: under the footer, a `Meta` list (`--text-xs`, `var(--ink-3)`): "⌘ ↵ to generate" with the keys as `.kbd` caps (mono `--text-2xs` 500 on `var(--bg)`, 1px `--line-2`, `calc(var(--radius-control) / 2)`), then the polite status message. The shortcut field is hidden on touch-only devices (`hover: none` and `pointer: coarse`).

**Generate button (`.go`)**: `var(--glow)` bg, `var(--on-glow)` text, 12px corners, 9px 14px padding, the grain glyph (`GenerateGlyph`) before the label, fixed 11.75em width (sized to its label when the desktop composer is narrower than 560px, so the toolbar beside the open rail at 820px keeps two rows), sans `--text-sm`; the label is the plain verb "Generate" ("Animate", "Extend" in video modes), never an arrow. Hover uses `--glow-hover`; letting go of a press releases a ring of `--glow` that spreads over the pane and fades in `--dur-reveal`. With no prompt or model inventory, the disabled button uses `--ink-3` on a 7% ink fill. A failed background inventory refresh retains cached models. On phone it fills the dock in `--text-md`; on touch devices it is 44px tall. Stays *enabled* while generations are in flight: multi-flight is the rule, and a batch submitted at capacity queues (see § Concurrency cap).

**Composer command dock (project-side extension)**

Enhance is a post-launch addition never present in the prototype. The shipped footer is a two-zone command bar, not the prototype's single chip row: a `.controls` zone (Templates, Model, Ratio, Count) that may wrap internally, and a fixed-width `.dock` sibling (Clear, Stop while draining, Enhance, Generate) separated by a hairline `var(--line)` divider. Generate is bottom-anchored inside the dock and is spatially invariant across every state — if the controls wrap, the card grows upward, away from it. Enhance is one flat button tinted with `--glow-soft` (gathering-grain icon + `Enhance`, named "Enhance and generate") immediately left of Generate, so a button meant for repeated presses never moves; by default each press generates from a rewrite and the prompt is never changed. With Enhance without generating (Settings → Text models) it is named "Enhance prompt", the rewrite replaces the prompt, and the button gains a second half with an undo arrow ("Undo Enhance"): the same fill, a 2px seam instead of a line, the arrow at 0.4 opacity until there is something to undo. It is never natively disabled and stays pressable while working (a spinner in the icon's footprint, `aria-busy`), and the collapsed bar carries it too (icon only on phones). The prompt-library chip shows icon + `Templates`; the Model chip shows a short family token (`GPT` / `Banana` / `Local`) with the full name in the dropdown, batch header, and hover title. Ref/local hints render on one reserved-height `.statusline` in the help line below the footer, with the in-flight pill at its right. All other Composer tokens are unchanged from the spec above.

**Submit shortcut**: ⌘+Enter / Ctrl+Enter from anywhere in the textarea.

### Lightbox

**Backdrop**: position fixed, fill viewport, `var(--scrim-strong)` + `backdrop-filter: blur(12px)`, `--z-lightbox`, `cursor: zoom-out`. Entrance: opacity fade over `--dur-sheet`. It lays out one flex column (project-side change from the prototype's centred frame over a fixed bar): a top inset that clears the close button (`--viewer-top`: 68px, 72px under the touch gate, 60px below 768px), the **stage** (`flex: 1`, a size query container, `90vw` wide and the full width below 768px), then the bottom dock in flow. The media is fitted to the stage, so the toolbar and the reference strip never cover it, whatever their height (a phone's toolbar wraps to two rows). The insets add `env(safe-area-inset-*)`. Until the lazy viewer body mounts the dock, a pseudo-element holds one toolbar's footprint (`--viewer-bar`), so the frame keeps its size when the toolbar lands. The stage ignores pointer events: a press on its empty margins reaches the backdrop and dismisses.

**Frame**: relative, fitted to the batch ratio within the stage (`min(100cqw, 100cqh × ratio)`) before image readiness, `var(--bg-sunk)` behind the image, `--radius-tile`. Entry transitions from `scale(var(--m-scale))` and opacity 0 over `--dur-entrance` `--ease-out`; exit fades and scales back over `--dur-overlay`. Differing image ratios fit inside the reserved frame. Video retains its native intrinsic fit.

**Image**: same max constraints, `--radius-tile`, `--shadow-photo`. Full images remain transparent until load readiness, then fade in over `--dur-sheet`, including when no thumbnail is available.

**Close button**: top-right 24,24, 40×40 circle, white-on-dark glass (`--glass-on-dark-8` + blur 12, 1px `--glass-on-dark-10`). Hover rotates 90°.

**Nav buttons (`.lb-nav`)**: vertically centered, 24px from each edge, 44×44 circles, similar glass treatment. Disabled at array bounds, and not shown there on a phone. A sideways swipe pages (80px or a flick of 0.4px/ms): the picture leaves the way it was pushed and its neighbour follows from the other side; at either end it gives a quarter of the way and returns.

**A phone on its side** (`width >= 768px`, `height < 480px` and `hover: none`; a low desktop window keeps the toolbar and caption): the toolbar stands beside the picture as a column of icons and the caption is left out, so the picture takes the height.

**Bottom bar**: the last item of the backdrop column, 28px above the bottom edge (12px plus the bottom safe area below 768px), centered. `var(--scrim-strong)` + `backdrop-filter: blur(20px)` + `1px solid var(--glass-on-dark-15)`, `--radius-panel`, 6px padding.
- **Info segment**: 12px horizontal padding, right-bordered with `--glass-on-dark-10`, 28px tall. A `Meta` list with `lead` on dark: sans `--text-xs`, fields in `--glass-on-dark-75` (`--meta-ink`), the model name first in white weight 500 (`--meta-ink-strong`), one line, each field ellipsizing. Fields: model name, ratio, natural `{w}×{h}`, `{n} of {count}`. On phone the segment takes its own row above the buttons, which stay on one row down to 320px: below 400px only Download keeps its word.
- **Buttons**: sans `--text-xs` 600 in `--glass-on-dark-100`, `--radius-control`, hover `--glass-on-dark-10`. Download, then a context-sensitive remove button using the `.danger` modifier. In the **history** lightbox it renders as **Archive** with the archive icon (soft delete → Archive view); in the **archive** lightbox it renders as **Delete** with the trash icon (permanent removal of an already-archived tile).

**Keyboard**: Esc closes, ←/→ navigates between done tiles only (skips loading and failed).

### Lightbox zoom — project-side extension

The prototype only ever showed the image fitted to the viewport, which downsamples most renders. The shipped viewer adds a second step at **1:1** (one image pixel per CSS pixel), offered only when the natural size beats the fitted size by ≥1.05× — below that there is no button, no cursor change, and no gesture. The image is transformed with `translate3d(x, y, 0) scale(s)` about its own centre, so its layout box never moves and the frame chrome stays put.

- **Enter / exit**: click the image (mouse/pen), double-tap it (touch), or press the bottom-bar toggle. Clicking zooms **around the pointer** — the point under the cursor stays under it; the toggle zooms about the centre. Touch keeps its single tap free for swipe-to-dismiss, which is why it needs a double-tap.
- **Pan**: mouse drag, touch drag, two-finger trackpad scroll, or `←`/`→`/`↑`/`↓` (96px a press). Translation is clamped so the scaled image always covers the viewport; dragging past that gives with iOS-style resistance and snaps back to the bound on release.
- **Continuous zoom**: trackpad pinch / ⌘-scroll (a `ctrlKey` wheel event) between fit and 1:1, anchored on the pointer. Touch pinch zooms and pans at once, overshoots to 0.8×/1.3×, and settles back into range on release. The wheel listener is bound natively, not through React, because React marks its delegated `wheel` handler passive and the browser's own page zoom has to be `preventDefault`ed.
- **Motion**: reuses the swipe snap-back transition (`--dur-transform` / `--ease-out`), suppressed while a pointer is driving the transform. At 1:1 the image drops its `--radius-tile` corners and photo shadow — both read as mistakes once scaled 3×.
- **Cursors**: `zoom-in` when zoomable, `grab` / `grabbing` while zoomed.
- **Info segment** appends a `{pct}%` field while zoomed, after the model, ratio, size and index fields.
- **Escape unwinds one level**: out of zoom first, then out of the viewer. Backdrop clicks behave the same way; the close button always dismisses outright. While zoomed, `←`/`→` pan instead of stepping between tiles — the on-screen prev/next buttons still navigate.
- Zoom resets on tile navigation, on switching to a reference image, and when a resize makes the fitted view large enough that 1:1 no longer applies. Video tiles keep their native controls and are never zoomable.

Geometry and clamping live in `web/src/lib/imageZoom.ts` (pure, unit-tested); gesture handling in `web/src/hooks/useImageZoom.ts`.

### Toast

**Stack**: toasts stack in a grid (8px gap) that hangs 16px above the Composer card, centred on it, through native anchor positioning on `--atelier-composer`; without anchor support or a mounted Composer it rests top-centre of the content column. Confirmations land next to the surface the user just acted on. The stack never takes the pointer; a toast with an action does.

**Toast (`web/src/components/Toast`)**: an ink sheet: `var(--ink)` bg, `var(--bg)` text, `--radius-tile`, padding 9px 16px, sans `--text-sm` 500 in sentence case, line-height 1.3, with a 14×14 check glyph in `--good-on-ink`. Error toasts fill `var(--danger)`; soft toasts are a `var(--bg-elev)` sheet with a 1px `--line` edge. It rises `var(--m-shift)` with `--ease-tactile` over `--dur-settle` and leaves fading 2px down over `--dur-overlay` `--ease-exit`. Auto-dismiss: 2000ms (soft 3500ms, error 6000ms, actionable toasts set their own). An action (Undo) is an outlined button in the toast's own colour, `--radius-control`, at least 44×44 on touch devices. Identical (text, tone) toasts without an action dedupe. While the phone drawer is open the stack fades out over `--dur-overlay`, each visible toast goes inert and `aria-hidden` (the polite and assertive live regions stay exposed), and every toast holds its timer; closing the drawer brings them back with the time they had left. An actionable toast raised while the drawer covers the stack is announced through the polite live region and stays there (its visible copy drops its own status role), so it is announced once.

Trigger toasts on: download success ("Downloaded"), main-feed soft-delete ("Archived" — single tile, batch, or full clear-all), prompt copy ("Prompt copied"), archive restore ("Restored"), archive permanent delete ("Deleted").

**Informational glyph semantics**: a soft toast omits the glyph and its wrapper. Success, including an omitted tone's success fallback, retains the check; error retains the alert. Text, actions, portal host moves, live announcements, timers, deduplication, Undo, covered/inert behavior, focus and motion keep their existing owners. The prototype emits success strings only, so its check remains; soft/error variants are production extensions documented here and in its CSS literal. No new token is needed.

## Interactions & Behavior

**Touch**: every touch target is at least 44×44 on a touch device, decided by capability (`@media (hover: none), (any-pointer: coarse)`), never by viewport width, so iPad (with or without a keyboard) and touch laptops get the same floor as phones.

### Submit flow
1. User types prompt, optionally changes model/ratio/count.
2. ⌘+Enter or click Generate.
3. New batch is **prepended** to the batches list (top of canvas).
4. The first batch of a burst scrolls into view; the rest of the burst does NOT
   re-scroll. One follow per burst — every SSE `batch` event pulses a scroll
   request, so arming a spring per batch made the feed oscillate for the whole
   burst. Prepends after that are absorbed by the virtualizer's `anchorTo`
   anchoring (`web/src/lib/feedAnchor.ts`): pinned at the top new work flows in,
   scrolled into history nothing moves under the reader.
5. N tiles render in `loading` state immediately, each with their own `startedAt` timestamp.
6. Backend calls fire in parallel — each tile resolves to `done` (with image URL) or `failed` (with error message) independently.
7. Failed tiles can be retried (new seed, same prompt/model/ratio) or dismissed.

### Concurrency cap
Each pool runs a bounded number of tiles at once (per user, `MAX_CONCURRENT_TILES_PER_USER`). A batch that cannot start at once is not rejected: `POST /api/generate` persists it as `queued` and reports `queueLengthAhead`, and the batch starts by itself when earlier work frees slots. Queued tiles show the grain at rest with "Queued, N ahead" (or "Queued, next"); the Composer's in-flight badge counts running slots plus waiting batches. Roll-queue submissions that meet capacity raise a soft "queued, will generate automatically" toast. Server-side queue order, local-model affinity and recovery: [Architecture](../architecture.md).

### Re-roll
The re-roll button on a batch header repopulates the composer with that batch's prompt/model/ratio/count and immediately submits — useful for one-click variations. Subject to the concurrency cap above.

### Tooltips
All icon-only buttons carry both `aria-label` (screen-reader contract) and `data-tip="Label"` (visual tooltip).

- The `[data-tip]` primitive (`styles/global.css`): one shared label node, shown as a manual popover anchored to its host by `hooks/useTooltipDismiss.ts`; CSS owns every coordinate. Default position is **above** the host, with `data-tip-place` modifiers (locked in `lib/tooltip.ts`) such as `below` for top-of-viewport elements (lightbox close, sidebar clear).
- Label style: a sentence-case sans label: `--text-xs` 500, line-height 1.3, `var(--ink)` bg, `var(--bg)` text, 4px 7px padding, `--radius-control`; one line unless it would cross the window.
- Motion: 360ms hover/focus delay, then a `--dur-hover` `--ease-out` fade + 2px slide. Under reduced motion the shared rule set shortens it to an 80ms linear opacity fade.
- Coverage: tile actions (Download / Archive / Expand), batch action cluster (Copy prompt / Re-roll / **Move** / Archive batch), batch-header **pin star**, sidebar **pin star on history items**, sidebar Library rail **search toggle**, sidebar Library rail **collection delete** (`╳`), sidebar Archive all, Prompt Library icon-only delete controls, Prompt picker close controls, lightbox Close / Previous / Next. Buttons that already render a visible text label next to their icon (lightbox bottom-bar Download/Archive (or Delete, in archive view), failed-tile Retry/Dismiss, Composer Generate, Library rail row labels) intentionally skip `data-tip` to avoid redundancy.

### Copy prompt
Writes the prompt to clipboard via `navigator.clipboard.writeText`. Shows a toast.

### Download
Filename format: `atelier_{slug(prompt)}_{modelId}_{ratio.replace(':','x')}_{seed}.{ext}`. The prototype generates SVG so it downloads `.svg`; in production, use whatever the backend returns (PNG/WebP).

### Archive (soft delete from main feed)
All "remove" actions in the main feed UI are soft deletes — the affected tiles move to the **Archive view** and live there for **30 days** before they are permanently purged. Failed/loading tiles bypass the archive (they have no completed image worth retaining) and are hard-deleted on dismiss.
- **Single tile** (tile overlay): archives the tile. If it was the last live tile in the batch, the batch is archived as well. Toast: "Archived" with **Undo** for 5s.
- **Whole batch** (icon button on batch header): archives every live tile in the batch and the batch itself. Toast: "Archived" with **Undo** for 5s.
- **Undo** restores exactly the tile IDs that operation archived, through the same restore path as the Archive view's Restore, and fires once (`hooks/useArchiveUndoToast.ts`). Failed tiles are hard-deleted, so they never come back; an operation that archived nothing shows a plain "Archived".
- **Archive all** (sidebar history-section icon): native confirm "Archive all history?" then archives every live tile and batch for the user. Toast: "Archived" (no Undo).
- **Lightbox** in history view: shows an **Archive** button with the archive icon — same soft-delete semantics. In archive view the same slot shows **Delete** with the trash icon (see Archive view below).

### Archive view
A separate view (entered from the persistent sidebar Archive button) lists archived tiles. Each tile carries an identity block below the image — a truncated one-line prompt (full text via the shared `BatchPrompt` prose reveal, hover/focus/touch) plus a `Meta` list of the model label and "Archived {date}" — and the same prompt feeds the tile's `aria-label`/`alt` and the archive lightbox. Each tile has two actions: **Restore** (move back to history; uses the re-roll icon) and **Delete permanently** (hard delete from disk; uses the trash icon). A header **Empty archive** button (`.danger` vocabulary — it is an irreversible purge) clears everything via a `ConfirmDialog`; it stays rendered and disabled while the archive is empty. The view opens under `ManagedViewHeader` (secondary "Back to Unsorted" button, the arrow alone below 768px, wide `--text-xl` title standing alone, no count beside it); archive tiles compose the feed tile shell. The empty state is `StateView` with the `empty-archive` artwork.

### Keyboard
- `⌘/Ctrl + Enter` (anywhere in textarea): submit
- `Esc` (lightbox): close
- `←` / `→` (lightbox): navigate between completed images

### Persistence
Generation history (batches + tiles + their image URLs) is persisted to `localStorage` under key `atelier.history.v1`, capped at 200 entries. Production should swap this for a server-side history endpoint scoped to the user.

### History selection
Clicking a sidebar item highlights the batch as active and smooth-scrolls the canvas to it (`scrollTo({ top, behavior: 'smooth' })`).

## State Management

```ts
type Tile = {
  id: string;
  status: 'loading' | 'done' | 'failed';
  modelId: string;
  seed: number;
  startedAt: number;
  completedAt?: number;        // required on done/failed; drives the reveal-freshness gate
  url?: string;
  error?: string;
  // transient — only set while status === 'loading' and the upstream emits partials
  preview?: string;            // data:image/{png|jpeg|webp};base64,... from streaming partials
  previewIndex?: number;       // monotonic; drives the blur-sharpen curve via data-pass
};

type Batch = {
  id: string;
  prompt: string;
  ratio: '1:1' | '4:5' | '3:4' | '16:9' | '9:16';
  modelId: string;
  modelLabel: string;
  createdAt: number;
  tiles: Tile[];
};

type AppState = {
  // composer
  prompt: string;
  modelId: string;
  ratio: string;
  count: 1 | 2 | 3 | 4;

  // data
  batches: Batch[];               // newest first
  activeBatchId: string | null;

  // overlays
  lightbox: { batchId: string; index: number } | null;
  toast: string | null;
};
```

## Design Tokens

[The shared tokens](../../web/src/styles/tokens.css) define the palette, type scale, radii, shadows and motion. The prototype mirrors the main `:root` byte for byte. [The parity test](../../web/test/tokens.test.ts) checks this on every web test run.

Plum tints the ground and the ink; marigold (`--glow`) means that something is being made and nothing else. Use `--accent` for readable emphasis and keyboard focus. A selected row sits on a raised slip (`--lift`). Keep counts aligned as plain tabular figures.

**Focus.** Buttons, chips, links, menu rows, tiles and other non-text controls take the 2px `--focus-ring` outline at a 2px offset. Text-entry controls (text and number inputs, textareas, selects) never do: focus is one crisp edge that hugs the field, its 1px border turning `--focus-ring` with a flush 1px `--focus-ring` outline at offset 0, so the two read as a single 2px edge on the field's own radius. A wrapper that frames a borderless field (the dialog well) draws that edge itself and the field inside draws none; a borderless inline field with no frame (the editor's inline title, the rail search) shows a 2px `--focus-ring` underline instead. Invalid and tuned fields keep their edge colour at rest, and focus wins while typing. Under `prefers-contrast: more` the outline is 2px; under forced colours the edge is `Highlight`. The rules live once in `web/src/styles/field.module.css`, and every field composes them. The Composer prompt is the one exception: its card edge turns `--focus-ring` and the textarea draws no edge.

**Surfaces**

| Token | Used for |
|---|---|
| `--bg` | the ground: page, rail and feed are one surface |
| `--bg-elev` | what is lifted off it: composer, dialogs, menus, panels, the selected slip |
| `--bg-sunk` | wells, hover washes, empty thumbnails, a tile waiting for its pixels |
| `--ink`, `--ink-2`, `--ink-3` | text at three strengths; soft button and chip fills are a few percent of `--ink`; also the toast and tooltip surface |
| `--glow`, `--glow-hover`, `--glow-soft`, `--on-glow` | Generate, creation actions, progress, a switch that is on, the mark |
| `--picture-light` | a picture's own colour, thrown as its shadow |
| `--glass-surface`, `--glass-blur` | the floating composer plane only (see Frosted floating chrome) |

A lifted slip casts `--lift`, a surface at rest `--shadow-1`, menus and toasts `--shadow-2`, the floating planes (composer, dialog) `--shadow-3`. Rows separate by spacing and a wash on hover, not by hairlines between every row.

**Dark theme deltas (project-side extension)**

Use the dark overrides in `tokens.css` for surfaces, type, boundaries, status colours and shadows. Marigold and `--on-glow` are the same in both themes; `--accent` turns from plum to marigold.

**Frosted floating chrome (project-side extension)**

The Composer card and the desktop Prompt Picker popover are glass: the pictures behind them colour the pane. Two main-`:root` tokens carry it (mirrored in the prototype `:root`, unused by `app.js`):

- `--glass-surface: color-mix(in oklab, var(--bg-elev) 88%, transparent)` (90% in dark) lets the pictures beneath through as colour while text on it keeps 4.5:1 over a black or a white one (`web/test/contrast.test.ts`). Derived from `--bg-elev`, so it follows the dark theme without a separate value.
- `--glass-blur: blur(32px) saturate(1.5)`.

Applied to `.composer` (incl. the mobile fixed-bottom variant), `.collapsedBar`, the desktop picker `.popover` and the Prompt Library `.helpPopover`, each behind `@supports (backdrop-filter | -webkit-backdrop-filter)` with an opaque fallback and opaque again under `@media (prefers-reduced-transparency: reduce)`.

**Prompt Picker "Advanced" disclosure (project-side extension)**

When a template is selected, the per-variable pin controls (axis rows) are collapsed by default behind an `Advanced, N variables` disclosure (`button[aria-expanded]` + rotating caret, matching the chip idiom). The default-visible surface is the resolved-prompt preview, the seed instrument strip, and the commit bar; the disclosure re-collapses on template change and is omitted entirely for templates with no variables. Warnings stay visible regardless of disclosure state.

The disclosure keeps its panel mounted and animates an intrinsic grid track in both directions over `--dur-sheet`, with an opacity change over `--dur-overlay`. Closing content is inert and aria-hidden. Reversal continues from the current height; reduced motion switches height immediately and keeps the short opacity change.

**Prompt Picker refine footer — instrument strip over commit bar (project-side extension)**

The footer carries two jobs and renders them in two vocabularies, because rendering both as the same pill made six controls read as interchangeable:

- **Instrument strip** — acts on the roll. A `Meta` readout of sans tabular numerals (`Seed 3096472877`, `Locked`, `3 stashed`, so the digits don't jitter across a re-roll, ellipsizing rather than wrapping) sits left; a lock toggle and a dice re-roll sit right as `buttons.icon`, `nowrap` at fixed positions so the re-roll target never moves when the readout's width changes. The lock's pressed state is a filled shackle plus an `--ink` border — hover cannot repaint either, which matters because the icons carry no text label. The dice tumbles once per press via a keyed one-shot animation and returns to rest.
- **Commit bar** — disposes of the sheet. `Stash & roll` (plus glyph) (left, hidden while a sweep is armed, since sweeping *is* stashing at axis granularity), then `Simulate` and the `Use prompt` primary. On phone the primary takes `flex: 1`, so it is always the widest target in the footer.

There is **no `Cancel`**: the header `×`, Escape, and a backdrop tap already dismiss, and a fourth exit spent 76px of the thumb zone. The whole footer is 125px on a 375pt-wide phone, down from a three-row 177px that orphaned `Stash & roll` on its own line. Locked by `web/e2e/phone-picker.spec.ts`.

**Additional main-`:root` tokens (project-side extension)**

Same byte-parity contract as the glass tokens: these live in both `tokens.css :root` and the prototype `:root`; dark overrides go in the exempt dark block.

- `--z-composer: 5` / `--z-overlay-max: 1000`. Full z-scale: `--z-composer` 5, `--z-popover` 50, chip menu `calc(--z-popover + 10)`, `--z-lightbox` 100, `--z-toast` 200, `--z-confirm` 250, `--z-overlay-max` 1000.
- `--shadow-2-up`: shadow-2 mirrored upward for the mobile fixed-bottom Composer edge.
- `--good-on-ink`: green for the Toast check glyph on the `--ink` surface.
- `--line-control`: resting boundary for interactive controls (`buttons.secondary`, `buttons.icon`, the prototype's `.btn-mini`). `--line` / `--line-2` are decorative dividers and exempt from WCAG 1.4.11; a control's own boundary is not.
- Use `--scrim` for the base overlay. The `--scrim-*` variants control legibility on images and the loading sweep.
- Motion: `--dur-*`, `--ease-*` and `--m-*` (see Easing).
- `--wide`, `--narrow`: the two width cuts of the one family. Wide for the wordmark, template name, StateView heading, ManagedViewHeader title, dialog title and PromptPicker header ("Templates", the selected template's name in the refine phase, "Brainstorm"; the refine and Brainstorm titles carry a back icon button beside them, never a line under them). Narrow for readouts: meta lists, counts, timers.

**Typography**

One family for everything that is read, one for code, both self-hosted variable WOFF2 (see Assets):

- Sans (`--sans`, all interface text): `'Atelier Grotesk', -apple-system, 'Helvetica Neue', Arial, sans-serif`, weight 400 to 700, width 75% to 125%
- Mono (kbd, template tokens, resolved-prompt body): `'Atelier Code', ui-monospace, SFMono-Regular, Menlo, monospace`

Ramp (`--text-*`, every `font-size` uses one; `web/test/typeScale.test.ts`): `2xs` 0.6875rem, `xs` 0.75, `sm` 0.8125, `md` 0.9375 (body), `base` 1 (phone inputs), `lg` 1.125 (dialog title, picker header), `xl` 1.5 (managed-view title), `display` 2 (StateView heading).

Shared section labels use sentence case in sans `--text-sm` 600 with `--ink-3`. No subtitles: a title or heading stands alone, with no small-caps or muted fragment, identifier, count or instruction under or beside it; field labels, a dialog's question or warning and an empty state's instruction are not subtitles. Meta is a list (`<Meta items>`, `web/src/components/Meta`), not a `·`-joined string. Shared primitives: `web/src/styles/type.module.css` (`.title`, `.label`, `.meta`, `.numeral`, `.kbd`).

**Corners and shadows**

| Token | Size | Uses |
| --- | --- | --- |
| `--radius-control` | 10px | Buttons, chips, keycaps, fields and menu rows |
| `--radius-tile` | 14px | Tiles and toasts |
| `--radius-panel` | 18px | Content panels and popovers |
| `--radius-sheet` | 26px | Composer, dialogs, the phone drawer and the top corners of phone sheets |

Use `--shadow-1` at rest, `--shadow-2` for popovers and toasts, `--shadow-3` for the floating composer and dialogs. On phones, `--shadow-2-up` separates the composer from the content above it. The shared tokens supply the colour and blur for each theme.

**Spacing**: Generally 4 / 6 / 8 / 10 / 14 / 18 / 24 / 36 px. Canvas padding 28×36×180. Sidebar 18px sides. Composer 14px sides.

**Easing**

- Curves: `--ease-out` `cubic-bezier(.2,.8,.2,1)` (enter, colour), `--ease-exit` `cubic-bezier(.4,0,1,1)` (exits accelerate away), `--ease-tactile` `cubic-bezier(.2,.8,.2,1)` (monotonic small-control transforms and toast landing, without overshoot), `--ease-view` `cubic-bezier(.22,1,.36,1)` (view transitions).
- Durations: `--dur-hover` 140ms, `--dur-overlay` 160ms (popover enter, every overlay exit), `--dur-transform` 200ms, `--dur-view` 260ms, `--dur-sheet` 300ms, `--dur-dialog` 260ms, `--dur-settle` 280ms, `--dur-entrance` 420ms (tile entrance, once), `--dur-rise` 420ms, `--dur-reveal` 820ms (Generate's light), `--dur-unveil` 1400ms (the silk drawn off a finished picture), `--dur-reduced` 80ms (every animation under reduced motion).
- Amplitudes: `--m-shift` 8px, `--m-scale` 0.97, `--m-blur` 6px, `--m-zoom` 1.025 (a picture leaning in under the pointer), `--m-turn` 50deg (an icon's grain); press scales `--m-press` 0.98, `--m-press-icon` 0.94, `--m-press-row` 0.985.
- Loop cadences: `--cadence-loop` 1600ms (sweeps, pulses, scans), `--cadence-loop-fast` 700ms (spinners, the finishing sheen). Every `infinite` animation reads one of them; two loops that run together and must not phase-lock use `calc(var(--cadence-loop) * 1.25)`, a slower scan `* 1.5`. They sit outside `--dur-*` because reduced motion does not shorten a loop: its owner stops it or swaps it to `atelier-pulse`.

## Motion

One system, read from tokens (see Easing). Shared keyframes live in `web/src/styles/motion.css` and take their amplitude from `--m-shift`, `--m-scale` and `--m-blur`, never from literals. Exits accelerate away on `--ease-exit`; `useExitTransition` stamps `data-closing` and unmounts after `--dur-overlay` (read by `web/src/lib/overlayDuration.ts`), because the CSS `overlay` transition is Chromium-only.

Overlay surfaces share native CSS transitions and `@starting-style` in `styles/surface.module.css`, so closing during entry and reopening during exit continue from the current pose. An owner tunes its surface only by declaring `--surface-from`, `--surface-to` or `--surface-duration` on the element itself; the shared file declares its defaults and its resting pose (`opacity: 1; transform: none`) at zero specificity and registers the three as non-inherited, so an override, or an owner's own resting opacity or transform, holds whatever order the composed stylesheets load in. The batch prompt card is an overlay too: it composes `fade` and fades out through `useExitTransition` on every close. The sidebar animates its grid allocation alongside its transform. Composer keeps both forms mounted in an intrinsic grid reveal; the hidden form is inert and aria-hidden. Image tiles keep their mat until native load/decode readiness, and cached remounts skip the arrival. Historical Archive cards have no mount entrance. The Lightbox reserves its fitted batch-ratio frame before media arrives and contains differing image ratios inside that frame. Toast keeps one portal mount across modal hosts, using native `moveBefore` when available and retaining CSS animation progress and focus across the fallback move.

| Surface | Enter | Exit | Owner |
|---|---|---|---|
| Popover (OverflowMenu, MovePopover, AxisDropdown, ChipSelect, TextModelNote) | opacity and `translateY(var(--m-shift))` → 0, `--dur-overlay` `--ease-out` | fades, settling 2px, `--dur-overlay` `--ease-exit` | `styles/menuShell.module.css` |
| Sheet (phone form of an overlay; the phone chip menu; the phone drawer) | `translateY(100%)` → 0 (the drawer `translateX(-100%)` → 0), `--dur-sheet` `--ease-out`; backdrop fade on the same beat | slides back out, `--dur-overlay` `--ease-exit`; the backdrop fades on the same beat | `styles/sheet.module.css`; drawer `components/Sidebar` with the scrim in `App` |
| Dialog (`DialogShell`) | card `scale(var(--m-scale))` and opacity → 1, `--dur-dialog` `--ease-out`; scrim fade `--dur-overlay` | card scales to 0.985 and fades, `--dur-overlay` `--ease-exit` | `styles/dialog.module.css` |
| Viewer (Lightbox) | backdrop fade `--dur-sheet`; the frame grows out of the tile it was opened from (`lib/openFromTile`, WAAPI), else `scale(var(--m-scale))` → 1, `--dur-entrance` | frame fades and scales to `var(--m-scale)`, `--dur-overlay` `--ease-exit` | `components/Lightbox` |
| Toast | rises `var(--m-shift)`, `--dur-settle` `--ease-tactile` | fades 2px down, `--dur-overlay` `--ease-exit`, after its timer or a user action (Undo calls the store's `dismissToast`, which clears the live timer and unmounts once; `removeToast` is instant programmatic teardown). An actionable toast's timer holds while it is hovered, focused or covered by the phone drawer, and resumes once every reason is released | `components/Toast`, toast slice in `store/atelier.ts` |
| Tile | once per batch: opacity and `translateY(var(--m-shift))`, `--dur-entrance` | | `components/tile/shell.module.css` |
| Picture arrival | a picture made on this tile: it stands under the tile's own silk and sharpens from `blur(var(--m-blur))` while the silk is drawn off, `--dur-unveil`; cached and historical images use readiness only | | `components/tile/ImageTile`, `components/Silk` |
| State view | the state fades in as one while its artwork gathers, `--dur-overlay` | | `components/StateView`, `components/GrainArt` |
| Composer navigation | opacity only, `--dur-overlay` `--ease-out` | opacity only, `--dur-overlay` `--ease-exit` | independent React `<ViewTransition>` in `App.tsx` |
| Tile exit (feed and Archive) | | the leaving tile's snapshot runs `atelier-shrink-out`, `--dur-overlay` `--ease-exit`; an Undo-restored tile in a seen batch (or a tile a failed Archive action brings back) fades in on `atelier-tile-in`, `--dur-overlay` `--ease-out` | React `<ViewTransition>` in `components/Batch`, `components/Archive`; classes in `styles/motion.css` |
| Grid reflow | survivors and tiles moving to another virtual row interpolate position and size over `--dur-view` `--ease-view`; the picture is the live element, so a tile completing in the same commit shows its own entrance | | `.tile-move` group in `styles/motion.css` |
| Batch removal | the rows below move up over `--dur-view` `--ease-view`, also when a tile removal only shrinks the batch (rows sit in flow inside one translated window, so they move in the same commit) | the removed batch row shrinks out like a tile | React `<ViewTransition>` per row in `components/Canvas` |
| Conditional part (banner, chip, badge, strip, phase body, state, card, report section) | the part's new snapshot runs `atelier-drop-in`, `--dur-overlay` `--ease-out` | the old snapshot runs `atelier-drop-out`, `--dur-overlay` `--ease-exit`; the live element behind it is already final and takes input | unnamed React `<ViewTransition>` per part, classes `.part-enter` / `.part-exit` in `styles/motion.css` |
| Composer footprint | the frame's group interpolates size and position over `--dur-sheet` `--ease-out`, both pictures hung from its bottom edge and clipped to it; the image and video bodies cross-fade on the same beat | the same, reversed | `update="composer-frame"` in `App.tsx`, `update="composer-body"` in `components/Composer` |
| Disclosure (height-auto reveal) | grid track `0fr` → `1fr` over `--dur-sheet` `--ease-out`, opacity over `--dur-overlay`; reduced motion keeps the fade only; text that switches while open gets one disclosure per text, so the old closes as the new opens | the same transition reversed; the closed panel stays mounted, inert and `aria-hidden` | `components/Disclosure`, `styles/disclosure.module.css` |

Press: `scale(var(--m-press))` (0.98) on buttons, `--m-press-icon` (0.94) on icon actions, `--m-press-row` (0.985) on role-button rows, over `--dur-transform` `--ease-tactile`. Every control's transform channel is declared at rest, never only under `:active`, so the release eases back as well as the press. Hover changes colour and border over `--dur-hover`; buttons do not lift. Disabled: hover rules skip `:disabled`, and one shared rule in `styles/buttons.module.css` gives every disabled (or `aria-busy`) icon, star and tile action `opacity: 0.4` and the `not-allowed` cursor, with no hover change and no press.

**View transitions.** The view stage in `web/src/App.tsx` is one keyed React `<ViewTransition>` (`default="none"`, `exit="view-exit"`). Its enter class comes from `viewNavDirection()` in `web/src/lib/viewNav.ts`: Canvas into Archive, Prompt Library or Settings is `deeper` (fades in from `translateX(var(--m-shift))`), a managed view back to Canvas is `back` (from the opposite side), everything else is `lateral` (opacity only); the old view fades out in place. All run over `--dur-view` `--ease-view`. Composer has an independent boundary that fades its fixed frame when entering or leaving a managed view and interpolates its footprint when a part enters or leaves or the mode body swaps (Composer footprint above); draft edits, expansion and feed-scope changes leave that boundary live. Conditional parts are unnamed `part-enter` / `part-exit` boundaries fed by their surface's deferred snapshot (Conditional part above). The toast stack anchors to the live frame, so it re-anchors at the final geometry. Canvas batch rows, feed tiles and Archive tiles each have a boundary too (`tile-move` / `tile-exit` / `tile-enter`, see Tile exit, Grid reflow and Batch removal above), fed by one snapshot per surface; those and the conditional parts are the only other captures. Only a change that reshapes the feed is captured (a batch or tile leaving or coming back, an older page above the reader, a scope swap, a pin). Work arriving in the background commits outside a Transition (`web/src/lib/feedMotion.ts`): a new batch at the newest end plays its CSS entrance while the rows it pushes up ease over `--dur-view` `--ease-view` (`web/src/lib/feedFollow.ts`, a transform on the list), a finished tile resolves in place, and a batch's queue badge and Play master appear and leave without the part animation, so results landing while the reader types never capture the page. A transition that is still being prepared when the reader types, presses or moves focus is skipped and committed at once (`web/src/lib/viewTransitionGuard.ts`): input wins over motion. Feed boundaries are unnamed, so a batch shown in two scopes travels with the stage on a view swap; Archive tiles are named `tile-<id>` and shared, so a tile that changes virtual row moves as one group. React waits for a running view transition and batches the Transitions committed meanwhile into the next one (a burst of removals plays as one step after the first). `:root { view-transition-name: none; }` keeps the sidebar, toasts and top-layer overlays out of every capture (only their listed parts are captured, and only while they enter or leave), and `::view-transition { pointer-events: none; }` keeps the pseudo tree itself from taking input during the swap. That tree paints above the top layer, so while a modal dialog is open nothing outside it is captured (`motion.css` sets `view-transition-name: none !important` on everything outside `dialog:modal`), and `DialogShell`, on opening, ends a transition that is already running: it skips it as soon as its `ready` promise has resolved, and engines without `document.activeViewTransition` finish its pseudo-element animations instead; a dialog's own parts still animate. Input is not fully live during a transition: a captured element is not hit-testable until its animation ends, and React runs no event handler while the browser prepares one (both rules, with the affected surfaces, in [web conventions](../web-conventions.md)). Feed entrances do not replay (`seenBatches`), and placeholder rows from the previous scope are replaced by a keyed remount of the row list, not by row exits and entrances.

**Reduced motion.** One rule set at the end of `motion.css`: under `prefers-reduced-motion: reduce` every `--m-*` amplitude collapses (`0px` or `1`), every `--dur-*` becomes `--dur-reduced` (80ms; `--dur-transform` 0ms), every `--ease-*` becomes `linear`, the `::view-transition-old/new(*)` pseudos shorten to match, and `::view-transition-group(*)` takes `animation: none` so no captured geometry interpolates (React does not honour reduced motion itself). The `--cadence-*` loop tokens are deliberately left alone. Each animation above becomes a short linear opacity change and presses hold still, with no per-surface rule. Owners handle only what a token cannot reach: sheets swap the slide for a fade, and looping loaders (the silk, spinners) swap to `atelier-pulse` or stop.

## Assets

No external image, icon, or font assets beyond:
- **Atelier Grotesk** and **Atelier Code**: subset variable WOFF2 builds of GitHub's Mona Sans and Adobe's Source Code Pro (OFL 1.1), renamed because the OFL reserves the original names for unmodified versions. Files in `web/public/fonts/`, declared in `tokens.css` with `font-display: swap`; only the grotesk is preloaded. Upstream commits, build script and license text: `web/public/fonts/LICENSE-fonts.txt`. No font CDN (the CSP allows `font-src 'self'` only).
- **Inline SVG icons**. Use the shared [icon set](../../web/src/components/icons/I.tsx) in the app: a 16×16 box, 1.4px round strokes in `currentColor`, one solid grain per icon (`data-grain`) that travels on hover. The prototype uses its own `I` object with a 24×24 view box. In the feed and viewer, the archive box moves work to the Archive. The trash icon there means **Delete permanently**.

### Grain artwork

Every empty, error and crash surface shows its own creature drawn in coloured grain; nothing else carries art (not the Lightbox, toasts, tooltips, loaders, failed tiles or the moderation notice).

- **Medium**: a painted master in `web/art/`, turned into a few thousand coloured dots (`web/src/assets/grain/*.bin`, 12 to 22 kB each) by `web/scripts/build-grain.sh`. Commands and the painting style: [web/art](../../web/art/README.md).
- **Owner**: `web/src/components/GrainArt` is the only component that draws it: `<GrainArt id>` maps a `GrainArtId` to its dot file, aspect ratio and desktop/phone widths, and paints a canvas. The element is `aria-hidden`; its box is held before the file arrives. Dots gather once, part around the pointer, and the canvas stops drawing when they rest or leave the screen. Under reduced motion the finished drawing appears; under `forced-colors` the dots are `CanvasText`.

| id | Creature | Surface | Width desktop / phone |
|---|---|---|---|
| `empty-canvas` | hummingbird | Canvas first run, empty Pinned and empty collection | 380 / 280 |
| `empty-search` | barn owl | Canvas search with no matches | 170 / 140 |
| `empty-archive` | dormouse | Archive empty | 290 / 220 |
| `empty-templates` | honeybee | Prompt Library, no templates | 300 / 230 |
| `empty-lists` | swallows | Prompt Library, no variable lists | 350 / 260 |
| `empty-dimensions` | chameleon | Prompt Library, no dimensions | 350 / 260 |
| `empty-settings` | tortoise | Settings, Image models with nothing to set | 290 / 220 |
| `empty-picker` | ladybird | Prompt Picker with no templates | 170 / 140 |
| `empty-brainstorm` | octopus | Brainstorm, before any ideas | 230 / 190 |
| `empty-text-models` | macaw | Settings, no provider or no text model | 250 / 190 |
| `state-error` | hedgehog | `ErrorState` (history and library errors) | 210 / 160 (64 in the short actionable row) |
| `crash` | beetle | ErrorBoundary crash card | 320 / 230 |

### Brand mark

A capital A: its left leg is grain in marigold, its right leg is whole. `web/src/components/icons/Mark` draws it at 32×32 in the sidebar; `web/art/mark.svg` and `web/art/mark.webp` serve documents. The favicons (`web/public/favicon-16.png`, `web/public/favicon-32.png`) and the iOS icon (`web/public/apple-touch-icon.png`, 180×180) carry the same mark; `web/index.html` links them with a `?v=` cache-busting query.

The placeholder images shown in the prototype are deterministic SVG gradients generated client-side by `generateMockImage()`. Delete that function — production will receive real image URLs from the backend.

## Files

```
design_handoff_atelier/
├── README.md          — this document
└── design/
    ├── index.html     — host page (style tokens, font load, React + Babel)
    └── app.js         — full prototype: components, mock backend, state, styles
```

`app.js` contains everything in one file for prototype convenience. In a production codebase, decompose it into:

- `App.tsx` — top-level state and layout
- `Composer.tsx` — prompt input + chips + Generate button
- `Sidebar.tsx` — history list
- `Batch.tsx` — batch header + grid
- `Tile/ImageTile.tsx`, `Tile/LoadingTile.tsx`, `Tile/FailedTile.tsx`
- `Lightbox.tsx`
- `Toast.tsx`
- `api/models.ts`, `api/generate.ts` — backend clients
- `tokens.css` (or equivalent) — design tokens

The CSS in the `css` template literal at the top of `app.js` is the source of truth for visual styling — port it to your styling system (CSS modules, Tailwind config, styled-components, etc.) preserving every value.

## Things to verify in the real implementation

- **Streaming responses**: the prototype fakes parallel resolution with independent setTimeouts. The real backend should stream per-image results so tiles flip from loading→done individually as soon as each is ready, not in lockstep.
- **Image format**: prototype downloads `.svg`. Real downloads should use the source format (PNG / WebP) and include EXIF or sidecar metadata if the backend provides it.
- **Failure messages**: the failed tile shows categorized copy keyed by the backend's failure category, never the raw backend or provider error string (the prototype's fake messages such as "CUDA out of memory on GPU-1" are not shown in the product).
- **Aspect ratios**: the dropdown lists 5 fixed ratios. Confirm with the model registry which ratios each model actually supports — you may want to filter the ratio chip per selected model.
- **Auth**: not in scope of the design but obviously needed in production.
- **Accessibility audit**: keyboard nav exists for major paths but the lightbox should also trap focus; the chips' hidden `<select>` works with screen readers but verify against your team's a11y baseline.

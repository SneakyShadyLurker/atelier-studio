# Design: Grain

How Atelier looks and moves, and why. Token values live in
[`tokens.css`](../web/src/styles/tokens.css); component contracts live in
[Web UI conventions](./web-conventions.md).

## The idea

Something is being made, and then it is there. The interface expresses that in
two materials: **grain that gathers into a picture** for artwork and marks, and
**silk with a light behind it** for waiting tiles. Neither is used as decoration
anywhere else.

| Where | What happens | Owner |
|---|---|---|
| The wait | Silk hangs where the picture will appear, in slow folds. The light behind it rises with real sampler progress. A queued tile's silk stays still and unlit. | `components/Silk` |
| The arrival | The silk draws off the finished picture corner to corner along its folds, once, over `--dur-unveil`. | `components/Silk`, `components/tile/ImageTile` |
| The artwork | Creatures built from a few thousand coloured dots that gather into shape and part around the pointer. | `components/GrainArt` |
| The mark | An A with one leg in grain and one leg solid. Generate's glyph and the text-model icon use the same language. | `components/icons/Mark`, `Composer/GenerateGlyph` |

Everything else stays quiet so the pictures carry the colour.

### Silk

Waiting should feel calm rather than busy. Four rules guide the silk surface:

- **One sheet per batch.** Tiles in a batch are windows onto the same cloth, so folds continue across adjacent tiles.
- **No fake progress.** The light follows real sampler steps. Models that report no step progress stay at the low starting light.
- **No jumps.** Cloth, light, and progress ease smoothly, and the finished tile takes over the loading tile's exact pose. Folds move slowly over tens of seconds.
- **No points, sparkles, or grain.** Moving coloured dots were tried first and felt busy.

Its six colours come from the `--silk-*` tokens. One shared WebGL context draws every active tile on screen, skipping frames on displays faster than 100 Hz. Without WebGL, a plain sheet in the same colours stands in and fades out.

## Colour

Plum and marigold are complements.

- **Plum** tints the ground, surfaces, and ink. The light theme is a cool lilac paper that leaves skin and foliage warm; the dark theme is a deep plum rather than pure black.
- **Marigold (`--glow`) marks creation and active state.** Generate uses it at full strength; a softer tint (`--glow-soft`) marks actions that write with a text model. Progress bars, active switches, new-picture indicators below the fold, the mark, text selection, and loading spinners use it too. `web/test/designSystemDrift.test.ts` guards the exact list of owners. It always pairs with `--on-glow` and is never used as a text or border colour.
- **`--accent`** is the readable accent for text links, marks, and focus rings: berry plum in light mode, marigold in dark mode.
- **`--picture-light`** borrows each picture's own colour. Tiles cast a soft shadow tinted by it, and the lightbox backdrop picks it up. `lib/pictureLight` samples a 12 × 12 grid from the decoded thumbnail while the browser is idle; grey or unreadable pictures keep a neutral shadow. Pixel data never leaves that function.

`web/test/contrast.test.ts` enforces at least 4.5:1 contrast for text ink on every surface and 3:1 for control boundaries.

## Type

Atelier uses one UI font family, Atelier Grotesk, across its width axis:

| Cut | Token | Use |
|---|---|---|
| Wide, 620 | `--wide` | View, dialog, and empty-state titles (`type.module.css` `.title`) |
| Normal | | Body text and controls |
| Narrow | `--narrow` | Readouts: metadata lists, counts, timers |

Atelier Code is used for API keys, template tokens, and resolved prompts. There is no serif face and no italic text.

Titles stand alone without helper subtitles in views, dialogs, empty states, or Settings rows. Extra helper text appears only when it tells the user something the screen does not already show: a consequence, a status, an error, or syntax to type.

## Surfaces

- **Pictures are the main objects.** Batches do not sit inside cards; their prompts and tiles rest directly on the ground, separated by vertical space (44 px on desktop, 32 px on phones).
- **The rail shares the ground.** Active items lift off the ground on a `--lift` slip across the sidebar rail, tab strips, the library list, Settings sections, and the selected theme in Settings → Appearance. Everywhere except the library list, that slip glides between rows via CSS anchor positioning (moving immediately in browsers that do not animate `anchor()`). On tabs, the slip adds a grain of `--accent` to separate it from the track.
- **Soft fills instead of borders.** Buttons and chips use subtle translucent ink fills. Borders are reserved for standalone text inputs and focus rings.
- **Glass composer and picker.** `--glass-surface` lets images scrolling behind them tint the pane while maintaining 4.5:1 text contrast over both white and black pictures. On a phone the composer is an opaque sheet like every other.
- **To the edges of an iPhone.** Safari colours the status bar and the area under its toolbar itself. Those two colours follow whatever covers the page, so a menu, a sheet or the viewer dims or fills the whole screen instead of stopping between two bright bars (`lib/pageEdges`).
- **Nothing on the picture but its tools.** On a phone the tile's actions share one glass tray at the bottom right: no gradient, no index label.
- **Shadows.** `--shadow-1` at rest, `--shadow-2` for menus and toasts, and `--shadow-3` for the composer and dialogs.

## Motion

- Motion responds to user actions (press, open, move, arrive). Only active loading tiles move on their own.
- Nothing overshoots or bounces.
- On a touchscreen, sheets, the menu and the viewer follow the finger and leave the way they came in: past a third of their size, or on a flick.
- The lightbox grows directly out of the tile you clicked (`lib/openFromTile`).
- Each icon has one grain element that shifts slightly on hover (`styles/global.css`, "Icon grain", configured per icon in `icons/I`).
- Releasing **Generate** sends a brief glow across the composer.
- **Reduced motion:** transition durations collapse (`styles/motion.css`), animation loops stop, grain artwork renders already assembled, silk stays still under its light, and finished tiles appear with a short fade.

## Artwork

Every full empty, error, and crash state has its own creature chosen to fit the situation:

| State | Creature | Reason |
|---|---|---|
| First run, empty Pinned, or empty collection | Hummingbird | Ready to go |
| No search results | Barn owl | Puzzled, still looking |
| Empty archive | Sleeping dormouse | Nothing waiting |
| No templates | Honeybee on comb | Cells ready to fill |
| No variable lists | Swallows on a wire | Options in a row |
| No dimensions | Chameleon | One subject, many colours |
| No settings | Tortoise | Nothing to change |
| Picker with no templates | Ladybird | About to take off |
| Brainstorm before ideas | Octopus | An arm for every idea |
| No text model | Macaw | The one that talks |
| Something failed to load | Hedgehog | Curled up, not opening |
| App crashed | Beetle on its back | A bug |

The painted masters live in [`web/art`](../web/art/README.md). `web/scripts/build-grain.sh` compiles each master into a 12–22 kB dot file. New states get a new creature in the same style rather than reusing an existing one.

## Before changing the layout

The core three-part layout (rail, feed, composer) is settled. An earlier full redesign that replaced it was rolled back. Try larger visual changes with real use before making them the default.

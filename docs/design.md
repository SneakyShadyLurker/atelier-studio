# Design: Grain

How Atelier looks and moves, and why. Values live in
[`tokens.css`](../web/src/styles/tokens.css); component contracts live in
[Web UI conventions](./web-conventions.md).

## The idea

Something is being made, and then it is there. The interface says that in two
materials: **grain that gathers into a picture**, for the artwork and the mark, and
**silk with a light behind it**, for the wait. Neither is decoration anywhere else.

| Where | What happens | Owner |
|---|---|---|
| The wait | silk hangs where the picture will be, in slow folds; the light behind it comes up with real sampler progress. A queued tile's silk hangs still and unlit | `components/Silk` |
| The arrival | the silk is drawn off the picture, corner to corner along its own folds, once, in `--dur-unveil` | `components/Silk`, `components/tile/ImageTile` |
| The artwork | creatures drawn from a few thousand coloured dots that gather, and part around the pointer | `components/GrainArt` |
| The mark | an A: one leg grain, one leg whole. Generate's glyph and the text-model icon speak the same way | `components/icons/Mark`, `Composer/GenerateGlyph` |

Everything around it stays quiet, so the pictures carry the colour.

### Silk

The wait should be watched, not endured, so it is slow, smooth and hides something.
Four rules keep it calm:

- **One sheet per batch.** Its tiles are windows onto the same cloth, folds running on
  from one to the next. Four tiles read as one thing, not four.
- **Nothing is faked.** The light follows the sampler. A model that reports no progress
  keeps the low light of the start.
- **It never jumps.** Cloth, light and progress ease, and the finished tile takes over
  the exact pose of its loading tile. Cloth starts from rest and moves broadly, a few
  dozen seconds to a fold.
- **No points, sparkles or grain in it.** Moving coloured dots stood here first and read
  as busy and cheap.

Its six colours are the `--silk-*` tokens. One WebGL context draws every tile, skipping
frames on screens faster than 100 Hz, and only while a tile is on screen and being made. Without WebGL a
plain sheet of the same colours stands in and fades.

## Colour

Plum and marigold are complements.

- **Plum** tints the ground, the surfaces and the ink. The light theme is a cool lilac
  paper that leaves skin and foliage warm; the dark one a deep plum, never black.
- **Marigold (`--glow`) means making.** Generate has it at full strength. A tint
  (`--glow-soft`) marks the actions that write with a model. Progress, a switch that
  is on, new pictures below the fold and the mark use it too. Nothing else does:
  `designSystemDrift.test.ts` lists the owners. It carries `--on-glow` in both themes
  and is never a text or boundary colour.
- **`--accent`** is the readable accent for words, marks and the focus ring: berry plum
  in light, marigold in dark.
- **`--picture-light`** is a picture's own colour. Each tile throws a soft shadow in it,
  and the viewer's room takes it. `lib/pictureLight` reads it from a 12 by 12 sample of
  the decoded thumbnail when the browser is idle; a grey or unreadable picture keeps
  the neutral shadow. Pixels stay in that function.

`web/test/contrast.test.ts` holds every ink on every surface to 4.5:1, and control
boundaries to 3:1.

## Type

One family, Atelier Grotesk, on its width axis:

| Cut | Token | Use |
|---|---|---|
| Wide, 620 | `--wide` | titles of views, dialogs and states (`type.module.css` `.title`) |
| Normal | | reading and controls |
| Narrow | `--narrow` | readouts: meta lists, counts, timers |

Atelier Code is for keys, template tokens and the resolved prompt. There is no serif
and no italic. A title stands alone: no line above or below it, in a view, a dialog,
an empty state or a Settings row. Another line earns its place only by saying what the
screen does not show and the reader would act on: a consequence, a state, an error,
syntax to type. A label never explains itself, and a hint never repeats the control
beside it.

## Surfaces

- **Pictures are the only objects.** A batch has no card: its words and pictures sit on
  the ground, and the gap above it (44px, 32px on phones) does the grouping.
- **The rail shares the ground.** What is active is a slip lifted off it (`--lift`), in
  the rail, the tab strip, the library list and the Settings sections. In all but the
  library list the one slip glides to the next row through CSS anchor positioning; where an engine does not
  ease `anchor()`, it moves at once. On a tab the slip carries a grain of the accent,
  since its fill is close to the track's.
- **Soft fills, not outlines.** Buttons and chips are a few percent of ink. Outlines are
  for text fields that stand alone and for focus.
- **The composer and the picker are glass**: `--glass-surface` lets the pictures behind
  them colour the pane. Text on it keeps 4.5:1 over a white or a black picture.
- Shadows: `--shadow-1` at rest, `--shadow-2` for menus and toasts, `--shadow-3` for the
  composer and dialogs.

## Motion

- Motion answers an action: press, open, move, arrive. Only a tile that is being made
  moves on its own.
- Nothing overshoots or bounces.
- The viewer grows out of the tile it was opened from (`lib/openFromTile`).
- Each icon has one part, its grain, that travels while its control is pointed at
  (`styles/global.css`, "Icon grain"; each part carries its own way in `icons/I`).
- Releasing Generate lets its light spread over the pane and go out.
- Reduced motion: tokens collapse (`styles/motion.css`), loops stop in their own
  module, artwork is drawn finished, silk hangs still under its light, the arrival is a short fade.

## Artwork

Every full empty, error and crash state has its own creature, chosen for what the state
says.

| State | Creature | Because |
|---|---|---|
| first run, empty Pinned or collection | hummingbird | ready to go |
| no search results | barn owl | puzzled, still looking |
| empty archive | sleeping dormouse | nothing is waiting |
| no templates | honeybee on comb | cells to fill, like slots |
| no variable lists | swallows on a wire | four in a row |
| no dimensions | chameleon | one animal, every colour |
| no settings | tortoise | nothing to change |
| picker without templates | ladybird | about to take off |
| brainstorm before ideas | octopus | an arm for every idea |
| no text model | macaw | the one that talks |
| something could not load | hedgehog | rolled up, not opening |
| the app crashed | beetle on its back | a bug |

The painted masters are in [`web/art`](../web/art/README.md). `web/scripts/build-grain.sh`
turns each into a 12 to 22 kB dot file. A new state takes
a new creature in the same style; do not reuse one for a second meaning.

## Before changing the look

The layout is settled: rail, feed, composer. An earlier redesign that replaced it did not
last. Let people use a larger visual change before it becomes the default.

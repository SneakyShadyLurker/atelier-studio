# Zoetrope: redesign of the Atelier web client

New browsers open Zoetrope by default. Classic remains available during the [M7 rollout](../plans/zoetrope.md#m7-cutover).
Visual reference: `docs/plans/zoetrope-mockup/index.html` (open the file in a browser; `overview.png` for a glance). It is kept locally and not in the repository.
Base commit: `a9a98a5`.

## Changed on 2026-12-24

The look became one dark concrete building. This replaces R20 (there is no white room and nothing samples the picture's brightness), the white room in R21, the plain sans for controls in R22, and the room and theme controls in R24. The switch back to Classic (R37) moved into the Menu, except in very wide windows. See "The building" in [web conventions](../web-conventions.md#the-building-zoetrope). Everything else below still holds.

## Why

The operator called the current UI "too uninspired, standard and boring" and asked for something artistic, premium, polished and seamless that loses no functionality. They chose the Zoetrope mockup, in black, white and greys, and rejected its circular 3D carousel ("so oldschool 2000s"). The flat slits replaced it.

## The idea

- History is one flat row of thin black-and-white slits. The ones in front open into full colour pictures.
- The prompt is one large sentence under them. Words that came from a list can be rolled, picked or locked in place.
- The room is black or white, following the picture in front.
- Pictures are the only colour in the app.

## Terms

| Term | Meaning |
|---|---|
| Strip | The row of slits. Oldest left, newest right, the empty frame last |
| Front batch | The batch that is open in the strip. One of its pictures is the front picture |
| Desk | Everything under the strip: sentence, settings line, tools, Generate |
| Draft | What Generate would send, kept in the store's `ComposerDraft` |
| Word | One `{{var::list}}` occurrence of the prompt, shown as its rolled value |
| Locked word | A word the person fixed. Its lock belongs to that place in the template text, so rolling leaves it alone |
| Classic | The current UI, which stays available until the cutover |

## Where the mockup is not the truth

The mockup uses 11 short sample batches and fake generation. These rules replace what it shows.

| Mockup | Real app | Rule |
|---|---|---|
| Short prompts at 58 to 72 px | Prompts run up to 6,000 characters, and an Ideogram batch stores a JSON caption | R12 |
| 3 or 4 words per template | A template can hold dozens of words, and lists hold long option sets | R14, R33 |
| Every past batch has rollable words | Only stashed and swept rolls store their template, seed and pins today | R15, R16 |
| A finished picture shows through the slits while it renders | Many models send no preview before the final image | R9 |
| "in Night studies" picks where a batch lands | `GenerateRequest` has no collection; every batch starts in Unsorted | R40, R41 |
| Nine icons in the phone's top bar at 33 px | Touch targets are at least 44 px | R27 |
| The room flips the moment the front changes | Rapid full-screen flips are a photosensitivity risk | R20 |
| Line up puts the newest on top | The feed reads oldest to newest and opens at the newest end; its anchoring depends on that | R25 |
| Weights 0 to 9 | Weights are 0 to 100 | R34 |

## Requirements

"Property" marks a criterion that must hold for every input.

### Strip

- **R1** The strip shows the active scope (Unsorted, Pinned or a collection, with the current search) as slits: oldest left, newest right, then the empty frame. Items outside the open batch are greyscale; pictures of the open batch are in colour. A focused or hovered slit shows its colour.
- **R2** Dragging, wheel or trackpad, a click on a slit, and ArrowLeft/ArrowRight move the strip. It settles on one picture. A pointer resting on another picture of the open batch makes that one the front picture. Touch does not aim at single slits: a swipe moves the strip, a tap on the front picture opens it, and a tap anywhere to its left or right steps one picture that way.
- **R3** Property: position is held by tile id, never by index. An older page loading at the left, a batch arriving at the right, or a removal elsewhere does not move or change what the reader is looking at.
- **R4** The strip follows a new batch only when this tab generated it. Batches from another tab or device appear at the right without moving the reader, and a "newer pictures" button appears when they are out of view.
- **R5** Older pages load before the reader reaches the oldest loaded batch. A failed load shows Retry in the strip, and what is loaded stays.
- **R6** Performance: with 2,000 pictures loaded, at most 60 slits are mounted. A scripted drag across 60 pictures under 4x CPU throttling in Chromium keeps p95 frame time at or under 16.7 ms and has no task over 50 ms.
- **R7** The open batch offers Copy prompt, Re-roll, Pin or Unpin, Move to collection, Archive and More, always visible under the strip, plus every item of today's batch More menu under the same conditions.
- **R8** Clicking the front picture opens it large. Every current viewer feature stays: previous and next, zoom and pan, size readout, reference pictures, Edit, Animate, Extend, Tell story, Character card, Download, Archive, sequence master playback. Escape returns to the same place in the strip.
- **R9** A rendering picture keeps every current signal: queue position, step count, refining pass, time left or elapsed time, partial preview, cancel. When a preview exists it shows through slits that widen with progress; with no preview the slits move over a plain tone and the finished picture opens when it has decoded.
- **R10** A failed picture shows its reason with Retry and Dismiss. Media that cannot load shows Retry. Clips play only while they are the front picture, and pause behind the viewer or a hidden tab.

### Desk

- **R11** The desk shows either the front batch or the draft. Moving the strip by hand shows the front batch. Editing, rolling, changing a setting, attaching, "Use prompt" or pressing Generate shows the draft. The strip following the reader's own Generate does not switch the desk away from the draft. Leaving a draft keeps it, and the empty frame reads "Draft" until it is cleared or replaced.
- **R12** The prompt starts with its opening phrase in the large type and continues in reading size. The desk never grows past its space: longer text is cut off and "Show full prompt" opens it. The full prompt never opens by hover, focus or tap. An Ideogram JSON caption reads as its `high_level_description`; Copy and Show full prompt still give the exact stored text, and Show full prompt is offered whenever the text on screen differs from the stored one, even if it fits.
- **R13** Clicking the sentence edits the prompt as plain text with its tokens (`{{var::…}}`, `{{ai-fill: …}}`, macros). Every behaviour of today's prompt field stays: IME safety, Cmd/Ctrl+Enter, Shift+Cmd/Ctrl+Enter, character limits, the per-tab saved draft.
- **R14** Each word shows its rolled value. Wheel, drag or ArrowUp/ArrowDown steps through the values that coherence allows; click opens the full list with a filter, blocked values and why, Lock, and "Queue one of each". Choosing a value by hand locks that word.
- **R15** Property: Generate sends exactly the words on screen. AI fills are the one exception, since they are written after the press; they show as their instruction. After the press, unlocked words roll on, so pressing again gives a variation wherever the lists allow one. Nothing resolves the text a second time after the press, not even a list value that itself contains a token.
- **R16** Generating from an unedited template records its template, seed and words with the batch. A past batch shows rollable words only when its record reproduces its stored prompt exactly, apart from the AI-filled passages; otherwise its prompt is plain text. A prompt typed or edited by hand carries no template record.
- **R17** Changing anything on a past batch starts a draft from it: its prompt, model, ratio, count, references and other words, with those words locked. The batch itself never changes.
- **R18** The settings line reads as a sentence. It carries count, ratio, model, and, when they apply, clip length and MOSS or Ideogram composition. Models keep their Local and Cloud groups, offline state with re-check, and key prompts. Choices a model does not support are not offered.
- **R19** Everything the Composer does today stays reachable: references (attach, paste, drop, replace, remove, upload states), source still and motion prompt, Tell story, Enhance, the roll queue (add, reorder, remove, clear with Undo, Stop, Resume), the working and queue readouts, and every status and error message.

### Room, colour, type and motion

- **R20** In "Follow the picture" the room turns black or white from the front picture's brightness. It changes only after the strip has rested 250 ms, never more than once per second, and as a fade. "Always black" and "Always white" stay available. Text meets WCAG AA in both.
- **R21** The interface is black, white and grey only. Meaning is never carried by colour: AI-written text, removals, errors and selection use words, weight, underline or strike.
- **R22** Large type is a condensed high-contrast serif, interface text a plain sans, both self-hosted. Mono stays for keys, tokens and the resolved prompt. No uppercase labels, no middle dots, no subtitles.
- **R23** No 3D rotation, carousel or cover-flow effect anywhere. Motion answers the reader, nothing bounces, and reduced motion removes travel, blur and moving slits while every state stays readable.

### Finding and organising

- **R24** The top bar carries the scope, search, Line up, Collections, Prompt Library, Text models, Archive, API keys, room and theme, each shown under today's access rules. Every view keeps its URL, including Back and Forward and links that work today.
- **R25** Line up lists the scope as rows in date order with full actions, opening at the newest end with today's order and anchoring. Choosing a picture goes to it in the strip.
- **R26** Collections shows every scope as a strip of its pictures with create, rename, reorder, delete, counts and "Archive all", which acts only on the scope it was opened from. Search filters the strip as you type.
- **R27** At phone width the bar holds the name, the scope, search and one Menu. Every touch target is at least 44 by 44 px under the existing touch gate, and layouts hold from 360 px. In the strip the touch targets are the front picture and the areas to its left and right; slits are pictures there, not controls.
- **R28** The Archive uses the strip. Pictures fade as their 30 days run out and the desk says how long is left, with Restore, Delete, Empty archive, Show full prompt and the archive's own scopes.

### Prompt Library and Text models

- **R30** Property: no Prompt Library or Text models capability, field, warning, dialog, keyboard shortcut or unsaved-draft protection is lost.
- **R31** A template shows as its sentence with a live roll, and edits as plain text. Roll again, Lock seed, Simulate, Stash and roll, Sweep, Brainstorm, Use prompt, Draft template and its review, Save, notes, token help, reorder and delete are all there.
- **R32** "Reopen in picker" and "Save to templates" on a batch open the Prompt Library at that template and roll.
- **R33** Words are editable for templates of any size: up to four stand as columns, more become one row each. Long lists filter and scroll.
- **R34** In list views an option's type weight shows its roll weight. The exact number, 0 to 100, stays visible and editable.
- **R35** Dimensions show each option as a line of tags: required, excluded or neutral, told apart without colour.
- **R36** Text model routing reads as sentences whose words are the choices, with today's model and effort names. Providers, tests, locks, inherited values and offline states stay.

### Rollout

- **R37** Until the cutover, Classic stays the default and works unchanged. A person switches either way in one click, without losing the draft, queue or place. Place means the batch and picture being looked at, also in older pages; a full reload may open at the newest end as today. The choice is per browser and applies before first paint.
- **R38** Every milestone can ship to production behind that switch. A view not yet rebuilt opens the current one inside the new frame, so the new look is never missing a feature.
- **R39** At the cutover the new look becomes the only one: Classic, its styles, its assets and its tests are removed, and the docs, screenshots and handoff describe what ships.

### Choosing where a batch lands

- **R40** The settings line names the collection a new batch goes to, starting with the scope in view. The batch appears there at once and streams there, for Generate, Enhance, the queue, sweeps, Re-roll and Retry. The working and queue readouts count work in every scope, once each.
- **R41** Property: a collection that is missing, deleted or someone else's never receives a batch and never reveals that it exists; the batch goes to Unsorted and the reader is told.

## Non-goals

- No change to providers, model graphs, prompt writers, moderation, sampling defaults or storage.
- No database migration: `batches.collection_id` already exists.
- No drag-and-drop filing, infinite canvas or other parts of the Cutouts mockup.
- No new animation, gesture or state library.
- No change to who may see what.

## Decisions taken

D2 and D6 were confirmed by the operator on 2026-12-22. The others are my recommendations; the operator can overturn each before the milestone named.

| # | Decision | Before |
|---|---|---|
| D1 | Build beside Classic behind a switch, in production, and delete Classic at the end | M1 |
| D2 | After each Generate the unlocked words roll on by themselves | M3 |
| D3 | Picking a word by hand locks it | M3 |
| D4 | Long prompts: opening phrase large, the rest at reading size, cut off with Show full prompt | M0 check |
| D5 | Line up keeps today's order and opens at the newest end | M2 |
| D6 | Choosing a collection for new batches is included, as its own milestone after the core | M6 |
| D7 | The etched illustrations, the engraved A and the green accent are retired at the cutover | M7 |

## Existing decisions this replaces

- The desktop Composer that yields to the feed (2026-11-10) has no counterpart: the desk never covers a picture.
- The sidebar, its history rail and its collapse state go. Line up and the strip cover them.
- The petrol and malachite palette and the print-room art go.

These stay in force: no subtitles, the full prompt opens only on request, no hover-only actions, AI actions explain themselves without a text model, and nothing depends on a card's hover.

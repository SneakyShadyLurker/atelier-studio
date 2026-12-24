# Zoetrope build plan

Spec: `docs/specs/zoetrope.md` (R1 to R41, D1 to D7). Reviewed once by a second model on 2026-12-22: 9 blockers and 8 concerns, all applied below. By the operator's choice the corrected text had no second review. Mockup: `docs/plans/zoetrope-mockup/`, kept locally and not in the repository. Base: `a9a98a5` on `main`.
Tick a task only when its check has passed. New work found on the way goes under "Discovered (not approved)".

## Goal

Replace the Atelier web client's look and structure with the Zoetrope design, with no lost function, by building it beside the current UI in production and removing the old one at the end.

## Approach

1. **One app, two shells.** `App.tsx` splits into a shared layer (data, handlers, dialogs) and a Classic shell. The new shell is a second consumer of the same layer, so generation, history, queue, archive and moderation keep one implementation.
2. **A switch, not a long branch.** `data-ui` on `<html>` picks the shell. Each milestone merges to `main` and can ship. Views not rebuilt yet open the current ones inside the new frame.
3. **Reuse the hard parts.** The vertical feed (`Canvas`) becomes Line up. The Lightbox, prompt editors, reviews, queue and native anchors keep their logic and get new clothes. The strip, the desk and the rolled sentence are the new code.
4. **Prove the risky piece first.** M0 measures the strip with 2,000 pictures and checks the sentence with real-length prompts before anything depends on them.

## Milestones and ship points

| M | Result | A person using the new look gets | Size |
|---|---|---|---|
| M0 | Proof | Nothing yet; a go or no-go | S |
| M1 | Frame | New top bar, type, monochrome, Collections page, around today's feed and Composer | L |
| M2 | Strip | Slits, room tone, viewer, Line up | L |
| M3 | Desk | The sentence, rolling words, settings line, all composing | L |
| M4 | Archive, search, phone | The rest of the main screen | M |
| M5 | Library and text models | Both managed areas rebuilt | L |
| M6 | Destination collection | New batches land where you choose (API and web) | M |
| M7 | Cutover | The only UI; Classic removed | L |

Each of M1 to M7 ends in a ship point: the milestone gate, one `adversarial-verification` pass over the milestone's cumulative diff, then the operator decides whether to ship it. M0 ends in an operator checkpoint instead. M7 has two ship points (T7.1 and T7.6).

Tasks run in order, one writer in this checkout. M6 touches the API, the submit path and the activity readouts, so it can move anywhere after M3.

## Global constraints (copy into every brief)

- Read `docs/web-conventions.md` before editing `web/src`. Its rules hold for new code unless this plan names the exception.
- No new runtime dependency. React 19, React Compiler, TanStack Query and Virtual, Zustand and platform features only.
- Classic must behave exactly as before until M7. A change to a shared file keeps every existing test green without editing its expectations, unless the task names the test.
- No view transition for the strip or the desk. `document.startViewTransition` is React's alone.
- The strip's animation loop owns `transform`, `width` and `height` of slits; React owns which slits exist and what is inside them. Never set React state per frame.
- Handlers read live state (`useAtelierStore.getState()` or live props) at the moment of the press. A deferred snapshot is for rendering only. A paid request is never built from a stale one.
- Every control has a visible label or an `aria-label`, works by keyboard, and meets the touch floor under `@media (hover: none), (any-pointer: coarse)`.
- Copy: sentence case, plain verbs, no subtitles, no middle dots, no uppercase, no arrows in labels.
- New CSS uses role tokens: `--text-*` sizes, `--radius-*`, `--dur-*`, `--ease-*`, `--m-*`. Breakpoint is `(width < 768px)` / `(width >= 768px)`.
- This is a public repository. No private hostnames, provider names, private model row ids, or personal data in code, fixtures, docs or messages. Fixtures use the synthetic data in `web/e2e/studio/fixture.ts`.
- No GPU or paid renders for testing. Use the mock provider or the offline studio fixture.

## Checks

Run from the repository root unless noted. The pinned runtime is Bun 1.4.5.

| Name | Command |
|---|---|
| unit (files) | `cd web && bunx bun@1.4.5 test <files> --preload ./test/setup.ts --isolate` |
| unit (web) | `cd web && bunx bun@1.4.5 test src test scripts --preload ./test/setup.ts --isolate` |
| static | `bun run typecheck && bun run lint` |
| build | `bun run verify:csp` (builds, then checks the CSP hashes) |
| new browser lanes | `cd web && ATELIER_E2E_PORT=<free port> bunx playwright test --project=zoetrope`, then the same with `--project=webkit-zoetrope` |
| Classic lanes | the seven or eight existing projects, one at a time |

**Operator update, 2026-12-24, from M3 onward.** Use only small, targeted tests. This replaces the broad runs in the original gate and the task and final checklists below. Keep the existing suites, expectations and thresholds intact. Record the cases actually exercised and resolve failures before the independent review. An interrupted or unrun suite is never a pass.

**Original milestone gate:** static, unit (web), build, both new browser lanes, and the Classic lanes that cover the shared files touched. All Classic lanes run at M1 and at T7.1. The Classic lanes are serial and took about two hours in total when last measured (2026-12-19), so they never sit in a task's inner loop, and nothing else heavy runs beside them.

---

## M0 Proof

- [x] **T0.1 Strip geometry and driver**
  - Files: new `web/src/zoetrope/strip/plan.ts`, `plan.test.ts`, `driver.ts`, `driver.test.ts`
  - `plan(items, focusId, viewport)` returns x, width and height for the slits in the window: the front picture keeps its shape, its batch shares the open space, everything else narrows by distance to a minimum of 4 px (2.5 px on phones). The row aligns to the page margin at either end.
  - On touch input the strip is one swipe surface with three targets: the front picture, everything left of it, everything right of it. The front picture is at most 70% of the width, which leaves each side at least 44 px at 360 px. Decided by the event's `pointerType`, so a laptop with a touchscreen gets both behaviours.
  - `driver` interpolates between neighbouring plans from a position held as `{ tileId, fraction }`, handles drag, wheel, momentum and settle, and writes styles to registered elements.
  - Accept: unit tests cover 1 to 4 pictures of every ratio, one item, an insert and a removal on either side of the reader, and a prepended page, each leaving the reader's picture where it was, and the three touch targets at 360, 390 and 768 px.
  - Covers: R1, R2, R3, R27. Depends on: none. → verify: unit (files) `src/zoetrope/strip`
- [x] **T0.2 Performance proof**
  - Files: new `web/e2e/zoetrope/proof.html`, `proof.tsx`, `strip-perf.spec.ts`; `playwright.config` (new projects `zoetrope` and `webkit-zoetrope` with `testDir: './e2e/zoetrope'`; `testIgnore` for that folder in `chromium`; `trace: 'on'` for the WebKit proof run, because the current policy keeps traces of failures only)
  - 500 batches, 2,000 pictures at the real thumbnail width of 1,536 px, clips mixed in. Scripted drag across 60 pictures at 4x CPU throttle; record frame intervals, long tasks, mounted slits and decoded image memory.
  - Accept: R6 met in Chromium; WebKit shows no visible stall in the recorded trace.
  - If it fails, in this order: animate `clip-path` and `transform` in place of `width`; replace the live greyscale filter with a small monochrome copy cached per thumbnail, so closed slits stay grey; reduce the window. If all three fail, stop and bring the numbers to the operator.
  - Covers: R6. Depends on: T0.1. → verify: `strip-perf.spec.ts` passes three times in a row on an idle machine, numbers noted here
- [x] **T0.3 The sentence with real-length prompts**
  - Files: new `web/src/zoetrope/desk/promptLead.ts`, `promptLead.test.ts`; proof page section
  - `promptLead(prompt)` returns the opening phrase and the rest; for an Ideogram caption it reads `high_level_description`; for anything else that is JSON it falls back to plain text.
  - Show 60, 600, 2,000 and 6,000 characters, a JSON caption, a prompt in another script, and a template with 30 words, at 1440, 1024 and 390 px, in both rooms.
  - Covers: R12, R33. Depends on: T0.2. → verify: unit (files); screenshots
- [x] **Checkpoint 0.** Show the operator the measured strip, the touch behaviour at phone width and the sentence screenshots. Go, adjust or stop. D4 is confirmed here.

## M1 Frame

- [x] **T1.1 Split `App.tsx`**
  - Files: `web/src/App.tsx`; new `web/src/app/useStudio.ts`, `web/src/app/AppDialogs.tsx`, `web/src/app/ClassicShell.tsx`
  - `useStudio()` owns the queries, derived model, ratio and duration, `useRollQueueSubmit`, and every handler now in `AppContent`. `AppDialogs` owns Story, Character card, confirms, key manager, Save template, Toast and Moderation notice. `ClassicShell` renders today's tree from them.
  - Tests edited here, and only for where code lives: `web/test/react18Patterns.test.ts` (model map and `useGenerate(modelById)`), `web/test/designSystemDrift.test.ts` (the two view-transition declarations and the owner inventory), `web/test/reactCompiler.test.ts` (add `useStudio.ts` and `ClassicShell.tsx` to the hot files). Each keeps the rule it checks.
  - Accept: a pure move. Every `App.*.test.tsx` passes unedited, `App.renderStability.test.tsx` included.
  - Covers: R37, R38. Depends on: Checkpoint 0. → verify: unit (web), static
- [x] **T1.2 The switch**
  - Files: new `web/src/lib/uiChoice.ts`, `web/src/lib/readerPosition.ts` and tests; new `web/src/zoetrope/Shell.tsx` (minimal: today's views and a "Back to the old look" button, filled in by T1.5); `web/src/components/Canvas/index.tsx`; `web/index.html`; `infra/docker/web.nginx.conf`; `web/src/hooks/useTheme.ts`; `web/test/useTheme.test.tsx`; `web/src/components/Sidebar/index.tsx`; `App.tsx`
  - `atelier.ui` in localStorage, default Classic. The inline bootstrap sets `data-ui` and the room before first paint; with "Follow the picture" it reuses the last tone. Both CSP copies get the new hash. The sidebar footer offers "Try the new look"; the new shell offers "Back to the old look".
  - Switching swaps the shell without a reload, so the query cache and store stay. `readerPosition` records scope, search, batch and tile before the swap; the arriving shell lands there instead of at the newest end, once. T2.1 reads the same record.
  - The new shell is a lazy chunk; the entry chunk grows by at most 2 KB compressed.
  - Accept: switching keeps draft, queue, view, search and, in both directions, a batch on an older page. Blocked storage falls back to Classic. No flash of the other look on reload.
  - Covers: R20, R37. Depends on: T1.1. → verify: unit (files), build, `switch.spec.ts` (new)
- [x] **T1.3 Type and tokens**
  - Files: new `web/public/fonts/AtelierDisplay-VF.woff2`, `AtelierText-VF.woff2`; `web/public/fonts/LICENSE-fonts.txt`; new `web/src/styles/zoetrope/tokens.css`, imported by `global.css`; new `web/test/zoetropeTokens.test.ts`
  - Subset builds of Imbue (weight 100 to 900, optical size) and Hanken Grotesk (300 to 700), OFL 1.1, renamed as the existing fonts are; check each upstream licence for a reserved name and record sources and the build recipe. Latin set as today, system fallback for other scripts.
  - Everything is scoped to `:root[data-ui='zoetrope']`, so `tokens.css` and its byte parity with the handoff stay untouched.
  - Accept: the test computes AA contrast for every text and control pair in both rooms and rejects any token with chroma.
  - Covers: R20, R21, R22. Depends on: T1.2. → verify: unit (files), `typeScale.test.ts`, `designSystemDrift.test.ts`, build
- [x] **T1.4 Shared pieces in the new look**
  - Files: `web/src/styles/{buttons,dialog,menuShell,field,switch,tabs,surface,sheet,disclosure,type}.module.css`, `Toast`, `OverflowMenu`, `StateView`, `DialogShell` stylesheets
  - Restyle through tokens; add a scoped rule only where shape differs. Empty and error states drop the etching and speak in large type. Errors carry a word and an icon, never colour alone.
  - Accept: every dialog, menu, sheet, toast, tooltip and field is checked at rest, hover, focus, disabled and busy, in both rooms.
  - Covers: R21, R22, R23. Depends on: T1.3. → verify: `overlays-look.spec.ts` (new, screenshots at 1440 and 390), existing overlay and anchor lanes green
- [x] **T1.5 Shell and top bar**
  - Files: `web/src/zoetrope/Shell.tsx`; new `TopBar.tsx`, `ScopeMenu.tsx`, `MenuSheet.tsx` with styles; `web/src/styles/global.css` (`--content-inset-left: 0`)
  - Hosts the current Canvas, Composer, Archive, Prompt Library and Text models as they are. Scope menu lists Unsorted, Pinned and collections with counts, or the archive's scopes inside the Archive. At phone width: name, scope, search, Menu.
  - Reuses `buildLibraryRows`, `scopeTitle`, `useUrlState`, `usePromptLibrary`, `useTextModelsEntry`. Keeps the skip link, the page `<h1>` and per-view error boundaries.
  - Accept: every current URL opens the same thing in both looks; Back and Forward work; access rules match.
  - Covers: R24, R27, R38. Depends on: T1.4. → verify: `navigation.spec.ts` (new)
- [x] **T1.6 Collections page**
  - Files: new `web/src/hooks/useCollectionRows.ts` (moved out of `Sidebar/index.tsx`, used by both); new `web/src/zoetrope/Collections/`; `web/src/store/atelier.ts`, `urlState.ts`, `lib/viewChrome.ts`, `lib/viewNav.ts` (view kind `collections`, `?view=collections`); `web/src/hooks/useClearAll.ts`, `web/src/api/history.ts`, `web/src/app/AppDialogs.tsx`, `web/test/archive.test.tsx`, `web/src/api/history.test.ts` (Archive all)
  - One strip per scope from its newest loaded page, fetched when the row nears the viewport. Create, rename, reorder by drag and keyboard, delete, counts, Archive all.
  - Archive all is destructive and today takes its scope from the current view, which on this page would mean every collection. The scope is captured when the dialog opens and passed to both its text and the request. `clearHistory` accepts only Unsorted, Pinned or a collection by type and throws on anything else at run time. It is offered where it is today: Unsorted and collections, not while searching.
  - Accept: archiving one collection from this page leaves every other scope and its running work untouched; `sidebarCollections.test.tsx` passes unedited. Classic opens Unsorted for the new URL.
  - Covers: R26. Depends on: T1.5. → verify: unit (files), `collections.spec.ts` (new)
- [x] **T1.7 Look-independent feed**
  - Files: `Canvas`, `Batch`, `tile/*` styles; `web/src/hooks/useComposerViewportInsets.ts` if the new frame needs it
  - The feed and Composer read correctly in the new palette without a sidebar.
  - Covers: R38. Depends on: T1.5. → verify: screenshots at four widths; all Classic lanes
- [x] **Ship point M1.** Milestone gate plus all Classic lanes, review, operator's call.

## M2 Strip

- [x] **T2.1 The strip with live history**
  - Files: new `web/src/zoetrope/strip/Strip.tsx`, `useStripItems.ts`, `useStripFollow.ts` with tests; `store/atelier.ts` (strip anchor per scope, seeded from `readerPosition`); `Shell.tsx`
  - Consumes `useHistory(view, q)` (already oldest first) and the store's `followAnchorId`. Windowed mounting, older-page loading and Retry, "newer pictures" button, placeholder data while a scope loads, page trimming through `hooks/historyRetention.ts` only when the reader rests at the newest end.
  - The feed's follow signal also fires for other sources, so the strip follows only batch ids this tab submitted.
  - One tab stop with arrow keys inside, each slit named by picture and prompt opening; the open batch is announced once when the strip settles.
  - Accept: R3 and R4 hold in tests that insert, prepend and remove during rest, drag and momentum.
  - Covers: R1, R2, R3, R4, R5, R6. Depends on: M1. → verify: unit (files), `strip.spec.ts`, `strip-perf.spec.ts` on the live component
- [x] **T2.2 What a slit can hold**
  - Files: new `web/src/hooks/useTileMedia.ts` (moved out of `ImageTile`, used by both); new `web/src/zoetrope/strip/Slit*.tsx`; reuse `ClipFrame`, `TilePlaceholder`'s readouts and cancel, `lib/stepEta.ts`
  - Thumbnail through `useCachedMedia`, original as fallback, Retry. No download starts for slits passed at speed. Rendering, queued, failed, removed and clip states.
  - Accept: a batch finishing while open or as a slit never changes its neighbours' positions beyond its own opening.
  - Covers: R1, R9, R10. Depends on: T2.1. → verify: `ImageTile` tests unedited, `strip-states.spec.ts`
- [x] **T2.3 Batch row and read-only sentence**
  - Files: new `web/src/hooks/useBatchActions.ts` (moved out of `Batch/index.tsx`, used by both); new `web/src/zoetrope/desk/BatchRow.tsx`, `Sentence.tsx`
  - Reuses `BatchOverflowMenu`, `MovePopover`, `Moss/Review`, `BatchPrompt`, `useTogglePin`, `useArchiveUndoToast`. After a removal, focus and strip go to the next batch, else the previous, else the empty frame; Undo returns to the restored one.
  - `BatchPrompt` gains a separate stored text, so the card opens and Copy works whenever what is shown differs from what is stored. Classic passes one text and is unchanged.
  - The current Composer stays docked in its collapsed bar until M3.
  - Covers: R7, R12. Depends on: T2.2. → verify: `Batch` tests unedited, `batch-row.spec.ts`
- [x] **T2.4 Room tone**
  - Files: new `web/src/zoetrope/room/tone.ts`, `useRoom.ts` with tests; `useTheme.ts`
  - Mean brightness from a 16 by 16 sample of the cached thumbnail, remembered per tile for the session. A band around the threshold prevents flicker between similar pictures. No sample yet means no change.
  - Accept: a held arrow key across alternating black and white batches produces at most one change per second.
  - Covers: R20. Depends on: T2.1. → verify: unit (files) with fake timers, `room.spec.ts`
- [x] **T2.5 Viewer**
  - Files: `web/src/components/Lightbox/*` (scoped styles, opener by tile id); `Shell.tsx`
  - The picture grows from its slit and returns to it. All viewer logic stays.
  - The viewer has no Tell story or Character card today; they exist only on feed tiles. Add both as optional props with the feed's own conditions (moved to `useBatchActions` in T2.3). Classic does not pass them.
  - Accept: closing after stepping to another picture lands the strip on that picture; a batch archived from the viewer hands on as in T2.3.
  - Covers: R8. Depends on: T2.3. → verify: every `Lightbox.*.test.tsx` unedited, `viewer.spec.ts`
- [x] **T2.6 Line up**
  - Files: `web/src/components/Canvas/*` (a `lineup` presentation: prompt left, pictures centre, facts right); `store/atelier.ts`, `urlState.ts` (`layout=lines`)
  - Same virtualizer, anchoring, retention, seen marks and removals as today. Choosing a picture sets the strip anchor and leaves Line up; choosing a batch's actions does not.
  - Covers: R25. Depends on: T2.3. → verify: `Canvas` tests unedited, `lineup.spec.ts`, Classic `chromium` feed specs
- [x] **Ship point M2.**

## M3 Desk

- [x] **T3.1 The roll behind the sentence**
  - Files: new `web/src/lib/sentence.ts` and tests; `web/src/store/atelier.ts` (`draft.roll?: { templateId: string | null; seed: number; locks: readonly WordLock[] }`); `web/src/lib/promptResolver.ts` (export the raw-token helpers); `web/src/lib/composerPrompt.ts` (storage v2, v1 still read)
  - `sentenceParts(body, library, roll)` splits a resolved prompt into plain text, words (occurrence key, list, option) and AI-fill instructions, on top of `resolveText`. It returns parts only when they join back to the resolver's own text; otherwise one plain part.
  - `matchBatchRoll(batch, library)` rebuilds a batch's words from its stored template, seed and pins, matches the text around AI fills in order, and returns null on any difference.
  - `draft.prompt` stays the raw text the person edits. A manual edit clears `templateId` and keeps the seed.
  - A lock names a place in the raw text (list, subject, and which raw token it is), not the resolver's positional key, which shifts when a `{{random}}` branch appears or an earlier word is edited. Before each resolve, locks are turned into that roll's pins with the resolver's own raw-token mapping. A lock in a branch that is not drawn sleeps and returns with it. After an edit, locks follow unchanged tokens; one that cannot be placed with certainty is dropped, and its word shows as unlocked.
  - Accept (properties, checked over generated templates with comments, `{{random}}`, dice, nested tokens, repeated lists and subjects): joined parts equal the resolver's text; same roll gives same parts; a library change after the fact yields plain text, never wrong words; in `{{random::{{var::hair}}::none}} then {{var::hair}}` a lock on the second word stays on it over 1,000 seeds, and after deleting the first.
  - Covers: R14, R15, R16. Depends on: M2. → verify: unit (files)
- [x] **T3.2 Generate what is shown**
  - Files: `web/src/hooks/useRollQueueSubmit.ts`; `web/src/lib/rollQueueSubmit/*`; `web/src/lib/resolveAiFillItem.ts`; `web/src/lib/rollQueuePersist.ts`; `web/src/store/atelier.ts` (`QueuedRoll.resolved?`); new `web/src/lib/commitRoll.ts` and tests
  - At the press, before any await, `commitRoll` freezes the shown text, its fixed passages and its AI-fill instructions, adds `provenance` when the raw text still equals the template's body, passes the locked image seed, and moves the draft to the next seed with only locked words kept. The hook takes this as an already resolved item: it skips `resolveComposerPrompt`, and `buildAiFillRequest` uses the frozen passages in place of resolving them again. Length checks, AI fill, Enhance and motion preparation stay. The mark travels with the item through requeue, Stop and reload; saved rolls without it behave as today.
  - MOSS and Ideogram layouts compare the prompt they were made for with the prompt being sent, so they are keyed by the frozen text.
  - Classic passes no draft and keeps today's path.
  - Accept: ten rapid presses send ten items, each equal to what was on screen at its press; with fixed seeds and a list known to vary, the ten differ, while a one-option list or a fully locked prompt may repeat; a list value containing `{{var::…}}` is sent as shown, with and without an AI fill in the same prompt; Enhance, coalesced presses, requeue, Stop, Resume and reload keep each press's words; a library still loading blocks as today.
  - Covers: R13, R15, R16. Depends on: T3.1. → verify: all `useRollQueueSubmit.*.test.ts` unedited, new `useRollQueueSubmit.commit.test.ts`
- [x] **T3.3 Words**
  - Files: new `web/src/zoetrope/desk/Word.tsx`, `WordMenu.tsx`; `web/src/lib/buildSweepRolls.ts`; reuse `PromptPicker/AxisDropdown.tsx`, `evaluateAxis`
  - Wheel, drag, arrows, click; previous and next shown on hover or focus without covering a picture; filter, blocked values with the reason, Lock, Queue one of each (more than 8 asks first). The sweep helper gains a form that takes raw text and an optional template id; without an id the queued rolls carry no template record. Its current signature and tests stay.
  - Announced as a spin button with its list name and value.
  - Covers: R14, R23. Depends on: T3.1. → verify: unit (files), `words.spec.ts` in both engines
- [x] **T3.4 Which sentence the desk shows**
  - Files: new `web/src/zoetrope/desk/deskSource.ts` and tests, `Desk.tsx`, `SentenceEditor.tsx`, `forkBatch.ts`
  - A small state machine for R11 with every transition tested. `forkBatch` copies prompt, model, ratio, count, stored references and words into the draft; a retired model or a deleted reference is reported, never silently replaced.
  - Before a fork overwrites a draft that holds text, that draft is offered back through an Undo toast.
  - Accept: a batch arriving between pointer down and click never changes what is sent.
  - Covers: R11, R12, R13, R17. Depends on: T3.2, T3.3. → verify: unit (files), `desk.spec.ts`
- [x] **T3.5 Settings line**
  - Files: new `web/src/zoetrope/desk/SettingsLine.tsx`; `Composer/ChipSelect.tsx`, `RatioChip.tsx`, `DurationChip.tsx` (a text appearance); `Moss/Composition.tsx`, `Moss/IdeogramComposition.tsx` (same)
  - Covers: R18. Depends on: T3.4. → verify: `ChipSelect`, `DurationChip`, `Moss` tests unedited, `settings-line.spec.ts`
- [x] **T3.6 Everything else the Composer does**
  - Files: new `web/src/hooks/useComposerController.ts` (moved out of `Composer/index.tsx`, used by both); new `web/src/zoetrope/desk/Tools.tsx`, `GenerateButton.tsx`, `QueueList.tsx`, `Readouts.tsx`
  - References, source still, motion prompt, back to image, Tell story, Enhance and its text-model note, queue with reorder and Undo, Stop, Resume, preparing and in-flight readouts, model errors, offline re-check, key dialog, limits.
  - The desk hosts the current `PromptPicker` popover unchanged until T5.2 replaces it, so templates, sweeps and Brainstorm never go missing (R38).
  - Keeps `id="atelier-composer"` for the skip link and `anchor-name: --atelier-composer` for toasts.
  - Accept: every message string in `Composer/index.tsx` has a place in the desk (checklist in the task's commit).
  - Covers: R19, R38. Depends on: T3.5. → verify: all `Composer.*` tests unedited, `composing.spec.ts`
- [x] **T3.7 The empty frame and hand-offs**
  - Files: new `web/src/zoetrope/strip/EmptyFrame.tsx`; `useEditFromTile`, `useAnimateFromTile`, `useExtendFromTile` (focus target only); `Shell.tsx` (the old Composer leaves the new look)
  - The frame takes the draft's ratio, shows its first reference, reads New or Draft, and accepts dropped images. Edit, Animate and Extend land there with the right field focused.
  - Covers: R11, R17, R19. Depends on: T3.6. → verify: `handoff.spec.ts`, `composer-typing` cases repeated for the desk in both engines
- [x] **Ship point M3.** From here the new look is meant for daily use. Ask the operator for a few days of real use before M5.

## M4 Archive, search, phone

- [x] **T4.1 Archive as a strip**
  - Files: new `web/src/zoetrope/ArchiveView.tsx`; `strip/useStripItems.ts` (archive source); reuse `useArchiveQuery`, `useRestore`, `usePermanentDelete`, `usePurgeArchive`
  - Days left come from `archivedAt` and the server's 30-day limit, which moves to `shared` as one constant used by both. Restoring or deleting moves on to the next picture. Fading never drops below what is needed to recognise the picture.
  - Covers: R28. Depends on: M3. → verify: `test/archive.test.tsx` unedited, api unit tests, `archive-strip.spec.ts`
- [x] **T4.2 Search and empty states**
  - Files: `TopBar.tsx`, `Strip.tsx`; reuse `q`, the 250 ms debounce and the URL
  - First run, empty collection, nothing pinned, no matches, load error, offline.
  - Covers: R24, R26. Depends on: T4.1. → verify: `search.spec.ts`
- [x] **T4.3 Phone, tablet and short windows**
  - Files: styles across `web/src/zoetrope/`; `useComposerViewportInsets.ts`
  - The desk stays above the keyboard with Generate reachable; swipe does not fight browser back; 360, 390, 768 and 1024 px, landscape at 390 px high, 1440 by 620, 1920; safe areas.
  - Covers: R27. Depends on: T4.2. → verify: `phone.spec.ts` in both engines. A real phone check by the operator is asked for at the ship point, because emulation does not cover the iOS keyboard.
- [x] **T4.4 Keyboard, screen reader and reduced motion pass**
  - Files: as found; `web/src/hooks/useKeyboard.ts` (new scope for the strip, arrows ignored in fields, menus and dialogs)
  - Accept: compose, generate, find, open, file, archive and restore work by keyboard alone; focus is never dropped to the page; reduced motion shows every state.
  - Covers: R2, R23. Depends on: T4.3. → verify: `keyboard.spec.ts`, `reduced-motion.spec.ts`
- [x] **Ship point M4.**

## M5 Prompt Library and Text models

- [x] **T5.1 Library frame**
  - Files: `web/src/components/PromptManager/index.tsx` and styles, `ManagedViewHeader`, `TabStrip`
  - Tabs as large type, resource list with New, Draft, reorder, delete, warning badges, counts. The draft store and its unsaved-work protection stay.
  - Covers: R30. Depends on: M4. → verify: `PromptManager/*.test.tsx` unedited
- [x] **T5.2 Templates as rolled sentences**
  - Files: new `web/src/zoetrope/library/TemplateRoll.tsx`; logic moved from `PromptPicker/index.tsx` into `web/src/hooks/useTemplateRoll.ts`, used by both; `BrainstormPhase`, `AdvancedSection`, `subjectDividers.ts`; `SaveTemplateDialog/index.tsx`, `PromptManager/draftStore.tsx`, `store/atelier.ts`, `app/useStudio.ts` (navigation into the library)
  - Roll again, Lock seed, Simulate, Stash and roll, Sweep, Copy, Use prompt, character count, subject groups. Up to four words as columns, more as rows. Use prompt hands template id, seed and locked words to the desk. From this task Reopen in picker and Save to templates arrive here in the new look, and the desk stops hosting the picker popover. The picker's roll and the library's selected template are separate state today: saving passes the created id on, and reopening passes template id, seed and words, to the library's selection and roll. Unsaved edits in the library are kept, and a clash asks first.
  - Covers: R31, R32, R33. Depends on: T5.1. → verify: `PromptPicker` tests unedited, `library-roll.spec.ts` with 3 and 40 words
- [x] **T5.3 Editing and reviews**
  - Files: `TemplateEditor`, `ListEditor`, `TemplateReview`, `ListReview`, `reviewParts` styles; `ListEditor` weight presentation
  - Weight 0 to 100 maps to type weight 100 to 900 on a curve, with the number beside it. Added text is heavier, removed text is struck.
  - Covers: R30, R31, R34. Depends on: T5.2. → verify: editor and review tests unedited, `webkit-rework` lane, new screenshots
- [x] **T5.4 Dimensions, checks and settings**
  - Files: `DimensionEditor`, `DimensionProposal`, `CoverageCard`, `DiagnosisCard`, `HelpPanel`, `SettingsPanel`, `ModelStepsSection`, `ModelResolutionSection`
  - Covers: R30, R35. Depends on: T5.3. → verify: their tests unedited, `library-dimensions.spec.ts`
- [x] **T5.5 Text models as sentences**
  - Files: `web/src/components/TextModels/*`
  - Shared setup, Your picks, Providers and the four dialogs. Inherited values are lighter and named as inherited. Effort keeps its real names.
  - Covers: R30, R36. Depends on: T5.1. → verify: `TextModels` tests unedited, Classic `text-models.spec.ts`, `text-models-look.spec.ts`
- [x] **Ship point M5.**

## M6 Choosing where a batch lands

- [x] **T6.1 API**
  - Files: `shared/src/index.ts` (`GenerateRequest.collectionId?`, `GenerateResponse.collectionId`), `api/src/routes/generate.schema.ts`, `api/src/routes/generate.ts`, `api/src/routes/generate.replay.ts`, `api/src/orchestrator/createBatch.ts`, their tests, `docs/architecture.md`
  - Ownership is checked in the transaction that inserts the row, as the template id is today. An unknown or foreign id stores null and answers null, with the same status and timing path as a deleted one. A replayed idempotency key answers with the stored batch's collection. Both acceptance paths always state where the batch is. No migration.
  - Accept: old clients that omit the field behave as today; a foreign id is indistinguishable from a missing one.
  - Covers: R40, R41. Depends on: M3. → verify: `bun run --cwd api test`, static
- [x] **T6.2 Web**
  - Files: `web/src/api/generate.ts`, `web/src/hooks/useGenerate.ts`, `useRollQueueSubmit.ts`, `web/src/hooks/useHistoryWorkRunning.ts`, `web/src/components/Composer/InFlightIndicator.tsx`, `useComposerController.ts`, new `web/src/hooks/useActiveWork.ts` and test, `web/src/lib/rollQueuePersist.ts`, `web/src/lib/historicalGeneration.ts`, `web/src/app/useStudio.ts`, `SettingsLine.tsx`
  - The destination is part of a press's bound settings, so queued rolls keep it through Stop and reload. `GenerateAcceptance` carries the server's answer, and the first cached row uses that answer, never the request; today the row is pinned to Unsorted. A server that does not answer the field is read as Unsorted. The view stays when the reader is already in that scope. A changed destination in the response shows one notice. Re-roll and Retry stay with their batch's collection.
  - `useActiveWork` counts running and queued pictures over every cached scope, each batch once, although Pinned and searches mirror it. It replaces the Unsorted-only reads behind the working state, the slot count and the queue count, in both looks.
  - Classic sends no destination and keeps landing in Unsorted.
  - Covers: R40, R41. Depends on: T6.1. → verify: `useGenerate` tests, new collection cases for press, queue, Enhance, replay and a collection deleted mid-queue; `useActiveWork` with collection-only work, mixed scopes and a pinned duplicate; `destination.spec.ts`
- [x] **Ship point M6.** The API ships with or before the web client that uses it.

## M7 Cutover

- [x] **T7.1 New look by default**
  - Files: `web/src/lib/uiChoice.ts`, `web/index.html`, `infra/docker/web.nginx.conf`
  - "Back to the old look" stays. The parity list below is walked item by item in the running app first.
  - Tests and fixtures written for Classic choose it explicitly before mounting `App` (`web/test/setup.ts`, `web/e2e/studio/studio.tsx`, the harness), so the new default does not break them. Fresh-storage tests check the default itself.
  - Covers: R37. Depends on: M1 to M6. → verify: milestone gate, all lanes, parity list complete
- [ ] **Ship point M7a.** Run in production until the operator says Classic can go.
- [ ] **T7.2 Replacement tests before removal**
  - Files: new and extended tests in `web/src/zoetrope/**`, `web/test/*`, `web/e2e/zoetrope/*`; the ledger in this file
  - The ledger lists every test, guard and fixture that imports or reads a file about to go, with the new test that covers the same behaviour, or the reason the behaviour is gone. Missing replacements are written now, while Classic still exists.
  - Covers: R39. Depends on: Ship point M7a. → verify: every ledger line filled; unit (web), both new lanes
- [ ] **T7.3 Remove Classic in one change**
  - Files: delete `ClassicShell`, `Sidebar`, the Composer view, the picker popover, `Etching` and its art, the old brand mark and fonts, `useSidebarCollapsed`, `useSidebarFocusChoreography`, `useComposerIdleYield`, `composerYield.ts`, `composerMotion.ts`, the switch and its strings; drop the `data-ui` scope so the new tokens become `web/src/styles/tokens.css`. In the same commit: `docs/handoff/` regenerated from the shipped UI, because `web/test/tokens.test.ts` compares the two byte for byte; the ledger's old tests removed; `designSystemDrift.test.ts` rewritten for the new rules (no chroma, no 3D transforms, touch floors, reduced motion, view-transition inventory); `reactCompiler.test.ts` and the other source guards pointed at the new owners; the browser projects renamed
  - Old storage keys are ignored and cleaned once.
  - Accept: no unreferenced export, asset, token or CSS class remains; bundle size compared with the base and noted here.
  - Covers: R39. Depends on: T7.2. → verify: static, unit (web), build, every lane, `rg` for each removed name
- [ ] **T7.4 Guides and pictures**
  - Files: `docs/web-conventions.md`, `docs/user-guide.md`, `docs/admin-guide.md`, `docs/getting-started.md`, `docs/native-anchors.md`, `docs/assets/*`, `README.md`, favicons and touch icon
  - Screenshots come from the mock rig with synthetic pictures, never from production.
  - Covers: R39. Depends on: T7.3. → verify: link check, public-repository scan
- [ ] **T7.5 Final measurement**
  - Strip performance, first paint and bundle size against the base commit, on the same machine.
  - Covers: R6, R39. Depends on: T7.4. → verify: numbers noted here
- [ ] **T7.6 Ship point M7b.**

---

## Parity list

Walked in the running app at T7.1. Each line must work in the new look; the task is where it is built.

The last column names the browser specs in `web/e2e/zoetrope`. It combines the milestone walks with targeted cutover checks against the running app and synthetic services. Phone checks used browser emulation.

| Today | In the new look | Task | Running check |
|---|---|---|---|
| Unsorted, Pinned, collections, counts | Scope menu, Collections | T1.5, T1.6 | Opened each scope and checked the selected row and counts on desktop and phone. (`navigation`, `collections`) |
| Create, rename, reorder, delete a collection | Collections | T1.6 | Created, renamed, moved by drag and keyboard, cancelled an edit by touch and deleted. (`collections`) |
| Archive all for a scope | Collections | T1.6 | Changed history during confirmation. Only the captured scope was archived. (`collections`) |
| History rail, unpin from the rail | Strip, Line up | T2.1, T2.6 | Pinned and unpinned from Line up, then returned to the older strip picture. (`lineup`, `batch-row`) |
| Search prompts, shareable URLs | Top bar | T4.2 | Opened and cleared shared searches and returned to the matching picture. (`search`, `phone`) |
| Jump to latest, refresh error, end of history | Strip | T2.1 | Jumped to newer pictures, retried older pages and retried a failed refresh at the oldest picture without moving. (`strip`, `session-parity`) |
| Models and backends readout, API keys, theme | Top bar menu, settings line | T1.5, T3.5 | Checked three models, two backends, API keys and both room tones. (`details-parity`, `navigation`, `room`) |
| Copy prompt, Re-roll, Move, Archive, Pin | Batch row | T2.3 | Copied the stored caption, rolled again, moved, archived and toggled the pin. (`batch-row`, `destination`) |
| More: Review MOSS or Ideogram images, Reopen in picker, Save to templates, Show full prompt | Batch row | T2.3, T5.2 | Reviewed both models, reopened the roll, saved a template and read the complete caption. (`composition-parity`, `library-roll`, `batch-row`) |
| More: Play, Download, Extend, Discard tail of a sequence; Cancel story | Batch row | T2.3 | Played and downloaded the master clip, extended, confirmed the tail and stopped the displayed story. (`sequence-actions`, `handoff`) |
| "Rolled from" and collection labels on a batch | Batch row | T2.3 | Checked roll name and seed, then the collection on changing scope. (`details-parity`) |
| Tile: Edit, Animate, Extend, Tell story, Character card, Download, Archive, Expand | Viewer; the front picture's own row on hover, focus or touch | T2.2, T2.5 | Used photo and clip actions with pointer, touch and keyboard. Checked focus on return. (`front-actions`, `viewer`, `handoff`) |
| Loading: queue place, steps, refine pass, time left, elapsed, preview, cancel | Slit | T2.2 | Checked queue position, elapsed time, step and refine estimates, preview through decode and cancellation. (`strip-states`) |
| Failed: reason, Retry, Dismiss. Media: Retry | Slit | T2.2 | Retried a failure, dismissed another and reloaded a failed image without submitting. (`strip-states`) |
| Clips: poster, autoplay rules, pause behind viewer | Front picture | T2.2 | Checked poster contrast and front-only playback under the viewer and in a hidden tab. (`strip-states`, `room`) |
| Viewer: step, swipe, zoom, pan, size, references, master playback, delete variants | Viewer | T2.5 | Stepped, zoomed, panned and fit, opened references and played the master. Checked swipe in Chromium and keyboard navigation in both engines. Archived with Undo. In the archive viewer, confirmed permanent deletion of the selected id and keyboard focus on its surviving sibling. (`viewer`, `viewer-input`, `viewer-archive`, `sequence-actions`, `archive-strip`) |
| Archived toast with Undo, focus after removal | Everywhere | T2.3 | Removed middle and final batches, followed focus and undid to the exact picture. (`batch-row`, `archive-strip`) |
| Prompt field: tokens, limits, shortcuts, saved draft, IME | Sentence editor | T3.4 | Restored tokens and selection, held submit during composition and accepted exactly 6,000 characters. (`desk`, `composing`, `details-parity`) |
| Templates picker, words, subjects, pins, coherence reasons | Desk words, Prompt Library | T3.3, T5.2 | Separated scene and subject locks on one list, filtered choices and checked a blocked choice’s reason. (`words`, `library-roll`) |
| Lock seed, Re-roll, Simulate, Stash and roll, Sweep, Brainstorm, Copy preview | Prompt Library | T5.2 | Kept the seed, simulated, copied the exact preview, stashed, swept and queued streamed ideas. (`library-roll`, `queue-parity`) |
| Roll queue: list, reorder, remove, clear with Undo, Stop, Resume, 60-batch limit, uncertain submission | Desk | T3.6 | Reordered, removed, cleared and undid. Stopped and resumed. Simulated the server’s 60-batch refusal and a lost response, checking for duplicates. (`composing`, `queue-parity`, `destination`) |
| Enhance: its button, shortcut, progress and text-model note | Desk | T3.6 | Used both Enhance shortcuts and button paths, checked missing writer feedback and typed through a delayed reply. (`desk`, `composing`, `desk-return`) |
| Model menu: Local, Cloud, offline re-check, key needed | Settings line | T3.5 | Selected model families, rechecked an offline host and opened the missing-key dialog. (`settings-line`) |
| Ratio, count, clip length | Settings line | T3.5 | Checked ratio and count on the next press and supported clip lengths in motion mode. (`settings-line`) |
| MOSS and Ideogram composition, preview, boxes | Settings line, same dialogs | T3.5 | Cleared existing boxes, previewed, edited and checked the coordinates sent for both models. (`composition-parity`) |
| References: attach, paste, drop, replace, remove, errors, limits | Desk, empty frame | T3.6, T3.7 | Attached, pasted, dropped and removed. Replaced only the last of four, then checked unavailable references. (`composing`, `details-parity`, `desk`) |
| Source still, motion prompt, back to image, Tell story | Desk | T3.6 | Kept the source visible while editing motion, returned to images and followed the chosen story. (`handoff`, `desk-fork`, `settings-line`) |
| Moderation notice, text-model note, all toasts | Shared | T1.4, T3.6 | Opened moderation details and writer help, checked notices and returned focus to the opener. (`strip-choice`, `library-health`, `overlays-look`) |
| Archive: scopes, open, restore, delete, empty, full prompt | Archive strip | T4.1 | Switched scopes, viewed the full caption, restored, deleted and checked the reach of Empty archive. (`archive-strip`) |
| Prompt Library: four tabs, reviews, coverage, diagnosis, proposals, help, notes | Prompt Library | T5.1 to T5.4 | Walked the four tabs, opened coverage and diagnosis, reviewed edits and proposals and checked notes and help. (`library-health`, `library-review`, `library-dimensions`, `library-roll`) |
| Text models: three tabs, dialogs, tests, locks, effort | Text models | T5.5 | Walked three tabs and four dialogs, checked Always, chose effort and exercised saved provider and model tests. (`text-models-look`, `details-parity`) |
| Session change, load errors, per-area recovery, other tabs in step | Shell | T1.1, T1.5 | Recovered startup and area errors, changed session with a draft and synchronized a pin across two tabs. (`session-parity`, `search`, `library-health`) |

## Risks

| Risk | What contains it |
|---|---|
| Opening and closing slits stutters on real hardware | M0 decides before anything is built on it, with three fallbacks and a stop |
| A paid request differs from what was on screen | T3.1 and T3.2 are property-tested; frozen at the press; the submit hook's own tests stay unedited |
| Splitting `App`, `Composer` and `Batch` breaks Classic | Moves only, one file per task, existing tests unedited, Classic lanes at M1 |
| Long prompts make the desk look nothing like the mockup | Checkpoint 0 shows it with real lengths first |
| Two looks at once double the upkeep | One shared layer, few scoped rules, and T7.3 deletes Classic |
| `main` moves under a long project | Fetch and merge `main` before each task and ship point |
| Production trouble after a ship | The switch goes back in one click; the overlay pin goes back to the previous commit |

## Working notes

- Each task is its own commit on a branch from fresh `main`, one branch per milestone, squash-merged by the established ship sequence. Shipping needs the operator's word each time.
- Moves and restyles are separate commits, so a review can tell them apart.
- Claude implements. A task may go to an `implementer` with its text, the global constraints and `path:line` edit sites.
- This plan and its spec are committed although their folders are gitignored; edits to them show up in `git status` as usual. The mockup folder is ignored: copy it into a new checkout first.

## Test ledger (filled in T7.2)

### Preparation before the production trial

The private inventory at `86cff18` covers 142 files and 1,649 test declarations. It links 1,527 declarations to possible successors and proposes retirement reasons for 66. Of the 80 still open, 24 have partial matches and 56 have no match. A match still needs a behavior check. These are draft decisions. T7.2 depends on the production trial and remains open.

- Keep all six Canvas scroll checks unchanged. The phone path still distinguishes a reader scroll from a programmatic one. Only the old desktop Composer yield events are candidates for removal. All six checks passed. Seven room and theme tests passed with 59 assertions.
- In the offline Archive fixture, the list returned two pictures but the scope menu reported zero. The fixture now derives the collection summary from the same surviving pictures. Both browsers showed two before Restore and one afterward. A failed thumbnail switched to the original after one cache read.
- In Chromium and WebKit the four focused Archive cases passed, eight passes in two groups of 8.2 and 22 seconds. The other cases cover keyboard return from the viewer, selection after leaving Archive during a failed restore and video poster reuse. Two retry cases also passed in both engines in 16.1 seconds. Scoped lint and types passed after fixing an unbound fetch callback in the fixture.
- The proposals are isolated from the application. Keep Classic and the switch through production use. No production trial or independent acceptance of the proposals has taken place.

## Measurements

### M0, 2026-12-22

- Base `eaf909a` differs from `a9a98a5` only by this plan and the spec. Saved the unmodified production build for T7.5. Bun 1.4.5, CSP verified, entry JS 448,966 bytes (158.02 kB gzip).
- T0.1 passed 12 tests with 2,003 assertions. Checked all five ratios at counts 1 to 4, side taps at 360, 390 and 768 px, and reader stability during rest, drag and momentum. A failing equality check exposed fractional drift when an absolute index changed. Keeping the signed fraction and interpolating directly from it fixed both position and width without relaxing the assertions.
- Operating decision for this run: the operator authorised milestone merges after checks and independent review, with no production deployment. Use the supplied isolated checkout throughout. Decide the checkpoints locally, documenting the limits of local evidence. No live renders.

#### T0.2 proof

- Adopted the design consultation's variable taper for wide stages, stable short rows and deferral of arrivals between two interpolating neighbours. Kept the whole front picture tappable, with at least 44 px of space on **both** sides even at an end. Touch-capable laptops keep desktop dimensions. The event pointer type selects tap or individual slit behaviour. Added regressions for these decisions (15 strip tests, 2,564 assertions total).
- An initial 16.8 ms p95 and identical maximum came from timestamps quantised in 100 µs steps. Cross-origin isolation on the Chromium proof document alone gave 5 µs steps. No frames removed and the 16.7 ms bound is unchanged. The touch test compares widths by integer cross multiplication because 70% of 360 is exactly 252.
- Three consecutive serial runs per engine, 1440 × 900. Before the series the CPU was 91% idle for Chromium and 83% for WebKit. Each run crossed all 60 picture boundaries from tile 960 to 1020, over 500 batches of four, including 167 silent clips. Synthetic studio artwork encoded at 1536 × 1536 with individual object URLs. All runs had 60 mounted slits and 60 loaded thumbnails throughout. The intrinsic RGBA estimate was 540 MiB including posters, excluding decoder caches and video buffers. This is a working set estimate, not measured process memory.

| Engine | p95 ms | Maximum ms | Intervals per run | Tasks over 50 ms |
|---|---|---|---|---|
| Chromium at 4× | 16.67 / 16.67 / 16.67 | 16.67 / 16.67 / 16.67 | 247 / 247 / 247 | 0 / 0 / 0 |
| WebKit | 26 / 27 / 26 | 50 / 53 / 51 | 246 / 246 / 246 | Observer unavailable |

- Inspected all three WebKit screencasts. The strip advanced through the drag without a visible stall. Each maximum was the second interval, with no later interval above 37 ms. The recorded frames are coarser than the interval log. Keep the width driver and repeat on the integrated component at T2.1.
- Touch emulation passed in both engines for each of 360, 390 and 768 px. Tested one step from each side and the front activation target, including letterboxed space, with screenshots. The proof records activation, the viewer comes at T2.5.

#### T0.3 and checkpoint 0

- **Go. Confirm D4 and proceed alongside Classic (D1).** The bounded strip and prompt proof meet the checkpoint criteria. The real strip must repeat R6 at T2.1. The proof uses synthetic media and layout stand-ins for the surrounding controls. No live generation, physical phone test or production deployment.
- Used the planned self-hosted fonts for the proof, bringing the two T1.3 assets and licence record forward. Verified family names, Latin subsets and axis limits. Classic loads neither. Keep display type for short prompts. For long prompts prefer a sentence or clause outside tokens, with reading-size text below. Balance the opening across lines, keep Show full prompt in a reserved row, and give long templates a separate word list. Keep the stored JSON intact behind the caption.
- Four prompt tests passed with 63 assertions. Inspected 84 sentence screenshots across Chromium and WebKit, seven samples per room at 1440 × 900, 1024 × 768 and 390 × 844. Settings stayed fixed, text cleared batch actions and every clipped sample opened its full text. Both rooms now assert computed colours after a selector collision kept the first light pass dark. Check line boxes again when fonts finish loading. Ink overflow alone incorrectly offered Show full prompt, including on phone WebKit.
- Static checks, 3,508 web tests (28,366 assertions), build and CSP passed. Both new browser lanes passed 8/8. One earlier Chromium screenshot case timed out under CPU saturation. Reran the lane idle with the original timeout. The final change was confined to the proof's clipping measurement. Rechecked static and both full browser lanes. The Classic entry JS remained byte-identical. No shared application files changed.

#### Checkpoint 0, review corrections

- The first independent review rejected two parts of the proof. Moving the 60-node window could move a picture on a wide stage, and prompts just under 190 characters could show less than longer text. Corrected both before proceeding. The initial incomplete review dispatch was cancelled and excluded.
- T0.1 now sizes each side from the viewport and true distances to history ends. With 2,000 single-picture batches at 2560 × 1440, moving the slice start from 1938 to 1940 with tile 1978 in front previously changed its 3:4 left edge from 1040 to 1258.23 px. It stays at 1040 px. Driver sweeps in both directions at 1920 and 2560 px bound movement of every overlapping slit to under 0.1 px across half-step boundaries for 9:16, 3:4 and square pictures. Wheel input uses the dominant axis and one 100 px notch steps a picture. 17 strip tests passed with 2,590 assertions.
- T0.2 now requires all 60 posters or pictures to be loaded at every sample. Repeated the 60-picture drag three consecutive times per engine with 89% and 90% CPU idle at the respective starts. All six held 60 nodes, 60 loaded, 540 MiB estimated. Chromium at 4× recorded 247 intervals per run, p95 and maximum 16.67 ms each time, zero long tasks. WebKit recorded 247, 247 and 246 intervals, p95 27, 27 and 25 ms and maxima 52, 52 and 51 ms. No interval after the second exceeded 33 ms. The three recorded traces showed no visible stall. WebKit lacks the long-task observer.
- T0.3 now splits after at most 80 weighted characters where a boundary is available. Single inch marks and unpaired brackets leave later boundaries usable. Five unit tests passed with 78 assertions. Added 120 and 190 character cases and a 50-word caption. The 190-character example uses two type sizes and fits in full at both desktop widths. At 390 px the overflow action reveals the complete prompt.
- Inspected all 120 sentence captures in the extended matrix. All six room and viewport cases passed in each engine. WebKit's mobile emulation refused a mouse-wheel input. Kept all touch checks on mobile and moved the wheel test to a touch-capable desktop context in both engines. The standalone WebKit wheel check passed.
- **Checkpoint confirmed.** Static checks, 3,511 web tests (28,410 assertions), production build and CSP passed. After isolating the desktop wheel fixture, rechecked static and both full proof projects. Chromium and WebKit each passed 9/9. The base and proof builds share byte-identical JS and CSS. The entry is 158,021 bytes gzip and all initially linked JS totals 308,260 bytes gzip.

#### Checkpoint 0, history changes and medium-sized scopes

- Round two confirmed the six earlier corrections and rejected two further geometry cases. Reproduced both in tests before fixing them. Continued to independent confirmation under the instruction to decide each checkpoint and require a passing review before merge.
- T0.1 uses the available pictures to compute the row extent. In a 22-picture collection at 2560 × 640 the last step moved a 3:4 front by 887.52 px and left the first slit 364.28 px from the edge. Now the step is 41.60 px and the slit is at the 44 px margin. Checked every front of every length from 5 through 60 at 1440, 1920, 2560 and 3840 px. No step exceeded one closed picture plus the batch gap.
- With 2,000 single-picture batches at the same width, adding 100 older pictures previously exposed 818 px on the right. Adding 24 newer pictures exposed 752 px on the left. The driver now sizes the exposed side around the held reader. Tested both edges after 100 older and 8, 24 and 100 newer pictures at all four widths. The browser proof now checks actual replacements in both directions at 2560 × 1440. In both engines the front rectangle was unchanged and both outer slits reached the stage edges. Inspected all four screenshots.
- T0.3 keeps number and time punctuation inside the phrase, including `2,000` and `10:45`. Retained breaks in scripts without spaces. All three new regression tests failed on the previous code. The revised focused suite passed 25 tests with 29,935 assertions.
- T0.2 passed three consecutive drags per engine at 1440 × 900. CPU idle at the starts was 84% and 85%. Each run recorded 246 intervals, 60 mounted, 60 loaded and an estimated 540 MiB. Chromium at 4× recorded p95 16.67 ms throughout, maxima 16.67, 33.335 and 16.67 ms and no long tasks. WebKit p95 was 26 ms throughout with maxima 58, 54 and 53 ms at the second interval and no subsequent interval over 33 ms. The observer remains unavailable there. Inspected all three traces with no visible stall during the drag.
- **Checkpoint decision remains go.** Typecheck and lint passed. Web tests passed 3,514/3,514 with 55,677 assertions. Build and CSP passed with the same application JS and CSS as the saved base. Chromium and WebKit passed 11/11 apiece. All 120 desk regions matched the previously inspected captures pixel for pixel. No Classic application code changed.

- M0 independent confirmation approved the complete proof after three rounds. The final report required a summary length correction. Findings, observation and verdict were identical after validation. The reviewed source tree and the squash merge in `700dd3a` match exactly. Betterleaks and static analysis completed without findings. The one optional typography observation concerns a full stop after exactly 32 Japanese characters. Reproduced it with no text loss and scheduled the fix with the first live sentence in T2.3.

### M1 frame

#### T1.1 shared studio and Classic

- Kept the shared hook above the shell and dialogs so they see the same history, model map, queue, handlers and modal state. Moved the existing JSX into the two consumers. Updated the three source inventories and added all three extracted files to compiler coverage. The transition guard caught an old comment quoting the JSX tag inside the new hook. Corrected its description of the owner and kept the guard. All 34 design drift tests then passed.
- The production build and CSP passed. Compared the saved base and split build using the same offline session fixture at 1440 × 900, 1024 × 768, 768 × 1024 and 390 × 844. All four viewport screenshots matched exactly, as did the sidebar, scroller, tile and composer rectangles. The capture waits for document animations to finish. An initial capture also waited for scroll-driven edge fades that cannot finish on a stationary page, so it timed out.
- Measured the intermediate entry at 160,663 bytes gzip, up 2,642. The T1.2 limit applies to the completed switch. Keep the 158,021 byte baseline.
- Typecheck and lint passed. The full web rerun passed 3,517 tests and 55,694 assertions across 310 files. Verified against the list and Git object IDs from before the move that all 12 App test files ran unchanged, including render stability.

#### T1.2 switching and first paint

- The studio keeps the cache, draft and queue mounted. An in-memory handoff gives the arriving canvas its first window, then aligns the matching tile once. Each switch saves the look locally. The bootstrap and hook resolve the room from an explicit choice, the last followed tone, or the Classic preference and system setting. Follow will sample the picture in M2.
- Adopted the design review's footer placement and keyboard focus return. Kept the specified Classic fallback when storage is blocked. The error appears visually and in the assertive live region. A first browser check matched both copies at once. The test now requires each independently. Corrected a test double that lint flagged for spreading a class instance.
- Static checks, 68 focused tests (178 assertions), build and both CSP hashes passed. The switch suite passed 5/5 in each engine, including a 140-batch search across five pages at 1440 and 390 px, changing looks in both directions, a pinned scope reload, the inline bootstrap before the app starts and blocked storage.
- The lazy shell split shared modules out of the entry. The final T1.2 entry is 107,410 bytes gzip (50,611 below the base, within the 2 KB growth limit). Initially linked JS totals 315,104 bytes gzip, up 6,844. Linked styles grew by 4,779 bytes gzip. Track both again when the frame is complete.

#### T1.3 type and colour

- Used the two subsets brought forward for T0.3. Atelier Display is 60,220 bytes and Atelier Text 34,312. The font licence records the source files, checksums, axis limits, name checks and subsetting recipe. Both mirror the existing Latin range, with system fallback. The original theme tokens and handoff remain unchanged.
- Adopted the reviewed monochrome palette. The room and inverse surfaces each resolve their own text, controls and status aliases. The smallest ratios occur against the soft surface. Third ink measures 5.816:1 in black and 5.100:1 in white. Control edges measure 4.101:1 and 3.572:1 respectively. Text is tested at 4.5:1 even at display sizes. Dividers are decorative.
- The initial test applied parent and child selectors together in file order. It now resolves the parent first, then the inverse child. Corrected the range comparison's type. The final focused run passed 49 tests and 2,397 assertions across tokens, handoff parity, type scale, breakpoints and design drift. Typecheck, focused lint, production build and CSP passed.

#### T1.4 shared controls and overlays

- Adopted inverse menus and tooltips, room-coloured dialogs with control edges and a 78% veil, hollow destructive actions, bold errors with a symbol, 44 px state headings (32 on phones) and full-contrast pending actions. Reused the field edge, type roles, disclosure tracks, surface lifecycles, keyboard scopes, motion and reduced-motion rules. DialogShell uses the shared dialog stylesheet. The picker and full-prompt card have their own borders, so both owners also needed a scoped edge.
- The Save template button shrank 4.5 px when a request started on desktop and native disabling dropped focus. In the new look it now reserves the label width, keeps focus and uses the existing submission guard while busy. A held offline request verifies one submit across two presses, then failure with the typed name intact. The shared description form exposes its pending state for styling. No credentials entered and no real generation.
- Fixed the initial fixture's matching of module imports as API calls and its mounting of a closed Move popover. Verified switch hover and rest separately and used native Option+Tab in WebKit. The independent built-app check opened a batch menu and the key dialog at 1440 in white and 390 in black. The first phone click missed during drawer motion. Rechecked after verifying the button owned its centre point. The sheet reached 844 px exactly. These were local browser viewports.
- Typecheck, affected-file lint, 340 focused tests (3,590 assertions), build and CSP passed. The new suite passed 18/18 per engine, including a separate touch and reduced-motion pass per room. Inspected 140 captures of dialogs, menus, fields, confirmation, error, empty, toast, tooltip and busy states. Existing overlay and native-anchor suites passed serially with no baseline edits. Chromium 186/186 in 6.7 min, WebKit 165/165 in 5.8 min, Firefox 165/165 in 5.1 min.

#### T1.5 navigation

- Both shells use the same mounted-view implementation, scoped error recovery and access queries. Zoetrope uses the same scope rows, search state, URL coordinator, menu positioning, focus trap and dismissal. The feed heading remains its accessible name. The bar takes its visual place and WebKit capture role.
- Adopted the design review's 72 and 60 px bar, with a single phone breakpoint and 1024 and 1280 px container queries. The portalled menu reads the bar's action layout. A resize moves a visible Room panel into Menu and Escape returns to the available trigger. The room choices stay manual until T2.4.
- The type ramp check caught a font shorthand and lint caught an unnecessary optional-attribute fallback. Fixed both. Static checks, 157 focused tests (2,756 assertions) and build with CSP passed. Entry 107,906 gzip bytes, 50,115 below baseline. All initially linked JS 315,699 (+7,439), linked CSS +6,753.
- Navigation and switching passed 24/24 across Chromium and WebKit in 2.7 minutes, including nine URL round trips, access gates, Back and Forward, keyboard, search and room persistence. Reviewed 12 scope captures at 360, 390, 768, 1024, 1280 and 1440 px with a 64-character name. The production build on the offline fixture showed a 0 px left inset and 72/60 px bars at 1440/390. Checked six more captures and exercised search, both menus, motion and focus return.
- Rapid navigation can log React's skipped transition warning in development. It also occurred in Classic. Radio choices now batch close and navigation. The input guard still deliberately finishes a pending commit synchronously when a new press arrives. All destination and focus checks passed.

#### T1.6 Collections

- Adopted the reviewed page layout. Rows share Classic's collection mutations, announcements, drag and keyboard handlers. A 200 px intersection margin starts a row's history read. Its strip takes up to 16, 24 or 34 completed pictures from the newest loaded page, in reading order with newest at right. A picture opens its feed through the reader handoff. The manager clears search on entry and Back restores it. Classic normalizes the new URL to Unsorted. The existing navigation direction helper already delegates to the exhaustive feed classifier, now updated for Collections.
- Archive all captures the scope and name on open. The request boundary rejects managed views, missing filters and invalid sentinel ids before fetch. The dialog explains that unfinished batches are cancelled and their pictures deleted. On success, drop only batches known to belong to the scope before and after the write. Keep unrelated previews, progress and reader anchors and any later submission. Invalidate overlapping reads through the existing library coordinator.
- Typechecking found a missing rail branch and a mismatch between the copy and request types. Lint caught row ref ownership and an unreachable typed guard, so the refs now have owners in the shared hook and the runtime encoder validates unknown input. WebKit lost Rename focus to a deferred modal restoration in three instrumented runs. Navigation restores before the focus trap hands over to its trigger, and Escape looks up the remounted title. Browser assertions separately verify the visible toast and its unique live announcement.
- An extra lazy import moved shared modules into the entry (163,887 bytes gzip). Grouping the manager with its already lazy shell removes that extra request. Build and CSP passed with a 109,693 byte entry and an 8.88 kB gzip shell, absent from the startup HTML. Initially linked JS totals 317,509 (+9,249) and linked CSS is up 6,753.
- Static checks and 202 focused tests passed (2,519 assertions), including unchanged sidebar coverage. Both engines passed navigation and switching (24/24) and the corrected Collections suite (16/16, 55.8 s). The suite changes browser history while the dialog is open, verifies the only DELETE targets the captured collection, checks other scopes and exercises create, rename, cancel, delete, drag, keyboard and menu reorder. Reviewed four long-name captures and eight production-build views using the local offline fixture at 1440 and 390 px.

#### T1.7 hosted feed and Composer

- The grid meets the bar's page margin. The sheet keeps its measured padding and paints dividers in the existing gaps. The live dock still owns the bottom inset. Picture edges stay within their old boxes and the pictures keep their colour.
- The first check assumed a closed desktop Composer. It opens expanded, so the test now verifies the prompt, presses Minimize and checks both footprints. Both rooms at 1440, 1024, 768 and 390 px passed in Chromium and WebKit (16/16, 41.3 s, 32 captures). The built app's separate local fixture initially responded to model warm-up with an HTML error and triggered the sign-in recovery path. Corrected the offline server's response format. Eight built-app checks measured zero horizontal overflow and zero offset from the wordmark, with dock widths 920, 920, 696 and 390 px.
- First gate before correcting scroll anchoring. Static, 3,529 web tests (56,150 assertions), build and CSP passed. Both new projects passed 57/57. The 2,000-picture proof measured 16.67 ms p95 and max in throttled Chromium with no long tasks. WebKit measured 27 ms p95 and 32 ms max. Both mounted 60 slits. Classic Chromium passed 764 with five engine-specific exclusions and one failure. On a return to the bottom during pagination the canvas reached 15,882 px, then finished 9,768 px short of the end. The rail stayed at the bottom. Kept the original test and its one-pixel limit.
- Reproduced by deferring the scroll notification until after the older page arrived. The fixture prepends 40 batches to the existing Unsorted batch. After fixing the new test's count and final id, both looks lost the newest picture in both engines. A pre-commit snapshot fixed those four cases. The original WebKit test exposed a second timing window, leaving a gap of 5,979 px. Gate remains open.

- A WebKit sweep returning to the end 0 to 33 ms after the response showed that a view transition can keep the earlier DOM live after React takes its snapshot. The former first row also gained 28 px when measured again. Both feeds now capture the old maximum before insertion or remeasurement and compare it with the latest scroll position before the virtualizer writes. The sweep passed 12/12 after the fix, including a recorded 21,804 to 21,832 px correction. Both original reader tests and both new look cases passed in both engines (8/8, 58.9 s). Lint caught the new test's void payload, now explicitly undefined.
- Under CPU saturation six unchanged Move tests timed out. Five reproduced alone. Inline cancel waited a microtask even with a reachable replacement button in the same open trap. Restore focus in the layout effect when connected and reachable, keeping the deferred path for inert targets. Under the same load all 24 passed (5.51 s) with unchanged assertions and time limits. Full typecheck, lint, 3,529 web tests across 313 files (56,140 assertions, 177.07 s), build and CSP passed. Entry 109,956 bytes gzip (48,065 below baseline), initially linked JS 317,769 (+9,509) and linked CSS +6,939. All JS +18,517, all CSS +9,912 and fonts +94,603.

- In the 390 px overlay test, the menu click at (195, 802) left the pointer on the confirmation button. The rest check was sampling its hover style. The test moves off the sheet and now also asserts the actual hover state before checking both sets of colours. Both projects passed 59/59. The throttled strip measured 16.67 ms p95 with no long tasks. The WebKit p95 was 28 ms.
- The Classic queue animation's first check began 519 ms after a click under saturation, missing the 380 ms entrance. Two tablet cases later expired at 30 s. Kept all timeouts and assertions. With CPU headroom all 765 applicable Chromium checks passed in 58.1 minutes, including the tablet pair at 24.1 and 23.6 s. Five cases target WebKit.
- A lost graphical session interrupted a file chooser and prevented twelve WebKit starts. Reconfirmed a clean launch and both affected checks after the session returned. Two WebKit runs also sampled transient opacity reversals in different viewer cases. Each trace showed a single CSS entrance. Both original checks passed on the next full run starting at 95% CPU idle.
- That run caught a 52.44 px vertical reversal during sidebar collapse (limit below 48). Six held presses of 140 ms reproduced it in WebKit. All readings had zero bottom gap. The empty dock shrank on pointer down before the click began widening the grid. The sidebar now asks the Composer to yield on the same click, using its existing draft and reachability guards. All six held presses passed after the change. The original motion check and a new regression for the held press with and without a draft passed on both engines (4/4, 23.3 s). Full gate repeated because this fix changes shared code.

- The next gate passed both Zoetrope projects (60 each), WebKit UI (306), Composer (17), plate (11) and rework (28). WebKit motion caught a 2 px lift after a tap closed the viewer. Paused the remaining queue between projects. On all three WebKit taps the restored frame matched focus-visible while hover was false and the input type was pointer. Chromium correctly showed no lift. The ring sits on the parent, so it now observes the same input guard as the frame. Six taps across both engines left the tile at rest. A subsequent key restored its ring and lift in both. The four original hover and tap checks passed in 19.6 s.
- After the pointer fix, static checks passed, 3,529 web tests passed across 313 files (56,143 assertions, 123.28 s), build and CSP passed. Entry JS 109,989 bytes gzip (48,032 below the control), initially linked JS 317,872 (+9,612), initially linked CSS +6,950. All JS +18,617, all CSS +9,923, fonts +94,603. Repeating all browser projects on the shared style change.

- After the tap fix all 82 applicable WebKit motion tests passed. Firefox and WebKit anchors passed 165 each, both Zoetrope lanes 60 each (60 mounted, throttled Chromium p95 and max 16.67 ms with no long tasks, WebKit p95 24 ms and max 27 ms). WebKit Composer, plate and rework passed 17, 11 and 28. Chromium passed 765 in 49.9 minutes. Checked the seven engine-specific exclusions individually against passes on their intended engine.
- WebKit UI passed 304/306. Two tablet token tests reached 30 s. The light trace was truncated. The dark trace reached its last focus check with no single interaction exceeding 1.31 s. The unchanged tablet cases passed in 24.3 and 24.7 s in the next full run. During that pair samples showed 5% and 0% CPU idle. That run passed 305/306, failing to focus Unsorted on Home after selecting the 50th collection at 844 by 390. The trace showed a transition cancelled by synchronous input. Holding history at precise transition boundaries also reproduced a focused row left outside the scrollport in four of twelve checks and two of thirty real keypresses.
- Home and End on the rail now reach its existing navigation handler directly, even during transition preparation. The next frame reveals the row only if it still owns focus. Other keys keep their existing handlers. Eighteen transition checks passed, then nine full-visibility checks. Six extra checks measured the actual Unsorted button against its scroller and verified the centre hit target, all passing. The original probes' first-button coordinate belonged to the Library header, so it is excluded from row measurements. No existing expectations, trace settings or timeouts changed.

- After the rail change, static, 3,529 unit tests (56,144 assertions, 182.70 s), build and CSP passed. WebKit UI passed the original landscape rail and both tablet cases (55.3, 27.1 and 21.8 s). The viewer toolbar test failed before decode. In the click trace the scroller changed from 42 to 3 px and the dock collapsed before the viewer opened. The queued Chromium proof passed 60/60 and the scheduler stopped between projects.
- A 300 ms held Expand press missed in both looks on both engines. Preserving the feed reserve through a primary button press lets the dock minimize on pointer down without moving the target before release. Pointer up, cancel or window blur resumes measurement. The four reproductions passed twice. Added an assertion that the reserve decreases afterwards. Those four and both original toolbar tests passed together (6/6 in 42.5 s). Repeating the milestone gate for the shared inset change.

- With the reserve fix, static checks passed. Five tests in Composer, ListEditor, SettingsPanel, PromptPicker and YourPicks exceeded the runner's 5 s timeout during saturation. The full run took 511.31 s with 3,524 passing. Waited for sustained CPU headroom. The same five files passed 257/257 (983 assertions, 14.16 s), then the whole suite passed 3,529/3,529 across 313 files (56,144 assertions, 130.85 s). Build and CSP passed. Entry JS 110,182 bytes gzip (47,839 below control), initially linked JS 318,184 (+9,924), initially linked CSS +6,950. All JS +18,929, all CSS +9,923, fonts +94,603.

- Both new browser lanes passed 62/62 including the held-button regressions. WebKit UI passed the viewer and rail cases, with two repeat tablet timeouts (304/306). The available trace ended during the fourth focus after 58 completed actions, max 1.012 s per action. No change to trace settings or checks. Composer, plate, rework and both anchor projects passed. The scheduler stopped between projects after WebKit anchors.
- WebKit motion passed 81 and missed the reference strip exit. All 47 recorded frames lacked the exit and the navigation keypress logged a synchronous transition cancellation. Reproduced by holding the viewer transition open through ArrowRight release. The guard treated release as a fresh action. It now lets horizontal arrow releases finish while a fresh keydown or Space release still interrupts. Added a unit check that failed before and passed after (12/12 including the existing guard tests). The held transition played through three native releases in WebKit. An initial Chromium probe exceeded the browser's own update deadline while tracing the held callback. Scheduling the release event in the page kept it inside preparation and showed the transition reaching ready. The original viewer check passed 6/6 in 26.0 s across both engines.

#### M1 gate, 2026-12-23

- Typecheck and lint passed. All 3,530 web tests passed across 313 files, 56,151 assertions in 124.42 s. Build passed in 2.50 s. CSP verification passed for the inline script, server policy, eleven meta directives and four secure headers.
- Gzip against the same Classic control. Entry JS 110,184 bytes (47,837 smaller), initially linked JS 318,224 (+9,964), initially linked CSS +6,950. All JS +18,970, all CSS +9,923 and fonts +94,603. The entry meets the 2 KB growth limit. The broader initial graph grew, recorded for cutover.
- All ten serial browser projects exited 0 in one run. 1,663 passed, zero failed. Matched each of the five Chromium and two WebKit project exclusions by test location to a pass in its required engine. No retries, timeout changes or assertion changes.
- Zoetrope Chromium 62 (6.2 min), WebKit 62 (2.6 min). The 2,000-picture proof mounted 60 in each. Fourfold CPU throttling in Chromium measured 16.67 ms p95 and max with no long tasks. WebKit measured 29 ms p95 and 32 ms max. WebKit does not report long tasks.
- Classic Chromium 765 (48.3 min), WebKit UI 306 (28.3 min), motion 82 (5 min), Composer 17 (40.2 s), plate 11 (10.7 s), rework 28 (1.5 min), WebKit anchors 165 (5.6 min), Firefox anchors 165 (4.9 min). The two tablet token tests took 13.6 and 13.2 s. The viewer exit and toolbar, rail navigation, tap, collapse and end-of-feed checks all passed.
- Browser checks used the local fixtures, including emulated touch. No live generation, physical phone test or deployment. Ship decision awaits independent review.

#### M1 review corrections, 2026-12-23

- The first review blocked shipping on newest-end recovery. Reproduced at 1440 × 900 with four square pictures per row and a draft. Switching widened the pictures and left the reader 132 px from the bottom in Chromium and 131 px in WebKit. Both exceeded the 80 px follow threshold. Canvas now checks the live gap at handoff. At the end it uses the next shell's normal bottom landing. Away from the end it still hands over a tile id and offset.
- Both engines also missed a row 50 px below the Collections scrollport. The 200 px preview margin now extends the page's scrolling region. Confirmed the far row stays unfetched, then loads before entering view. Updated the conventions for the model map, input modality and Classic view transition owners.
- The four new browser checks failed against the reviewed code. With the fixes both switch and collection suites passed 30/30 in 1.7 min. The end gap stayed within 1 px after each switch and a local fixture generation. Older-page search and draft recovery passed at 1440 and 390. A WebKit run logged a React transition cancellation during a synchronous update. The visibility, scroll and focus checks passed.

#### M1 gate after review corrections, 2026-12-23

- Typecheck and lint passed. Web tests passed 3,530/3,530 across 313 files with 56,151 assertions in 124.46 s. Build passed in 2.58 s. CSP verification passed for one inline script, one server policy, eleven meta directives and four secure headers.
- Gzip against the same control. Entry JS 110,185 bytes (47,836 smaller), initially linked JS 318,225 (+9,965), initially linked CSS +6,950. All JS +18,992, all CSS +9,923 and fonts +94,603.
- All ten serial browser projects exited 0 in a single run, 1,665 passed with zero failures or retries. Verified the same seven engine-specific exclusions by test location against the other engine. Zoetrope Chromium 63 (6.3 min), WebKit 63 (2.7 min). Classic Chromium 765 (48.5 min), WebKit UI 306 (28.2 min), motion 82 (5 min), Composer 17 (40.1 s), plate 11 (10.5 s), rework 28 (1.5 min), Firefox anchors 165 (4.9 min), WebKit anchors 165 (5.6 min).
- The strip proof crossed 61 pictures with 60 mounted and loaded throughout on both engines. Chromium at fourfold throttling recorded 247 frames, p95 and max 16.67 ms and no long tasks. WebKit recorded 246 frames, p95 28 ms, max 32 ms, no long-task API. All runs used local fixtures. No production deployment.

#### M1 ship decision

- Approved and merged in `f23f8af` after two rounds of independent review. The second round confirmed all three corrections and read all 78 files. Betterleaks and static analysis completed with zero findings. The reviewed tree and the squash merge match exactly. Classic remains the default. No deployment.
- Two minor observations carry into T2.1. Clearing an inherited search can unmount the focused field. Backing out when the lazy shell fails to load can overwrite an unconsumed reading position. Both belong in the handoff checks.

### M2 strip

- Keep D5. Line up opens at the newest end, oldest at the top. The strip opens on the newest picture with the empty frame to its right. A fresh generation from this tab will move to the first picture of that batch. A position from a switch or a Collections jump takes precedence over remembered scope positions.
- Design consultation chose a stable keyboard target, a 120 ms dwell for pointer selection of a sibling and three touch areas over the entire height. Reserve the collapsed dock footprint as the desk grows. Check 360 and 390 widths, short landscape, tablet and desktop. Keep the 60-picture proof alongside the live measurement.
- Starting geometry check on the merged driver. All 18 combinations of append or prepend, rest or drag or momentum, at 360, 768 and 1440 held the tile and fraction with under 0.01 px drift. Two separate probes exposed a window mismatch during a deferred arrival and a last-picture deletion selecting the empty cell before a surviving picture.

#### T2.1 live history, first integration

- M1 follow-ups both reproduced and passed after correction in both engines (4 failures then 4 passes). The inherited field stays open while focused. When the lazy shell fails, returning with no mounted feed preserves the unconsumed handoff. A normal switch from the end now overrides a remembered strip position once.
- Mounted the strip outside the keyed view transition and kept the shared error boundary, history, scroller and Composer. The driver reports the exact item window, including deferred insertion. A deletion prefers a real successor, then a real predecessor, then the empty frame. Positions use view, collection and trimmed search with up to 64 remembered in this tab. The feed highlight alone cannot trigger a follow. Only a fresh acceptance following an explicit press can do so. Manual movement stops following the outstanding queue.
- Browser inspection at 1440 × 900 and 390 × 844 used synthetic pictures in the running studio. ArrowLeft changed the front from the fourth to the third picture, x 812 to 659, width 491 to 463 to 491 over sampled frames. The small-screen check showed why the newer button needs its own 44 px target and a short label. Batch actions and sentence follow in T2.3.
- First Chromium pass exposed an extra cursor 60 read after retrying cursor 30. The page request used the mounted slice from before the prepend. Read the driver's live distance as well as the query's fetch state. Within 12 pictures, page while the request is idle. Both engines now read exactly 30 then 30 on retry and keep the front box fixed. The same test run verified that entering the older cell advances to the adjacent picture.
- The first live benchmark loaded 500 batches, 2,000 pictures and 167 clips through the real history query, with a playing front clip before the drag. Both engines crossed 61 pictures and held 60 mounted and decoded at 1,536 px, 540 MiB estimated. Chromium at fourfold throttling recorded 247 frames, p95 and max 16.67 ms, zero long tasks. WebKit recorded p95 27 ms and max 31 ms, no long-task API. The isolated control recorded 16.67 ms and 27 ms p95 respectively, with a 62 ms WebKit maximum.

#### T2.1 verification

- The first round trip from the strip to the viewer sometimes left the viewer open in Chromium. A focus trace reproduced it twice in three attempts. The tooltip for the automatically focused Close button consumed Escape. In Zoetrope only, mark that initial label dismissed. The normal tooltip hook rearms it on blur. Three consecutive keyboard runs returned to the original target after a single Escape.
- Typecheck and scoped lint passed. 159 unit tests in 14 files passed with 32,168 assertions. The strip and performance suites passed 24/24 across both engines in 1.9 minutes, including the scope switch through Classic, removal, local and remote arrivals, older-page retry and both phone widths.
- The live drag crossed pictures 960 through 1020, always 60 mounted and loaded, 540 MiB decoded. Chromium at 4× recorded 247 intervals, p95 and max 16.67 ms and no long tasks. WebKit recorded 246 intervals, p95 26 ms and max 33 ms. The long-task API is unavailable there. Repeat with the final media states and desk in the milestone gate.

#### T2.2 picture states

- Shared the thumbnail, original, decode and Retry path with ImageTile. Reused the progress clock, estimates, preview cleanup, cancellation guard and failure categories. Only the resting front mounts a video. A media retry costs no generation and uses the whole frame. Restarting a failed render takes an explicit press. A refused prompt has no retry.
- A manual check at 1440 × 900 and 360 × 740 showed the partial through widening slits, the refine count and the elapsed clock. Retry measured 72 × 44 and Dismiss 87 × 44 on the narrow screen. The offline preview poll reported a read-only error during this check. The fixture now serves the same synthetic batches to polling as to the stream. At widths below 140 px or heights below 200 px reserve the failure reason for the desk in T2.3.
- The first drag assertion assumed that after 80 steps the two windows no longer intersected. They shared eight pictures. Verified the retained eight URLs and extended the same drag to 120 steps, with zero images left from the previous window and no new media requests. The request count stayed at 59 until release, then rose to 119.
- Both engines passed 18/18 state cases, including zero displacement of neighbours on completion, slow decode, reduced motion, cancellation, refusal, retry, dismissal, viewer suspension and a simulated visibility change. Corrected the test counter type and deferred promise type, then the affected four checks passed. Typecheck and scoped lint passed. 184 tests in 19 files passed with 32,270 assertions, including unchanged ImageTile tests. The live benchmark with shared media passed in both engines, p95 16.67 ms at 4× in Chromium with no long tasks and 27 ms in WebKit.

#### T2.3 batch controls and sentence

- Extracted shared batch actions, eligibility and panels. Copy and Pin have direct targets in the strip. More retains its place when empty. Actions are inert while the picture moves. The Composer starts collapsed in each scope and a manual step yields the desk without dropping the draft.
- Show full prompt compares the displayed text with the stored text as well as checking clipping. In the 1440 × 900 studio, display type painted 148 px of ink over 143 px of line boxes without losing a line. Compare unclamped and visible block heights at the same width. CSS still places the card. The exact JSON, including whitespace, survived Copy and both ways of opening the card. Fixed the M0 punctuation observation with a failing test followed by passes for five marks.
- Desktop, tablet and phone inspection found the facts line behind the dock at 844 × 390. Reserving 258 px for the bar, desk and dock at short heights gives a 132 px strip at that size. Rechecked the running studio. Both engines fitted all six 44 px controls, the 6,000-character prompt and its full-text button above the dock at 1440 × 900, 1024 × 768, 768 × 1024, 844 × 390, 390 × 844 and 360 × 740.
- Initial browser pass 22/24. Moving out of Unsorted moved the pictures but the modal returned focus to a non-focusable scroller. The existing successor chain now selects the persistent strip button. Both engines passed the ten affected cases including restoring the precise picture after archiving a middle batch and leaving the last batch. Re-roll preserved the separate draft.
- Corrected the type shorthand, used CSS to match block widths, and tied the restore request to the incoming history instead of a synchronous state update inside an effect. 211 tests in 14 files passed with 32,584 assertions, including unchanged Batch tests. Typecheck and scoped lint passed.

#### T2.4 room tone

- Added Follow the picture alongside both fixed rooms. The last tone stays separate from the Classic preference. Sample the already displayed poster at 16 × 16, weighting by alpha, after 250 ms of rest. At or below 0.36 use black, at or above 0.46 use white. In between, with no sample, or during editing and modal interactions, hold the room. Keep one measurement per tile and a one-second limit across scope changes.
- A fake-clock check counted the last 60 ms repeat twice. Corrected the expected time to 250 ms after the final press and asserted no change at 249 ms. The offline alternation initially included batches from other scopes. Corrected the order and stopped writing unchanged room attributes.
- Live inspection caught a fade that changed the custom colour but left the actual background fixed until the end. Bound the surface tokens to the interpolated colour throughout the animation. Switch ink near grey 117 where both extremes meet AA. The 380 ms transition ends with the animation event and uses the reduced-motion duration when requested.
- Both browser projects passed 6/6 in 35.6 s. Each read two posters during three changes. Across 216 Chromium frames the lowest text contrast was 4.74:1, and across 210 WebKit frames it was 4.61:1. The minimum change intervals were 1,303 and 1,134 ms respectively. Fifty rapid arrow steps caused no changes until rest. Typecheck, scoped lint and 83 tests across 7 files passed with 2,518 assertions.

#### T2.5 viewer

- The native viewer parks the strip on the live selection, including the first surviving sibling during archive. Its opening and closing transforms use the actual resting slit and current fitted frame. Kept the shared 380 ms entrance and 160 ms exit tokens. References, sequence masters, a missing slit and reduced motion use the dialog fade alone. Classic keeps its existing opening, return and actions.
- Tell story and Character card use the feed's eligibility, pending buttons and text-model warning. The warning has to mount inside the native dialog for focus to reach it. First browser run 6/14. Escape hit both capture listeners, so the viewer now leaves the key to its nested warning. The archive test expected a second press after a successful archive had already closed the viewer. It now verifies the return, reopens the sibling and waits for both distinct Undo actions. Late source preparation cannot replace a different selection.
- Final viewer run 20/20 in 55.5 seconds, ten per engine. Both transform endpoints were within 1 CSS px of the resting box across a resize. Confirmed no travel under reduced motion, actual story and card dialog handoff with offline responses, and the 44 px floor in touch emulation with twelve references at 360 × 740 and 844 × 390. Inspected the running studio at 1440 × 900 and 360 × 740, returning to picture three of four. Switching during initial load can still emit React's development warning about interrupting a preparing view transition. No page errors.
- Fixed the nullable anchor type and explicit missing-element checks. Typecheck and scoped lint passed. 175 unit tests in 22 files passed with 32,663 assertions, including every unedited Lightbox test.

#### T2.6 Line up

- D5 confirmed. Use the existing virtual feed in reading order and start at its newest end. The layout travels with feed searches and scopes in the URL. Managed pages and Classic clear it. Picking a frame opens the exact strip picture. Back restores the chosen row. Expand and the actions stay in Line up. The earlier tests for the vertical feed now enter it explicitly and the switch test first checks the default strip. All existing expectations remain.
- The gallery balances sets of four as one, two or four columns. At 1280 px the facts move from under the prompt to the right of the gallery. The phone keeps its grid. Inspected 1024 and 1280 px with Search and the dock open. Both exposed clipped scope text and scrolled-off controls. Reproduced 4/4 failures across both engines. Freed space for the scope, kept both columns in their own rows and pinned their contents while at least 380 px of usable feed height remains. Rechecked the running studio and passed 8/8 at 768, 1024, 1279 and 1280 px.
- Combined navigation, collections, feed, prepend, switch and Line up run passed 102/104 in 4.8 min, including all 32 Line up cases. Direct links exposed a missing scope heading on the strip. Restored the semantic heading and both failing tests passed in 19.4 s. Classic Chromium feed, phone feed and fill flicker passed 38/38 in 1.4 min, with 0 px movement at retention. Typecheck, scoped lint and 260 unit tests across 24 files passed with 33,286 assertions including the unchanged Canvas tests.

#### T2.2 and T2.5 picture actions

- The parity pass found the front row still missing. Extracted the feed action group unchanged first. The row now sits at the bottom of the resting picture, clamped within the stage so all seven actions fit even on a short quartet. It keeps Expand. The single strip stop describes Down to enter, Left and Right move along the row, Up returns and Escape dismisses. Changing pictures unmounts the row. The viewer carries these same actions for the three touch areas.
- Inspected the running studio at 1440 × 900, 844 × 390 and 360 × 740 with keyboard and mouse. Fixed the button and settled tile types and both lint findings. 229 focused unit tests in 23 files passed with 32,817 assertions, including the original ImageTile and Lightbox tests. Typecheck and scoped lint passed.
- First run 11/12. Used WebKit's full keyboard navigation shortcut as in the header tests and checked the same Copy prompt focus target. Both engines then passed keyboard, dialog returns and clip controls. Hybrid input failed 2/2 with a mouse on a screen whose primary input could not hover. Track actual mouse or pen travel too. The first touch takes over from the bar, including when it lands on Archive. Tested a held Archive press across motion and checked Undo and reduced motion.
- Final actions and drag run 22/22 in 1.2 min. The live strip with 2,000 pictures at 4× CPU in Chromium had 247 intervals at p95 and max 16.67 ms, no long tasks, 60 mounted and loaded, 540 MiB decoded. WebKit had 246 intervals at p95 28 ms, max 32 ms, with the same window and no long-task API.

#### M2 gate and corrections, 2026-12-23

- Static passed. Web tests passed 3,543/3,543 across 317 files with 56,782 assertions in 124.86 s. Build 2.65 s, CSP verified. Entry JS 106,793 bytes gzip (51,228 below control), initially linked JS 323,786 (+15,526), initially linked CSS +8,376. All ten projects ran serially. 1,806 passed, three failed and seven were specific to the other engine. No ship.
- Chromium Zoetrope 134/135, WebKit Zoetrope 135/135. A held Archive press test asked whether the toolbar was gone 543 ms after the wheel event, when the strip had already landed. Record its count on every moving frame and DOM change. Require a moving sample, zero toolbars throughout and exactly the preceding sibling at rest, before releasing the press. Both engines passed three times each. The 2,000-picture live run had p95 16.67 ms and no long tasks in Chromium at 4×. WebKit p95 25 ms and max 31 ms.
- WebKit anchors 164/165. The pointer opened a dialog and its first button started a focus tooltip before the mouse reached it. The trace showed an open label 299 ms before the hover command started, already revealed when Escape arrived 81 ms into the 360 ms hover delay. A deliberate pre-hover wait reproduced the failure 3/4. Use pointer intent to suppress automatic focus labels until keyboard navigation, with Escape and bare modifiers keeping the previous input. Hover, native focus and accessible names remain intact. A nested test initially put the new label host under the mouse, so it now places the dialog away from the mouse and verifies the absence of hover. Checked keyboard, hover and nested returns in both engines. The unchanged WebKit Escape case passed 3/3, the unchanged tooltip unit tests 27/27 with 93 assertions. Typecheck and scoped lint passed.
- Classic Chromium 764 passed, one failed. The first entrance poll began 532 ms after the press and missed the 380 ms animation. The trace already showed the accepted batch with its entering flag. Under load the host reached 2.6% idle. After recovering to 88.66% idle the unmodified queue-capacity case passed 3/3 in 19.8 s. Require five consecutive samples at 60% idle or better before starting each project locally. No application animation, existing expectation, browser timeout or trace setting changed. Repeat the full gate for the shared tooltip hook.

#### M2 second gate and focus correction

- Static passed. All 3,543 unit tests passed with 56,782 assertions in 126.06 s. Build 2.88 s, CSP verified. The three prior failures passed within their projects. The ten projects produced 1,807 passes and ten failures. No ship.
- Zoetrope Chromium 138/139, WebKit 139/139. The driver took 399 ms between Down and Escape. The Edit tooltip had appeared and correctly took Escape. Now verify that a real Escape dismisses the visible label alone and the next returns to the strip. A second test presses Escape on the browser's own clock within the 360 ms delay, verifies the button had focus and requires a direct return. Both paths passed in both engines.
- Classic Chromium 760 passed with five failures. The host reached 0% CPU idle. The tile reflow recording saw movement only on its final frame at 935 ms. The chip click began 642 ms after the command to start a 500 ms recording. The action menu entered its exit and was back open after Enter, issued 156 ms after the Escape command. A viewer case lost its page during navigation. WebKit UI had two 30 s timeouts on collection tokens, Firefox two on tooltip placement and chip menu presses. The available tablet trace completed 67 actions, none above 436 ms.
- The other Chromium failure was a genuine focus race. With an immediate archive response, Classic and Line up both lost focus, eight failures in eight checks. Selecting the survivor in the viewer alone still failed 8/8. A focus trace showed native close restoring the exiting tile 10 ms before it left. The dialog now allows the owner to redirect that native return, preserving focus already moved elsewhere. The viewer skips its opener on a successful archive of that tile. Verified 8/8 immediate responses and 4/4 cases archiving a different picture, which keeps focus on the opener. A development warning about interrupting a preparing view transition also appeared during immediate archive.
- After CPU recovery the original Chromium cases passed 5/5 in 20.9 s. The WebKit pair passed in 25.5 s, the Firefox pair in 12.8 s. The same test files, deadlines, tracing and expectations remain. Typecheck and scoped lint passed with 118 unit tests across 13 files and 2,650 assertions. Repeat the full gate because the dialog shell is shared.

#### M2 third gate

- Typecheck and lint passed. 3,543 tests passed in 317 files with 56,781 assertions in 129.12 s. Build 4.09 s, CSP verified. Entry JS 106,936 bytes gzip (51,085 below control), initially linked JS 323,992 (+15,732), initially linked CSS +8,376.
- WebKit UI passed 306/306 in 43.3 min, including the two collection cases. Classic Chromium passed 764 with one failure and five cases for the other engine. All five prior failures passed, including returning focus after archive. The reduced-motion toast recording saw only one visible frame. The trace places the command to raise the toast 284 ms after the command to start the 300 ms recording. The toast was present. Leave the recording and the requirement for more than two visible frames in place.
- Chromium Zoetrope passed 143/144. Both Escape paths and the held Archive press passed. The isolated 4× drag passed at p95 16.67 ms with no long tasks. The live strip crossed 960 through 1020 with 60 mounted throughout. It also measured p95 16.67 ms, but recorded a 54 ms task and a low of 55 loaded images. A window move to the right replaces five pictures. The log does not establish when the shortfall occurred. WebKit Zoetrope passed 144/144 in 5.9 min, with 60 loaded throughout, p95 25 ms and maximum 28 ms in the live test.
- The machine had no idle CPU immediately after WebKit Zoetrope. After the wait for headroom expired, continued with the six unrun projects in order, same commit. Firefox and WebKit placement tests passed 165/165 each. WebKit motion passed 82, Composer 17, plate 11 and rework 28. Total 1,825 passes and two failures. Verified all seven cases reserved for one engine passed in that engine. No ship.

#### M2 local poster handoff

- Repeated each Chromium failure three times after the host recovered. The unmodified reduced-motion toast passed three times. The live strip fell to 55 loaded pictures twice even with a maximum interval of 16.67 ms and no long tasks. The in-memory URLs for five new posters could still be loading when the window moved. During motion, prepare local thumbnail bytes at the next edges (up to six left, five right), release them at each shift or rest and leave explicit decoding to the mounted slits. No additional slits or original images. Cold URLs wait until rest.
- Typecheck and scoped lint passed. 118 tests passed across nine files with 32,439 assertions. Both the unmodified live drag and no-download cases passed three times in each engine, 12/12. All drags held 60 mounted and loaded with 540 MiB estimated intrinsic RGBA for those images. This excludes browser caches, including the detached edge posters. Chromium at 4× recorded 247 intervals each, p95 16.67 ms, maxima 33.33 / 16.67 / 16.67 ms and no long tasks. WebKit recorded 246 intervals each, p95 25 ms and maximum 28 ms.
- Repeat static, web unit, build, both Zoetrope projects and the full Classic Chromium project. The seven passing Classic projects cover the same shared code. Only the new strip changed.

#### M2 gate after the local poster correction

- Typecheck and lint passed. 3,544 web tests passed across 317 files with 56,786 assertions in 134.46 s. Build 2.72 s, CSP verified. Entry JS 106,939 bytes gzip (51,082 below control), initially linked JS 323,995 (+15,735), initially linked CSS +8,376. All JS +45,939, all CSS +13,621 and fonts +94,603.
- Both Zoetrope projects passed 144/144. Chromium in 11.5 min, WebKit in 5.4 min. Both crossed 61 pictures with 60 mounted and loaded throughout. Live Chromium at 4× recorded 247 intervals, p95 and max 16.67 ms and no long tasks. Live WebKit recorded 246 intervals, p95 18 ms, max 23 ms. Long-task reporting unavailable in WebKit.
- The full Classic Chromium run passed the reduced-motion toast but ended with exit 143 after 746 of 770 cases. The sender of the termination signal is unknown. Two cases had failed earlier. The first entrance poll started 654 ms after pressing Generate. The accepted batch was in the trace with its entering flag. The list review reached the 840 px step before its 30 s limit. The machine measured 0% idle for 2,906 of 4,110 seconds. A longer preflight then expired without starting the browser. No ship.
- Run the same 30 Chromium files in serial groups. Check each test location and title against the full project manifest. Keep every file whole with the original trace, deadline, assertions, one worker and zero retries.

#### M2 serial coverage

- Dropped the extra CPU preflight after it delayed the run. The next six unaffected groups covered 686 case locations in 57 min 52 s. Feed 74 passed, Generate and list review 20, typing 14 and one WebKit case, native anchors 165, other controls 106 and UI 306 in 38 min 29 s. The two cases interrupted by contention in the previous run both passed.
- The Chromium motion file passed 74, failed six and left four to WebKit. It had passed all 80 applicable cases in the interrupted run. The failing recordings showed a reversal starting 557 ms into a 700 ms sample, only two intermediate provider heights, one toast frame, two composer exit frames, a removed reference whose click finished after its 500 ms capture, and 50 ms of preset interpolation against an 80 ms minimum. Idle CPU fell to zero in 153 of 504 one-second samples. Ran the whole motion file on its own with the same runner, limits, traces and assertions.
- All 80 applicable cases in the isolated Chromium motion file passed in 6.2 min, including the six failures. Matched all 770 Chromium titles and locations exactly once against the 30-file manifest. Chromium passed 765. The five WebKit cases passed there and the two Chromium cases excluded by WebKit passed on Chromium.
- The M2 gate passed with 1,827 applicable browser cases and zero remaining failures across ten projects. Both Zoetrope lanes ran on the poster correction. The seven passing Classic lanes before that strip-only correction remain applicable. WebKit UI 306, motion 82, composer 17, plate 11, rework 28 and anchors 165. Firefox anchors 165. No retry setting, timeout, expectation or project selection changed. Proceed to cumulative review.

#### M2 review corrections

- The first review found four blocking defects and one caption issue. Reproduced all eight scenarios in each new browser project before changing the implementation. All 16 failed as reported. The same 16 passed after the fixes, along with ordinary sibling hover and wheel input in both engines.
- Generate from searched Unsorted and Re-roll from searched Pinned both landed on the previously parked picture. Keep the latest accepted id through the search debounce and scope change. Consume it only after the current reader finds the row and moves, without clearing a newer acceptance. A manual search, scope choice or move ends following.
- Hover never yields the Composer or takes over when a field, panel or picture control is in use. Explicit browsing asks the Composer to yield with its usual upload, composition and focus guards. Opening a batch panel ends following. A later local roll enters the strip, leaves Move open and appears under Newer pictures after Escape.
- At both 390 × 844 and 430 × 932 a failed 16:9 picture showed no refusal explanation. Use the actual frame and the fit of its contents. When the reason cannot fit, show it once directly below the strip. A refusal keeps Dismiss and offers no Retry.
- Line up shows a caption description while the full prompt keeps the exact stored text. An empty prompt in preparation has no blank card. Classic receives its previous prompt prop.
- In the running offline studio at 1440 × 900 the edited sentence and caret survived 300 ms over a sibling. Generate with no fixture delay cleared search and showed the new picture. Escape from Move restored its button. The single refusal explanation measured 358 × 44 at y 414 on 390 × 844, 398 × 44 at y 437 on 430 × 900, then 233 × 57 inside the frame after resizing to 1440 × 900.
- The next gate passed static, 3,544 web tests and 56,791 assertions in 141.13 s, build and CSP in 5.64 s. Stopped the Chromium lane after 13 passed, one failed, one interrupted and 137 outstanding. The usual pointer guard had also prevented the desk from yielding on ArrowLeft while the pointer rested over it. Only a deliberate strip movement now disregards that guard. The composition, upload, open panel and forced error guards still apply. The eight related checks, including rotations and the held pointer, passed across both engines.
- After this correction, typecheck and lint passed, 3,544 web tests passed with 56,791 assertions across 317 files in 160.03 s, build passed in 5.30 s and CSP verified. On the 500 batch drags Chromium frame p95 and maximum were 16.67 and 16.67 ms for the proof, 16.67 and 33.33 ms live, with no long tasks. WebKit measured 26 and 48 ms for the proof, 18 and 20 ms live. It does not expose long tasks. Each run crossed 61 pictures, with all 60 mounted pictures loaded throughout.
- Both new browser lanes passed all 152 cases each, Chromium in 13.0 min and WebKit in 6.2 min. Repeated the affected Classic files in full. Chromium feed passed 74, typing passed 14 and left one to WebKit, WebKit Composer passed 17 including the phone reload checks. Other Classic coverage stands from the same milestone. Matched all 770 Chromium titles and locations against the manifest again. The ten projects together passed 1,843 applicable cases with zero unresolved failures and all seven engine-specific exclusions verified in the other engine.

#### M2 confirmation review and corrections

- The second review confirmed the earlier fixes on their original paths. Four related findings and three smaller observations reproduced. With both motion dialogs enabled in the fixture, 19 of the 20 browser checks failed before the corrections. WebKit already allowed mouse dwell after Copy. The corrected cases all passed in both engines, 20/20 in 57.1 s.
- A deliberate Collections choice or front picture action now ends automatic following. Previously a pending acceptance displaced the chosen sibling or replaced the opener under the motion card, story or text-model warning. Re-roll transfers keyboard focus to the strip before the desk becomes inert. In a separate live run at 1440 × 900, Enter on Re-roll focused the accepted picture and Left immediately returned to the original captioned picture.
- At 390 × 844 a tap 8 px below the picture top could also close the viewer. Suppress the extra mouse events only on touches owned by the strip. Verified the viewer remained open after 600 ms with both motion settings, then closed explicitly. Names and announcements now use caption text. Keyboard focus still blocks dwell, a mouse click on Copy permits it, and choosing the active scope keeps the dock closed.
- The second correction touched only the new strip and its own controls. Rechecked static, web unit (3,544 passed, 56,790 assertions in 317 files, 140.43 s), build (5.95 s) and CSP. Full new lanes passed on Chromium (162, 13.8 min) and WebKit (162, 6.4 min). With the unchanged Classic results above, the ten projects total 1,863 passes. All seven engine-specific exclusions ran on the other engine. No retries. The live 500-batch drag crossed 61 pictures over 247 frames with 60 mounted and at least 60 loaded, 540 MiB decoded bound, 16.67 ms p95 and maximum, zero long tasks.

#### M2 third review and corrections

- The third review confirmed the earlier reported paths and found three further problems and three smaller issues. The browser cases failed 12/12 before the fixes and passed 12/12 in 1.1 min afterwards. The driver regression stopped at picture 1 before the fix. Its full file passed 14 tests with 374 assertions in 1.96 s.
- Carry keyboard focus across a change of search or scope on Re-roll. Only the matching live reader takes focus, only while following, and only if focus fell to the page. Pinned and search both took the next arrow. Opening a refusal now holds the picture and returns focus to Details after a queued acceptance. When an arrival splits a moving pair, follow the latest pending target after the glide without reporting the old stop. Two seeks now settle only on 3. Manual movement cancels the follow and a removed target is ignored.
- Line up announces the readable caption in both the heading and the picture name. The existing feed keeps its prompt. Leaving Line up for Collections produced zero intermediate strip mounts after deferring the layout for the pending navigation. A mouse click on Download now allows hover on a sibling while keyboard focus stays protected.
- The first lint run flagged the shared focus ref. Gave the prop an explicit ref name and type. Static passed. One Composer readiness case took 7.23 s against the unchanged 5 s limit. Its file passed 86/86 in 6.34 s on its own, including that case in 2.62 s. With CPU time available the full web run passed 3,546 tests, 56,799 assertions in 317 files in 176.09 s, including readiness in 1.58 s. Build passed in 5.76 s and CSP verified.
- Chromium passed 168/168 in 14.7 min and WebKit 168/168 in 7.8 min. Both live drags ran through 61 consecutive pictures with 60 mounted and loaded, an estimated 540 MiB of intrinsic RGBA. Each recorded 246 intervals. Chromium at 4× measured p95 16.67 ms and max 33.33 ms without long tasks. WebKit under concurrent host load measured p95 27 ms and max 50 ms, with three intervals above 33 ms. The WebKit trace had 41 distinct capture frames and sampled moving pictures stayed filled. This engine has no long-task reporting.
- In the running studio at 1440 × 900 the Line up heading and both picture names read the same caption. Keyboard Re-roll from Pinned moved to the new picture in Unsorted with the strip focused. One left arrow returned to the previous picture.
- Rechecked the entire Chromium feed group for the shared batch changes. All 74 cases in 11 files passed in 4.9 min. Reconciled the complete project list again with the other unchanged groups and projects. The ten projects passed 1,875 applicable cases with zero outstanding failures. All seven engine-specific cases passed in the corresponding browser.

#### M2 fourth review and corrections

- The review confirmed the previous corrections on their reported paths. Three further findings and one smaller observation reproduced in both browsers. All 12 new keyboard cases failed on focus before the fix and passed in 44.2 s after it.
- Fold the desktop Composer on entering the strip. A scope change while the author types now leaves the editor in place. Otherwise let the mounted Composer check its own rules before yielding. After Generate from Pinned the next keystrokes extended the prompt. Activating New with Enter also accepted typed text immediately.
- Close the viewer before opening Tell story so its original focus target can receive focus between dialogs. Escape returned to the open picture in the strip and to Expand in Line up. This viewer handoff is available only in the new look.
- Handle keyboard Generate again from the portalled image Review as well as Re-roll in the row. When a fast response removes the original button during exit, restore the strip only if focus has gone to the page and the reader is still following. Verified the next left arrow from both Pinned and Unsorted.
- Static passed. All 3,546 web tests passed in 164.29 s across 317 files with 56,797 assertions. Build took 5.27 s and CSP verification passed.
- The first Chromium run passed 172 of 174 in 15.9 min. The paged history case reached the last front-picture checks after 29.81 s of its 30 s budget. The trace showed all 50 left arrows, the expected page failure, successful Retry and the older picture loaded before the timeout. The live drag recorded one 78 ms task with a frame p95 of 16.67 ms and max 33.34 ms. The performance limit still applies.
- In the running studio, Right then Enter opened New. Typing “Winter lake” left the caret at 11. From Pinned, Ctrl+Enter followed the first new picture. The next eight characters made “Winter lake in snow” in the same prompt with the caret at 19.
- WebKit passed 173 of 174 in 7.9 min. The phone switch case returned the same prompt, queue, picture, URL and scope. The only difference was one millisecond between timeOrigin readings. Its trace had one main document request. Prove the same document remains active by holding a handle to the actual document and failing on pagehide, including a trip through the back/forward cache. Keep exact draft and queue equality.
- A separate recording caught a 53 ms React task 18 ms after release. The strip handed the motion flag to every mounted picture and rebuilt all sixty elements. The first attempt still woke a thumbnail on the next gesture. A new regression test caught it. Now only a pending network request listens for release. Side elements survive the change to rest. A cold fallback still waits. The seven focused media files passed 35 tests with 143 assertions.
- The next drag measurements exposed two more costs. A group of five local object URLs could arrive before the proof page had loaded them. Use the same two short local edge groups as the live strip. The window stays at sixty. The benchmark still measures every mounted image on every frame. The first rerun passed ten of twelve with all sixty images ready each time, but two live drags exceeded the timing limit.
- On release the two-size prompt measured the same text three times. Reading font readiness alone forced about 10 ms of synchronous layout under fourfold throttling. Use the font load event and the first resize observation to schedule one unclamped check. A caption differing from the stored text needs the full prompt regardless of size. Plain Classic prompts still take the original path.
- Three consecutive runs of the unchanged performance spec in each engine passed both the proof and live drag, 12 of 12. All crossed 61 pictures, with 60 mounted and 60 loaded throughout, an estimated 540 MiB of intrinsic RGBA. Chromium at 4× recorded 16.67 ms p95 throughout with no long tasks. Its three live maxima were 33.33, 16.67 and 16.67 ms. WebKit live recorded 25, 26 and 27 ms p95 and 28, 31 and 37 ms maxima. WebKit does not expose long tasks. Typecheck then caught the missing early return in the proof's effect. Made the non-moving path explicit.

#### M2 release and focus verification, 2026-12-24

- Typecheck and lint passed. All 3,547 web tests passed in 180.96 s with 56,814 assertions across 318 files. The build took 22.61 s and the CSP check passed.
- Both Chromium drags at 4× crossed 61 pictures, with a p95 of 16.67 ms, a maximum of 33.34 ms and no long tasks. The live WebKit drag measured 26 ms p95 and 30 ms maximum. The proof trace had one 94 ms interval. In the proof and live traces all 60 pictures remained loaded, estimated at 540 MiB. Checked the frames near the end of both drags. The images filled their slots through release.
- WebKit passed all 174 cases in 7.7 min. Chromium passed 172 of 174 in 17.0 min. Both 1440 px text-fit cases reached nine screenshots before the 30 s limit. The first repeat of the complete file passed four of six. The two desktop cases reached ten screenshots before timing out. The same cases had taken about 24 to 26 seconds on prior runs. The machine was at full CPU use throughout most of the new runs. No change to the cases, screenshots, trace collection or time limits.

- With CPU capacity available again (88.7% idle at launch), the unchanged Chromium file passed all six cases in 1.8 min. The two desktop cases took 25.0 s and 23.7 s. Comparing project, file, line, column and title against the first run confirmed the same six cases and full coverage of all 174 in each engine.
- Rechecked the shared media path serially. WebKit passed 11 plate, 17 composer, 82 motion, 165 anchor and 306 UI cases. Firefox passed 165 anchor cases. Two motion cases belong to Chromium. The separate WebKit review-mark project already passed all 28 cases and does not mount these pictures.

- Chromium passed 765 cases across all 30 Classic files in 53 min 56 s. All 770 titles and source locations matched the manifest, including the five cases assigned to WebKit. Each of the seven assignments in both directions matched a passing result in its target engine. Across all ten projects, 1,887 applicable cases passed after the text-fit confirmation. Proceed to review the full milestone.

#### M2 fifth review, 2026-12-24

- Claude Code Opus 5.6 at xhigh confirmed the previous corrections and rejected the remaining loss of Extend. Held the frame request, chose the previous batch and checked its abort signal. Both engines cancelled it from both the front toolbar and More. Give both controls a single request owner in the studio. A different explicit Extend supersedes the first and a late reply cannot erase its pending state. Six lifecycle tests passed with 24 assertions.
- The first correction preserved the request and draft, exposing another problem. The shared Composer defers the motion field until after the focus handoff. Finish the handoff on mount without moving focus back from a control the reader has since chosen. The four cases passed in 17.2 s, including the original source id, original clip id and motion prompt focus. The temporary bridge leaves with the old dock in M3.
- Reproduced the five smaller observations on Chromium and WebKit. Return focus to the strip before losing a tile control or pressing Retry older pictures. Keep the previous scope's resting picture and a folded dock while the new query is pending. With the Pinned reply held, the first picture of two stayed in front until the pinned picture arrived. Read the caption in the viewer name and play the stitched master at the ready tail of a sequence. All eight caption, scope, master and paging cases passed.
- The new request probes initially failed typecheck on the runtime's extra fetch members. Keep those members as in the paging test. Reject release without a pending request and use an explicit undefined resolution for the held master after lint caught the empty callbacks and invalid void type.
- Typecheck and lint passed. All 3,548 web tests passed in 127.74 s across 318 files with 56,823 assertions. Build took 2.89 s. CSP verification passed.
- Both new browser lanes passed without retries. Chromium passed 179 in 13.4 min, WebKit 179 in 6.5 min. Each includes the two Extend paths, a queued arrival while Cancel holds focus and the previous keyboard, viewer, scope and performance checks. The two 1440 px text-fit cases each took 23.6 s in Chromium.
- The proof and live Chromium drags at 4× both measured 16.67 ms p95 and maximum with zero long tasks. WebKit measured 26 and 25 ms p95, 28 ms maximum on both. WebKit has no long-task observer. All four crossed 61 pictures, kept 60 mounted and at least 60 loaded, with a 540 MiB decoded bound.

#### M2 shared feed verification, 2026-12-24

- WebKit motion, Composer, plate, anchors and UI and Firefox anchors passed. The seven Chromium groups matched all 770 titles and locations. On the final UI file, one reader returning to the bottom during pagination ended 5,979 px above the bottom of the canvas. The rail was at zero. Kept the original test, timings and one-pixel limit.
- Timed the return at 0 to 30 ms after the response, in 2 ms steps. Five of 16 failed. During the transition the virtualizer sometimes wrote the new page's 5,978 px anchor into the old list, replacing a 15,882 px jump to the end. Protect only an exact end while waiting for an older page. A different position or explicit batch jump stays under the reader's control.
- After moving the prepend check to a shared helper, the temporary probe instrumented the wrong function. Stopped the probe, restored the source and corrected its instrumentation. The next sweep left two failures in 16. In both, the dock folded during the commit and the browser clamped the old end from 15,882 to 15,828 px. Account for the exact change in bottom padding. A regression test failed before the correction, while a reader 24 px farther away and a return to the original end were both handled correctly.
- All 42 focused tests passed with 97 assertions. The same 16 Chromium timings then passed, including a measured change in padding from 139.078 to 106.219 px. The shared feed serves both Line up and Classic.

- After the correction, typecheck and lint passed, 3,552 web tests passed with 56,830 assertions across 319 files in 123.41 s, build passed in 2.73 s and CSP verified. Both new lanes passed all 179 cases, Chromium in 13.1 min and WebKit in 6.7 min. Chromium at 4× measured 16.67 ms p95 and max on both drags with no long tasks. WebKit measured 25 ms p95 on both, 28 ms max on the proof and 29 ms live. Each crossed 61 pictures with 60 mounted and loaded, 540 MiB decoded bound.
- Repeated the full UI file in Chromium and WebKit, 306/306 each, and the Chromium feed group, 74/74. Both original reader checks passed in both engines, including holding a reader away from the end. Counted the other groups from the same milestone, including 28 unchanged standalone review cases. Verified all 770 Chromium titles and locations across 30 files. All ten projects together passed 1,897 applicable cases. All seven engine-specific exclusions passed in the corresponding other engine.

#### M2 sixth review, 2026-12-24

- Claude Code Opus 5.6 at xhigh confirmed the shared feed and clip fixes. The review rejected the phone New handoff and noted that the earlier focus transfer covered moving away from a picture but missed a picture finishing in place.
- Reproduced all eight cases in the offline studio. At 360 and 390 px a tap on New left no prompt in either engine. The expanded dock covers that point with its dismiss button. Wait for the validated touch click to open the draft so the tap cannot dismiss it. The field stayed focused after 600 ms and accepted “Winter lake” in both sizes and engines. No physical device was used.
- Completing or failing a picture with Cancel focused left the strip target inactive in both engines. When the button leaves, return focus only if the button still owns it. In all four cases the next Left key reached the previous picture. All eight regressions passed in 26.0 s.

- Typecheck and lint passed, 3,552 web tests passed with 56,830 assertions in 319 files in 127.59 s. Build passed in 3.11 s and CSP verified. Both Zoetrope lanes passed all 183 cases each, Chromium in 13.3 min and WebKit in 6.9 min, with no retries. Only strip input and Cancel changed. Retained the unchanged shared project coverage above and checked the titles and locations again. All ten projects passed 1,905 applicable cases with the seven engine-specific exclusions covered in the opposite browser.
- At 4× Chromium measured 16.67 ms p95 on both drags, 33.335 ms maximum in the proof and 16.67 ms live, no long tasks. WebKit measured 27 and 24 ms p95, 31 and 29 ms maximum. It does not expose a long-task observer. All four crossed 61 pictures, with 60 mounted and loaded, 540 MiB decoded bound.

#### M2 ship decision

- Approved after seven independent review rounds. All 16 findings were corrected. The last review confirmed the fixes and found no blockers. Carry three minor observations into the desk input work at T3.4. They concern switching from mouse to keys, a neighbour disappearing during a press and selecting text in a floating note.
- Merge the optional strip, viewer and Line up. The final gate passed 3,552 web tests and 1,905 applicable browser cases. Both new projects passed 183 each. The merged tree matches the reviewed tree. No production deployment.

### M3 desk

#### Early checks of the new desk

- Made a separate copy of the offline studio and overlaid the proposed desk and later screens during M2 verification. These results guide implementation. The integrated M3 gate runs on its own files.
- Ten rapid presses on the three-word example gave ten requests matching the values captured at pointer down. After clearing a search the next press had to keep the draft, which led to moving its source out of the reader keyed by scope. On a 360 px screen the left edge of Copy started 28 px outside the screen. With six compact buttons the first now starts at 16 px. At 1440 px the actions stay with their picture while a separate draft is edited.
- The first wider Chromium pass found nine failures among 46 cases. Restored the full prompt action, stopped a queue row capturing Remove, moved Edit clear of the word targets, waited for the viewer to release focus and restored the menu anchor. Keep the menu open after rechecking a host so a second choice works there. The next 30 settings and focus cases passed across both engines.
- Preparing replacements for the previous tests exposed missing writer warm-up on focus, a source thumbnail visible only inside a dialog and a lost reference count on the queue. Restored all three. Two initial mismatches also came from the exact punctuation of a probe error and the new status element. All 90 desk tests passed with 283 assertions. Corrected four lint issues in those tests and rechecked the two affected files, 60 passed and 200 assertions.
- Two 360 px tests in each browser checked the video source cue, reduced motion and keyboard access. A separate case checked returning to the folded desk after clearing the queue. All passed, including retention of a selected range in the middle of a draft. The later destination work changes the previous picture for a pinned item in a collection. Hold it to the correct neighbour in each scope and keep the Unsorted case too.
- In the subsequent pair of engine runs, the library destination and replay scenarios passed 42 of 42. A separate set passed 53 of 54 desk cases. WebKit failed to return focus after a missing-writer note. Focus the actual Enhance or Tell story trigger before opening its note. Keep the keyboard shortcut path separate.
- Keep the strip request owner for both Extend entry points. The active desk handles focus on mount directly, so the temporary dock bridge leaves when the desk takes over. Check for any transient draft, textarea or legacy dock opening while a scope request is held.
- Rechecked the desk after the shared clip and focus fixes. All 18 selected browser cases across the two engines passed. They cover switching scope, a focused Cancel during a followed arrival, both ways to Extend during strip movement, writer setup on Enhance, and the later library preview. The revised resize observer showed the refusal once and reported no browser errors when changing between 390 × 844, 1440 × 900, 360 × 640 and 844 × 390.

#### T3.1 Resolving a sentence

- Use the raw variable tokens to place locks, then derive the occurrence keys again after drawing the branches. Keep a lock through an edit only when all minimal placements of the edit agree on the unchanged token. Keep braces copied from actual historical text inert, even beside new live tokens. Keep the text, seed, locks and compact variation hints in the current tab.
- The match for a past batch pins the stored values and checks the exact template, text and boundaries of each generated passage. When a list is gone, a fill is ambiguous or a replacement changes the wording, show plain text.
- On a repeat, prefer a coherent variation over a second identical line. Keep nine small signatures in the draft and examine at most 64 candidate values in weighted order. Verify the change with the resolver. Zero-weight choices stay manual. Store the winning words in the batch so replay is independent of the recent list.
- Integrated checks passed. All 99 tests in five files passed with 12,708 assertions, including the 1,000-seed repeated-word test, weighted choices, stored drafts and verified batch text. Typecheck and changed-file lint passed.

#### T3.2 Freeze the press

- Bind the displayed parts, locked image seed and settings before starting asynchronous work. Put the fixed passages on the queue item so a list value that happens to look like a token stays literal through filling, Enhance, Stop and reload. A changed draft refuses a stale press.
- Generating from an old batch takes its settings before the new draft has rendered. Give each accepted press its own identity and a fresh word roll. Keep the existing submission path when there is no displayed sentence.
- All 300 tests in 18 files passed with 1,275 assertions. All nine existing submission suites ran unchanged. The new suite checked ten rapid presses, literal token syntax, Enhance, frozen fills, Stop, Resume, reload, capacity, both layout families, the loading guard and the previous picture’s settings. Typecheck and changed-file lint passed.

#### T3.3 Words

- Hand choices lock the word. Unlock keeps its value for the current press. Wheel works while focused and steps once per gesture. Left and right move along the sentence, up and down change an eligible word. The preview has its own space. The touch menu offers Previous and Next.
- Share the coherence, subject and weight rules with the library. Queue one of each asks before adding more than eight. A sweep from handwritten text carries no template record.
- The 18 word and sweep tests passed with 288 assertions. The five existing axis row cases passed with 29 assertions. Typecheck and changed-file lint passed. Both browsers passed all three word cases each, six in 9.7 s, including geometry, drag, wheel, arrows, filter, blocked reasons, locks and the exact confirmed sweep. The separate offline preview of this milestone also passed all 184 selected cases, 92 per engine in 9.7 min.

#### T3.4 Front picture or draft

- Moving by hand returns to the front picture. Editing a past picture copies its settings, references and verified words. Generate uses the action held at pointer down if a new arrival changes the strip before release. Re-roll keeps the draft intact.
- Undo restores the previous draft and its uploads without overwriting newer queue entries. A missing reference asks for a review. A retired model stays unavailable through a reader remount until a replacement is picked. A preliminary regression test reproduced the model falling back after remount. The requirement now travels with the draft and clears on a model change.
- Carry the source outside the reader. A submission that clears search or changes scope remembers the active field and its selection. A manual move or another focused control cancels that return.
- Extract the shared controller with the first mounted desk so the draft has one owner. Remove the strip’s temporary Composer and its phone backdrop at the same time. Line up keeps its existing editor until T3.7.
- Reproduced the final three M2 observations in both browsers. Click and drag lost arrow focus, a neighbour disappearing during a press left the desk inert, and selecting text in a floating note moved the strip. Focus the strip for a deliberate mouse move, resolve the destination before starting motion and leave pointer events in the note to the note.
- All eight regressions failed before the fixes. All eight passed after, alongside all 18 desk cases. Both engines passed 13 each in 1.6 min combined. All 11 state, fork and hook tests passed with 68 assertions. Typecheck and changed-file lint passed.

#### T3.5 Settings sentence

- Use the same anchored menus and composition dialogs as Classic. Keep key setup actionable and show unavailable choices with their explanations. The desk builds the layout key from the resolved sentence.
- All 35 unchanged ChipSelect, DurationChip and Moss tests passed with 162 assertions. The first browser run passed eight of ten. Both engines found the return to images missing because the control arrived one task after clip length. Include it with clip length, then keep it in Tools. The same ten cases passed in both engines combined. Typecheck and changed-file lint passed.

#### T3.6 Composing

- The shared controller owns eligibility, readouts, shortcuts and handlers. Keep the existing picker throughout this milestone. The message inventory is included in the commit. The desk gives the full prompt a dedicated control and keeps its picture actions attached to the front picture.
- Put Edit prompt among the tools so no word covers it. Clicking plain text still edits. Keep the queue's Remove press out of the parent drag gesture.

- Give Generate its visible count as its accessible name. Keep a blocked prompt reachable with its exact status as the description. Count the unlocked words that can change after the press separately from instructions the writer still has to fill.
- Keep the chosen source frame inside the existing source button at phone width. Show a single scan during motion preparation and a static outline with reduced motion. Name the selected, uploading and failed states there. Repeat the status in the dialog while the desk is inert. Removing a source puts focus on Add source still.

- At 360 × 640 the tools needed 327 px in a 220 px row. With the later destination the settings needed 420 px in 328 px. At 844 × 390 the split desk gave those rows 256 and 364 px. Adopt the compact control advice from Claude Code Opus 5.6 at xhigh. Keep both the draft shortcut and the separate picture edit action directly available, with Attach and Templates. Show Enhance directly when it is the only remaining action. More tools holds the other combinations and returns focus on Escape. Settings keep the actual buttons, including the destination. Shorten the connecting words and give the model less space first.
- Checked the running preview at 360 × 640. Each of five tools had at least 44 px. Generate kept 104 px. Keyboard navigation reached Clear and Escape returned to More tools. The picture position and full prompt link now use the full row when the draft has no full prompt link of its own.
- The first combined preview run passed 23 of 30. A hot update left two store instances, one imported with the update timestamp and one without. Both source cues passed in both engines after starting the preview with the complete fixture. A separate WebKit tap issue remained. The browser delivered touch down and up with id 0, then a click as mouse id 1. Accept a compatibility mouse click for a completed touch on the same button. Preserve the original pointer-down action, including the stale-press checks.
- Both preview reruns passed all ten compact cases per engine, including a visual viewport reduced to 182 px. Integrated checks passed all 216 existing Composer tests across 11 files with 609 assertions, typecheck and changed-file lint. All 16 composing cases passed across Chromium and WebKit, including removal and reorder, Undo, Stop, Resume, template provenance, the writer note, paste, drop and keyboard return.

#### T3.7 New and Line up

- Keep the strip desk open. In Line up, one compact row restores the mounted editor. A separate Queue button opens the dialog in one press and leaves the desk folded. After Clear the absent queue trigger gives focus to Edit. An empty desktop editor folds on a picture press. Let the feed reserve hold the pressed picture in place through release. Use the same desk for both layouts.
- Wait for a closing viewer to give up its focus trap before placing a handed-off image or clip in the draft. The New frame takes the draft ratio and accepts drops.
- All 19 handoff unit tests passed with 79 assertions. Typecheck and changed-file lint passed. Both browsers passed the initial 48 handoff and typing cases. The native event logs exposed a problem despite the passing assertions. Playwright action snapshots waited for a deliberately held paint, causing ten Chromium update timeouts (4,451 to 4,802 ms).
- Match the original typing probe by recording native events instead of action snapshots for the deliberately held updates only. Playwright requires this option at file scope, so move these nine cases to their own file. Keep every input and assertion. Require a recorded transition and reject native timeouts. All 34 typing cases passed again in 1.4 min, with ten held updates per engine and zero timeouts. Callback to update measured 4.8 to 33.1 ms in Chromium and 5 to 43 ms in WebKit. All 14 handoff cases passed on the same product code.
- Inspected the running offline studio at 1440 × 900 and 360 × 640. An arrow press moved the front from the second picture to the first, kept the strip target focused and settled within 38 sampled frames. All six phone picture actions and the entire 104 px Generate button fit. A first check used the studio without a fill responder and produced no request to generate. With the writer fixture enabled, one press sent the locked lighting value and the completed fill. The new picture came to the front, the draft remained active and switching to Line up preserved the exact raw tokens with a single editor. Spotted a comma wrapping before its instruction on the phone.

#### M3 narrow sentence check

- A comma started the second line after a rolled lighting word at 360 px, despite 67 px of room on the first. Took the typography guidance from Claude Code Opus 5.6 at xhigh. Keep punctuation on the same line and outside the button using an inline group. Let the marks take their actual width and allow long values to wrap inside the control. Keep the existing clamp, balanced opening, accessible name and sentence text.
- The two new cases failed for both lengths in both browsers before the change. All ten word cases then passed across the two engines, and the two new cases passed separately in Firefox. Checked 320, 360, 390, 768 and 1440 px at 100% and 200% root text size. Ten unit cases passed with 115 assertions. Corrected two regular expression lint errors. In a fresh 360 px studio with writing and fill responses enabled, the comma stayed on the first line. One press sent the locked lighting value, comma and writer response. The displayed sentence kept the instruction for the next press.

### M3 desk gate, first pass

- Typecheck and lint passed. Of 3,594 web tests, 3,592 passed. The two failures caught the editing field using the monospace face and five layout rules coupling 44 px controls to width. The gate stopped before the build.
- The editor now uses the interface face. Desk buttons and their tracks share one 44 px size across devices. The options list keeps the same minimum height on every screen. Both unchanged guard suites passed all 41 tests with 2,206 assertions.

#### M3 gate and input corrections

- The next static run, 3,594 web tests (66,652 assertions in 328 files, 126.06 s), build (2.77 s) and CSP verification passed. Chromium passed 236 of 238 in 16.7 min. WebKit reached case 216 before the session ended. Both showed the same two failures. This run did not pass the gate.
- At 844 × 390 the toolbar intercepted a hover on the centre of its picture. Brought the short landscape layout forward from T4.3. As advised by Claude Code Opus 5.6 at xhigh, the strip takes the left side and the desk takes 45% on the right, with a 360 px minimum. Added the landscape width to the compact controls check.
- The other trace showed New waiting behind the moving picture for almost a second. Follow the picture could change the room before editing began. With the same design guidance, keep New and the independent draft usable throughout motion. Lock only the picture actions until rest. The room still waits 250 ms and changes at most once per second.
- A transfer check exposed lost Line up presses delivered to the document root during capture. Restored the existing modal-aware handling for Generate, Stop and Enhance in Line up only. A root click over the strip must never submit a picture. All six action cases initially failed across the two engines. Both strip safeguards passed. Four new glide probes also found that role queries match inert buttons. They now require the buttons to exist, check inert ancestry, try focusing each one and require focus to stay on the strip. Enter and Space must open the draft before release, and the caret must work after rest.
- All 22 focused checks passed across Chromium and WebKit in 1.5 min, including both original failures with their original assertions.

#### M3 targeted checks

- The replacement full run completed typecheck and was stopped during lint at the operator's direction. No Classic project started. The focused run passed 51 tests with 2,283 assertions across the desk, room and two style guards. Changed-file lint found one redundant fallback on the sentence's inert flag. Removed it, linted that file successfully and repeated the six affected keyboard and room cases across both engines. All six passed in 45.7 s.
- In the earlier browser run, proof and live each crossed 61 pictures with a 540 MiB decoded estimate. Chromium p95 was 16.67 ms for both, with maxima of 33.335 and 16.67 ms and no long tasks. WebKit p95 was 27 ms for both, with maxima of 45 and 67 ms. WebKit had no long task reporting. Those measurements precede the landscape and input fixes.

#### M3 first review and corrections, 2026-12-24

- The first review rejected the desk with two high and four medium findings. Both additional observations were also confirmed. All eight were addressed before confirmation.
- Resume now uses the pictured settings for queued prompts that need them and refuses an unavailable target. Already submitted work keeps its saved settings. Frozen writer instructions can resume before the library arrives. A video draft exposes any leftover references for removal. A file dropped on its empty frame replaces the source still. Tell story uses the pictured source and ratio.
- The first word change keeps keyboard focus, the menu and a drag. Selecting or checking the same model preserves the count and ratio. A late host check cannot overwrite a draft opened while it ran. Generating again keeps the saved draft available for Undo.
- Scoped types passed on the desk, strip, fixture and regression tests with their imports. Lint caught a redundant update and unsafe test wrappers. Both were corrected and the affected files passed. The two unit files passed 32 tests with 79 assertions. The saved fill case passed again after the fixture type correction.
- Nine focused cases passed in Chromium (35.5 s) and WebKit (22.5 s), including the exact queue and story requests. Chromium passed six cases in 33.0 s covering the final probe and story test wrappers, queue order and Undo, still drop, draft restoration and missing references. No full suites were started.

#### M3 second review and corrections, 2026-12-24

- The second review confirmed all eight earlier corrections. It found a high-impact composition reset, a focus loss when following a result, and a missed follow after Resume. All three are fixed.
- Changing words now removes the old boxes or caption while retaining MOSS and Ideogram settings. The chip and the outgoing request use the same sentence. A new picture replaces its batch controls while the draft’s word controls stay mounted. Resume starts following on the explicit press.
- Both two-press tests passed, with 14 assertions covering the retained modes and discarded previews. The targeted type check passed. Lint caught a ref write through a prop and a redundant expression. The card now owns its focus reference and lint passed.
- Chromium and WebKit passed 16 focused cases together in 39.0 s. These include the picture’s composition after a word step, an open menu on New and keyboard focus on a picture through a delayed receipt, the three ways to step, both full-prompt openers and following a three-item queue.

#### M3 third review and corrections, 2026-12-24

- The review confirmed the previous eleven fixes. It found six further issues and a minor reference cleanup issue. Reproduced all seven. All three new unit cases failed before the fixes, then 29 passed with 9,351 assertions. The five browser reproductions first failed in Chromium.
- A last macro pass on a list option now keeps genuine writer instructions distinct from token text in an option. Past templates compare against the same outer trim as submission while retaining the original template body. Replacing a reference skips deletion for uploads tied to a past picture.
- Keep the desk mounted while history loads or fails. Delay the initial position until real rows arrive. Transfer focus when an editor closes, keep Generate or the selected word through a change of scope, and focus Edit in Line up on an intentional press.
- Scoped types and lint passed. Both browsers passed the five cases plus the earlier selection test (12 in 43.4 s). A held first history page passed in both (2 in 11.4 s). The draft kept the caret when the newest picture arrived. Continuing confirmation under the operator’s instruction to obtain a passing review before merging.

#### M3 fourth review and corrections, 2026-12-24

- The fourth review confirmed all prior corrections. Both findings concerned Resume. Preserve the active MOSS or Ideogram mode without applying a preview to other queued words. Decide model availability from the current selection so a direct replacement unlocks Resume. Keep separate notices for lost files.
- Corrected the three observations as well. A gated library leaves writer directives literal, the recent-choice comparison uses visible braces, and a pictured image can reopen its template while the video draft stays parked. An additional round trip confirmed that a trimmed picture also retains its template identity after the fork.
- Four unit cases and four Chromium cases failed before the changes. All four unit cases then passed (14 assertions). Scoped types and lint passed. The four Chromium cases passed. The shared WebKit cache went missing before launch, so that attempt provided no WebKit evidence. Restored the same pinned revision in a temporary project cache. The four WebKit cases passed in 18.2 s. Seven related unit cases (39 assertions) and four Chromium cases (23.6 s) also passed. All generation requests used local fixtures.

#### M3 fifth review and corrections, 2026-12-24

- Claude Code Opus 5.6 on xhigh confirmed the previous corrections. It rejected a separate cause of lost focus. A value that crossed the 80-character opening phrase boundary remounted the word in another text block. Keep the active word in its block for the duration of keyboard, wheel, drag and menu use. Each case checks the identity of the actual control and a second step.
- Fixed both smaller observations. A missing reference still stops a first press on the picture. After review the draft can resume just the queued prompts with the remaining references. Clear removes the stale notice. Activating an already open Draft frame focuses the mounted field and preserves its selection.
- All seven cases reproduced before the fixes, including a second activation to distinguish a mounted editor from a fresh one. Seven passed in Chromium and seven in WebKit (1.0 min together). Three focused unit cases passed with 22 assertions. Scoped typing passed. Lint caught a redundant fallback. The queue now shares one eligibility condition and the scoped lint and type recheck passed. Four further Chromium checks passed in 35.4 s, including refusal of a retired model and the exact submitted reference IDs.

#### M3 sixth review and corrections, 2026-12-24

- Claude Code Opus 5.6 on xhigh confirmed the previous fixes and found a lost press. With three rolls queued, Stop retained those three but lost the sentence that started the drain. Both plain text and a writer blank reproduced the loss. A separate check found the same problem while an earlier press awaited its receipt.
- Save the frozen press in order before an admission wait and keep a source roll in the drain. Stop and reload preserve the words, blanks, settings and request key. Resume sent the four prompts once in their original order. A successful wait put the pressed sentence between earlier and later stashes. The four Stop and retry checks passed with 39 assertions, nine neighbouring drain cases with 33 assertions, and the two final wait cases with 15 assertions.
- All three minor issues reproduced in Chromium. Animate now keeps the motion editor when the parked image contains words. Wheeling from the desk returns focus to the strip. A picture with all list choices locked offers Unlock all before Roll, unless a macro can vary. Six checks passed across Chromium and WebKit in 20.4 s. Scoped types passed. Lint caught a test promise type, corrected to use the project's explicit empty result. The test and scoped lint and typing rechecks passed.

#### M3 seventh review and corrections, 2026-12-24

- Claude Code Opus 5.6 on xhigh confirmed the previous corrections and rejected a new case of wrong settings. With three requests streaming, choosing Queue one of each on a different picture caused three more requests immediately. Desk sweeps now wait for a fresh Generate or Resume. That press binds the displayed settings before any earlier queue can take them. The wait survives reload. The existing library queue keeps its behavior.
- Fixed three observations. Stop saves a frozen variation during Enhance, during a grouped writer call and while waiting to send. Keep paid work and its key, respect Clear and never recover a sent request twice. The second word keeps its menu when selected before the first closes. Only preparation and capacity use the live region.
- Four unit reproductions failed before the changes. The first menu fixture covered the whole sentence, so the regression test uses the real desk at 1000 by 480, where the second menu closed early. Both browser regressions and two neighboring cases passed in Chromium (4 in 31.1 s) and WebKit (4 in 16.4 s). The queue test saw three requests until Resume, then three with the pictured model, ratio, count and both references. Focused units passed (4 and 14, 138 assertions), including a paid fill behind an unanswered request. Added a missing two-prompt guard in the test after the scoped type check. That case, types and lint passed.

#### M3 review, round 8

- Claude Code Opus 5.6 on xhigh confirmed the earlier fixes and rejected the loss of focus when a writer finishes after the reader moves on. In Pinned, start a fill, step back and select text in another draft. Chromium reproduced a blur on admission. Keep the editor mounted while the picture list changes and make only stale picture actions inert. Five cases per engine passed in 32.1 s, including the same field, no blur, correct selection and continued typing.
- Fixed three observations. Remember the pictured still model for the return from a video. Follow the design advice to send a pictured H3 script unchanged when the displayed text matches, including after undo. Edited scripts retain T3.2 motion preparation. A failed writer or refused direct press now keeps a separate Not sent row with its own Try again. It survives reload, never joins Generate or Resume and preserves the exact prepared request after a refusal.
- All six new unit cases failed before the fixes and passed afterward. The browser check then caught Generate counting a held prompt. Exclude it from both the total and the enabled state. The same browser case passed in both engines in 11.2 s, comparing the original and retried request and preserving the next sentence. Ten related queue and script cases passed with 125 assertions. Fixed two test types and one lint finding. Scoped types, changed-file lint and the compiler guard for the changed view passed.

#### M3 review, round 9

- Claude Code Opus 5.6 on xhigh confirmed the previous corrections. The reviewer found two more retry paths. Both failed under test. After a second refusal, the Retry toast sent an unrelated paused request. Keep the retry tied to its own row through every retry action. While a retry streamed, a separate Generate sent one prompt despite counting four. A later explicit Generate or Resume now lets the running queue take the requested work.
- Corrected both observations. Persist frozen cloud variations while the writer works, replace that copy with the completed text and release it at admission. A switch of looks retains the same explicit retry for a refused picture.
- All three new queue tests passed after reproducing the failures. The third originally lost both buffered presses on reload. Fixed a type error in that test and ran eleven related checks including compiler guards, Stop, Clear, refusals and reload. All passed with 128 assertions. Scoped types and changed-file lint passed. The two switch checks passed in 17.3 s, including the original key, seed, prompt and untouched draft.

#### M3 review, round 10

- Claude Code Opus 5.6 on xhigh found a remaining recovery error. A retry could finish while a later press in the same queue failed. Its toast still targeted the first picture. Retry now names the failed rows, and Resume includes eligible work that joined while the first picture rendered.
- The six new unit cases reproduced the failures. The first correction still changed two seeds. Save the exact refused request for a manual retry. Capacity backoff keeps its existing seed rules. A two-failure check also found that restoring one row at a time reversed their order. Keep the order alongside surviving rows. Try again can now add a second held row while the first streams. An earlier Generate retains the three sweep rows already counted at its press.
- A late acceptance moved the front from the picture being read to the new tile during a word choice. Stop following when that picture's menu opens. Chromium and WebKit kept the picture, text, focus and Escape return in both checks (20.4 s).
- Scoped types and lint passed after correcting a possibly undefined test value. The final queue checks passed 18 cases with 145 assertions in 5.29 s across four files. The explicit two-refusal case records both original requests in order, exactly once each.

#### M3 review, round 11

- Claude Code Opus 5.6 on xhigh confirmed the earlier corrections and found two display failures. A 1280 × 720 window clipped 14 px from the sentence. Brought the whole-line rules forward from T4.3 and measure the slot as well as each block. Both browsers now show complete lines and the exact full text at 1280 × 720 and 1440 × 790.
- Long sentences hid some interactive words. Adopted the design consultation's searchable, ordered list and Back to words action. Only visible words take arrow focus. The separate full prompt keeps its exact text. In Chromium and WebKit at 1440 and 360 with touch, selecting word 30 changed the actual request. Filtering, focus on return and both Escape steps passed in both engines (2 checks in 13.8 s). Inspected the running desk, list, narrow More tools shortcut and value controls at 360 × 640 and 1280 × 720.
- Corrected both observations. A fork waits for the selected source still to finish uploading. The failed press no longer drops the upload from Undo. Undo followed by Animate used the replaced still in both browsers. Those checks and the four word selections passed in the same run. A targeted Retry formerly stranded a replay waiting for capacity (four requests instead of five). It now takes over that exact replay and leaves stopped rows alone.
- Fixed a duplicate local name, test types, lint errors and ambiguous toast/status selectors in the new checks. Scoped types (266 files), changed-file lint, the three retry checks and four final checks covering the replay, fork, Undo and prompt compiler passed. No broad suites or live generation.

#### M3 review, round 12

- Claude Code Opus 5.6 on xhigh found a Resume bug that calling the action directly had missed. Clicking the rendered capacity toast reproduced a TypeError. Passing the click event to the pump as a set of row ids broke recovery. Resume now calls the queue with no argument. Verified that it submits only the saved roll and leaves the draft unchanged. Four focused queue tests passed with 22 assertions in 1.74 s.
- Three browser checks reproduced additional observations. Model selection cancelled the pending still before the fork guard. Enhance used a different picture, model and count if the strip moved during the press. The lower part of Retry after a failed first load was covered at 360 × 640. Guard model selection before handing off, share the pointer handling of Generate and Enhance, and reserve the full status row. Also replaced the word list separator with a comma for R22.
- Changed-file lint and scoped types passed (263 files). Both engines passed all six focused cases, including exact submitted text and settings, still replacement through Undo, Line up without a writer and hit tests at the top, middle and bottom of Retry. Chromium took 40.3 s and WebKit 31.1 s. No production deployment.

#### M3 review, round 13

- Reproduced three failures in Chromium. A story clip showed the short beat where Animate used the longer motion script. The pictured sentence, Edit and the outgoing request now agree. Show full prompt still opens the exact saved beat. Older clips with one text use it for motion too.
- Moving from the strip to Line up lost the pending still indicator and exposed Animate with the previous still. Both desks now subscribe to the same upload. An older response cannot finish a newer ticket. Verified that the shortcut sends nothing during replacement and that the only request contains the new upload.
- The initial load error also needs the full row at 844 by 390. Retry is hittable at its upper edge, centre and lower edge at both 360 and 844 px.
- Scoped types passed. Fixed the lint finding on the stored prompt fallback and passed affected-file lint. Twelve focused unit cases passed with 37 assertions in 1.51 s. All seven affected browser cases passed in Chromium (36.0 s) and WebKit (26.9 s).

#### M3 ship decision

- Approved the opt-in desk for daily use and merged PR #91 at 5149d58. The merged tree matches the reviewed head 3adb4f0. Classic remains the default. The operator delegated this decision and requested immediate progress. No multi-day operator trial or production session is claimed.
- Claude Code Opus 5.6 on xhigh approved the cumulative change in round 14. The review confirmed the motion script, pending still and landscape Retry fixes. Across the rounds, fixed all 27 material findings and 31 minor observations. Two display observations carry into T4.1 and T4.3. The last targeted runs passed 12 unit tests and seven scenarios in each new browser lane. The earlier broad run remained stopped per the updated scope.

### M4 Archive, search, phone

#### T4.1 Read and restore pictures in the archive strip

- The archive uses the strip reader without a draft. Archive events stay in time order and siblings stay in tile order. A shared 30-day server constant and each tile’s archive time drive the label and fade. A restore or deletion returns focus to the strip. A failed operation leaves its target available.
- Followed Claude Code Opus 5.6 on xhigh on deletion scope. Empty archive always describes all scopes. It shows a count only with a current server total consistent with the visible scope. Verified two pinned pictures against eight total. Restore now distinguishes a cached empty feed from a completed read.
- A streaming batch had caused two unrelated slit renders in the preview. Stable batch and slot props brought the count to zero. Kept the original stability assertions and added strip and Line up probes. Replaced an invalid DOM type check in the test fixture with a property check after lint flagged it. Both added tests passed again.
- Reproduced the final desk review’s failed replacement notice on a healthy historical clip. The notice now stays on the draft. The test visits both siblings and returns to the failed draft. The first probe had assumed the editor physically moved to the draft slot. Corrected its route to start on the pictured tile.
- Scoped API and web types and changed-file lint passed. 32 web tests passed with 856 assertions, including the unedited archive tests. The API boot purge passed with two assertions. Chromium and WebKit passed all ten archive scenarios in 29.3 s including the 60-picture window, plus four upload cases in 20.5 s.

#### T4.2 Keep the reader and draft steady during prompt search

- Resolve the current picture against each completed result. Carry a matching front within its scope, otherwise start at the newest match. Clearing search returns to the original position and focuses the opener. Keep the 250 ms delay, commit on Enter and hold unfinished input method text outside the URL and the query. A failed read offers Retry or recovers on reconnect. Keep the draft available in every empty state.
- The phone preview showed two clear controls. Following Claude Code Opus 5.6 on xhigh, kept one named close control and suppressed the browser’s duplicate. Verified a single control at 390 and 1440 px in the offline preview.
- Web types and changed-file lint passed. Both browsers passed the five search, input, retry, reconnect and focus cases in 48.6 s. The five first-run, empty and no-match cases passed in 18.6 s in Chromium. Each accepted typing in the draft.

#### T4.3 Keep typing and Generate visible through phone keyboard movement

- Claude Code Opus 5.6 on xhigh advised using the visible height and offset without remounting the input. Follow late viewport movement for 500 ms. The strip shares its inset with the settings sheet. Line up keeps its own inset. A gesture starting within 24 px of either edge can tap to step, but leaves swiping to the browser.
- The mock keyboard left the model sheet at 874 px when the visible bottom moved to 638. At a window height of 150 px the first editor disappeared and a first layout fix left Generate 20 px above the edge. Fixed the grid and put Generate beside the prompt for that height. Confirmed selection, access to the last model, dismissal and a real button press with a simulated response.
- Used whole lines as advised. Before the fix a caption measured 102 px in an 80 px space at 1024 by 768. A long prompt took 72 of 66 px at 360 by 640 and 87 of 80 at 1024 by 768. The corrected readings were 51 of 80, 53 of 66 and 64 of 80. The last M3 review also found an 8 px sentence row below 768 by 560. Now it reserves at least 44 px, with scrolling where needed. Checked both prompt lengths at 667 by 375 and 720 by 395 and verified Generate remains reachable.
- Scoped types and lint passed. Chromium and WebKit passed 16 focused keyboard, rotation and gesture cases in 40.0 s. Chromium passed seven frame and touch checks from 360 to 1920 px in 25.3 s. These were browser simulations. No physical iOS keyboard was tested. Preserved the two newer composing tests missing from an early draft.

#### T4.4 Keep keyboard focus on pictures and make Undo reachable

- Only lend a background navigation key to a live strip. Keep the keys in fields, menus, dialogs and selections. Announce the settled tile once, including a change between siblings. After a keyboard archive, pause the Undo timer while tabbing toward it. Another action or leaving the reader releases the pause.
- The word panel used to disappear at full opacity. Applied the shared fade and kept the closing panel inert. Moving an actionable notice through a hidden popover also replayed its entrance. Open the popover before attaching the notice host. The fixture checks focus, pointer handling and exit frames with motion on and reduced. The earlier preview also checked native and fallback notice transfers, four passes in 14.1 s.
- A live 667 by 375 check caught only 7 px of Generate visible before scrolling. Followed fresh guidance from Claude Code Opus 5.6 on xhigh. A 280 px strip and 360 px desk can sit side by side from 640 px wide when under 510 px tall. Kept the 768 px phone breakpoint for controls. Replaced the scroll step with a first-view assertion, checked nine hit points, both prompt lengths and the 44 px controls. Ten focused Chromium and WebKit checks passed in 21.9 s. In the running fixture, rotated 720 by 395 through portrait to 667 by 375 while typing, then submitted the exact edited text. At 390 px, opened the full archive prompt, cancelled Delete and restored the front picture. Focus returned to the remaining sibling.
- Scoped types and lint passed. Six keyboard tests and two CSS guards passed. Chromium and WebKit passed the 12 keyboard and motion cases in 1.4 min. Two Firefox anchored menu and nested Undo cases passed in 13.5 s using the pinned browser in a temporary cache. The offline anchor harness logged unavailable text providers. The web build passed in 2.86 s and CSP verification passed. No production deployment.

#### M4 review corrections

- Claude Code Opus 5.6 on xhigh found three material problems and two smaller ones. All six initial reproductions failed on the reviewed code. Real offline events paused a search with a previous result still present. The draft now remains available and Archive waits for a successful read before reporting an empty scope.
- A trace showed that Retry briefly reinstated stale pictures and removed focus from the reader. Keep the matching anchor until a result arrives, withhold that placeholder during retry and transfer focus to a safe destination after Archive commands. Cancel still returns to the opener. The viewer now steps through archived siblings in strip order even when their archive dates differ.
- Both Chromium and WebKit passed the five search and seven archive scenarios in targeted runs. This includes failed Delete and Empty archive, recovery after reconnect, ordinary loading and the split-date viewer case. Nine focused unit tests passed with 36 assertions. After the final history change, four targeted streaming and refresh tests passed with 12 assertions. Changed-file lint and scoped types passed (311 files with imports). The web build took 3.15 s and all CSP checks passed.

#### M4 review, round 2

- The reviewer confirmed the first fixes and identified one material phone issue and two smaller issues. Reproduced all three. Search now sizes the pictures to the visible area while the keyboard is up. Keep the same prompt field, its selection and the unsent text. In Line up, fold an expanded desk and keep the existing Expand control reachable in its normal dock. This follows the priorities from Claude Code Opus 5.6 on xhigh while keeping the control in its familiar position.
- Checked search at 390 by 844, 360 by 640 and 844 by 390 with 508, 240 and 182 px visible and a late 16 px pan. In a separate live check at 360 px wide, the top bar occupied y 16 to 76 and the picture occupied 76 to 256. The no-match message fit above the keyboard and closing search returned to the same field with its text. Keyboard geometry was simulated, with no physical device claim.
- Forget the temporary search position after the result records its own. Moving the archive with the wheel now returns focus to the reader before its commands become inert. All seven new regressions first failed, then passed in both Chromium and WebKit. Five existing keyboard and sheet cases passed in each. Five focused unit and guard tests passed with 19 assertions, scoped types passed across 297 files and changed-file lint passed. The web build took 4.99 s and all CSP checks passed.
- Continue independent confirmation after the second round under the operator's requirement to correct failures and obtain approval before merging.

#### M4 ship decision

- Approved Archive, search, mobile and keyboard support in the optional look and merged PR #92 at 6127a8a. The merged tree matches the reviewed head 5facf50. No deployment.
- Claude Code Opus 5.6 on xhigh approved the complete change after three rounds. All four material findings and four earlier minor observations were fixed. There were no disputes or declined findings. Carry three more small corrections to T5.1 for countdown rounding, a short-screen error message and archive safe areas.
- This decision uses the operator's delegated authority and focused checks. Phone sizes, viewport movement, touch and keyboard behavior were exercised in browsers. No physical phone or production verification is claimed.

#### T5.1 Show library counts and unsaved work

- Tabs show the number of templates, lists and dimensions. Each row reads its own unsaved flag from the existing draft store, including reviews kept while visiting another tab. The same store still handles losing a connection during a save and leaving an editor.
- Matching older behavior exposed a missing touch Cancel in Collections. Following Claude Code Opus 5.6 on xhigh, kept one visible Cancel beside each active name at all widths. Tab stays in the edit until it leaves the field and button. A trace caught WebKit reporting body during blur, so the repair waits for native traversal before supplying fallback focus. Both browsers passed create, rename, cancel and traversal, eight checks in 35.2 s in the preview. At 360 px the actual Cancel controls returned to More and New collection with no write.
- Closed the three M4 observations. The counter reports whole days left, with the exact 30-day instant, just over 48 hours and the final hour tested. A failed search at 844 by 390 first clipped Retry when 182 px remained. Release space for the notice and keep scrolling available. The archive desk uses the side safe areas and leaves the bottom inset to its parent.
- Eight focused tests passed with 784 assertions including draft protection, the settings tab, touch rules and retention. Scoped types passed across 343 files and changed-file lint passed. Ten targeted browser checks passed in 27.8 s across Chromium and WebKit. Physical cutouts were not tested.

#### T5.2 Roll, edit and reuse templates in the library

- Followed Claude Code Opus 5.6 at xhigh on layout, conflicts, search, preview, writer use and image lock. The new library shares the picker logic. Show up to four word columns, then rows. Use a split view from 1280 px. Keep the last active pane, unsaved text and focus on resize. Filter saved titles and bodies, leaving edits intact. Save opens the created template. Reopen carries its seed and words. Ask before replacing a draft and offer Undo.
- A draft comparison caught Roll again leaving writer instructions unresolved. Both unlocked preview actions now draw and write. Explain the cost before pressing. A locked simulation reuses its result. Early checks passed 21 tests with 133 assertions, plus writer and missing-writer cases in both engines. Inspected the running editor at 1440 and 360 px. Fixed a touching Copy button and the lost edit pane on resize.
- Separate word choices from the image seed. Two Generate requests reproduced different image seeds with Lock seed on. Bind the lock at handoff and freeze it for queued work. A separate failing reload test caught a plain sentence dropping the lock without rolled words. All five persistence tests passed with 16 assertions after the fix.
- Scoped types and lint passed. 17 template, picker and persistence tests passed with 97 assertions in 1.84 s. Browser checks included 3 and 40 words at 360 and 1920 px, search, resizing and a held save with newer typing. Chromium passed 10 of 10 and WebKit 9 of 10. The WebKit landscape test typed while the transition still covered the field. Click the field before typing and retain both hit checks. The corrected case and four handoff, locked generation and sweep cases passed in both engines, 10 of 10 in 36.7 s.

#### T5.3 Show option weights and review edits in place

- Show each weight beside the option. A quarter-power curve gives 101 distinct type weights from 100 to 900. A value of 1 displays at 353. No numerical input or roll probability changes. Keep the existing review keyboard commands, emphasize added words and strike removed ones.
- Scoped checks passed, including 12 unit tests and 40 assertions in 575 ms. Inspected review screenshots at 390 and 1440 px, with four passes in Chromium and WebKit in 14.8 s. The wide view exposed dim disabled text on Save and use. Matched the disabled Generate colors. The first regression locator looked inside the desk. Corrected it to the active library and both desktop color and Apply/Undo checks passed in 8.9 s.
- Three focused WebKit rework cases passed. Logs revealed the harness had no offline replies for background diagnosis or coverage. Supplied typed fixture responses and verified all three again without proxy errors.

#### T5.4 Distinguish tag states and preserve library settings

- Required tags are underlined, excluded tags struck through and neutral tags unmarked. Keep the labels, keyboard cycle, weight input, hierarchy and focus ring. The help panel explains the same workflow as the desk. Focus the actual help opener before opening, so WebKit returns to it on Escape.
- Scoped type checks and lint passed. Seven targeted dimension, help, settings and coverage tests passed with 37 assertions in 1.37 s. Chromium and WebKit passed all six checks at 360, 768 and 1440 px in 17.9 s. They exercised all three tag states, the displayed weight, the dimension and parent controls, help dismissal, focus and Settings without page overflow.

#### T5.5 Present text model and effort choices in sentences

- Keep the same controls and request values in Shared setup and Your picks. Mark inherited picks in lighter type with their source. Keep model-specific effort names, writer mode and fixed, locked and offline states. Scope the presentation to the new view and its dialogs.
- Scoped types and lint passed. Five targeted tests passed with 44 assertions in 1.17 s. Chromium and WebKit passed 12 checks in 28.8 s, including the effort write at 360, 768 and 1440 px, personal access and all four provider dialogs at 390 and 1440 px. Two shared Chromium checks passed in 8.1 s for arrow navigation and the default effort write.
- M5 build took 2.83 s. CSP verification passed for one inline script, one server policy, eleven meta directives and four security headers. Validation used the small targeted runs recorded for each task.

#### M5 review, first round

- Claude Code Opus 5.6 at xhigh returned REJECT. Confirmed and fixed four findings and one minor observation. The browser reproduced an image template hidden behind the parked motion prompt and a stale seed lock on re-entry. Three red unit tests reproduced relocking an old seed, losing an edited layout on Undo and offering Resume after a late create.
- Followed the handoff advice for image selection. Templates, Save and Reopen capture the picture when the desk follows it. A global visit uses the current image draft or an available image model. Block Use prompt when no image model is available. Preserve the existing explicit Save and use action and timed Undo. Confirm a video replacement by name. Undo recovers the prior desk, including source, settings and layout, without rolling the queue back or erasing later edits. Leaving the library ends the visit.
- The Undo test initially looked for Expand after restoring motion. The active draft already showed Edit prompt. Checked the restored source, opened the actual editor and verified its text. Scoped types, lint, 8 library tests with 45 assertions and 3 compiler and fork tests with 13 assertions passed. Eight WebKit cases passed in 26.6 s. Seven final Chromium cases passed in 40.1 s, in addition to the two scope and seed checks. Reopen sent the displayed text, original ratio, both reference ids and image model. The build took 5.39 s and CSP verification passed.

### M5, second review and corrections

- The second review rejected three paths. The old selection blocked the visible template's actions after deletion. Brainstorm could erase the only copy of a parked clip. A temporary fallback could become a permanent model change. All three reproduced. The lost still and motion warrant a further review for data loss.
- The editor and both submission guards now resolve the same visible template. Brainstorm uses an image model for its own request. Use prompt leaves a draft's image preferences alone. A picture keeps its exact model, count, ratio and checked references through an outage. The library explains the outage and the desk waits for a successful recheck.
- Fixed five smaller issues too. An image lock follows the new roll and stays out of clips. Phone creation opens the list after the last deletion. A failed reference check offers Check again. A late save retires the old draft name.
- Three new focused unit cases failed before the fixes and passed after them with seven assertions. Five Chromium regressions reproduced. All six cases including Animate passed in 32.9 s. WebKit passed five and returned to the front picture in the sixth. Chromium returned to Draft, so an assumption about the return position also failed there. The final test steps left to an image and explicitly resumes the parked draft. Both engines verified the still and exact text in 11.9 s. Both also passed the separate global handoff case. Scoped types (321 files), lint, build (3.35 s) and CSP passed.

### M5 ship decision

- Approved in the third independent review. All seven findings from rounds one and two were fixed. The reviewer confirmed the three latest corrections and all sections read. Both offline scans passed across 68 changed files. The targeted checks and build above passed. Merged as #93, `681a9fb`. The merged tree matches `06961b2`. No deployment.
- Carry six minor observations into the next web task. Check image locks during queue restarts, missing references on Use prompt, first-roll retention, Line up Reopen with parked video, a renamed draft's Resume label and the source of a shared default. The default preview also exposed a phone focus conflict after closing a writer note. Keep the explicit opener.

#### T6.1 Record the accepted collection for each generation

- Resolve the requested collection against the owner inside the batch insert transaction. Omission, deletion just before insert, an unknown id and a foreign id land in Unsorted. Return the actual stored destination on creation and replay, including after a later move. No migration.
- Scoped API types passed across 294 files. Nine focused acceptance and replay tests passed with 59 assertions in 486 ms. One shared type fixture lacked the new field. Added it and a nullable destination check. The focused shared type check (12 files) and two wire tests passed, as did lint on the changed files.

#### T6.2 Bind new pictures to their chosen collection

- A desk press captures the destination before any writing or queue delay. Pinned starts in Unsorted. A history action uses the batch's collection. Changing the destination leaves the shown picture and draft alone. Stop, reload and Resume preserve the original choice. Acceptance selects the first cache row and missing or stale collections produce one generic notice. A shared snapshot counts ongoing pictures once across searches, Pinned and collections.
- Took all six small M5 follow-ups. A restarted queue uses the desk lock. The initial template roll persists across tabs. Line up can reopen a template with parked motion. Use prompt warns before omitting deleted references and copies those still available. Resume uses the edited name. Shared setup names the Default model, while Your picks names shared setup. Fixed a separate WebKit focus conflict. The missing-writer note's own focus return now runs last.
- Twelve destination and count tests passed (54 assertions), plus five slot tests (8 assertions). Reproduced two other failures in focused unit tests and three in Chromium. Eight follow-up unit tests passed (27 assertions). Scoped type checks through 295 files and lint passed after handling an empty renamed draft explicitly.
- Initial destination checks passed 8/8. Another 8/10 passed for sweeps, delayed writers, Stop, Resume and Retry after Enhance. Both engines showed a queued destination but hid the next one after Stop. The dialog now separates saved rolls from new prompts. At 360 px the new destination fits and all three saved rolls resume in the original collection. Both engines passed the correction and reference case (4/4), library handoff (6/6), diagnosis, coverage, focus and model labels (8/8), and Pinned Re-roll with and without a collection (8/8). Updated the exact queue sentence check to include Unsorted alongside model, ratio, count and references, and checked both inherited labels. Web build (3.27 s) and CSP passed.

#### M6 review corrections

- Confirmed two medium findings and one small navigation issue. Three Chromium regressions reproduced losing the next choice after a slow Enhance, resetting it on a visit to Templates and failing to show the results of Resume. All three passed in both engines after the changes. A single destination opens on the first accepted roll. A mixed queue keeps the reader's search. At 360 px the settings line reveals a selected destination outside the open scope.
- Unfinished ids now survive page eviction and moves. The session follows their streams and checks background jobs without a stream through the existing unscoped refresh. Completed jobs cannot reappear through older copies in Pinned. A browser check caught another gap when switching models. The desk now counts the other queues separately, including unknown models, so local work cannot make the cloud slots look full. Both engines passed the switch and completion check.
- Focused validation included 15 receipt, stream and count tests (55 assertions), two Resume cases (16 assertions) and five indicator tests (14 assertions). The Resume fixture now waits for the first admission before releasing the next one. Eight browser cases passed for unavailable destinations, the disappearing collection and Retry. Six more passed across Chromium and WebKit after wiring receipts, including the next press after Enhance. Scoped types covered 261 files, lint passed and the web build took 8.96 s with CSP verified.

#### M6 counters after cancellation and reload

- The second review confirmed the navigation fixes and found three counting errors. Canceling one queued picture now leaves the rest queued. A confirmed tile, batch or scope cancellation releases the count without waiting for a poll. A refused partial cancel kept only one of two slots in a new regression test. The count now survives the optimistic removal until confirmation.
- Applied R40 to unopened collections as well as cached scopes. The existing collections read can include the signed-in user's unfinished tile ids per batch and model. Older clients receive the same fields as before. After a reload or a write in another tab, the readouts reconcile without opening other collections. No new request on startup.
- Five API tests passed with 15 assertions. Twelve targeted web tests passed with 30 assertions. Both browsers passed the pool switch and completion check. The initial reload test lost its simulated server state when the app cleaned the URL. The fixture now survives a clean reload, and both engines passed. Four further browser checks passed for cancellation, focus, progress and reduced motion. Scoped types, lint and CSP passed. Web build 3.06 s.

#### M6 ship decision

- The third review by Claude Code Opus 5.6 at xhigh approved the change after five material corrections and a Resume navigation fix. The integration tree matches the reviewed tree. The collection API must be released with or before the client. No deployment took place.
- Carry three low observations into T7.1. Collections thumbnails can delay a work count update. A snapshot can miss the cancellation of a job that shifted in the list. Transient job ids should stay out of the stored collections cache.

#### T7.1 Choose Zoetrope before first paint

- Walked all 32 parity rows using the running browser fixtures. The table names each source of evidence. A fresh browser opens the strip with no saved preference. An explicit choice wins, including after reload. Blocked storage and an invalid value retain the recovery path. The earlier studio fixture and unit mounts now request Classic explicitly.
- Used the real startup path for an unavailable session, recovery, an account change and two open tabs. A failed refresh at the oldest picture recovered with the other tab's pin and focus intact. At 390 px a switch in either direction preserved a queued roll, an older search result and the draft. The phone viewer handled full size, pan and fit. Chromium also received native touch swipes. WebKit exercised touch and keyboard controls.
- Played a synthetic master clip, saved its download and checked the exact tail removed after confirmation. The queue checks simulated a server refusal at 60 and an unanswered request. Resume reused the request without duplicating work. Tested both composition models, both provider tests, the writer lock and a 6,001-character prompt shortened to 6,000. Confirmed the original composition test bodies are unchanged after sharing their fixture.
- All three low M6 issues reproduced in targeted tests. Poll jobs on the Collections page unless the matching feed refresh already owns them. Compare snapshots by value across list shifts. Store the original inventory shape without active jobs. The three regressions passed, including an intervening status change and a comparison with the live response. Fixed the test observer's query dependency lint error by rejecting any unexpected thumbnail read.
- Verified that copying a simulated preview copies the writer's actual answer and that a pin can be removed from Line up. The new subject case first looked for Use prompt on a changed template. Verified Save and use with separate scene and subject locks instead. Corrected the singular word count. React logged an interrupted view transition during quick template changes. Both browsers retained the right selection and locks.
- Scoped type checks and lint passed. 29 distinct focused unit tests passed, including the three regressions. Six small groups on the integration branch passed 44 browser cases, 22 per engine. The groups took 16.7, 32.6, 25.7, 47.2, 16.6 and 23.1 seconds. Web build took 4.95 seconds. CSP verification passed for the inline script, nginx header, 11 directives and four security headers. No production use or physical phone check is claimed.

#### T7.1 phone reload correction

- The first review identified one missed caller. The two phone reload checks open the session page, bypassing the studio entry. Chromium reproduced the failure. It showed the new strip while the test waited for a vertical feed row. Set the preference in this file alone. The real session page remains unseeded. Every assertion stayed in place.
- Scoped type checking and lint passed. Both cases passed in Chromium and WebKit, four checks in 28.5 seconds, covering offscreen rows and images, two submissions, scrolling, exact draft recovery and clearing without another submission.

#### T7.1 Line up on phones and viewer deletion

- The second review approved the default change. It also identified a missing check in the viewer parity row. In Chromium and WebKit, Cancel held focus, no request went out before confirmation, and confirmation deleted only the selected id. The viewer closed and keyboard focus returned to the surviving picture.
- In Line up, the prompt intercepted 40 of 44 vertical tap points on Minimize. Restoring the row recovered 43 points. A one-pixel gap restored the last one. On short landscape phones, Minimize now sits beside the field and the tools share a row with status. Generate and the newest picture stay in view. The open menu can extend above the desk. Before this change only 6.8% of its Enhance button was visible at the failing size.
- Chromium and WebKit passed the full 44-point check, collapse and reopen, menu hit, long variable preview and draft retention at 390 × 844, 360 × 640, 667 × 375 and 568 × 320 (eight cases in 33.3 seconds). Six search, keyboard and layout cases passed in 28.4 seconds. Two breakpoint tests, scoped type checks and lint passed. The web build took 10.49 seconds and CSP verification passed.
- Keep the switch after this merge. The production interval at M7a is still outstanding. The operator owns deployment.

#### T7.1 Reading long prompts in Line up

- Review of the phone changes found that after Done the sentence overlapped Show full prompt. Chromium at 390 × 844 reproduced it with only 23 of 44 vertical tap points reaching the button. The row now fits its contents. In short landscape the button shares the top row with Minimize and the sentence. Without the button the sentence can use the full remaining width.
- Extended the four phone cases to measure all 44 points on both buttons after Done, tap Show full prompt and compare the entire dialog with the draft. All eight passed in 48.9 seconds. Both breakpoint checks, scoped types, lint, build (6.39 seconds) and CSP passed. Across T7.1 the targeted runs covered 31 distinct unit cases and 64 browser cases, counting each engine separately.
- Before this last layout adjustment, three fresh local origins on the built app opened the new bar, strip and desk with synthetic data. Median first paint was 56 ms and first contentful paint 72 ms. The warmup page took 9,768 ms, so these numbers say little about cold startup. With both looks included, the final T7.1 entry is 449,625 bytes. The initial scripts linked in HTML total 338,039 bytes gzip against 308,260 at the base. Linked CSS totals 40,991 bytes gzip against 34,535. T7.5 still needs the replacement-only build and comparison.

#### T7.1 Short landscape windows

- The final review approved the default change, merged at `a35a669`, with two minor observations. Keep the existing single font preload and its test together until T7.3 replaces the old fonts. The current preload fetches 41,832 bytes for Classic. The planned replacement fetches the 34,312-byte text face used by Zoetrope.
- Checked the wider Line up desk against the merged app. At 844 × 390 a variable preview had 8 pixels for a 22-pixel line. The desk now grows to fit it when the keyboard is closed. The line measured 22 of 22 pixels at 844 × 390, 768 × 520 and 1024 × 480. The draft survived closing and reopening the desk.
- Scoped type checks and lint passed, as did both breakpoint tests and the web build with CSP verification. Four focused browser cases passed in 20.3 seconds across Chromium and WebKit, covering the preview and keyboard search. The production interval remains outstanding.

#### T7.1 Variable preview above the strip controls

- Reproduced the landscape review's remaining observation on the strip at 1024 × 520. Only 8 of 22 pixels were visible. The same row sizing now applies to both desks when there is a resolved line. The strip gives the full line 22 pixels and leaves 191 pixels for the picture. The side-by-side arrangement still takes over below 510 pixels.
- Verified at 1024 × 520, 768 × 510, 1024 × 559, 1024 × 560 and 1024 × 509. The tests check picture and button visibility, the full preview line, no overlap and retention of the typed draft. The strip and Line up passed in both engines, four cases in 13.1 seconds. Scoped types, lint, both breakpoint tests, the build (11.61 seconds) and CSP passed.

#### T7.1 Focus and touch in the Library

- The strip preview fix merged at `b0a7f60`. While checking the replacement coverage, reproduced two losses in the new Library. Switching from the first lighting word to the second placed focus back on the first after the exit animation. A cancelled touch outside the choices discarded a typed filter.
- Followed Claude Code Opus 5.6 on xhigh on switching in one press and waiting for a completed outside tap. Kept the existing Tab and Shift+Tab containment required by the keyboard tests. The button now identifies its dialog. Escape returns to the right word, and selecting a search field keeps focus there. Checked the switch in the running studio before and after the change. The phone test uses a dispatched touch cancellation followed by a browser tap.
- The initial browser test counted the portal wrapper too. After targeting the dialog, a cold page timed out at Loading studio. On the ready fixture Chromium reproduced the focus loss and cancelled filter. Four cases in Chromium and WebKit then passed in 22.7 seconds. Four more checked normal and reduced motion in 9.8 seconds. Scoped types (66 files), lint, seven focused unit tests (22 assertions), web build (30.67 seconds) and CSP passed. No production trial or physical device is claimed.

- Review identified a drag across the dialog edge that still dismissed the choices and a plain label press that returned focus to the entire Templates panel. Both reproduced in Chromium. A completed click now checks the start and end of the press. A focused ancestor gives focus back to the edited word. Verified the full selected text remained in the open filter and the second trigger regained focus in the live app.
- All eight focused Library cases passed in 27.1 seconds across Chromium and WebKit. All four motion cases passed in 10.8 seconds. Nine focused unit tests, scoped types, changed-file lint, build (31.36 seconds) and CSP passed on the correction.

#### T7.1 Model loading and recovery on the desk

- Library focus merged at `850b71f`. Three focused Chromium cases then reproduced a danger treatment during the initial model load, a failure without an alert and hidden recovery on a folded phone. The folded Retry control measured 0 × 0 pixels.
- Followed Claude Code Opus 5.6 on xhigh. One live region stays mounted through a fold. A pending first request shows a neutral loading line. A failed or empty result offers Retry above the folded preview. Retry stays focused but ignores repeated activation while busy. Success restores the editor or Edit only if focus stayed on Retry. Kept the existing error wording.
- In the running studio with a simulated 503 at 320 × 640 the alert measured 232 × 44 pixels, Retry 44 × 44 and the folded preview 288 × 44. The expanded editor ended at 492 px and the status row began at 494 px. No physical phone or production request was used.
- Both browsers initially put the strip caret at 14 after the test's Home key. The test now sets and checks a known caret before releasing the response and requires the same position afterward. Fixed two void-expression lint errors in the test. The four focused cases passed in Chromium and WebKit, eight passes in 46.8 seconds. These include three queued prompts across a failed load and Retry, repeated activation, text selection and editing during recovery. Scoped types (260 files), changed-file lint, seven unit tests (22 assertions), web build (42.39 seconds) and CSP passed.

- Independent review found a focus loss when clicking Retry in WebKit. It also flagged background refreshes and longer server errors. Confirmed all three. A pointer press now gives Retry focus so typing after recovery replaces the selected text. The 30-second background poll keeps the last alert visible. Only a first load or an explicit retry shows loading.
- Included the request ID in the simulated 503. On the 320 px strip the full message extended 10.625 px into the Model button. The status row now grows for inventory messages. The alert ended and the button began at 540 px. In Chromium and WebKit all 14 targeted checks passed in 1.1 minutes. Scoped types, changed-file lint, 18 focused units (44 assertions), web build (32.29 seconds) and CSP passed on the correction.

- The second review confirmed the runtime corrections and rejected the promise returned to a caller expecting a void callback. Focused lint reproduced the error. Restored the shared callback and used the query directly for the new desk. Both shared source files now match main. Added a distinct first failure before polling and reproduced a changing alert when the server returned a different request ID. Keep the first ID for an unchanged error until the person retries. This checks rendered alert text. Screen reader announcements were not measured.
- On the latest local correction, scoped types passed across 348 files. Lint passed on the desk, both callers and the browser files. Twelve focused units passed with 24 assertions. Eight inventory cases passed in each of Chromium and WebKit, 16 passes in 1.1 minutes. Web build (14.22 seconds) and CSP passed. Initial JavaScript totaled 338,317 compressed bytes against 308,260 at baseline. This still includes the switch. No full-suite or final retirement measurement is claimed.
- The two reviews used Claude Code Opus 5.6 on xhigh. The last verdict on `6c5013b` was REJECT. The follow-up remains local pending independent acceptance. The production interval and removal tasks stay open. The private test inventory now links 1,475 of 1,649 declarations to candidate successors. Another 40 have proposed retirement reasons and 159 remain open. A focused draft test confirmed that Undo after Clear restores only the roll left at the removal commit.

- On the release request, a third independent review approved the correction and rollout guides. It confirmed the focus, alert, layout and shared callback fixes. Corrected two guide examples to match the desk's **Auto** button and the strip's **Refine 3 of 8** format. Ship with the switch for the production trial. Classic removal remains gated on that trial.

## Discovered (not approved)

(none yet)

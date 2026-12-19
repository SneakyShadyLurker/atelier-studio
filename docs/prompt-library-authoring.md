# Prompt Library authoring

How the Prompt Library's templates, variable lists and tag dimensions work, how to author them so rolls stay varied and coherent, and the per-model prompting contracts that template bodies, variable-list values and the text-LLM metaprompts must follow. The resolver, the coherence engine and the audit CLI named below are the source of truth for behaviour; this document explains how to use them.

The Prompt Library is gated by `PROMPT_LIBRARY_USERS` (default empty). Non-listed users get a 404 on `/api/prompts/*` and no UI.

---

## The data model

Six tables back the Prompt Library, all keyed off `user_id`:

```
prompt_templates(id, user_id, name, body, sort_order, …)
  body contains {{var::ListName}} slots; the resolver substitutes one option per slot per render

variable_lists(id, user_id, name, …)         "atom" categories: e.g. modern_outfit, face
variable_options(id, list_id, value, weight) one phrase per option

tag_dimensions(id, user_id, name)            coherence axes: e.g. "Setting context", "Daypart", "Era"
dimension_tags(id, dimension_id, label,      tag values: e.g. "private-residential", "late-night", "1980s"
               parent_id)                    parent_id nests a tag under a broader one

option_tags(option_id, tag_id, polarity)     many-to-many wiring between options and tag values;
                                             polarity is 'require' (default) or 'exclude'
```

**The resolver** (`web/src/lib/promptResolver.ts`) picks one option per `{{var::ListName}}` slot per render. The same `{{var::X}}` slot referenced several times in a body draws **independently** per occurrence, and the occurrences are forced **mutually coherent** (pairwise) by the SAT solver. To make N references vary *deliberately* on a tagged dimension, group them into distinct subjects with the `{{var::X@N}}` grammar (below). Picks are constrained by **pairwise** coherence:

> For each pair of slots (A, B) in a template, on every dimension D where BOTH chosen options carry at least one tag, the two options must share at least one tag value on D. If either option has zero tags on D, the pair is unconstrained on D (wildcard pass).

One edge case matters more than any other, **fully tagged + disjoint = structurally unsatisfiable**:

> If list A is *fully tagged* on dimension D (every option carries at least one D tag) AND list B is *fully tagged* on D AND their tag-value sets are disjoint, no admissible pairing exists. The resolver searches, then returns "no coherent combination - relax tags or unpin an axis".

Always preserve an escape hatch, at least one option on at least one of the two lists untagged on D, when wiring a dimension.

### Tag polarity: `require` vs `exclude`

Every `option_tags` row carries a **`polarity`**: `'require'` (the default, described above) or `'exclude'`. The complete pairwise check, implemented once in `shared/src/tagCoherence.ts::conflictingDimensions` and consumed by `web/src/lib/promptResolver.ts::firstConflictDimension` and `api/src/prompts/dimensionCoherence.ts::conflictDimensionIdxs`, is:

> On dimension D, options A and B conflict if **either** A's *exclude* set on D intersects B's *require* set on D (or vice versa), **or** both carry a non-empty *require* set on D and those two sets are disjoint.

- **An exclude-only option is a wildcard under the require clause.** With an empty require set it can never trip the disjoint-set test, so it pairs with everything *except* the tag values it names. That makes `exclude` the low-collateral form.
- **Exclude bites against a partner's whole require set.** An option excluding `Milieu:wild-outdoor` conflicts with any partner that requires wild-outdoor at all, including one that also requires `domestic`. Keep exclude sets tight.

Reach for `exclude` when the constraint is "never here" and `require` when it is "only here". A state that is merely implausible outdoors should exclude `wild-outdoor` rather than require every other label: the require form also drops every untagged partner.

**Reading the data.** The wire type splits the two: `VariableOption.tagIds` carries require tags only, `VariableOption.excludeTagIds` the excludes. A script that reads `tagIds` alone reports exclude-tagged options as **untagged**. Read both fields, or read `option_tags.polarity` directly. The API rejects a tag that is both require and exclude on one option.

### Tag hierarchies (`dimension_tags.parent_id`)

A tag can nest under another tag in the same dimension. Before any conflict check, both engines expand an option's tag set to its **ancestor closure**, so tagging an option with a child implies every ancestor. Implemented in `api/src/prompts/librarySnapshot.ts::rebuildSnapshotDerivedFields`, mirrored in the web resolver's `buildResolveIndex`, and applied to require and exclude sets alike. Use it when a dimension needs coarse and fine levels (`Daypart:evening` under a broader `after-dark`) without re-tagging every option.

### Weights

Each `variable_options` row carries an integer `weight` (0-100, default 1). A higher weight is proportionally more likely to be picked when the coherence solver has no structural reason to prefer one option over another. Weights bias *sampling*, not *satisfiability*: a weight-1 option that is the only structurally viable bridge is still picked. Values outside 0-100 are rejected at the API boundary and by the DB CHECK constraint.

**Weight 0 is the manual-only shelf, not "very rare".** A weight-0 option is never picked automatically (not by the solver, its over-constrained fallback or a sweep) but stays listed in the picker and can be pinned. Because it is unreachable automatically, it is also invisible to the SAT solver, the audit's dead-option detection and the coverage counts. A **populated** list must keep at least one option at `weight > 0`; setting the last one to 0 returns 400. **Optional distinguishing features (ink, piercings, adornments) should be none-dominant**: the "none" option carries most of the weight so the feature is the exception, not the norm.

---

## The three-tier prompting architecture

The text models do not use sampling as a diversity control. An open-ended LLM instruction repeated across calls converges on the model's modal completion (every "creative setting" becomes the same place), so diversity has to be engineered prompt-side. Every template slot belongs to exactly one tier:

| Tier | Owns | Mechanism | Never |
|---|---|---|---|
| **1: var lists** | Identity, body, aesthetics, taste, registers | Curated options + weights + dimension tags + SAT coherence | Convert to ai-fill: lists guarantee distribution coverage, weights encode taste, and tags and SAT only see lists |
| **2: ai-fill** | Synthesis across rolled facts | One routed text-model call per roll fills all blanks and sees the entire resolved skeleton | Use for axes needing guaranteed coverage or register enforcement |
| **3: seeded glue** | Bridging 1 → 2 | `{{random}}`/`{{var}}` **nested inside** an ai-fill instruction resolve client-side BEFORE the LLM call | Leave a fill instruction fully open when its choice spans a known axis (era, venue category); seed it |

Tier-3 patterns:

- **Era draw.** `…consistently styled as the {{var::era}} …` nested in the fill: the client RNG picks one option from an Era-tagged list and the LLM renders it. Other fills in the same call reference "that same era" and cohere automatically. A list (rather than a `{{random}}`) makes the axis pinnable in the composer, sweepable and visible to SAT.
- **Venue-category seed.** `{{ai-fill: a concrete, specific {{random::cozy domestic::gritty urban::…}} location …}}` collapses the modal-completion problem to within-category choice. It is only safe while each category stays *broad*: a nearly concrete category has one modal realization and collapses inside itself.
- **Decomposed axis.** Two orthogonal `{{var}}` slots the fill must reconcile: `set the scene in <venue>, {{var::place_state}}; invent the concrete objects, furnishings and surfaces this exact place in that state would hold`. Both are drawn independently, so entropy is multiplicative and neither slot is a finished picture.
- **List-render hybrid.** `{{ai-fill: she is caught in this exact moment, render it concretely: {{var::situation}}}}`: the list guarantees moment variety, the LLM contextualizes it.
- **Story tell.** `In the frame: {{ai-fill: one small visible tell … shown concretely and never explained}}`: pure Tier 2; the skeleton's per-roll picks supply the entropy.

Supporting rails: the ai-fill system prompt (`api/src/prompts/aiFillSystemPrompt.ts`) defines the role and permissions, separates inputs with XML tags, gives an ordered procedure, and carries the **OPEN CHOICES**, RENDER DON'T RESTATE and **EXPLICIT REGISTER** rules. It never invents sexual content, and the target-image-model block owns the downstream ceiling.

**The fill-boundary coherence rule.** Var picks nested inside an `{{ai-fill}}` instruction resolve in their OWN context: `buildAiFillRequest` (`web/src/lib/resolveAiFillItem.ts`) resolves the masked static text with one seed and each instruction separately with `seed + i + 1`. SAT coherence therefore never crosses a fill boundary: a tagged-dimension pairing split between static text and a fill (or between two fills) is silently unenforced at runtime, even though the audit's SAT pass validates the whole body as one joint context. **Keep coherence-critical tagged slots in ONE context: all static, or all inside the same single instruction.** The audit CLI's `FILL BOUNDARIES` section flags every non-vacuous cross-context pairing; keep it at 0 warnings.

**Cost model.** The text model fills up to eight blanks together. More instructions can use more tokens. Each local still-image roll has its own fill, shared by all images in the batch. When the writer returns a partial answer with clear slot positions, Atelier keeps each completed fill in the prompt. It renumbers the remaining blanks and sends only their instructions on the next call. Templates without blanks skip AI Fill.

**Batches multiply copies, rolls multiply characters.** `/api/generate` takes one resolved prompt + `count`; all `count` tiles share the identical prompt and fills. Variety comes from firing many rolls (Sweep) at low count, never from raising count.

---

## Modularity

**Entropy is the goal.** A template's value scales with `Π(domain_size_i)` across its slots, narrowed by the coherence constraints. Prefer more slots over more values per slot, provided each slot represents an axis the viewer would notice varying.

1. **List names are short snake_case identifiers; option values are expressive phrases.** Keep names 1-3 words. Option values are full noun phrases or descriptive clauses written to slot into prose naturally.
2. **Decompose orthogonal axes.** If a list's options bundle two independent ideas ("three college roommates in their twenties"), split them (`group_size` × `group_relation` × `group_age_register`) and let the template prose compose them. Independent axes give multiplicative entropy.

   **Redistribute specificity, never reduce it.** The failure this prevents is a list whose options have grown into *finished pictures* (venue + props + narrative state + implied daypart in one value), so the fill transcribes rather than synthesizes and sweeps repeat whole images. Do not abstract the values; that surrenders client-RNG entropy and re-triggers mode collapse. Split instead: the venue stays an identity nudge ("a bathroom", "a jazz cellar"), and the dressing or state moves to a place-free state list whose values are *directives to invent* ("a task in mid-flow, the tools and materials out and in use"), never the props themselves. Category-equal sampling (a category-branch `{{random}}` over per-category venue lists) beats per-option weights when a large venue list is category-skewed.

   **A state value is depicted, not inferred.** A narrative state ("someone left mid-task and hasn't come back") reads as a story to a human; an image model **depicts it literally** as an empty, disused room. Krea's Qwen3-VL encoder parses sentences as language, so implied absence lands in the frame every time, and restating the same bias in the list value, the fill instruction and the style stem stacks it into a dominant signal.

   - Write the present condition the camera sees, not the backstory that produced it: `half-packed, gaps where things used to be` → `half-unpacked, new things still finding their places`.
   - Audit a state or atmosphere list for valence, not just keywords. Most offenders are plain English implying absence or neglect.
   - Keep intentional genre decay (a ruined temple, a derelict corridor) in the venue axis that owns it, never in a modifier that fires on every template. When an anti-decay instruction co-exists with such a list, give it an explicit "unless the location's own name makes it a ruin" exception.

   **Never bake an axis the template already draws.** A location option must not name a time, weather or light quality that a time, weather or lighting slot in the same sentence already supplies. Tags cannot catch prose-baked dayparts. Weather that is constitutive of the concept (a storm-lashed lighthouse) is the exception.
3. **Match atom scope to the template's subject scope.**
   - **Single-subject template:** reuse single-subject atoms (`age`, `ethnicity`, `hair_texture`, `face`, `frame`, `situation`, outfit lists, plus a distinctness layer such as `personality_archetype` and `makeup_style`). Each slot resolves to one value, which is what one subject needs.
   - **Diptych / multi-panel of the SAME subject:** reuse single-subject atoms. To guarantee identical values across panels, reference the same subject group (`{{var::X@1}}` on both panel slots) or lock it in the body prose ("identical across both panels").
   - **Multi-subject group template:** single-subject atoms produce N clones of one woman. Use group-level atoms (`group_size`, `group_age_register`, `group_relation`, `group_dynamic`, …) or per-subject `{{var::X@N}}` slots. `@1`, `@2`, … each form an independently coherent subject group; cross-subject pairs are unconstrained by construction, while bare (no `@`) slots bridge to every subject. See `web/src/lib/promptResolver.ts` (subject-scoped coherence) and `api/src/prompts/dimensionCoherence.ts` (`templateSatisfiableByOccurrences`).

   Mismatching atom scope is the silent failure. Always read a list's actual values before borrowing it across scopes: a value that reads single-friendly may describe a group activity and summon phantom off-frame figures.
4. **Universal atoms vs scope-specific atoms.** Scope-neutral lists (`time-of-day`, `mood`, `lighting`, `atmosphere`, `viewer_angle`, `pose`) work for any template. Genre-specific siblings (`fantasy_location`/`scifi_location`, …) stay with their genre. Shared modifier lists must stay **place-free and medium-neutral**: photography words on a list shared with painted templates push every painted roll toward photoreal.
5. **One list owns exactly one axis; audit against its neighbours, not just itself.** A list drifts by absorbing capacity another list already owns (an archetype list that also holds occupations and moods). Before extending any list, diff it against every list that co-occurs with it in a template body. Duplicated capacity is wasted entropy at best and contradictory prose ("nurse, a nurse") at worst. Where two anchors overlap by design (occupation and archetype), draw them as alternatives in one `{{random}}`, never both.

   **Effective variety ≠ nominal variety.** Judge a list by "would someone tell these two apart in the frame", never by `COUNT(*)`. Cluster neighbours inflate the count while narrowing what the viewer sees.

   **Era-portability is an authoring duty, not a tag.** `{{random}}` branches carry no tags, and most options are untagged on Era, so SAT cannot catch an era-locked value. Where the look is era-portable but the term is not, rename rather than delete.

---

## Prompting guidance for the cloud production model

Sunburst has a dedicated prompt contract in [`gptSystemPrompt.ts`](../api/src/prompts/gptSystemPrompt.ts), based on [OpenAI's GPT Image 2.6 prompting guide](https://developers.openai.com/api/docs/guides/image-prompting).

Describe the intended result through concrete subjects, composition, materials, light and action. Keep simple requests concise; use labeled sections when a complex brief benefits from them. Distinguish each subject and its relationships. Preserve the requested medium, level of polish and visible identifying details. Intentional grain, natural skin characteristics and weather are valid details, not automatic defects.

Quote exact image text and specify its placement and typography. For edits, state the change first and identify what must remain unchanged. Number reference images in attachment order and assign their roles explicitly. Retain applicable safety requirements without relying on undocumented keyword-filter claims.

Enhancement, fill fragments and complete concepts share this visual guidance while retaining their own output contracts. Code still owns fill insertion and section assembly.

**Cloud-lane moderation.** GPT image requests pass Atelier's own input gate ([providers](providers.md#gpt-only-input-moderation)) and the provider's input and output checks. The provider's output check scans the rendered image, so wording alone cannot clear a garment state that renders exposure. `gptImagePhrasing.ts` encodes the phrasing rules for this lane: no youth-coded register (age phrased as twenties, thirties, forties), no transparency vocabulary on clothing, and at most two reveal cues per garment. Lists reached by cloud-lane templates follow the same rules; a list written for the local lane must not be referenced by a cloud template.

Prompt instructions cannot guarantee exact preservation or improved output quality. Inspect representative generations and edits before making those claims.

## Prompting guidance for the local production models

**Krea 2** takes plain natural language and nothing else. Sources: the official [krea-ai/krea-2 prompting guide and its example prompts](https://github.com/krea-ai/krea-2/blob/main/docs/prompting.md) and [`expansion.txt`](https://raw.githubusercontent.com/krea-ai/krea-2/main/docs/expansion.txt) system prompt, plus the [InstaSD ComfyUI field guide](https://www.instasd.com/post/krea-2-prompt-and-style-guide-comfyui) and the [fal prompting guide](https://fal.ai/learn/tools/krea-2-prompting-guide).

Atelier's word budgets, positive-phrasing rules and texture exclusions are local authoring policies; they do not define universal native Krea 2 limits. See the [prompt-budget evidence and queued preparation lifecycle](./providers.md#krea-2-prompt-budget).

| Axis | Krea 2 (Qwen3-VL-4B encoder · CFG 1.0 · 8 steps by default · ≤2048px) |
|---|---|
| Structure | Natural-language description of the finished photograph: one cohesive paragraph or a comma-separated descriptive phrase string. The official "long detailed prompts yield best results" is **bounded** (see Length); every official example is under 150 words. |
| Scene complexity | **The binding constraint, not length.** Padding a prompt with **new props** flattens the described lighting monotonically, while padding with **restatement** does not. Every named object has to be lit to be visible, so an inventoried setting talks the model out of its one light source. Name only the props the moment needs, and spend everything else on the subject, the light source and its falloff, and one or two textures. Restating the subject in different words is the correct way to add emphasis. |
| Length | Atelier targets 200 words for a single-subject assembled prompt (`api/src/prompts/promptBudget.ts`). Queued preparation attempts condensation above 270 words, targeting another 120 words per additional depicted subject (320 for two, 440 for three). Ai-fill keeps the 200-word baseline. These are cost and latency policies. |
| Exclusions | **State them positively; negations do nothing.** "no other people anywhere" behaved like no instruction at all, while "the only figure on the platform, the platform bare and empty for its whole length" cleared bystanders. Every negative is zeroed at CFG 1.0, so write the state you want the frame to be in. |
| Encoder | A 4B **vision-language model**, not CLIP. It parses grammar: spatial relations, possessives and counts survive. Keyword confetti ("masterpiece, best quality, 8k") is ignored. |
| Emphasis | `(word:1.2)` weighting is **broken**: scaling one token's embedding shoves the whole conditioning. Emphasise by **order** (the encoder front-loads), by **restatement**, and by **specificity** ("oxblood" beats `(red:1.5)`). |
| Negation | **There is no negative text channel.** Every row runs CFG 1.0 with an inert `ConditioningZeroOut` negative. A negation inside the positive prompt tends to summon what it names. Translate every unwanted thing into the positive visual state you want, or drop it. |
| Failure mode | Mushy output traces to **two competing actions** in one prompt, or **zero described light**. Name one action, and one light source with its direction and quality. |
| Lighting | **Name the physical emitter**, not the light's quality: "harsh sodium-orange glow" resolves, "high-contrast hard light" does not. Studio jargon (`key` / `fill` / `rim`) is the same failure. **Two sources at different colour temperatures** is a reliable pattern ("cold blue daylight mixing with warm tungsten bulbs overhead"). |
| Text rendering | Put the literal words in quotes. Weakest axis: adequate for a shop sign, not a poster headline. |
| Adult content | Use natural-language anatomical prose, never tag lists, stated once and plainly inside the Length budget. Anatomy inventories are the biggest consumer of the budget in practice and crowd out the lighting clause. Whether a given finetune renders adult content is a property of its weights; check the model card. |
| Anti-patterns | Keyword soup; weighting syntax; negations; structured JSON captions. |

**What this means for template bodies.** Krea's own `expansion.txt` carries two rules template bodies should follow: *"Faithfulness First: do not add new objects, props, characters or animals unless the user clearly implies them"* and *"Avoid Over-Specification"*.

- **Negation is safe in an ai-fill instruction, unsafe in static body text.** The text model reads "never write X" as an instruction; static template prose lands verbatim in the image prompt, where negation is dead. Put prohibitions in the fill instruction and positive description in the static text.
- **Analog-exposure vocabulary belongs on a capture-medium axis, never in a shared modifier list.** Lens flare, halation and low dynamic range are Krea strengths, but they are photography words; on a lighting list shared with painted templates they push every painted roll toward photoreal. Nest a capture-medium slot inside the photoreal branch of a medium `{{random}}`: `resolveText` runs `resolveMacros` before `collectVarOccurrences`, so a var nested in an unpicked branch never resolves.
- **Era decides colour, and the capture instruction has to say so.** An unconditional palette sentence silently asserts colour, so a pre-photographic era comes back graded on a modern film stock. Give photographic templates an explicit ladder: **pre-photography** → earliest process, monochrome; **film eras** → the plate or film that decade used, monochrome or colour as was ordinary then; **consumer-digital eras** → the everyday digital camera of the time (a small-sensor compact with built-in flash through the 2000s, a phone camera from the 2010s); **future eras** → modern large-format digital capture, full colour. For monochrome, restate the palette as tonal facts rather than banning colour.
- **A selfie is a stance, not a medium or an angle.** Who holds the camera is its own axis, era-gated in prose (a phone self-portrait is impossible before consumer digital). Full-figure templates need full-figure-safe variants (a mirror self-portrait, or a propped camera with both hands free). On a front/back diptych the mirror is the mechanism that supplies the second view. The selfie clause must explicitly override any observational ("unposed", "unobserved") register in the same body.
- **Krea 2 cannot render film grain, and asking harder makes it worse.** Grain is a sub-pixel stochastic texture; give it a size or density and the model resolves it as literal objects (sequins, confetti). What renders reliably is the low-frequency optical half: halation around a named light source, burnt highlights and blocked shadows, low micro-contrast, corner softening. **No prompt, template, option or system prompt may request grain, name a grain size or density, or call a stock fine- or coarse-grained.** Real grain is a post-process; a pixel-space grain node judged at 100% degrades at the grid's downscaled, lossy-encoded thumbnail size, and a selector inferred from prompt text fires far more often than intended.
- **One owner per camera axis.** A viewer-angle list owns vantage (height, rotation, distance, placement) and nothing else; a capture-medium list owns emulsion and optics and names no focal length. Angle options must respect the body's framing lock: in full-figure templates, shot sizes, foreground occlusion and camera *moves* do not belong on the axis.
- **Fine repeating patterns are a Qwen-VAE trap.** Krea 2 inherits the Qwen Image VAE's halftone grid, which corrupts patterns whose grain approaches its own (hair strands, weave, mesh, lace, knit, freckling), worst on a full-length figure at 2048. Describe hair by mass, weight and fall and garments by cut and drape. The same VAE collapses image batches on encode, so image-to-image refinement on Krea rows needs care.
- **Skin realism: only the micro half is promptable.** Pores and subsurface scattering are native (often over-rendered). Macro-geometry (cellulite dimpling, waistband indentation, stretch marks) does not survive. Never write an abstract quality descriptor ("realistic skin"), never name a skin condition, and prompt the physics that reveals it instead: contact, weight on a surface, a strap creasing a shoulder, low grazing light. Atelier's writers exclude skin markings entirely ([providers](providers.md#atelier-excludes-skin-marking-requests)).
- **A closing constraints block ("no glamour posing, no staged symmetry") is a cloud-lane device.** On Krea it is at best inert and at worst summons what it names; prefer the positive form ("her attention absorbed in her own moment, eye-line off the lens").

**MOSS Image** (`moss-base`) is a separate local lane with its own contract; none of the Krea rules above carry over unless restated here. Official sources: [OpenMOSS/MOSS-Image `USERGUIDE.md`](https://github.com/OpenMOSS/MOSS-Image) and its prompt-enhancer skill, the [technical report](https://arxiv.org/html/2610.23374v1) and the upsampler prompt of the [official ComfyUI template](https://github.com/Comfy-Org/workflow_templates/blob/main/templates/image_moss_image_t2i.json). Rules marked "community" come from published sample prompts and user reports for the Base checkpoint in November 2026.

**Evidence status.** The rows moved from the SFT checkpoint to Base on 2026-11-12. The contract was revised that day from the sources above (capture naming, style-realism words, length band, age, focus, the brainstorm tail and short-prompt expansion) **without matched-seed renders on Base**. The remaining rules (sharpness, skin texture, build, positive exclusions, no condense pass) were measured on SFT and are assumed to carry over. Treat a defect that follows every prompt as a reason to render a comparison, not as settled.

On 2026-12-19 the writers took the longer length bands, the furnished place and the composition rules below (the order of the parts, where each person sits in the frame, panels and lettering). They follow Ephemera's MOSS metaprompts, where a real writer model was measured against the old and the new wording, and the designed-image section of OpenMOSS's prompt-enhancer skill. **Nothing was rendered for this revision in Atelier.** The Enhance wording was sampled as text against one local writer model at low effort, old against new, on a kitchen scene, three friends on a terrace, a film poster with a seven-word title, a front and back diptych, a studio backdrop and a logo:

- Lengths moved as intended: one person 396 to 441 words (211 to 236 before), three people 412 to 607 (226 before), the poster 324 to 420 (243 before), the logo 167 to 195 (116 before). The studio backdrop stayed plain.
- A draft that read "Compose the frame, then describe it" made the writer return its whole prompt twice in its one run on the three-person scene; reworded to "Describe the picture once", three runs returned it once.
- The poster gained an invented tagline in one of two runs until the lettering rule opened with "exactly the wording the user gave"; four runs after that carried the title alone, stacked on two or three lines. The writer wrote each line break as the characters `\n`, which `USERGUIDE.md` accepts alongside a real line break.
- The furnishing reached things lying beside a person (a mug and a receipt on the kitchen table). Small counts on one model: treat them as a check of the wording, not as rates.

The layout writer was sampled the same way on 2026-12-19 (the local writer at effort `none` in JSON mode, the prose above as input, text only):

- Two sisters, three friends (twice), two diptychs and three posters all came back as valid layouts holding 0.97 to 1.00 of the prompt's words, the poster titles stacked on two or three lines in a `top` or `bottom` band.
- One three-person answer dropped the whole paragraph about the place and still held 0.81 of the words. The summary rule now names the place, the lower bound moved from eight tenths to nine, and three reruns kept the paragraph.
- A couple embracing and four friends in a row answered with no items, as asked. A triptych and a single person came back as layouts the validator rejects, so the prose stays.
- A shop sign in a street scene became a title band in its one run. The rule that lettering inside a scene is part of the place now stands on its own, the validator accepts a title only on a prompt that names a designed image, and three reruns boxed the two people and left the sign in the summary.

| Axis | MOSS Image (Qwen3.5-9B encoder, up to 4,096 tokens · ER-SDE 50 steps · CFG 3 · ~2 MP) |
|---|---|
| Structure | Flowing English prose describing the finished picture, opening with the medium and the subject, never with a verb (official enhancer and upsampler): one paragraph for a simple image and a paragraph for each part of a complex one. Prose beats booru tags. |
| Composition | Describe the picture once, in one order: the kind of image and who or what it shows, the framing with the camera's height and distance, each person or principal thing in turn, the place, the light, the look. Say where each thing sits in the frame in plain words from the viewer's side (on the left, in the centre, on the right, in the foreground, behind) and keep left and right, the way each body faces and what each hand touches the same wherever the prompt returns to them. The official skill asks for spatial relations in words in a caption; boxes belong to the model's separate layout format, which the writers never write: queued preparation converts a prompt that qualifies (Layout row). |
| Several people | Anchor each person to a part of the frame with clear space between them, so that no body hides another unless the request describes contact. Finish one person before starting the next, each with their own appearance, clothing, pose, gesture and gaze and a comparable share of the words, then say how they relate. Name the side of each person the light reaches. |
| Place | Two or three sentences, never a bare phrase: the kind of place, its walls and its floor or ground with their materials and colours, the furniture and the ordinary things that stand in it and where, and what shows behind the subject, near and far. OpenMOSS's reference caption prompt (`USERGUIDE.md`, Image Captioning) has a long caption describe the composition, the setting, the colours and the lighting in detail, and its enhancer skill lists setting, materials and palette among the choices to make visible. What the user or the brief says about the place is kept; the rest is furnished only with what such a place holds on an ordinary day. The furnishing is the one thing the writers add: it brings no lettering and no further person, and nothing to what a person wears, holds or uses. A plain backdrop or an empty setting that was asked for stays plain. This is MOSS-only: Krea 2 loses its described light to every prop the frame must show. |
| Panels | Only when the request asks for an image split into panels, such as a diptych or a triptych: first the number of panels and their arrangement, then each panel in turn, then what stays the same across them (the person, the clothing, the place, the light). Any other prompt never mentions panels: in the writer sample a looser rule leaked "two-panel-free" into a poster prompt. |
| Layout | MOSS also reads a layout prompt, the JSON its own `MOSSImageLayoutPrompt` node emits: a summary of the whole picture plus one item for each person or piece of text, with a caption and a box in whole pixels measured from the canvas centre. Templates, ai-fill, brainstorm and Enhance still write prose. Queued preparation shows a prose prompt to the layout writer (`MOSS_LAYOUT_SYSTEM_PROMPT`, the `caption` task) when it names a diptych, a poster or cover with quoted lettering, or two or three people (`mossPromptWantsLayout`, a cheap gate), whatever its length and after any expansion. The writer rearranges the prompt into a slot form and writes no new description: a summary, an entry for each person or panel and one for the title, each naming a slot from a closed set (`left` and `right`; `left`, `centre` and `right`; `left panel` and `right panel`; `top` or `bottom` for a title, beside up to three people). It answers with no items when no slot fits: one person without a title, more than three people, people who touch or overlap, three or more panels, lettering on a thing inside the scene. The batch stores the slot form, and dispatch compiles it to pixel boxes for the size it renders (`compileMossLayoutPrompt`), so one stored layout stays right at every ratio. An answer is rejected, and the prose kept, when it is malformed, writes a box of its own, names a title the prompt does not carry on a designed image, or holds under nine tenths or over thirteen tenths of the prompt's words. Only a row whose graph hands `{{prompt}}` to a `CLIPTextEncode` unwrapped is converted; a graph that joins a trigger word to the prompt keeps prose, and renders a stored layout as its prose. The slot table and its geometry are Ephemera's, which renders the same model with them; Atelier has rendered nothing against them. `MOSS_AUTO_LAYOUT=false` turns the pass off. |
| Length | No Atelier word budget and no condense pass: long library prompts render as faithfully as shorter rewrites, condensation drops props, and `MAX_PROMPT_CHARS` keeps English-prose prompts inside the 4,096-token context (a character cap, not a token bound). OpenMOSS's enhancer sets no word budget. The model trained on short, medium and long captions in equal shares, and the long ones have a median of 193 tokens and a 90th percentile of 293 (technical report, Table 7), roughly 150 and 225 words; community sample prompts sit near 100 words. The writers aim for the bands `api/src/prompts/promptBudget.ts` owns: 300 to 450 words for a detailed scene with one person, about 560 with two and about 120 more for each further person (680 with three), with a ceiling of about 850 words that keeps a prompt inside `MAX_PROMPT_CHARS`. They are lengths to aim for, not limits: nothing condenses or rejects a MOSS prompt for its word count, a deliberately minimal image stays minimal, and detail is never cut from an already detailed prompt. Brainstorm states them as field words, less what assembly appends (`mossFieldWordBands`: about 240 to 390 for one subject and 500 for two, shorter by the panel contract on a diptych), and its output budget and stream drain rise with them (`docs/providers.md` § MOSS Base). The bands are Ephemera's MOSS ceilings for one, two and three people, which rose once its writers furnished the place: a real writer model then wrote groups at or past the shorter ceilings, and the place crowded out each person's description. Until 2026-12-19 the band was 150 to 250 words, and about 400 for several subjects; the official ComfyUI upsampler's 220 to 320 word band was used until 2026-11-12. |
| Short prompts | OpenMOSS calls CFG 3 sufficient for long prompts and recommends raising it for short ones, the official ComfyUI template upsamples short prompts by default, and community reports describe short prompts on Base as soft. The rows run one CFG, so queued preparation expands a prompt under 60 words with the MOSS enhance prompt before dispatch and the batch keeps the expanded text. A writer refusal stops the batch. If expansion fails for technical reasons, the original prompt renders. A prompt of 60 words or more, or `MOSS_AUTO_EXPAND=false`, bypasses the pass; a manual Enhance result that is still under 60 words is expanded again. The threshold is MiniMax H3 Image's and was not measured on MOSS. |
| Facets | Only those the scene needs: subject (user-provided age as a number or a decade, build, hair, each garment with its material), pose and action, spatial layout, setting, framing and camera height, light (source, direction, colour temperature, how it falls on skin and surfaces), tone or medium. Age is omitted when the user does not provide it, never inferred. The light is always described, even when the request names none: community reports single it out as the detail that most improves a photoreal render. |
| Photoreal | Open by naming the kind of photograph. A kind the user names is kept (a studio portrait stays one). With none named, the writers default to a plain everyday capture such as an amateur photograph, a candid smartphone snapshot or a compact-camera photo, the register community prompts use. The photograph is the medium of the whole image, never a print shown inside it. Until 2026-11-12 the writers avoided the word "photograph" on a week-one report that it rendered a printed photo; published prompts use it throughout, so that rule was dropped. |
| Sharpness | Keep photoreal prompts sharp: no blur, motion blur, grain, noise or soft-focus wording the user did not ask for, because MOSS renders it literally (its training captions describe image artefacts instead of filtering those images out). The setting stays in focus with the subject unless the user asks for a blurred background or a shallow depth of field (community: Base blurs backgrounds by default). Carry a candid register through framing, the caught moment and light, and name fine detail the scene should resolve (natural skin texture with fine pores, hair strands, fabric weave). Naming skin texture is MOSS-only; Krea and cloud writers never name a micro-texture. |
| Body shape | Name the build outright ("a slim waist"); an implied build drifts. |
| Exclusions | State them as the positive visual state. The prompt never reaches the negative: the row's negative is fixed and quality-only (`worst quality, bad anatomy, watermark, jpeg artifact`). |
| Text rendering | Literal words verbatim in double quotes, in their original language, capitalisation and punctuation, with what carries them and where. On a poster, a cover, a sign or another designed image, each piece of text also gets its place in the frame, its size against the frame, one typeface category (serif, sans-serif, display, script), its weight and its colour, from the most prominent piece to the least. A text of four or more words is set on stacked lines, with a line break inside the quotes at each natural word break (`USERGUIDE.md`: a line break in the prompt controls the break in the image; its reference caption prompt describes text by line breaks, order, position, alignment, size hierarchy, typeface and colour). The image shows exactly the wording the user gave or clearly implies: no tagline, credit, logo, date or caption of the writer's own, and no placeholder copy. |
| Adult content | The reference pipeline has no safety checker, and the stock checkpoint renders adult nudity; explicit sex acts render with broken anatomy. The official Qwen3.5 prompt enhancer refuses such content; the image model does not, which is why Atelier's own writers carry the MOSS hint. |
| Anti-patterns | Tag soup; quality and style-realism words ("masterpiece", "best quality", "8k", "HDR", "photorealistic", "hyperrealistic": community reports say MOSS renders them as a glossy art style); weight syntax; generic Turbo/DMD distills (plastic skin). Brainstorm's appended tail for MOSS (`BRAINSTORM_CONSTRAINTS_MOSS`) follows the same rule and names visible facts only. Krea's grain ban and 180-word enhance cap are Krea-specific, and Brainstorm's shared absolute grain ban is not applied to MOSS; the skin-marking and liquid rules apply to every writer. |

**MiniMax H3 Image** (`minimax-h3-image`) is a third local lane. Neither the Krea rules nor the MOSS empirical rules (its sharpness warnings, length bands and skin-texture naming) carry over; the house rules on skin markings (without the micro-texture exclusion), liquids, quoted text, and no quality tags or weight syntax do. Sources: MiniMax's official model card, its prompt-writing skill (`skills/h3-image-prompt-writing` in the model's repository) and the task prompt of its official prompt expander.

| Axis | MiniMax H3 Image (Qwen3-VL 32B encoder · LCM 6 steps · guidance 1 · ~16 MP render, 2K long edge delivered) |
|---|---|
| Structure | One fluent English natural-language description of the finished image, opening with the kind of image (photograph, illustration, poster, diagram) and the subject. |
| Length | No Atelier word budget and no condense pass. The enhancer treats roughly 120 to 300 words as typical for a single-subject scene and lets a text-heavy or multi-panel layout run longer; content sets the length, never padding. |
| Short prompts | A prompt under 60 words renders badly (wide cluttered scenes, garbled invented props, a harsh phone-processing look), so queued preparation expands it with the H3 Image enhance prompt before dispatch and the batch keeps the expanded text. A writer refusal stops the batch. If expansion fails for technical reasons, the original prompt renders. Only a prompt of 60 words or more, a prompt that already names a `<Picture N>` when pictures are attached, or `H3_IMAGE_AUTO_EXPAND=false` bypasses this pass; a manual Enhance result without pictures that is still under 60 words is expanded again. |
| Reference pictures | Up to three, named `<Picture 1>` to `<Picture 3>` in attachment order, rendered at about 4 MP and delivered at a 2K long edge. The prompt is one paragraph in MiniMax's reference-edit order: source definitions (`The woman in <Picture 1> is <Subject 1>.`), a sentence starting "The target image", one relationship per subject (`<Subject N> is fully preserved.`, partially preserved with what remains and what changes, attribute transfer, weak reference), then only the changed or new detail, written as a finished state. Enhance and the queued short-prompt pass write this form when pictures are attached. Person and skin rules apply to newly described content only. |
| Focus | One clear visual focus. Detail is added for a purpose (a readable interaction, a convincing material, depth, light, hierarchy), and the requested medium and restraint are kept: a minimal image stays minimal. |
| Scenes | One frozen moment: the subject's visible state or action, viewpoint, setting and meaningful light. Left and right, foreground and background, gaze, body orientation to the camera, hands and contact must agree; where contact matters, say which hand touches what. |
| People | User-provided age as a number or a decade, preserved exactly; when the user supplies no age, the writers omit it rather than inferring one from appearance, references or role. Build named outright (a slim waist); "athletic" renders visible abdominal definition. Each garment with its material. |
| Skin | Skin wording is the user's call. Atelier's writers for this model (Enhance, the queued expansion, AI fill, Brainstorm) neither add a skin-texture cue nor replace one with smooth-skin wording, and a requested texture such as visible pores is kept (`SKIN_MARKING_BAN_H3`). Brainstorm's appended tail and goal phrase (`BRAINSTORM_CONSTRAINTS_H3`) name no skin finish. The earlier exclusion came from 2026-11-10 renders on the row's former Euler sampler, which aged subjects by itself; on the LCM recipe (2026-11-11, two seeds) neither a skin-texture sentence nor a smooth-skin one changed apparent age, so the rule was removed on 2026-11-11. |
| Adult content | The local pipeline has no safety checker and the stock checkpoint renders adult nudity with correct anatomy (front, rear and seated, verified 2026-11-10); no LoRA is used. Visible anatomy in plain anatomical words, once, only where it faces the camera; the brainstorm hint omits "once" because its exposure contract outranks it and asks for a second statement. Sex acts are untested. |
| Designed artifacts | Poster, card, interface, chart, infographic, packaging: hierarchy in reading order, every region with its actual content (real title, labels, values, copy), never "some icons". No invented statistics presented as real. |
| Text rendering | Renders text well. Literal words verbatim in double quotes on the surface that carries them, keeping capitalisation, punctuation and line order. Narration is English; lettering keeps its own language. No unrequested lettering. |
| Exclusions | Stated plainly in one closing sentence, as the official examples do ("No lettering or additional people appear."); the model has no negative prompt. This differs from Krea and MOSS. |
| Anti-patterns | Abstract mood words and generic adjectives in place of visible cues; hype and quality words; hidden backstory; extra principal subjects; tag lists; weight syntax. |

**Ideogram 4.6** (`ideogram-4-6`) is a fourth local lane. None of the Krea, MOSS or H3 Image model-specific rules carry over; the house rules on skin markings (the generic arm), liquids, user-provided age, quoted text, and no quality tags or weight syntax do. Sources: the vendor's prompting guide and inference guide and its published magic-prompt system prompts (text-to-image and image-to-image).

| Axis | Ideogram 4.6 (Qwen3-VL 8B encoder · euler 12 steps · no CFG · ~4 MP default, up to 16 MP) |
|---|---|
| Structure | The model is trained on structured JSON captions. Templates, ai-fill and brainstorm still write plain prose: queued preparation converts every prompt that is not already a caption, whatever its length, with the caption writer (`IDEOGRAM_AUTO_CAPTION`), and the batch keeps the caption. A caption written or pasted by hand is used as given, put into the trained key order at dispatch. A writer refusal stops the batch. If conversion fails for technical reasons, the original prose renders. |
| Caption | `high_level_description` (one or two sentences, opening with the kind of image and the subject), `style_description` (for a photograph `aesthetics`, `lighting`, `photo`, `medium`; otherwise `aesthetics`, `lighting`, `medium`, `art_style`) and `compositional_deconstruction` with the scene shell in `background` and one `elements` entry per subject or object, farthest to nearest, each placed in words. Atelier's writers leave out bounding boxes and palettes. |
| Reference pictures | Up to three, named image 1 to image 3 in attachment order. With pictures the writer emits an instruction caption: one high-level instruction, one change entry per requested change, and keep entries for everything else visible. Each picture is fitted to the model's reference pixel budget before upload. |
| Length | No word budget and no condense pass; the caption stays under 5,000 characters. |
| People | User-provided age as a number or a decade, preserved exactly, omitted when the user gives none. Build named outright (a slim waist). Every stated attribute of a person stays in that person's element. |
| Photoreal | A kind of photograph the user names is kept; with none named, a plain everyday capture (a phone or compact-camera snapshot in ambient light, neutral white balance). No unrequested bokeh, rim light, cinematic grade or boosted saturation. |
| Exclusions | Stated as the positive visual state ("bareheaded", "the only person in an otherwise empty room"); the model has no negative prompt and naming an unwanted thing summons it. |
| Text rendering | Each piece of lettering is its own text element with the exact characters; no unrequested lettering. |
| Anti-patterns | Tag lists; quality and realism words ("masterpiece", "8k", "photorealistic"); weight syntax; hedged values ("or", "such as", "various"). |

## Prompting guidance for the text LLMs (metaprompts + ai-fill)

The metaprompts live in `api/src/prompts/*.ts` (`aiFillSystemPrompt`, `brainstormCharactersSystemPrompt`, enhance/draft/infer/rescue). Which text model runs them is an admin setting under **Text models**, **Shared setup** (default model, feature assignments and prompt writers) plus each user's own pick per feature under **Your picks** (see [Connect a text model](connect-a-text-model.md#choose-which-model-writes-what)). When editing them or authoring fill instructions:

- **The ai-fill prompt body is a per-model setting.** Each text model's **Prompt style** (Edit model → Advanced) chooses it. **Standard** sends the generic `buildAiFillSystemPrompt`, **Kimi-tuned** sends `buildKimiAiFillSystemPrompt`, written for Kimi models. Other metaprompts are the same for every model.
- **Reasoning is per model too.** A model sends its **Default effort** unless the user picked an effort for that task, and a model without one sends none. Write instructions that stand on their own and never rely on the model reasoning its way to the format. Favor a few sharp format rules plus a shape example over stacked constraints. Reasoning counts against the output budget, so each bounded answer budget includes reasoning headroom.
- **Sampling is not a diversity knob**: a request carries `temperature`, `top_p` or `presence_penalty` only when the admin set them on the model. Diversity is engineered in the prompt (the three-tier section), never in the request body.
- **Fill instructions are intent, outcome-first**: name what the fill must achieve and what it derives from ("fits her job, archetype and outfit"), not the phrasing to echo. The system prompt's RENDER DON'T RESTATE and OPEN CHOICES rules do the rest.

---

## `{{ai-fill: <instruction>}}`: LLM-resolved blanks

This token replaces a prompt blank with output from a configured text LLM instead of resolving synchronously. Generate and Simulate preserve the same fill and splice contract. The model follows the [routing order](admin-guide.md#5-optional-fine-tuning). That is a prompt writer set to **Always** for the target image model, then the user's **AI fill** pick under **Your picks**, a writer set to **Unless someone picked their own**, the **AI fill** assignment in **Shared setup** and finally the default model. Drop any number into a template body or a hand-typed composer prompt, alongside normal text and other grammar:

```
A woman on a beach, {{ai-fill: describe a daring swimsuit}}, golden hour, {{ai-fill: her pose}}
```

At **Generate** the surrounding `{{var}}`/`{{random}}` resolve as usual, then all the ai-fill blanks are filled in a single LLM call (coherent with each other and the scene) and code splices the fills into the exact slots: the static text is preserved byte for byte; the model only ever writes the blanks. The unresolved `{{ai-fill}}` stays in the composer or template, so the next Generate re-fills fresh.

- **Write the instruction as intent to realize, not the literal words you want back**: "describe her swimsuit", "a fitting backyard", "the lighting for this mood".
- **Nested grammar works inside an instruction:** `{{ai-fill: an outfit in {{random::red::blue}}}}` resolves the random first, then fills.
- **One fill per batch** (all `count` tiles share it), **≤ 8 blanks per prompt** (`AI_FILL_MAX_SLOTS`), and the assembled prompt is still bound by `MAX_PROMPT_CHARS`.
- **Gated** with the rest of Prompt Library (`PROMPT_LIBRARY_USERS`); each fill costs an LLM call.
- **Local still images.** Generate queues the batch before the text model fills the blanks. You can leave the tab once the batch appears in the feed. If the fill fails, the batch shows the failure in history. Retry runs the fill again. The image model never receives a partially filled template.
- **Preview.** The picker shows each instruction as a chip. Simulate lets you inspect a fill without queuing an image. Generate rolls the template again.

## Retired `{{card-notes}}` token

Some stored templates still carry the bare token `{{card-notes}}`. It is a retired directive: the client strips the exact bare token before resolution, so it never reaches the image model and never triggers an extra LLM call. Do not add it to new templates.

---

## Franchise and race coherence (genre templates)

Genre templates that pin a franchise and a race keep them in-universe through tags, with all those slots nested inside the template's single `{{ai-fill}}` (one shared resolution context, satisfying the fill-boundary rule). Never split these slots across two contexts.

1. **`*_race` ↔ `*_franchise` bind via a `Franchise` dimension.** Each race option is tagged with the full set of franchises it canonically belongs to (shared fantasy archetypes are multi-tagged; proprietary sci-fi races mostly single-tagged).
2. **`*_race` ↔ `*_race_marker` bind via a race dimension** (one tag per race, linking the name to its physical-features marker). Marker lists carry **no** `Franchise` tags: the marker follows the race, and a franchise tag on a marker only over-constrains. Keep the mapping strictly 1:1; an orphan marker is a dead option.
3. **Escape hatches are mandatory.** Leave a universal `Human` race untagged on `Franchise`, plus machine wildcards for sci-fi. **Never tag every race on `Franchise`.**

Genre markings (cultural or technological adornments) follow the **minority-tagging pattern**: tag only the options that presuppose a specific body (synthetic-only augments on the synthetic races), and leave the majority untagged. Roles are mostly universal archetypes left untagged; a minority carry a franchise tag to give a franchise its signature class.

**A count is not a coverage gap; read the options before tagging.** An axis that looks under-tagged may already be fully determined through another axis (a race-locked marker), and tagging it would trade variety for no coherence.

**Recognizability is best-effort.** Cloud image models rewrite or genericize named IP, so a franchise name does not guarantee its visual identity. Prefer franchises with a strong, distinct look, and prune names that render as interchangeable genre soup.

---

## Group and multi-subject templates

A group template has to keep the women **individually distinct** and make the frame **one coherent scene**. The grammar splits them cleanly.

**The split.** Per-woman axes take the `{{var::X@N}}` subject grammar; scene axes stay bare. Cross-subject pairs are unconstrained, while a bare slot bridges to every subject and constrains them all. State it in the prose too: *"distinctness is per woman; the place, the hour, the occasion, the light, the palette and the capture are shared by all of them."*

**Never repeat a bare slot for per-subject variation.** `{{var::age}} / {{var::age}} / {{var::age}}` reads like three independent ages but is three scene-level occurrences forced pairwise coherent, so a tagged list gets clamped toward sameness. Scope them `@N` or collapse them.

**A set property cannot be expressed by pairwise tags.** A property of the group ("peer-aged", "cross-generational") tagged on individual ages either constrains nothing or over-constrains. Use one scene-level slot that describes the set (an age anchor for the eldest plus a `group_age_spread` slot carrying the dimension's tags).

**Give the group a reason to be there.** Relation says who they are to each other and dynamic the emotional register; neither says what put them in this room at this hour. A scene-level occasion slot is where the scene dimensions get wired (setting, daypart, milieu). Order the body **scene → occasion → constellation → people → wardrobe → staging**, and make the adaptation rule explicit: *adapt the woman, never the place, the hour or the occasion.*

**Assign state of dress once per frame, not once per woman**, and require the room to make it read as ordinary.

**Vary the headcount with nested `{{random}}`, not surplus seeds.** Lazy evaluation means only the picked branch's slots enter the SAT solver, so a two-woman roll draws exactly two of each per-subject axis.

**Don't tell the model to decorrelate** the scene axes ("surprise me"); that throws away the coherence the solver produced. Keep that licence for identity texture.

---

## Art-style (non-photographic) templates

A template that renders as a painting, a drawing, a print or an animation frame draws its medium from one art-style list. The medium is an axis of its own; it is not a variant of the capture-medium axis, which belongs to photographic templates only.

**The art-style list**

- **One value is one medium plus two or three rendering facts**, written as a noun phrase that opens with the medium word: `an ukiyo-e woodblock print, firm black keyline, flat colour blocks and softly graded tone`. Keep values between 8 and 20 words. A finished style paragraph of 40 words or more is a finished picture, breaks the atom rule and spends a fifth of Krea's word budget before the subject is named.
- **The leading medium word is the list's only grouping.** The picker's option dropdown is a flat list with substring search, so a value that opens with "oil", "ink", "print" or "anime" is found by typing that word. Keep the opening word consistent within a family.
- **A value names a technique, never a maker.** No artist, studio, production or franchise names: a movement or process name ("Baroque", "linocut", "cel anime") describes the look itself, while a proper name only works where a given model happens to know it, so the same list would render differently on every lane.
- **No decade numbers and no shot sizes.** The era slot owns the period of what is depicted, and a decade inside a style value contradicts it. "Portrait", "close-up" and "cover" crop or re-lay the frame, and "poster" invites lettering.
- **Media built from fine repeating marks go on the weight-0 shelf.** Crosshatching, stippling, engraving, halftone, screentone, pixel grids, mosaic and woven textures are the same VAE trap as lace and knit (see Krea 2 above). At weight 0 they stay pinnable and never roll automatically.
- **When importing an outside vocabulary, rewrite each row to this shape.** Use the source as a category map, drop its names and quality words, and write the rendering facts in your own words.
- **Tag the list on a medium dimension only when a second list needs it.** A dimension carried by one list is inert. Add it when a styled template also draws a list that holds photography words.

**The template body**

- **Fork a photographic body; do not retrofit it.** Capture vocabulary sits in more places than the opening: the realism stem before the fill, the capture ladder, the exposure and framing blocks, "render her photorealistically", the closing line and any realism suffix after the fill. Static text outside the fill lands verbatim in the image prompt, so a leftover stem or suffix pulls every roll back toward a photograph.
- **Give the medium its own block inside the fill**, in this order: open the prompt by naming the medium, then carry it through edges, surfaces, modelling and colour as visible facts of that medium, never as a quality label. Forbid photographic words there (negation is safe inside a fill instruction) and say that the medium is the image itself, edge to edge, so the writer does not describe an artwork hanging in a room.
- **The medium decides rendering, never content.** State that the subject's age, proportions and anatomy stay as conceived, and are not simplified away or made childlike by the style. A list that feeds templates with adult subjects carries no style whose convention is childlike proportions (super-deformed, toy, doll or children's-book looks).
- **Separate era from medium in the prose.** The era belongs to what is shown (clothes, objects, architecture) and the medium to how the image is made; say so, or the writer reads a period style as a period setting.
- **Light is still named by its emitter**, and the block states how the medium renders it: graded tone, flat shapes of colour, line alone or bare paper. A monochrome medium describes everything by tone.
- **Pose lists and action lists are alternatives.** A gaze list and a hand-pose list suit a posed picture; an action list such as `situation` already decides the hands and the eyeline. Draw them in separate `{{random}}` branches, never together: two competing actions is the standard mushy-output failure. Hand-pose values stay prop-free and place-free, and a template with an exposure rule needs every value to keep the arms clear of what it bares.

---

## Authoring workflow

### 1. Decide the template type and scope

- **Subject scope:** single subject, same subject across panels, or multi-subject. This decides which atom families you can reuse.
- **Setting register:** modern, period, fantasy, sci-fi or era-flexible.
- **Framing:** portrait, candid, editorial, documentary, selfie.
- **Slot inventory:** every axis you want to vary. Eight to twelve slots is healthy; below five under-uses the entropy, above sixteen tends to over-constrain the solver.

### 2. Inventory the current library

Dump the library before authoring (`bun api/scripts/dump-prompt-library.ts`, or `GET /api/prompts`). Reuse where the semantic match is real; author new lists only when the existing register is wrong.

### 3. Sketch the dimension wiring before authoring options

Pairwise coherence gets *more* restrictive as you add tags. Default posture:

- **Tag the majority** of options to drive coherent draws.
- **Leave a deliberate minority untagged** on each dimension as escape hatches.
- **Never tag 100% of options on a dimension** without verifying every template using the list has a satisfying overlap with every other fully tagged co-slot.

Weights and tags are orthogonal: tags are structural constraints enforced by the SAT engine; weights are sampling bias within whatever the constraints permit.

Add dimensions sparingly. A dimension must tag **at least two lists that actually co-occur in some template** to do anything; lists in different branches of the same `{{random}}` never meet, so tagging across them is inert.

A genre dimension blanket-tagged on genre-scoped lists acts as a guard-rail: accidentally slotting a fantasy list into a modern template becomes a loud BROKEN at audit time. Genre-neutral modifier lists carry no genre tags.

**Branch-aware audit.** Templates using `{{random::A::B::C}}` around `{{var::X}}` slots are audited per branch (`templateSatisfiableBranchAware`, which descends into wrapper tokens such as a whole-body `{{ai-fill}}`), so branch-disjoint tag schemes do not false-positive. Templates past `RANDOM_BRANCH_BUDGET` (64 shapes) fall back to one eager shape, so every list co-occurring there needs an escape hatch even if the lazy runtime never co-draws them.

**Escape hatches are per branch too.** When a list is fully tagged on a dimension shared with a co-occurring partner, check per-option reachability (pin each option and confirm the solver completes); template-level satisfiability does not imply every option is drawable.

### 4. Write a seed script

Large changes are easiest as a one-off seed script against a stopped api:

- Open the SQLite via `bun:sqlite`, reading `ATELIER_DB_PATH` and `ATELIER_USER_ID` from env.
- Wrap every write in `BEGIN IMMEDIATE` … `COMMIT` / `ROLLBACK`.
- **Idempotent:** existence-check every row by natural key; `INSERT OR IGNORE` where a UNIQUE constraint exists, explicit `SELECT` for `variable_options` / `option_tags`.
- Resolve cross-references in TS (list name → id, dimension/label → tag id) so the data section stays readable.
- Print a tally on exit.
- Template bodies are upserted, so a re-run overwrites edits made in the UI afterwards. Do not keep a mutating script once it has run.

For a surgical replacement of one list's options:

1. Look up the list's `id` by `(user_id, name)`.
2. In one transaction: delete the old options, insert the new rows with fresh UUIDs and a stable `sort_order`, then re-insert their `option_tags`.
   - **`bun:sqlite` opens with `foreign_keys` OFF**, so `ON DELETE CASCADE` does not fire and the deleted options' `option_tags` are orphaned. Run `PRAGMA foreign_keys = ON` right after opening, **and** delete the child `option_tags` explicitly before the parent rows.
   - **Don't trust `.changes` for the deleted count**: the revision trigger writes one `prompt_library_revisions` row per delete and Bun counts those too. `SELECT COUNT(*)` first.
3. Bump `variable_lists.updated_at`. (The revision triggers bump `prompt_library_revisions`, which drives the `/api/prompts` ETag.)
4. Run `PRAGMA foreign_key_check` (expect empty) and `PRAGMA integrity_check` (expect `ok`).

Timestamps are epoch-millisecond INTEGERs; an ISO string stores silently as TEXT and breaks the `/api/prompts` wire contract.

### 5. Audit before and after every library write

The pairwise-conflict check lives in `api/src/prompts/dimensionCoherence.ts::templateSatisfiable` and `api/src/prompts/diagnoseTemplateConflicts.ts`. The CLI wraps the same engine:

```bash
ATELIER_DB_PATH=/path/to/atelier.sqlite ATELIER_USER_ID=alice \
  bun api/scripts/audit-prompt-library.ts
```

The script refuses a path that looks like a live database unless `ATELIER_ALLOW_LIVE_DB_AUDIT=1` is set (exit 4); it opens read-only. Diagnosis output separates `OK`, `BROKEN`, and `INCOMPLETE`: an exhausted solver budget leaves coherence unknown, rather than proving a conflict. The offline default allowance is the HTTP budget of 200,000 work units multiplied by the template count (at least one, capped at JavaScript's maximum safe integer). Set `ATELIER_AUDIT_NODE_BUDGET` to a positive safe integer to override the audit's total allowance. HTTP diagnosis uses a fixed 200,000-unit cap per request. Exit codes: 0 = every template proved structurally satisfiable; 1 = at least one confirmed failure; 2 = DB path missing; 3 = user/configuration error; 4 = live-database guard; 5 = diagnosis incomplete with no confirmed failure. Version 2 of the HTTP response uses `satisfiable: null` for incomplete checks. The interface labels them **Diagnosis incomplete** and lets AI proceed; only a confirmed conflict requires acknowledgement.

The web client requests version 2 with `X-Atelier-Diagnosis-Version: 2`. Requests without that header, or with an older version, receive only proven boolean entries and an `incompleteTemplateNames` array naming omitted unknowns. Omitted templates are not declared healthy or broken. For example, the default response can contain:

```json
{"templates":[{"templateName":"Healthy","satisfiable":true}],"incompleteTemplateNames":["Hard"],"librarySnapshotHash":"h","templatesDigest":"d"}
```

Version 2 instead includes `Hard` with `satisfiable: null`. All representations are private/no-store and vary on the version header. During a rolling upgrade, the new client accepts older boolean payloads; the new API gives older clients boolean-only known results so their AI flow remains usable. An older bundle cannot display the new incomplete badge until it reloads.

HTTP and offline diagnosis divide the remaining allowance equally among templates needing solver work. Each template keeps its fixed quota through both SAT and conflict explanation; unused work is not transferred by template order. Missing/empty-list and trivial healthy proofs need no solver quota. The offline default also caps each solver template at 200,000 units, so cheap templates cannot inflate a hard template's allowance; an explicit total override may raise that quota. This keeps per-template verdicts and explanations stable when templates are reordered.

Two-pass AI inference may recover one transient or malformed-output taxonomy result. Both provider calls share a single `INFER_TAXONOMY_TIMEOUT_MS` deadline plus the original request signal; timeout, disconnect, quota, permanent failure or moderation prevents further recovery. An explicit success racing only the local taxonomy deadline is retained; a parent disconnect or total-budget abort remains authoritative. Operation validation strips extra object fields and converts digit-string indices to nonnegative safe integers. A genuinely invalid operation rejects the complete proposal, preserving dependencies between operations instead of silently dropping suggestions.

Beyond satisfiability, the CLI prints two advisory warning sections; keep both at **0 warnings**: `TAG HYGIENE` (sparse or non-universal tags on siloing dimensions) and `FILL BOUNDARIES` (tagged-dimension pairings that straddle an `{{ai-fill}}` context split). `POST /api/prompts/library-diagnosis` is the HTTP form of the satisfiability pass only: it returns no hygiene or fill-boundary warnings, so those two sections always need the CLI.

### 6. Apply writes safely

**Never run two SQLite writers against a live `atelier.sqlite`.** A host-side or `docker exec` writer beside the running api has desynced its cache and corrupted b-tree pages. Back up the database, stop the api, run the script, check integrity, then start the api again. Read-only inspection can open the file with `readonly: true`.

**Additive changes can go through the HTTP API instead**, on a running api, because the api stays the only writer: `POST /api/prompts/lists`, `PUT /api/prompts/lists/:id/options` and `POST /api/prompts/templates` ([routes](architecture.md)). Make the script idempotent by name, never `PUT` options onto a list that already holds different ones (the call replaces the complete option set: an option the payload omits is deleted, an option matched by `id` or by a unique unchanged value keeps its id, and every other one gets a new id), and compare `GET /api/prompts` before and after so every existing list and template is shown unchanged. Audit this path in two parts: `POST /api/prompts/library-diagnosis` before and after for satisfiability, then the audit CLI against a read-only snapshot of the database for the `TAG HYGIENE` and `FILL BOUNDARIES` sections, which the HTTP diagnosis does not report.

---

## Template body recipe

A well-structured body draws on the same broad sequence of elements. Use them as a checklist of things to vary, not a fixed skeleton:

1. **Framing**: camera, lens or capture device or, for non-modern templates, a literal phrase setting equivalent flavour.
2. **Setting**: location and time of day (and era, if relevant).
3. **Subject(s)**: one woman, N women, or the group, with atoms matching the scope.
4. **Physicality**: age, build, face, hair, from atoms matching the subject scope.
5. **Activity**: what they are doing, mid-moment. Candid mid-action framing produces dynamic outputs rather than studio portraits.
6. **Wardrobe**: the outfit choice and how it is worn, within the target lane's rules.
7. **Atmosphere and lighting**: tone words land best paired with a concrete light source.
8. **Environmental detail**: the small lived-in signal, within Krea's scene-complexity budget.
9. **Closing constraints**: "no glamour posing, no staged symmetry, no direct camera awareness" suppresses portrait-mode bias on cloud models. On Krea and MOSS, use the positive form instead. MiniMax H3 Image takes one plain closing exclusion sentence.

Example single-subject opener (structure illustration, not a paste-ready body):

```
candid smartphone snapshot in a slice-of-life moment, the subject: {{var::age}}
{{var::ethnicity}}, {{var::personality_archetype}}, with {{var::face}}, {{var::hair_texture}} hair,
{{var::makeup_style}}, {{var::state_of_mind}}, {{var::pose}}.
She wears {{var::modern_outfit}} and accessories fitting her style.
Setting: {{ai-fill: a concrete, specific {{random::cozy domestic::gritty urban::quiet rural}} location at {{var::time-of-day}}}}.
In the frame: {{ai-fill: one small visible tell fitting who she is, shown concretely and never explained}}.
```

A same-subject diptych locks subject, outfit and setting across panels in prose ("identical across both panels") or with `@1` on both panel slots, and states the per-panel difference in prose. A group body swaps single-subject atoms for `@N` slots and group-level atoms, ordered scene → occasion → people.

---

## Checklist before shipping a new template

- [ ] Subject scope is explicit and atom families match it; you read the actual option values of any borrowed list.
- [ ] Every slot is tier-assigned (list, fill or seeded fill); open-ended fill instructions that span a known axis carry a nested `{{random}}`/`{{var}}` seed; optional-feature lists are none-dominant weighted.
- [ ] No tagged-dimension pairing straddles an ai-fill boundary; the audit's `FILL BOUNDARIES` section reports 0 warnings.
- [ ] Every list in the body is diffed against its co-occurring neighbours for duplicated capacity; no two adjacent slots can draw the same word.
- [ ] Every option value is renderable in every branch of the template's era draw.
- [ ] New lists are atom-shaped, and no option is a finished picture.
- [ ] No option names a time, weather or light quality that another slot in the same sentence supplies.
- [ ] Every state, atmosphere or condition list is read for valence.
- [ ] Templates reaching Krea or MOSS: no negation, weighting syntax, keyword stacking or closing "no X" block in **static** body text. MiniMax H3 Image alone accepts one plain closing exclusion sentence; weighting syntax and keyword stacking stay out there too.
- [ ] Dimensions wired with escape hatches; polarity chosen per tag; scripts read both `tagIds` and `excludeTagIds`.
- [ ] Multi-subject templates: per-woman axes `@N`-scoped, scene axes bare, set-level properties on their own slot, state of dress rolled once per frame, headcount via nested `{{random}}`.
- [ ] Every dimension carried by a participating list is carried by another slot that actually co-occurs with it.
- [ ] Fully tagged co-occurring lists checked for per-option reachability.
- [ ] Cloud-lane templates follow the cloud-lane moderation rules.
- [ ] Audit CLI exits 0 with 0 warnings in both sections.
- [ ] Art-style templates: no capture vocabulary left in static text, the medium block opens the fill, era and medium are separated in prose, and pose lists never co-draw with an action list.
- [ ] Writes applied against a stopped api with a backup taken first, or additively through the HTTP API with a before/after comparison, and the mutating script removed.
- [ ] One tile per new template rendered on each relevant model before considering it done.

---

## Reference

- **Resolver:** `web/src/lib/promptResolver.ts`, the SAT walk the in-app card and the CLI both rely on.
- **Coherence engine:** `api/src/prompts/dimensionCoherence.ts::templateSatisfiable` (pure function, bounded node budget; `DEFAULT_MAX_COHERENCE_NODES = 100_000`).
- **Diagnosis engine:** `api/src/prompts/diagnoseTemplateConflicts.ts::diagnoseTemplateConflicts` (subset elimination over the SAT engine).
- **Read-only tools:** `api/scripts/audit-prompt-library.ts`, `api/scripts/dump-prompt-library.ts`.

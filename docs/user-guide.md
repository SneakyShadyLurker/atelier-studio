# Using Atelier

Atelier keeps your generations in server-side history, scoped to your signed-in
username. If you have not installed it yet, start with [Getting started](getting-started.md)
or [Deployment](deployment.md).

## Switch layouts

New browsers open the picture strip. From Classic, choose **Try the new
look** in the sidebar. To return, choose **Back to the old look** at the
top (**Old look** in a narrow window) or open the menu on a phone.
The switch keeps your draft, queue and place. Each browser remembers
its choice. If browser storage is blocked, Atelier starts in Classic.
The steps below use the new look. Screenshots show Classic.

## Generate your first image

1. Choose **New** at the right end of the strip. If you've already started
   writing, this frame reads **Draft**. Your desk below the picture keeps
   the draft in this tab while you browse.
2. Click the prompt on the desk and describe the picture you want.
3. Use the settings below the prompt. Choose the image count, aspect ratio
   and model there. The model menu groups Local and Cloud models and shows
   which ones need your API key. If the list fails to load, choose **Retry**.
   You can keep editing while the list loads. Settings depend on the model.
   MiniMax H3 Image renders one image per roll. Press **Generate** again
   for more variations. Keep the default six steps in **Prompt Library**
   under **Settings**, **Model steps**. H3 is distilled for that count.
   The last name on the line tells you where the pictures will go. In a
   collection it starts with that collection. In **Pinned** it starts with
   **Unsorted**. Choose the name to change the destination.
4. Press **Generate** or, while editing, **Cmd+Enter** on macOS or
   **Ctrl+Enter** elsewhere. Each press queues one batch. You can ask for
   several variations without waiting for the first to finish.
   Once your waiting batches reach the server's limit (60 by default), further
   presses wait in the roll queue and start as capacity frees. **Stop**
   appears while that queue drains.
5. Watch the pictures appear in the strip. Some providers stream previews.
   Others return only the finished image. A queued batch waits for capacity. Local models show the
   sampler step (for example `12/25`) and, after a few steps, the estimated
   time left. Models with a second refining pass show `Refine 3/8` for it, and
   `Finishing` means sampling is done and the image is being saved. Cloud
   providers report no steps, so their tiles show the elapsed time instead.

**Leaving the tab during AI Fill.** When you press **Generate** for a local
still image, each batch can appear in the strip as **Preparing prompt…**.
Once a batch appears, you can switch apps, reload or close the tab. The
server finishes filling the prompt and generating the images. Open history
to check the result. If you pressed Generate several times, check that each
batch has appeared before closing the tab.

If you see **Submission not confirmed**, keep the tab open and choose
**Resume queue**. Atelier retries the same request, so an accepted batch
won't be created twice. Resume also submits the other waiting prompts.
Rolls still waiting in the browser can survive a reload in the same tab
when session storage is available. Closing the tab can lose those rolls.

Atelier remembers your model, ratio and count for your account in this browser,
so they are still selected after a reload. When nothing is remembered, it opens
on a model you can use without adding a key.

Choose **Mock Fast** only when testing a development installation. Its small
solid-colour images do not reflect your prompt.

For Gemini, open **API keys** in **Menu** and save your own
Google key first. If the dialog reports that BYOK is not configured, the server
operator needs to set `BYOK_ENCRYPTION_KEY`. Provider credits and quotas belong
to the configured service or your own key.

Text features such as **Enhance** need a text model, which an admin connects
in the **Text models** view. If they answer "No text model is set up", ask
your operator, or follow [Connect a text model](connect-a-text-model.md) if
you run the server yourself.

## Open, download and reuse results

The strip runs from oldest on the left to newest on the right. Pictures
from the current batch appear in colour. Drag, scroll, choose a picture or
use the left and right arrow keys on the strip. On a phone, swipe or tap
either side of the front picture to step one place.

Open the front picture to see it large. Use the arrows to move within its
batch. Zoom in to inspect details or download the finished file. A download
is a decrypted copy on your computer. Keep it somewhere appropriate for
its contents. Press **Escape** to return to the same picture.

**Edit from this image** puts a finished image into a new reference-based
request when an editing model is available. It leaves the original result in
history. Change the prompt and generate again to create a new batch.

To compare batches in a vertical feed, choose **Line up**. Choose it again to
return to the strip. On a phone, look in **Menu** for this and other
controls that don’t fit across the top. Under **Room**, choose **Always
black**, **Always white** or **Follow the picture**.

The strip follows a batch you start in this tab. Work from another tab or
device appears on the right without moving the picture you're looking at.
Choose **Newer pictures** to catch up. If an older page fails to load,
choose **Retry older pictures**. Closing your browser leaves accepted work running. Use
the cancel control on a batch to stop it.

## Edit a prompt and try variations

Move through the strip to read the prompt for each batch. **Show full
prompt** opens the exact text that was saved, even when the picture has a
shorter caption. **Copy prompt** copies that same text.

Change a setting or edit the sentence on a past batch to start a draft
from it. The original stays in history. If you have another draft, use
**Undo** to get it back. To run an old batch again and keep your draft,
choose **Re-roll** under the picture.

In a template prompt, select a variable word to see its choices. Filter
the list or read why a choice is blocked. With the word focused, press
the up or down arrow to step through allowed choices. You can also drag
the word or use the wheel. Choosing a value locks that word. Choose
**Unlock** to let it vary again.

**Generate** sends the words you see. An AI fill shows its instruction
until a text model writes the missing passage. After each press, unlocked
words can change for the next picture. To edit the underlying tokens, use
**Edit prompt**. Some older batches show plain text because the current
lists can no longer reproduce the saved words.

## Work with reference images

Choose **Attach** on the desk, then **Attach reference images**. Once
you've added a picture, open **References** to manage the set. Describe
what to change in the prompt. GPT accepts up to four references and Gemini
up to ten. MiniMax
H3 Image and Ideogram 4.6 take up to three pictures. MOSS Base uses text.
If your operator enables the optional MOSS models, **MOSS Edit** accepts
one to four source pictures. Say what to change and what to keep. **MOSS
Depth** takes a depth map. **MOSS Color** takes a flat color map first,
then an optional depth map. Prepare the maps before uploading them.

On **MiniMax H3 Image** the pictures are numbered in the order you attached
them, and the prompt can name them `<Picture 1>`, `<Picture 2>` and
`<Picture 3>`. Use it to edit a picture ("remove the newspaper"), to put the
person from one picture into a new scene, or to combine a person, a place and
a garment from three pictures. Enhance generates from a rewrite of your
request in the form the model follows best, and a short instruction is rewritten the same way
automatically before it renders when a text model that accepts images is
available. By default every MiniMax H3 Image result is delivered with a 2048
pixel long edge: without pictures the model renders at about 16 megapixels and the
result is reduced from that, with pictures it renders at about 4.
You can change both sizes in Prompt Library → Settings → Render resolution:
pick 4, 8 or 16 MP for Text to image and for With reference pictures. A
larger size takes longer; the delivered image stays 2048 pixels on the long
edge while Downsize to 2K is on. With pictures, 4 and 8 MP give clean results; 16 MP is available but
tends to come out harsh and over-sharpened. Turn off Downsize to 2K in the
same row to keep the image at the size it was rendered: at the default 16 MP
that is a PNG of roughly 20 to 34 MB. Reset turns it back on.

Reference uploads are kept with your user data. Removing a reference from the
current prompt changes the next request; it does not rewrite a completed batch.
Use the app's upload controls for removing stored uploads rather than editing
files in `DATA_DIR`.

## Organise your work

Choose the scope name at the top to browse **Unsorted**, **Pinned** or
a collection. Use **Search prompts** to find text in the current scope.
Choose **Collections** to manage your folders. Pin a batch to find it
again without moving it.

Use **Move to collection** under a picture to file the batch. To make
a folder while moving it, choose **New collection**, enter its name and
select **Move** or press Enter. If a destination disappears before a
new batch starts, Atelier tells you and puts it in **Unsorted**.

Choose **Archive batch** to remove a batch from active views.
Open **Archive** to see how long each archived picture has left. Pictures
fade as they approach the 30-day limit. Use **Restore** to bring one back.
**Delete** permanently removes one picture. **Empty archive** affects all
scopes, even if you're looking at one collection. Download anything you
want to keep first. Neither permanent action can be undone.

Atelier tabs open in the same browser stay in step: a batch you generate,
archive, move, pin or cancel in one tab shows up in the others without a
reload. Other browsers and devices catch up when you return to them.

Your history lives on the server. Changing browser, or clearing browser storage,
does not delete it. Signing in under a different username gives you a different
history; the server does not merge usernames automatically.

## Prompt Library and text assistance

The operator enables **Prompt Library** for selected users. If it is missing,
ask the operator to add your exact signed-in username to `PROMPT_LIBRARY_USERS`.
New installations do not include the operator's personal Prompt Library.

- **Templates** hold reusable prompt text.
- **Variable lists** provide alternatives for parts of a template.
- **Dimensions** group tags that keep related choices coherent.
- **Settings** holds the Model steps and Render resolution
  options. Choose the model that writes for you under **Text models**.

In **Settings → Model steps**, turn on **MOSS fast mode** to limit MOSS
renders to 16 steps. Lower step counts still apply. The switch starts off
and leaves your saved counts intact. It applies when a batch starts, including
batches already in the queue.

Open **Prompt Library** and choose a template to see its sentence.
**Roll again** and **Simulate** draw new words and preview the finished
prompt. If it contains AI instructions, both actions send them to a text
model. Neither creates a picture. Choose **Copy** to keep the wording.
The desk and queue keep the instructions, so Generate can fill them in
differently.

Choose **Lock seed** to hold the draw. Look under **More** on smaller
screens. While locked, only **Simulate** can preview the result. It
reuses a finished preview if the draw and instructions are unchanged.

With the seed unlocked, **Stash and roll** queues the sentence and draws
another. To try every allowed value for a word, choose **Sweep** beside
it. Check the count on the queue button. If there are more than eight
prompts, confirm the count to add them.

Choose **Use prompt** to take the sentence to the desk. When the template
has unsaved changes, compare **Edited** with **Saved**. **Save and use**
saves the changes first. If you already have a different draft, choose
whether to replace it or **Keep desk prompt**.

Reordering templates, variable lists or dimensions keeps the current editor
open, including its unsaved draft.

**Draft Template** in the template editor asks a text model to write the body.
On an empty template it asks what to draft, such as the subject, mood and
style, and the draft fills the body. On a template that already has a body it
asks what to change. The text model proposes edits to the passages your
instructions touch, and everything else, your tokens included, stays as
written.

The proposed edits open as a review in place of the body. Text the model
added is underlined on a tinted background; text it would remove is struck
through. Each edit carries a small number that matches a note row below it,
with the reason for the edit and a **Reject** button. A rewrite of a long
passage shows the passage under **Removed** and the new text under
**Proposed**. Long stretches the model left alone fold behind **Show N
unchanged words**. Every edit starts accepted: **Reject** turns an edit off
and **Accept** turns it back on, and nothing moves on the page when you
decide. **Reject all** and **Accept all** above the text decide every edit at
once. **Previous** and **Next** step through the edits, with a count such as
"2 / 4" between them. On a keyboard, **J** and **K** move to the next and
previous edit, **A** accepts and **R** rejects the current edit and moves on,
and **Cmd+Enter** on macOS / **Ctrl+Enter** elsewhere applies.

**Apply N changes** writes the accepted edits into the body; **Discard** leaves
the body as it was. Both show a message with **Undo**, which brings the review
back with your decisions, as long as you have not edited the body since.
**Rework again** opens the dialog with your last instructions and replaces the
review with the new answer. When the model suggested an edit it could not line
up with the template text, the review lists it under "1 suggestion could not
be placed" with the reason. If the model finds nothing to change, the dialog
stays open with its note and your instructions. Applying does not save the
template: nothing is saved until you press **Save template**.

The dialog also shows the **Model** and
**Reasoning** level that write the draft. They are your **Template drafts**
pick under **Text models**, **Your picks**, so a change made in the dialog
stays for later drafts and shows there too.
If an admin locked the prompt writer for the image model selected on the
desk, the dialog names that model instead and there is nothing to pick.

**Draft List** in the variable list editor does the same for a list's
options. On an empty list it asks what the list should hold and fills the
rows. On a list that already has options the dialog offers two choices:

- **Add options** adds new options in the vein of the ones you have. Say what
  to add, such as "15 more, leaning toward winter", or leave the field blank
  for more of the same. It never changes or removes an existing option.
- **Rework** changes the list the way you describe: rewrite options, remove
  some, change how often one is drawn, or add new ones. Options you do not
  mention stay as they are.

Either way the answer opens as a review in place of the option list. An
edited option shows its removed words struck through and its new words
underlined on a tinted background; a removed option is struck through; added
options sit at the end, marked the same way as new words. A changed weight
reads "weight 1 to 5". Each change has a number, the model's reason where it
gave one, and a **Reject** button; long runs of untouched options fold behind
**Show N unchanged options**. Deciding, stepping through the changes, the
keyboard shortcuts, **Apply N changes**, **Discard**, **Undo** and **Rework
again** work as in the template review. When the model proposed a change it
could not match to an option, the review lists it under "1 suggestion could
not be placed". Applying does not save the list: the options are saved when
you press **Save list**. A reworked option keeps its tags; added options
start without tags. A weight the review changed is saved with the list too:
only a weight you type yourself is saved straight away, and if that save
fails the field goes back to what it showed before, with a message.

**Draft New List** in the Lists pane makes a whole list from a description,
such as "twenty weather conditions, from clear to stormy". The text model
names the list and writes its options. The list is created right away and
its options stay unsaved until you press **Save list**.

These dialogs show the **Model** and **Reasoning** fields too; they are your
**List drafts** pick.

**Enhance** asks a text model to rewrite the sentence on the desk and
generates from its rewrite. Your template tokens stay editable. Prompts
waiting in the queue stay there for **Generate**. Use **Copy prompt** on
the finished batch to keep the rewrite. While editing, press
**Shift+Cmd+Enter** on macOS or **Shift+Ctrl+Enter** elsewhere to enhance.
**Brainstorm** produces ideas
for the queue, and `{{ai-fill: instruction}}` asks a text model to fill a part
of a template at generation time. These actions need a text model connected by
an admin. A working image provider or local GPU alone does not provide one.

**If the writer needs another try.** Atelier retries temporary errors up to
five times. If AI Fill completes only some blanks, the writer sees those
answers in place and gets just the remaining instructions. You can leave
the request running without pressing **Generate** again.

A cloud writer's refusal stops that prompt immediately. Local writers can
retry a refusal within the same five retries. If the writer still refuses,
Atelier tells you and stops that prompt, even for an automatic rewrite.
Other prompts can continue. In a story, the refused segment stops the story
and earlier clips remain available.

Once a text model is connected, you can open **Text models**. Its
**Your picks** page (a tab of that name for admins) lists each feature with a
model menu, grouped under **Composer**, **Stories** and, if you have the
Prompt Library, **Prompt Library**. Each feature names the model it inherits.
Choose a different model to override it, or choose **Shared setup (…)**
to restore the shared choice. If the model supports reasoning levels,
select an effort or keep **Default effort**. A model that is offline right now cannot be picked, and if
your pick goes offline, the feature uses the shared setup until it is back.

<img src="assets/your-picks.webp" alt="The Your picks page of Text models: a note naming image models with their own prompt writer, then the Composer and Stories features, one with its own model and effort and the rest showing the inherited model after a ↳" width="900">

An admin can also choose a text model to write the prompts for a particular
image model. A note above your picks names each one. If it is always used,
your pick does not apply to that image model and the result can come from a
different model than the one you chose. Otherwise your pick still wins.

On **MiniMax H3 Image**, prompts under 60 words expand automatically
unless the operator switches expansion off. The batch shows the result.

#### Composing a MOSS image

Open **MOSS / Auto** on the settings line. **Auto** looks for placement cues
first. It can expand a short sketch that needs more detail. **Original**
keeps your text, **Enhance** develops it without boxes, and **Preserve**
keeps your wording while allowing placement. **Layout** asks for boxes.
**Front and back** shows the same people from opposite sides, with the
front view on the left. Brainstorm has its own front-and-back checkbox.

Give each person a sentence with a name, position, clothes and action.
For example, “Two friends stand in a courtyard. On the left is Ada in a
red raincoat. On the right is Ben in a mustard sweater.” Put exact lettering
in quotes. Choose **Preview prompt** to inspect the result. If the planner
cannot assign the details, you can still generate from prose.

Drag a box to move it or pull its lower right corner to resize it. You can
also type the four edges on a scale from 0 to 1,000. Editing a subject
updates both views. The box description applies to that appearance alone.
Choose **Apply layout** to keep your changes. Changing the prompt, ratio
or model invalidates the plan. Boxes guide the model. Check the finished
image for swapped people, missing details or a change in pose.

#### Reviewing MOSS images

Open the batch menu and choose **Review MOSS images**. Select pictures
manually or choose a review criterion. **Send for review** sends the prompt
and finished images to the configured vision provider, which may be external.
The model scores each picture separately. Identity checks consistency
within that picture. It cannot verify a face against a source photo.
Scores and selections last while the dialog is open. Check any flagged
images yourself, then generate the selection again with fresh seeds.
The original images stay in history.

On **Ideogram 4.6**, every prompt is rewritten before it renders into the
structured caption the model is trained on, and the batch then shows that
caption. With reference pictures the caption
describes the edit, naming the pictures image 1 to image 3 in the order you
attached them. A caption you write or paste yourself is used as it is. An
operator can switch the conversion off.

Read [Prompt Library authoring](prompt-library-authoring.md) for syntax,
weights, dimensions and worked examples.

## Video, Extend and stories

These features appear only when the installation has suitable local models and
the operator has enabled them. The bundled MiniMax H3 video graphs are disabled
templates and are unverified on a live host; the operator must validate them
before use. MiniMax H3 Image is a separate still-image model and is not part of
these features.

For image-to-video, choose **Animate this image** on a finished still, or select
an image-to-video model and supply a source still. Describe the movement in the
**Motion prompt**, choose an offered duration and press **Animate**. A
text-to-video model starts from text without a still.

**Extend this video** continues a supported clip; Atelier can stitch the
segments into a sequence master for download. AI Storytelling plans and renders
connected segments. Video jobs may take much longer than image jobs. An
offline model or a template that has not been enabled is an operator setup
issue, not a prompt problem. The [local model guide](local-models.md) explains
the requirements.

The optional Ephemera character-card action also needs operator configuration
and a separate Ephemera installation. See [the integration setup](deployment.md#ephemera-character-cards-optional).

## Understand errors and missing features

| What you see | What to do |
|---|---|
| A model is offline | Ask the operator to check the model host, required weights and worker readiness |
| A key or quota error | Check the relevant provider account, access and credits; retry after the stated delay |
| GPT input check unavailable | Ask the operator to check OpenRouter configuration; Atelier blocks GPT requests while the check is unavailable |
| Images cannot be read after a server restart | Ask the operator to check whether encrypted storage has been unsealed |
| Missing local models or Prompt Library | Check the user allowlists with the operator |
| Your history seems empty | Confirm that you are using the same server and signed-in username |

For an issue report, include what you tried, the model name and the visible
error. Do not post API keys, private prompts, images or a populated `.env`.
Operators can find the maintenance commands in [Deployment](deployment.md#day-to-day-operation).

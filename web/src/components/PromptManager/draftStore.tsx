import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { PromptPickerDraft } from '../../store/atelier';
import type { ListOptionDraft, PromptTemplate } from '@atelier/shared';
import { registerUnsavedWork } from '../../lib/preloadRecovery';
import type { TemplateReview } from './templateReview';
import { remapReviewKeys, type ListReview } from './listReviewKeys';

export interface TemplateDraft {
  readonly name: string;
  readonly body: string;
}

export interface OptionDraft {
  readonly key: string;
  readonly value: string;
  readonly tagIds: readonly string[];
  readonly excludeTagIds: readonly string[];
  readonly weight: number;
  readonly weightInput: string;
  readonly expanded: boolean;
}

/** A key for a row the server has not seen yet; never sent as an id. */
export function newOptionKey(): string {
  return `draft:${String(Date.now())}:${Math.random().toString(36).slice(2)}`;
}

/** An AI-drafted option as a new, untagged, unsaved row. */
export function draftedOption(option: ListOptionDraft): OptionDraft {
  return {
    key: newOptionKey(),
    value: option.value,
    tagIds: [],
    excludeTagIds: [],
    weight: option.weight,
    weightInput: String(option.weight),
    expanded: false,
  };
}

export interface ListDraft {
  readonly name: string;
  readonly options: readonly OptionDraft[];
}

export interface TagDraft {
  readonly id?: string;
  readonly key: string;
  readonly label: string;
  readonly parentId: string | null;
}

export interface DimensionDraft {
  readonly name: string;
  readonly description: string;
  // The server value each field was last taken from; null while a save of that
  // field is in flight. A field still equal to its base is clean.
  readonly nameBase: string | null;
  readonly descriptionBase: string | null;
  readonly tags: readonly TagDraft[];
}

export interface DimensionBases {
  readonly nameBase?: string;
  readonly descriptionBase?: string;
}

// Fills only the bases a save left pending; a base that is already known stays.
export function settleDimensionBases(draft: DimensionDraft, bases: DimensionBases): DimensionDraft {
  return {
    ...draft,
    nameBase: draft.nameBase ?? bases.nameBase ?? null,
    descriptionBase: draft.descriptionBase ?? bases.descriptionBase ?? null,
  };
}

// Adopts server ids for the saved rows by their stable local keys, whatever was
// added, removed or reordered meanwhile, and drops ids and parent links the
// server no longer holds so the next save neither re-inserts nor 400s.
export function reconcileTagIds(
  tags: readonly TagDraft[],
  savedIdByKey: ReadonlyMap<string, string>,
  persistedIds: ReadonlySet<string>,
): readonly TagDraft[] {
  return tags.map((tag) => {
    const id = savedIdByKey.get(tag.key) ?? tag.id;
    const parentId = tag.parentId !== null && persistedIds.has(tag.parentId) ? tag.parentId : null;
    return id !== undefined && persistedIds.has(id)
      ? { id, key: tag.key, label: tag.label, parentId }
      : { key: tag.key, label: tag.label, parentId };
  });
}

export type DimensionSettlement =
  | { readonly kind: 'bases'; readonly bases: DimensionBases }
  | {
      readonly kind: 'tags';
      // Rows exactly as submitted, and the server's rows as drafts: a draft
      // nobody touched during the save is replaced wholesale, as before.
      readonly submitted: readonly TagDraft[];
      readonly saved: readonly TagDraft[];
      readonly savedIdByKey: ReadonlyMap<string, string>;
      readonly persistedIds: ReadonlySet<string>;
    };

export function settleTagDrafts(
  tags: readonly TagDraft[],
  settlement: Extract<DimensionSettlement, { kind: 'tags' }>,
): readonly TagDraft[] {
  return sameDraft(tags, settlement.submitted)
    ? settlement.saved
    : reconcileTagIds(tags, settlement.savedIdByKey, settlement.persistedIds);
}

export function applyDimensionSettlement(draft: DimensionDraft, settlement: DimensionSettlement): DimensionDraft {
  return settlement.kind === 'bases'
    ? settleDimensionBases(draft, settlement.bases)
    : { ...draft, tags: settleTagDrafts(draft.tags, settlement) };
}

// Renames saved rows to their server ids by key only, so every other field,
// and any row added, removed or reordered meanwhile, stays as edited.
export function remapOptionKeys(
  options: readonly OptionDraft[],
  keys: ReadonlyMap<string, string>,
): readonly OptionDraft[] {
  if (keys.size === 0) return options;
  return options.map((option) => {
    const key = keys.get(option.key);
    return key === undefined ? option : { ...option, key };
  });
}

/** A weight edit whose save failed: the row goes back to the weight it had before. */
export interface WeightRestore {
  readonly key: string;
  readonly attempted: number;
  readonly previous: number;
}

// Only a row that still holds the attempted weight goes back: a later edit of
// the same row stays. The same array comes back when nothing matches.
export function restoreOptionWeight(
  options: readonly OptionDraft[],
  restore: WeightRestore,
): readonly OptionDraft[] {
  if (!options.some((option) => option.key === restore.key && option.weight === restore.attempted)) return options;
  return options.map((option) => (
    option.key === restore.key && option.weight === restore.attempted
      ? { ...option, weight: restore.previous, weightInput: String(restore.previous) }
      : option));
}

export interface PromptSelection {
  readonly templateId: string | null;
  readonly listId: string | null;
  readonly dimensionId: string | null;
  readonly newTemplateName: string | null;
}

// A deletion can leave the stored id behind. The editor and all roll
// actions, including a late save, must agree on the visible template.
export function visibleTemplate(templates: readonly PromptTemplate[], id: string | null) {
  return templates.find(template => template.id === id) ?? templates[0] ?? null;
}

function sameDraft<T>(a: T | undefined, b: T): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** In-memory drafts scoped to one mounted App/session. Never persisted. */
export class PromptDraftStore {
  private readonly rolls = new Map<string, PromptPickerDraft>();
  private parkedName: string | null = null;
  getRoll(key: string) { return this.rolls.get(key); }
  setRoll(key: string, value: PromptPickerDraft): void {
    this.rolls.set(key, value);
    this.notify();
  }
  getParkedName = (): string | null => {
    if (this.parkedName === null) return null;
    const name = this.templates.get('new')?.name.trim();
    return name?.length ? name : this.parkedName;
  };
  resumeNew(): void {
    const name = this.getParkedName();
    if (name === null) return;
    this.parkedName = null;
    this.setSelection({ ...this.selection, templateId: null, newTemplateName: name });
  }

  private readonly templates = new Map<string, TemplateDraft>();
  // Open rework reviews, under the template's draft key. Kept apart from the
  // template drafts: the editor drops its draft whenever the body is clean,
  // which a review leaves it (spec R8.3).
  private readonly templateReviews = new Map<string, TemplateReview>();
  private readonly lists = new Map<string, ListDraft>();
  // Open list draft reviews, under the list id; like the template reviews
  // they outlive the list draft, which a review leaves clean.
  private readonly listReviews = new Map<string, ListReview>();
  private readonly dimensions = new Map<string, DimensionDraft>();
  private readonly dimensionEditors = new Map<string, (settlement: DimensionSettlement) => void>();
  private readonly listEditors = new Map<string, (keys: ReadonlyMap<string, string>) => void>();
  private readonly listWeightEditors = new Map<string, (restore: WeightRestore) => void>();
  private selection: PromptSelection = { templateId: null, listId: null, dimensionId: null, newTemplateName: null };
  private readonly listeners = new Set<() => void>();
  private templateCreatePending = false;
  private listPruneRevision = 0;
  private listSeedRevision = 0;

  private notify(): void { for (const listener of this.listeners) listener(); }

  getSelection = (): PromptSelection => this.selection;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  setSelection(next: PromptSelection): void {
    const current = this.selection;
    if (current.templateId === next.templateId && current.listId === next.listId
      && current.dimensionId === next.dimensionId && current.newTemplateName === next.newTemplateName) return;
    if (current.newTemplateName !== null && next.newTemplateName === null &&
        (this.templates.has('new') || this.templateReviews.has('new'))) {
      this.parkedName = current.newTemplateName;
    }
    if (next.newTemplateName !== null) this.parkedName = null;
    this.selection = { ...next };
    this.notify();
  }
  adoptCreatedTemplate(id: string): boolean {
    if (this.selection.newTemplateName === null || this.selection.templateId !== null) return false;
    this.setSelection({ ...this.selection, templateId: id, newTemplateName: null });
    return true;
  }
  getTemplateCreatePending = (): boolean => this.templateCreatePending;
  beginTemplateCreate(): boolean {
    if (this.templateCreatePending) return false;
    this.templateCreatePending = true;
    this.notify();
    return true;
  }
  endTemplateCreate(): void {
    if (!this.templateCreatePending) return;
    this.templateCreatePending = false;
    this.notify();
  }
  getListPruneRevision = (): number => this.listPruneRevision;
  getListSeedRevision = (): number => this.listSeedRevision;
  // Editors keep their entries in step with their dirty state, and an entry
  // outlives its editor, so this covers drafts retained off-view as well.
  hasDrafts = (): boolean => this.templates.size > 0
    || this.templateReviews.size > 0
    || this.lists.size > 0
    || this.listReviews.size > 0
    || this.dimensions.size > 0
    || this.selection.newTemplateName !== null;

  getTemplate(id: string): TemplateDraft | undefined { return this.templates.get(id); }
  setTemplate(id: string, draft: TemplateDraft): void {
    if (sameDraft(this.templates.get(id), draft)) return;
    this.templates.set(id, draft);
    this.notify();
  }
  deleteTemplate(id: string): void {
    if (!this.templates.delete(id)) return;
    if (id === 'new' && !this.templateReviews.has(id)) this.parkedName = null;
    this.notify();
  }
  clearTemplateIfUnchanged(id: string, submitted: TemplateDraft): void {
    if (sameDraft(this.templates.get(id), submitted)) this.deleteTemplate(id);
  }
  getTemplateReview(id: string): TemplateReview | undefined { return this.templateReviews.get(id); }
  setTemplateReview(id: string, review: TemplateReview): void {
    const added = !this.templateReviews.has(id);
    this.templateReviews.set(id, review);
    if (added) this.notify();
  }
  deleteTemplateReview(id: string): void {
    if (!this.templateReviews.delete(id)) return;
    if (id === 'new' && !this.templates.has(id)) this.parkedName = null;
    this.notify();
  }
  moveTemplate(from: string, to: string): void {
    const draft = this.templates.get(from);
    if (draft) this.templates.set(to, draft);
    this.deleteTemplate(from);
  }

  getList(id: string): ListDraft | undefined { return this.lists.get(id); }
  setList(id: string, draft: ListDraft): void {
    const added = !this.lists.has(id);
    this.lists.set(id, draft);
    if (added) this.notify();
  }
  deleteList(id: string): void { if (this.lists.delete(id)) this.notify(); }
  clearListIfUnchanged(id: string, submitted: ListDraft): void {
    if (sameDraft(this.lists.get(id), submitted)) this.deleteList(id);
  }
  // A list draft written from outside its editor (a newly created list's
  // drafted options). The revision remounts an editor that mounted first.
  seedList(id: string, draft: ListDraft): void {
    this.lists.set(id, draft);
    this.listSeedRevision += 1;
    this.notify();
  }
  getListReview(id: string): ListReview | undefined { return this.listReviews.get(id); }
  setListReview(id: string, review: ListReview): void {
    const added = !this.listReviews.has(id);
    this.listReviews.set(id, review);
    if (added) this.notify();
  }
  deleteListReview(id: string): void { if (this.listReviews.delete(id)) this.notify(); }
  // After a save, a still-pending draft must address saved rows by their
  // server ids, or its next save would re-create them under new ids. A
  // retained review follows, so it stays fresh against the settled rows.
  remapListOptionKeys(id: string, keys: ReadonlyMap<string, string>): void {
    if (keys.size === 0) return;
    const review = this.listReviews.get(id);
    if (review) this.listReviews.set(id, remapReviewKeys(review, keys));
    const draft = this.lists.get(id);
    if (!draft) return;
    this.lists.set(id, { ...draft, options: remapOptionKeys(draft.options, keys) });
  }
  // Like settleDimension: an options save can settle after its editor closed
  // or was reopened, so the retained draft and the editor mounted now (with or
  // without a retained draft) both adopt the server ids.
  settleListOptionKeys(id: string, keys: ReadonlyMap<string, string>): void {
    if (keys.size === 0) return;
    this.remapListOptionKeys(id, keys);
    this.listEditors.get(id)?.(keys);
  }
  // A weight save can fail after its editor closed, or after it was reopened
  // as a new instance: the retained draft and the editor mounted now both put
  // the row back, so the failed weight is not saved with the list later.
  // `cleanAfter` is the draft as the restore leaves it when the weight was
  // the list's only unsaved edit. With no editor mounted to notice that the
  // rows are clean again, the entry goes here: a kept one would count as
  // unsaved work and reopen the list on a snapshot of rows the server may
  // have moved on from.
  restoreListOptionWeight(id: string, restore: WeightRestore, cleanAfter?: ListDraft): void {
    const draft = this.lists.get(id);
    if (draft) {
      const options = restoreOptionWeight(draft.options, restore);
      const restored = options === draft.options ? draft : { ...draft, options };
      if (cleanAfter !== undefined && !this.listWeightEditors.has(id) && sameDraft(restored, cleanAfter)) this.deleteList(id);
      else if (restored !== draft) this.lists.set(id, restored);
    }
    this.listWeightEditors.get(id)?.(restore);
  }
  attachListWeightEditor(id: string, apply: (restore: WeightRestore) => void): () => void {
    this.listWeightEditors.set(id, apply);
    return () => {
      if (this.listWeightEditors.get(id) === apply) this.listWeightEditors.delete(id);
    };
  }
  attachListEditor(id: string, apply: (keys: ReadonlyMap<string, string>) => void): () => void {
    this.listEditors.set(id, apply);
    return () => {
      if (this.listEditors.get(id) === apply) this.listEditors.delete(id);
    };
  }
  pruneListTagIds(removedIds: ReadonlySet<string>): void {
    if (removedIds.size === 0) return;
    let changed = false;
    for (const [id, draft] of this.lists) {
      const options = draft.options.map((option) => ({
        ...option,
        tagIds: option.tagIds.filter((tagId) => !removedIds.has(tagId)),
        excludeTagIds: option.excludeTagIds.filter((tagId) => !removedIds.has(tagId)),
      }));
      if (options.some((option, index) => option.tagIds.length !== draft.options[index]?.tagIds.length
        || option.excludeTagIds.length !== draft.options[index].excludeTagIds.length)) {
        this.lists.set(id, { ...draft, options });
        changed = true;
      }
    }
    if (changed) {
      this.listPruneRevision += 1;
      this.notify();
    }
  }

  getDimension(id: string): DimensionDraft | undefined { return this.dimensions.get(id); }
  setDimension(id: string, draft: DimensionDraft): void {
    const added = !this.dimensions.has(id);
    this.dimensions.set(id, draft);
    if (added) this.notify();
  }
  deleteDimension(id: string): void { if (this.dimensions.delete(id)) this.notify(); }
  clearDimensionIfUnchanged(id: string, submitted: DimensionDraft): void {
    if (sameDraft(this.dimensions.get(id), submitted)) this.deleteDimension(id);
  }
  // A save can settle after its editor closed, or after it was reopened as a
  // new instance. The retained draft and whichever editor is mounted now both
  // take the settlement, so neither keeps a pending base or an id-less row.
  settleDimension(id: string, settlement: DimensionSettlement): void {
    const draft = this.dimensions.get(id);
    if (draft) this.dimensions.set(id, applyDimensionSettlement(draft, settlement));
    this.dimensionEditors.get(id)?.(settlement);
  }
  attachDimensionEditor(id: string, apply: (settlement: DimensionSettlement) => void): () => void {
    this.dimensionEditors.set(id, apply);
    return () => {
      if (this.dimensionEditors.get(id) === apply) this.dimensionEditors.delete(id);
    };
  }
}

const DraftContext = createContext<PromptDraftStore | null>(null);

export function PromptDraftProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new PromptDraftStore());
  // A failed lazy chunk must not auto-reload over unsaved library edits.
  useEffect(() => registerUnsavedWork(store.hasDrafts), [store]);
  return <DraftContext value={store}>{children}</DraftContext>;
}

// Null outside App keeps standalone component tests independent of the shell.
export function usePromptDraftStore(): PromptDraftStore | null {
  return useContext(DraftContext);
}

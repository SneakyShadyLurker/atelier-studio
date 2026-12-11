import type { TextReasoningEffort, TextTask, TextUserTask } from '@atelier/shared';
import type { TextModelRecord, TextProviderRecord, TextProviderStore } from '../db/textProviders';
import type { TextAvailabilityHandle } from '../lifecycle/text-availability';
import type { TextConfigSnapshot } from './textConfigSnapshot';

// Which configured text model serves a call (spec § 7). Precedence, first
// eligible wins: locked prompt writer, request pin, user pick, preferred
// prompt writer, task assignment, default model. A locked writer never falls
// through; every other step skips an ineligible candidate.
//
// The admin-only 'caption' task is a lock of its own. With an assignment, that
// model alone serves it: no pin, pick, writer or default is consulted and an
// ineligible model fails 'pin-unavailable' instead of falling back, so the
// captions an image model is trained on never depend on someone's Enhance pick.
// Without an assignment it resolves exactly as 'enhance', so an install with
// no dedicated caption model keeps working. The effort is the
// winning step's stored effort when the served model offers it, else the
// user's own effort when their pick names the served model and it is offered,
// else none (the model's default); a request pin carries none. Config comes from
// the in-memory snapshot, availability live from the poller; the only DB read
// is the user's picks.

export interface TextModelResolverDeps {
  readonly snapshot: TextConfigSnapshot;
  readonly availability: Pick<TextAvailabilityHandle, 'statusOf'>;
  readonly store: Pick<TextProviderStore, 'readUserPicks'>;
}

export interface ResolveTextModelInput {
  readonly userId: string;
  readonly task: TextTask;
  /** Image model the text is written for; selects a prompt writer. */
  readonly imageModelId?: string;
  /** The call carries images: only vision models qualify. */
  readonly visionRequired?: boolean;
  /** Explicit model row id from the request (brainstorm `textModelId`). */
  readonly requestPin?: string;
  /** Model row ids to skip (brainstorm failover); never crosses a locked writer. */
  readonly excludeModelIds?: readonly string[];
}

export type TextModelSource = 'request' | 'writer' | 'user' | 'task' | 'default';

export type TextResolveFailure = 'not-configured' | 'no-vision-model' | 'pin-unavailable';

/**
 * State of the user's own pick for the task, absent when there is none:
 * 'offline' = it was skipped as ineligible (Settings shows "offline, using the default").
 */
export type TextPickState = 'active' | 'offline';

export type ResolvedTextModel =
  | {
      readonly ok: true;
      readonly model: TextModelRecord;
      readonly provider: TextProviderRecord;
      /** The winning step's effort, else the user's same-model effort; absent means the model's `reasoningDefault` applies. */
      readonly effort?: TextReasoningEffort;
      readonly source: TextModelSource;
      readonly pickState?: TextPickState;
    }
  | { readonly ok: false; readonly reason: TextResolveFailure; readonly pickState?: TextPickState };

type Eligibility = 'eligible' | 'vision-only' | 'ineligible';

export function resolveTextModel(deps: TextModelResolverDeps, input: ResolveTextModelInput): ResolvedTextModel {
  const config = deps.snapshot.current();
  const excluded = new Set(input.excludeModelIds ?? []);

  // `ignoreOffline` is for the locks (writer and caption): "always use this model" means a
  // listing gap must not reroute or block it; the call itself reports a real outage.
  const check = (modelId: string | undefined, ignoreOffline = false): Eligibility => {
    if (modelId === undefined || excluded.has(modelId)) return 'ineligible';
    // The snapshot holds only enabled models of enabled providers.
    const model = config.models.get(modelId);
    if (!model || (!ignoreOffline && deps.availability.statusOf(model) === 'offline')) return 'ineligible';
    return input.visionRequired === true && !model.vision ? 'vision-only' : 'eligible';
  };

  // An assigned caption writer reads no user pick: nobody can pick 'caption',
  // and the 'enhance' pick it would otherwise fall back to must not touch a
  // locked call, not even its effort.
  const captionModelId = input.task === 'caption' ? config.defaults.byTask.caption : undefined;
  const task: TextUserTask = input.task === 'caption' ? 'enhance' : input.task;
  const pick = captionModelId === undefined ? deps.store.readUserPicks(input.userId)[task] : undefined;
  const pickState: TextPickState | undefined = pick ? (check(pick.modelId) === 'eligible' ? 'active' : 'offline') : undefined;
  const withPick = pickState ? { pickState } : {};

  // `ownEffort` is the winning step's stored effort; an unoffered one is ignored (R4.6).
  const serve = (modelId: string, source: TextModelSource, ownEffort: TextReasoningEffort | null | undefined): ResolvedTextModel => {
    const model = config.models.get(modelId);
    const provider = model && config.providers.get(model.providerId);
    // check() admitted the model, so both are present.
    if (!model || !provider) return { ok: false, reason: 'not-configured', ...withPick };
    const offered = (effort: TextReasoningEffort | null | undefined): effort is TextReasoningEffort =>
      effort !== undefined && effort !== null && model.reasoningLevels.includes(effort);
    const personal = pick?.modelId === modelId ? pick.effort : undefined;
    const effort = offered(ownEffort) ? ownEffort : offered(personal) ? personal : undefined;
    return { ok: true, model, provider, source, ...(effort ? { effort } : {}), ...withPick };
  };

  // Like the locked writer, an offline listing must not block the caption lock.
  if (captionModelId !== undefined) {
    return check(captionModelId, true) === 'eligible'
      ? serve(captionModelId, 'task', config.defaultEfforts.byTask.caption)
      : { ok: false, reason: 'pin-unavailable' };
  }

  const writer = input.imageModelId === undefined ? undefined : config.writers[input.imageModelId];
  if (writer?.mode === 'lock') {
    return check(writer.modelId, true) === 'eligible'
      ? serve(writer.modelId, 'writer', writer.effort)
      : { ok: false, reason: 'pin-unavailable', ...withPick };
  }

  // Each step with the effort it brings; a request pin brings none.
  const candidates: readonly (readonly [string | undefined, TextModelSource, TextReasoningEffort | null | undefined])[] = [
    [input.requestPin, 'request', undefined],
    [pick?.modelId, 'user', pick?.effort],
    [writer?.modelId, 'writer', writer?.effort],
    [config.defaults.byTask[task], 'task', config.defaultEfforts.byTask[task]],
    [config.defaults.default, 'default', config.defaultEfforts.default],
  ];
  let visionBlocked = false;
  for (const [modelId, source, ownEffort] of candidates) {
    const eligibility = check(modelId);
    if (modelId !== undefined && eligibility === 'eligible') return serve(modelId, source, ownEffort);
    if (eligibility === 'vision-only') visionBlocked = true;
  }
  return { ok: false, reason: visionBlocked ? 'no-vision-model' : 'not-configured', ...withPick };
}

/** 0 = unscreened, 1 = minors-only screen, 2 = full screen. */
export function screenStrictness(model: TextModelRecord): number {
  if (!model.screenRequests) return 0;
  return model.screenPolicy === 'full' ? 2 : 1;
}

export type ResolvedTextModelOk = Extract<ResolvedTextModel, { readonly ok: true }>;

/**
 * One-shot transient failover partner (spec § 2.3): the resolver's next choice
 * with `primary` excluded. A locked writer and an assigned caption writer have
 * none (the resolver fails rather than cross them), and the partner must
 * screen at least as strictly as `primary`.
 */
export function resolveFailoverTextModel(
  resolve: (input: ResolveTextModelInput) => ResolvedTextModel,
  route: ResolveTextModelInput,
  primary: TextModelRecord,
): ResolvedTextModelOk | null {
  const next = resolve({ ...route, excludeModelIds: [primary.id] });
  return next.ok
    && next.model.id !== primary.id
    && screenStrictness(next.model) >= screenStrictness(primary)
    ? next
    : null;
}

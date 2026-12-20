import type { DoneTile, Model, Ratio } from '@atelier/shared';
import { useCallback } from 'react';
import { copyTileToUpload } from '../api/uploads';
import {
  beginSourceHandoff,
  commitVideoSourceHandoff,
  MOTION_PROMPT_SELECTOR,
} from '../lib/composerSourceHandoff';
import { describeError } from '../lib/errorCopy';
import { useAtelierStore } from '../store/atelier';

export { MOTION_PROMPT_SELECTOR };


export interface AnimateFromTileOptions {
  /**
   * Focus the composer's motion prompt once it mounts. The Lightbox opts OUT
   * (its focus trap is still active until it unmounts, so it owns focus via its
   * own unmount-cleanup handoff); the grid opts IN since the composer is the
   * only live focus surface there.
   */
  focusMotion?: boolean;
  /**
   * The source still's original generation prompt (the originating Batch's
   * prompt). Forwarded into the draft as the h3-motion enhancer's identity
   * anchor. Omitted for uploads / stills with no known prompt.
   */
  sourcePrompt?: string;
  /**
   * The source still's aspect ratio (the originating Batch's ratio). Without
   * it the draft keeps a null ratio and the composer falls back to the video
   * model's first supported ratio — 1:1 — which letterboxes every non-square
   * still. Mirrors the Edit handoff's `ratio` option.
   */
  ratio?: Ratio;
}

async function uploadTileSource(tile: DoneTile): Promise<string> {
  return (await copyTileToUpload(tile.id)).id;
}

/**
 * Copy a completed still into an upload for any feature that needs an upload
 * id. The server copies it, so the original never round-trips the browser.
 * One module-level function, so every caller holds the same identity: the
 * handlers built on it (Animate, Tell Story) thread through the feed's
 * memoized rows, and a fresh closure per render re-rendered every mounted
 * batch whenever the app shell did.
 */
export function useUploadTileSource(): (tile: DoneTile) => Promise<string> {
  return uploadTileSource;
}

interface AnimateDeps {
  uploadTileSource: (tile: DoneTile) => Promise<string>;
  setDraft: ReturnType<typeof useAtelierStore.getState>['setDraft'];
  setComposerExpanded: ReturnType<typeof useAtelierStore.getState>['setComposerExpanded'];
  addToast: ReturnType<typeof useAtelierStore.getState>['addToast'];
}

async function runAnimateFromTile(
  deps: AnimateDeps,
  tile: DoneTile,
  videoModel: Model,
  opts?: AnimateFromTileOptions,
): Promise<boolean> {
  const isCurrent = beginSourceHandoff();
  const motionAtStart = useAtelierStore.getState().draft.motionPrompt;
  try {
    const uploadId = await deps.uploadTileSource(tile);
    // A newer Animate/Edit/Extend or a composer source change won.
    if (!isCurrent()) return false;
    const currentDraft = useAtelierStore.getState().draft;
    commitVideoSourceHandoff(
      { currentDraft, setDraft: deps.setDraft, setComposerExpanded: deps.setComposerExpanded },
      {
        modelId: videoModel.id,
        count: 1,
        i2vSourceUploadId: uploadId,
        // Always set (string | undefined) so a prior Animate's prompt never
        // leaks onto a subsequent source still with no known prompt.
        i2vSourcePrompt: opts?.sourcePrompt,
        ratio: opts?.ratio ?? currentDraft.ratio,
        // A fresh Animate is never a continuation: drop any prior Extend link.
        extendsTileId: undefined,
        extendPrevPrompt: undefined,
      },
      motionAtStart,
      opts?.focusMotion,
    );
    return true;
  } catch (error) {
    if (isCurrent()) deps.addToast(describeError(error, 'Animate failed.'), 'error');
    return false;
  }
}

/**
 * Hand a still tile off into the composer as an image-to-video source: copy
 * the artifact into a source-still upload, then flip the composer into video
 * mode for the supplied I2V model. Shared by the grid tile action and the
 * Lightbox so the flow (and its failure copy) stays identical. Resolves `true`
 * on success, `false` if anything failed (the toast is already shown) — callers
 * use the result to drive their own pending/teardown.
 */
export function useAnimateFromTile(): (tile: DoneTile, videoModel: Model, opts?: AnimateFromTileOptions) => Promise<boolean> {
  const uploadTileSource = useUploadTileSource();
  const setDraft = useAtelierStore((state) => state.setDraft);
  const setComposerExpanded = useAtelierStore((state) => state.setComposerExpanded);
  const addToast = useAtelierStore((state) => state.addToast);
  return useCallback(
    (tile, videoModel, opts) => runAnimateFromTile(
      { uploadTileSource, setDraft, setComposerExpanded, addToast },
      tile,
      videoModel,
      opts,
    ),
    [uploadTileSource, setDraft, setComposerExpanded, addToast],
  );
}

import { settingsView, useAtelierStore } from '../store/atelier';

// One-shot arrival intent: the Settings heading mounts a deferred render after
// the view switch, so the focus is handed to its owner (Settings), which
// consumes it on mount and focuses through `runWhenReachable`.
let focusHeadingOnArrival = false;

/**
 * "Set up text models" from a TextModelNote: the same store view action App's
 * `selectView` runs, opening Settings on Providers, with focus landing on the
 * Settings heading. Hosts that sit inside an overlay close it through its exit
 * first.
 */
export function goToTextModels(): void {
  focusHeadingOnArrival = true;
  useAtelierStore.getState().setView(settingsView('providers'));
}

/** True once per `goToTextModels`; Settings reads it on mount. */
export function takeSettingsArrivalFocus(): boolean {
  const pending = focusHeadingOnArrival;
  focusHeadingOnArrival = false;
  return pending;
}

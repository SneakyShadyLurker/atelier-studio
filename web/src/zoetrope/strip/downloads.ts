// Keep the pause signal stable across the gesture. Only a new network
// request needs to wait for the next release. Ready pictures stay mounted.
export function createDownloadSignal() {
  const waiting = new Set<() => void>();
  let paused = false;
  return {
    paused: () => paused,
    subscribe(listener: () => void) {
      waiting.add(listener);
      return () => { waiting.delete(listener); };
    },
    set(value: boolean) {
      if (value === paused) return;
      paused = value;
      for (const listener of waiting) listener();
    },
  };
}

export type DownloadSignal = ReturnType<typeof createDownloadSignal>;

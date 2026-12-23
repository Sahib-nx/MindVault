export interface ShareTargetAutoSaveState {
  current: boolean;
}

export interface ShareTargetAutoSaveTimers {
  setTimeout: (handler: () => void, timeout: number) => number;
  clearTimeout: (handle: number) => void;
}

/**
 * Schedules the one-time share-target save after mount.
 *
 * The started flag is set only when the timer actually fires. React StrictMode
 * runs effect setup -> cleanup -> setup in development; the first setup's
 * timer is cleared by cleanup, and because the flag is still false the second
 * setup schedules a replacement instead of leaving the save permanently
 * cancelled. Cleanup always clears a pending timer, and once a save has
 * started later effect runs cannot schedule a duplicate submission.
 */
export function scheduleShareTargetAutoSave(
  state: ShareTargetAutoSaveState,
  hasUrl: boolean,
  save: () => void,
  timers: ShareTargetAutoSaveTimers,
): () => void {
  if (state.current || !hasUrl) return () => {};

  const timer = timers.setTimeout(() => {
    if (state.current) return;
    state.current = true;
    save();
  }, 0);

  return () => timers.clearTimeout(timer);
}

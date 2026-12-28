// Only complete, immutable snapshots belong here. A newer one includes all
// earlier edits, so there is no need to serialize intermediate copies.
export function snapshotQueue<T extends object>(
  write: (snapshot: T) => Promise<void>,
  saved: () => void,
  failed: (error: unknown) => void,
) {
  let next: T | undefined;
  let pending: Promise<void> | undefined;
  let blocked = false;

  async function drain() {
    try {
      while (next) {
        const snapshot = next;
        next = undefined;
        await write(snapshot);
      }
    } catch (error) {
      blocked = true;
      next = undefined;
      failed(error);
      return;
    } finally {
      pending = undefined;
    }
    saved();
  }

  return {
    push(snapshot: T) {
      if (blocked) return;
      next = snapshot;
      pending ??= Promise.resolve().then(drain);
    },
    // Explicit recovery only, with the latest complete snapshot. The database
    // still enforces revision checks and refuses a stale writer.
    retry(snapshot: T) {
      if (!blocked || pending) return;
      blocked = false;
      next = snapshot;
      pending = Promise.resolve().then(drain);
    },
    get pending() {
      return pending;
    },
    get blocked() {
      return blocked;
    },
  };
}

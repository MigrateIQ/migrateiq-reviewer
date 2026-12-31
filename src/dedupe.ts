/** Remembers which webhook deliveries are already being handled. */
export interface DedupeStore {
  /** Returns true if this caller now owns the key, false if it was already claimed. */
  claim(key: string): Promise<boolean>;
  /** Frees the key so a redelivery can try again (used after a failed review). */
  release(key: string): Promise<void>;
  /** Marks the work finished, keeping the key for the long window so redeliveries are ignored. */
  complete(key: string): Promise<void>;
}
 
/** How long a finished delivery is remembered. */
const DONE_TTL_SECONDS = 24 * 60 * 60;
/**
 * How long a claim lasts while the review is still running. If the Worker is killed
 * mid-review nothing releases the key, so it must expire on its own soon enough for a
 * redelivery to retry. Must stay above KV's 60 second minimum.
 */
const IN_PROGRESS_TTL_SECONDS = 10 * 60;
 
/**
 * KV-backed store. KV is eventually consistent and has no compare-and-set, so two
 * deliveries arriving at the same instant could both claim. GitHub redeliveries are
 * normally seconds or minutes apart, which this covers.
 */
export function kvDedupeStore(
  kv: KVNamespace,
  inProgressSeconds = IN_PROGRESS_TTL_SECONDS,
  doneSeconds = DONE_TTL_SECONDS,
): DedupeStore {
  return {
    async claim(key) {
      if ((await kv.get(key)) !== null) return false;
      await kv.put(key, String(Date.now()), { expirationTtl: Math.max(60, inProgressSeconds) });
      return true;
    },
    async release(key) {
      await kv.delete(key);
    },
    async complete(key) {
      await kv.put(key, String(Date.now()), { expirationTtl: Math.max(60, doneSeconds) });
    },
  };
}
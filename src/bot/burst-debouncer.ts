export interface GroupBurstBufferOptions<T> {
  debounceMs?: number;
  maxWaitMs?: number;
  maxItems?: number;
  onFlush: (groupJid: string, items: T[]) => Promise<void> | void;
}

interface Bucket<T> {
  items: T[];
  debounceTimer: NodeJS.Timeout | null;
  maxWaitTimer: NodeJS.Timeout | null;
}

/**
 * Per-group debounce buffer that coalesces rapid message bursts into a single evaluation.
 * Supports maxWaitMs to avoid timer starvation, maxItems cap, and cancel() on direct mentions/commands.
 */
export class GroupBurstBuffer<T> {
  private buckets = new Map<string, Bucket<T>>();
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly maxItems: number;
  private readonly onFlush: (groupJid: string, items: T[]) => Promise<void> | void;

  constructor(options: GroupBurstBufferOptions<T>) {
    this.debounceMs = options.debounceMs ?? 5000;
    this.maxWaitMs = options.maxWaitMs ?? 15000;
    this.maxItems = options.maxItems ?? 12;
    this.onFlush = options.onFlush;
  }

  public push(groupJid: string, item: T): void {
    let bucket = this.buckets.get(groupJid);
    if (!bucket) {
      bucket = { items: [], debounceTimer: null, maxWaitTimer: null };
      this.buckets.set(groupJid, bucket);
    }

    bucket.items.push(item);

    // Flush immediately if maxItems reached
    if (bucket.items.length >= this.maxItems) {
      this.flush(groupJid);
      return;
    }

    // Reset debounce timer on every new message
    if (bucket.debounceTimer) {
      clearTimeout(bucket.debounceTimer);
    }
    bucket.debounceTimer = setTimeout(() => {
      this.flush(groupJid);
    }, this.debounceMs);

    // Start maxWait timer on the first message of the burst
    if (!bucket.maxWaitTimer && this.maxWaitMs > 0) {
      bucket.maxWaitTimer = setTimeout(() => {
        this.flush(groupJid);
      }, this.maxWaitMs);
    }
  }

  public flush(groupJid: string): void {
    const bucket = this.buckets.get(groupJid);
    if (!bucket) return;

    this.clearTimers(bucket);
    this.buckets.delete(groupJid);

    if (bucket.items.length === 0) return;

    Promise.resolve(this.onFlush(groupJid, bucket.items)).catch((err) => {
      console.error(`❌ [GroupBurstBuffer] Error procesando ráfaga en ${groupJid}:`, err?.message || err);
    });
  }

  public cancel(groupJid: string): void {
    const bucket = this.buckets.get(groupJid);
    if (!bucket) return;
    this.clearTimers(bucket);
    this.buckets.delete(groupJid);
  }

  public getPendingCount(groupJid: string): number {
    return this.buckets.get(groupJid)?.items.length ?? 0;
  }

  public dispose(): void {
    for (const bucket of this.buckets.values()) {
      this.clearTimers(bucket);
    }
    this.buckets.clear();
  }

  private clearTimers(bucket: Bucket<T>): void {
    if (bucket.debounceTimer) {
      clearTimeout(bucket.debounceTimer);
      bucket.debounceTimer = null;
    }
    if (bucket.maxWaitTimer) {
      clearTimeout(bucket.maxWaitTimer);
      bucket.maxWaitTimer = null;
    }
  }
}

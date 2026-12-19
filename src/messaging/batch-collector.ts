/** Both queues of the worker are handled in batches of this size, the prefetch is the same. */
export const BATCH_MAX_SIZE = 200;
/** Counts from the first message of a batch, so a steady stream cannot put the batch off. */
const BATCH_MAX_WAIT_MS = 50;

interface Entry<T, R> {
  item: T;
  resolve: (result: R) => void;
  reject: (error: unknown) => void;
}

/**
 * Gathers items that are added one by one and handles them together. Every caller gets the result
 * of its own item, so a message is acknowledged or retried by itself.
 */
export class BatchCollector<T, R> {
  private entries: Entry<T, R>[] = [];
  private timer?: NodeJS.Timeout;

  /** The handler returns one result per item, in the same order. If it throws, all items fail. */
  constructor(private readonly handleBatch: (items: T[]) => Promise<R[]>) {}

  add(item: T): Promise<R> {
    return new Promise((resolve, reject) => {
      this.entries.push({ item, resolve, reject });
      if (this.entries.length === BATCH_MAX_SIZE) {
        void this.flush();
      } else {
        this.timer ??= setTimeout(() => void this.flush(), BATCH_MAX_WAIT_MS);
      }
    });
  }

  private async flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const entries = this.entries;
    this.entries = [];
    try {
      const results = await this.handleBatch(entries.map(({ item }) => item));
      entries.forEach(({ resolve }, i) => resolve(results[i]));
    } catch (error) {
      for (const { reject } of entries) reject(error);
    }
  }
}

import { setTimeout } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable } from '@nestjs/common';
import type { Message } from 'amqplib';

const FIRST_PAUSE_LIMIT_MS = 1_000;
const PAUSE_LIMIT_MS = 60_000;

/** Upper bound of the pause before a retry: 1 s, 2 s, 4 s and so on up to a minute. */
export function retryPauseLimitMs(previousAttempts: number): number {
  return Math.min(PAUSE_LIMIT_MS, FIRST_PAUSE_LIMIT_MS * 2 ** previousAttempts);
}

/** The broker sets the counters from the second delivery on. */
export function readCounterHeader(
  message: Message,
  name: 'x-acquired-count' | 'x-delivery-count',
): number {
  const value: unknown = message.properties.headers?.[name];
  return typeof value === 'number' ? value : 0;
}

@Injectable()
export class RetryPause implements BeforeApplicationShutdown {
  private readonly shutdown = new AbortController();

  get isShuttingDown(): boolean {
    return this.shutdown.signal.aborted;
  }

  /** Runs before the connections close: paused messages go back to the queue at once. */
  beforeApplicationShutdown(): void {
    this.shutdown.abort();
  }

  /**
   * Waits a random time up to the limit, so that messages do not retry all at once. The limit
   * grows with the number of deliveries, which the broker counts.
   */
  async wait(message: Message): Promise<void> {
    const previousAttempts = readCounterHeader(message, 'x-acquired-count');
    const pause = Math.random() * retryPauseLimitMs(previousAttempts);
    try {
      await setTimeout(pause, undefined, { signal: this.shutdown.signal });
    } catch (error) {
      if (!this.isShuttingDown) throw error;
    }
  }
}

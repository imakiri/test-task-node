import type { Message } from 'amqplib';
import { RetryPause, retryPauseLimitMs } from './retry-pause.js';

describe('retry pause', () => {
  it.each([
    [0, 1_000],
    [1, 2_000],
    [5, 32_000],
    [6, 60_000],
    [5_000, 60_000],
  ])('after %i attempts is at most %i ms', (attempts, limit) => {
    expect(retryPauseLimitMs(attempts)).toBe(limit);
  });

  it('ends at once on shutdown', async () => {
    const retryPause = new RetryPause();
    const message = {
      properties: { headers: { 'x-acquired-count': 10 } },
    } as unknown as Message;
    const pause = retryPause.wait(message);
    retryPause.beforeApplicationShutdown();
    await expect(pause).resolves.toBeUndefined();
  });
});

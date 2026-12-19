import { BATCH_MAX_SIZE, BatchCollector } from './batch-collector.js';

describe('batch collector', () => {
  const batches: number[][] = [];
  const collector = new BatchCollector((items: number[]) => {
    batches.push(items);
    if (items.includes(-1)) return Promise.reject(new Error('refused'));
    return Promise.resolve(items.map((item) => item * 2));
  });

  beforeEach(() => {
    vi.useFakeTimers();
    batches.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits 50 ms from the first item, not from the last', async () => {
    const results = [collector.add(1)];
    await vi.advanceTimersByTimeAsync(40);
    results.push(collector.add(2));
    await vi.advanceTimersByTimeAsync(9);
    expect(batches).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(batches).toEqual([[1, 2]]);
    await expect(Promise.all(results)).resolves.toEqual([2, 4]);
  });

  it('handles a full batch at once and starts the wait anew', async () => {
    const items = Array.from({ length: BATCH_MAX_SIZE + 1 }, (_, i) => i);
    const results = items.map((item) => collector.add(item));
    expect(batches).toEqual([items.slice(0, BATCH_MAX_SIZE)]);
    await vi.advanceTimersByTimeAsync(50);
    expect(batches[1]).toEqual([BATCH_MAX_SIZE]);
    await Promise.all(results);
  });

  it('fails every item of a failed batch and goes on', async () => {
    const failed = Promise.allSettled([collector.add(-1), collector.add(1)]);
    await vi.advanceTimersByTimeAsync(50);
    expect((await failed).map(({ status }) => status)).toEqual([
      'rejected',
      'rejected',
    ]);
    const next = collector.add(3);
    await vi.advanceTimersByTimeAsync(50);
    await expect(next).resolves.toBe(6);
  });
});

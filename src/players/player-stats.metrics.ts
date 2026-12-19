import { Injectable } from '@nestjs/common';
import { Histogram, Registry } from 'prom-client';
import { BATCH_SIZE_BUCKETS, DURATION_BUCKETS } from '../metrics/buckets.js';

/** Adding saved events to player_stats, a part of saving a batch. */
@Injectable()
export class PlayerStatsMetrics {
  private readonly batchDuration: Histogram<'result'>;
  private readonly batchSize: Histogram;

  constructor(registry: Registry) {
    const registers = [registry];
    this.batchDuration = new Histogram({
      name: 'tournament_player_stats_batch_duration_seconds',
      help: 'Time of one attempt to add a batch to the totals, without the wait for the lock',
      labelNames: ['result'],
      buckets: DURATION_BUCKETS,
      registers,
    });
    this.batchSize = new Histogram({
      name: 'tournament_player_stats_batch_size',
      help: 'Events added to the totals by a batch, without repeats',
      buckets: BATCH_SIZE_BUCKETS,
      registers,
    });
    for (const result of ['ok', 'error']) this.batchDuration.zero({ result });
  }

  /** Runs one attempt to add a batch. */
  async measureBatch(
    size: number,
    attempt: () => Promise<void>,
  ): Promise<void> {
    this.batchSize.observe(size);
    const stop = this.batchDuration.startTimer();
    try {
      await attempt();
    } catch (error) {
      stop({ result: 'error' });
      throw error;
    }
    stop({ result: 'ok' });
  }
}

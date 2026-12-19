import { Injectable } from '@nestjs/common';
import { Histogram, Registry } from 'prom-client';
import { BATCH_SIZE_BUCKETS, DURATION_BUCKETS } from '../metrics/buckets.js';

/** How fast saved events get into player_stats, that is how far the leaderboard is behind. */
@Injectable()
export class PlayerStatsMetrics {
  private readonly batchDuration: Histogram<'result'>;
  private readonly batchSize: Histogram;
  private readonly lag: Histogram;

  constructor(registry: Registry) {
    const registers = [registry];
    this.batchDuration = new Histogram({
      name: 'tournament_player_stats_batch_duration_seconds',
      help: 'Time of one attempt to add a batch to the totals, including the wait for the lock',
      labelNames: ['result'],
      buckets: DURATION_BUCKETS,
      registers,
    });
    this.batchSize = new Histogram({
      name: 'tournament_player_stats_batch_size',
      help: 'Messages in a batch, repeats included',
      buckets: BATCH_SIZE_BUCKETS,
      registers,
    });
    this.lag = new Histogram({
      name: 'tournament_player_stats_lag_seconds',
      help: 'Time from saving an event in bets to adding it to player_stats',
      buckets: [
        0.02, 0.03, 0.05, 0.07, 0.1, 0.15, 0.2, 0.3, 0.5, 0.7, 1, 1.5, 2, 3, 5,
        7, 10, 20, 30, 60, 300, 1_800, 7_200,
      ],
      registers,
    });
    for (const result of ['ok', 'error']) this.batchDuration.zero({ result });
  }

  /** Runs one attempt to add a batch, which returns the lag of every event it has added. */
  async measureBatch(
    size: number,
    attempt: () => Promise<number[]>,
  ): Promise<void> {
    this.batchSize.observe(size);
    const stop = this.batchDuration.startTimer();
    let lags: number[];
    try {
      lags = await attempt();
    } catch (error) {
      stop({ result: 'error' });
      throw error;
    }
    stop({ result: 'ok' });
    for (const lag of lags) this.lag.observe(lag);
  }
}

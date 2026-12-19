import { Module } from '@nestjs/common';
import { PlayerStatsMetrics } from './player-stats.metrics.js';
import { PlayerStatsUpdater } from './player-stats.updater.js';

/** Totals of players, updated together with bets. */
@Module({
  providers: [PlayerStatsMetrics, PlayerStatsUpdater],
  exports: [PlayerStatsMetrics, PlayerStatsUpdater],
})
export class PlayerStatsModule {}

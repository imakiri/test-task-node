import { Module } from '@nestjs/common';
import { MessagingModule } from '../messaging/messaging.module.js';
import { PlayerStatsConsumer } from './player-stats.consumer.js';
import { PlayerStatsMetrics } from './player-stats.metrics.js';
import { PlayerStatsPublisher } from './player-stats.publisher.js';
import { PlayerStatsUpdater } from './player-stats.updater.js';

/** Totals of players, updated from their own queue. */
@Module({
  imports: [MessagingModule],
  providers: [
    PlayerStatsConsumer,
    PlayerStatsMetrics,
    PlayerStatsPublisher,
    PlayerStatsUpdater,
  ],
  exports: [PlayerStatsPublisher],
})
export class PlayerStatsModule {}

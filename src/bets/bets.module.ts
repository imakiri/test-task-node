import { Module } from '@nestjs/common';
import { CurrencyRatesModule } from '../config/currency-rates.module.js';
import { MessagingModule } from '../messaging/messaging.module.js';
import { PlayerStatsModule } from '../players/player-stats.module.js';
import { BetEventsConsumer } from './bet-events.consumer.js';
import { BetEventsMetrics } from './bet-events.metrics.js';
import { BetEventsProcessor } from './bet-events.processor.js';
import { BetStore } from './bet-store.js';

@Module({
  imports: [CurrencyRatesModule, MessagingModule, PlayerStatsModule],
  providers: [
    BetEventsConsumer,
    BetEventsMetrics,
    BetEventsProcessor,
    BetStore,
  ],
})
export class BetsModule {}

import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import type { Message } from 'amqplib';
import { BatchCollector } from '../messaging/batch-collector.js';
import { RetryPause } from '../messaging/retry-pause.js';
import {
  PLAYER_STATS_QUEUE,
  PLAYER_STATS_QUEUE_OPTIONS,
} from '../messaging/topology.js';
import { PlayerStatsMetrics } from './player-stats.metrics.js';
import type { PlayerStatsMessage } from './player-stats.publisher.js';
import { PlayerStatsUpdater } from './player-stats.updater.js';

/**
 * Feeds the stats queue to the updater in batches. The messages are our own and the events are
 * already checked and saved, so an update has no reason to be refused: the messages of a failed
 * batch are retried without a limit and have no dead letters. See DECISIONS.md, 2.
 */
@Injectable()
export class PlayerStatsConsumer implements OnApplicationBootstrap {
  private readonly batches = new BatchCollector(
    async (events: PlayerStatsMessage[]) => {
      await this.metrics.measureBatch(events.length, () =>
        this.updater.addToTotals(events),
      );
      return events.map(() => undefined);
    },
  );

  constructor(
    private readonly connection: AmqpConnection,
    private readonly updater: PlayerStatsUpdater,
    private readonly retryPause: RetryPause,
    private readonly metrics: PlayerStatsMetrics,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.connection.createSubscriber<PlayerStatsMessage>(
      async (message) => {
        if (!message) throw new Error('a stats message has no body');
        await this.batches.add(message);
      },
      {
        queue: PLAYER_STATS_QUEUE,
        queueOptions: PLAYER_STATS_QUEUE_OPTIONS,
        errorHandler: async (channel, message) => {
          await this.retryPause.wait(message as Message);
          channel.nack(message as Message, false, true);
        },
      },
      PlayerStatsConsumer.name,
    );
  }
}

import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Injectable } from '@nestjs/common';
import type { BetAction } from '../bets/bet-event.entity.js';
import { PUBLISH_TIMEOUT_MS } from '../messaging/publish-options.js';
import { PLAYER_STATS_QUEUE } from '../messaging/topology.js';
import { TransientError } from '../messaging/transient-error.js';

/** Key of a row in bets that has to be added to player_stats. */
export interface PlayerStatsMessage {
  bet_id: string;
  bet_action: BetAction;
}

@Injectable()
export class PlayerStatsPublisher {
  constructor(private readonly connection: AmqpConnection) {}

  /** Resolves when the broker has confirmed the message. */
  async publish(message: PlayerStatsMessage): Promise<void> {
    const options = {
      contentType: 'application/json',
      persistent: true,
      timeout: PUBLISH_TIMEOUT_MS,
    };
    try {
      // The default exchange delivers to the queue named in the routing key.
      await this.connection.publish('', PLAYER_STATS_QUEUE, message, options);
    } catch (error) {
      throw new TransientError('cannot publish a stats message', {
        cause: error,
      });
    }
  }
}

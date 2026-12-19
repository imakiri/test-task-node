import type { RabbitMQConfig } from '@golevelup/nestjs-rabbitmq';

export const BET_EVENTS_EXCHANGE = 'bet_events';
/** Leads only to our queue: other consumers of bet_events must not see replayed events. */
export const TOURNAMENT_REPLAY_EXCHANGE = 'tournament_bet_events_replay';
export const BET_EVENTS_DEAD_LETTER_EXCHANGE = 'bet_events_dead_letter';

export const TOURNAMENT_QUEUE = 'tournament_bet_events';
export const TOURNAMENT_DEAD_LETTER_QUEUE = 'tournament_bet_events_dead_letter';

/** Saved events that have to be added to player_stats. Only the worker publishes here. */
export const PLAYER_STATS_QUEUE = 'tournament_player_stats';

export const BET_SETTLED = 'bet.settled';
export const BET_ROLLBACK = 'bet.rollback';

/**
 * Failed redeliveries after which the broker moves a message to the dead letter queue.
 * Since RabbitMQ 4.3 basic.reject and a lost connection count, basic.nack with requeue does not.
 */
export const DELIVERY_LIMIT = 5;

export const TOURNAMENT_QUEUE_OPTIONS = {
  durable: true,
  arguments: {
    'x-queue-type': 'quorum',
    'x-delivery-limit': DELIVERY_LIMIT,
    'x-dead-letter-exchange': BET_EVENTS_DEAD_LETTER_EXCHANGE,
  },
};

export const PLAYER_STATS_QUEUE_OPTIONS = {
  durable: true,
  arguments: {
    'x-queue-type': 'quorum',
    // No limit: by default the broker drops a message after 20 lost connections.
    'x-delivery-limit': -1,
  },
};

/** Both event types share one queue. The order of delivery is not relied on. */
export const topology = {
  exchanges: [
    { name: BET_EVENTS_EXCHANGE, type: 'topic', options: { durable: true } },
    {
      name: TOURNAMENT_REPLAY_EXCHANGE,
      type: 'direct',
      options: { durable: true },
    },
    {
      name: BET_EVENTS_DEAD_LETTER_EXCHANGE,
      type: 'fanout',
      options: { durable: true },
    },
  ],
  queues: [
    { name: PLAYER_STATS_QUEUE, options: PLAYER_STATS_QUEUE_OPTIONS },
    {
      name: TOURNAMENT_DEAD_LETTER_QUEUE,
      exchange: BET_EVENTS_DEAD_LETTER_EXCHANGE,
      routingKey: '',
      options: { durable: true, arguments: { 'x-queue-type': 'quorum' } },
    },
    {
      name: TOURNAMENT_QUEUE,
      exchange: BET_EVENTS_EXCHANGE,
      routingKey: [BET_SETTLED, BET_ROLLBACK],
      options: TOURNAMENT_QUEUE_OPTIONS,
    },
    // The same queue once more: an entry binds it to one exchange.
    {
      name: TOURNAMENT_QUEUE,
      exchange: TOURNAMENT_REPLAY_EXCHANGE,
      routingKey: [BET_SETTLED, BET_ROLLBACK],
      options: TOURNAMENT_QUEUE_OPTIONS,
    },
  ],
} satisfies Pick<RabbitMQConfig, 'exchanges' | 'queues'>;

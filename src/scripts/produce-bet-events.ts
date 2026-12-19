import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { connect } from 'amqplib';
import { rabbitmqEnvSchema } from '../config/env.js';
import type {
  BetRollbackEvent,
  BetSettledEvent,
} from '../messaging/bet-events.js';
import {
  BET_EVENTS_EXCHANGE,
  BET_ROLLBACK,
  BET_SETTLED,
} from '../messaging/topology.js';

// Publishes one settled bet and one bet that is settled and rolled back.
// The exchange and the queue are declared by the worker: start it first.
if (existsSync('.env')) process.loadEnvFile('.env');
const { RABBITMQ_URL } = rabbitmqEnvSchema.parse(process.env);

function settledEvent(): BetSettledEvent {
  return {
    betId: randomUUID(),
    playerId: 'player-1',
    currency: 978,
    stake: 500,
    winAmount: 1250,
    settledAt: new Date().toISOString(),
  };
}

const connection = await connect(RABBITMQ_URL);
try {
  const channel = await connection.createConfirmChannel();

  const publish = (routingKey: string, event: object): void => {
    channel.publish(
      BET_EVENTS_EXCHANGE,
      routingKey,
      Buffer.from(JSON.stringify(event)),
      { contentType: 'application/json', persistent: true },
    );
    console.log(routingKey, event);
  };

  publish(BET_SETTLED, settledEvent());

  const rolledBack = settledEvent();
  publish(BET_SETTLED, rolledBack);
  publish(BET_ROLLBACK, {
    betId: rolledBack.betId,
    playerId: rolledBack.playerId,
  } satisfies BetRollbackEvent);

  await channel.waitForConfirms();
  await channel.close();
} finally {
  await connection.close();
}

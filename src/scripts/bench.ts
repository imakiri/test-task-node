import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { connect } from 'amqplib';
import { DataSource } from 'typeorm';
import { toUsdCents } from '../bets/usd-cents.js';
import { loadCurrencyRates } from '../config/currency-rates.js';
import { workerEnvSchema } from '../config/env.js';
import { checkTotals } from '../players/check-totals.js';
import {
  BET_EVENTS_EXCHANGE,
  BET_ROLLBACK,
  BET_SETTLED,
  PLAYER_STATS_QUEUE,
  BET_EVENTS_DEAD_LETTER_QUEUE,
  BET_EVENTS_QUEUE,
} from '../messaging/topology.js';

const USAGE = `Loads the running service: a stream of bet events and leaderboard requests next to it.
npm run bench -- [--seconds 60] [--rate 1000] [--events-per-request 100] [--players 10000] [--rollback-percent 5]
The events stay in the database, players are named bench-<run>-<number>.`;

const TICK_MS = 20;
const DUPLICATE_SHARE = 0.01;
/** USD, EUR and KGS by ISO 4217, picked at random for every bet. */
const CURRENCIES = [840, 978, 417];
/** With both queues empty for so long nothing more will be counted. */
const EMPTY_QUEUES_MS = 70_000;

const { values: options } = parseArgs({
  options: {
    seconds: { type: 'string', default: '60' },
    rate: { type: 'string', default: '1000' },
    'events-per-request': { type: 'string', default: '100' },
    players: { type: 'string', default: '10000' },
    'rollback-percent': { type: 'string', default: '5' },
    help: { type: 'boolean', default: false },
  },
});
if (options.help) {
  console.log(USAGE);
  process.exit();
}
const seconds = positive('seconds');
const eventsPerSecond = positive('rate');
const eventsPerRequest = positive('events-per-request');
const players = positive('players');
/** Share of bets that are cancelled. */
const rollbackShare = positive('rollback-percent') / 100;

if (existsSync('.env')) process.loadEnvFile('.env');
const { DATABASE_URL, RABBITMQ_URL, CURRENCY_RATES_FILE } =
  workerEnvSchema.parse(process.env);
/** Must be the same rates as those of the running worker, or the totals will not match. */
const currencyRates = loadCurrencyRates(CURRENCY_RATES_FILE);
const API_URL =
  process.env.API_URL ?? `http://127.0.0.1:${process.env.PORT ?? 3100}`;

const run = randomUUID().slice(0, 8);
/** What player_stats must hold for the players of this run once everything is counted. */
const expected = { accepted: 0, cancelled: 0, points: 0 };
const requestDurationsMs: number[] = [];
let failedRequests = 0;
let published = 0;

const connection = await connect(RABBITMQ_URL);
const channel = await connection.createConfirmChannel();
const deadLettersBefore = await countMessages(BET_EVENTS_DEAD_LETTER_QUEUE);
console.log(
  `Run ${run}: ${eventsPerSecond} events/s for ${seconds} s, a leaderboard request per ${eventsPerRequest} events, ${rollbackShare * 100} % of bets cancelled`,
);

const start = performance.now();
const requests: Promise<void>[] = [];
for (;;) {
  const elapsedMs = performance.now() - start;
  if (elapsedMs >= seconds * 1_000) break;
  // Catches up after a slow tick, so the average rate holds.
  while (published < (eventsPerSecond * elapsedMs) / 1_000) publishBet();
  while (requests.length < Math.floor(published / eventsPerRequest)) {
    requests.push(requestLeaderboard());
  }
  await channel.waitForConfirms();
  await setTimeout(TICK_MS);
}
const publishSeconds = (performance.now() - start) / 1_000;
await Promise.all(requests);
console.log(
  `Published ${published} events, ${Math.round(published / publishSeconds)} per second. Waiting for the worker.`,
);

const database = new DataSource({ type: 'postgres', url: DATABASE_URL });
await database.initialize();
const matchesPublished = await waitForTotals();
const totalSeconds = (performance.now() - start) / 1_000;
const deadLetters =
  (await countMessages(BET_EVENTS_DEAD_LETTER_QUEUE)) - deadLettersBefore;
requestDurationsMs.sort((a, b) => a - b);
console.table({
  'events handled per second': Math.round(published / totalSeconds),
  'seconds to finish after the last event': round(
    totalSeconds - publishSeconds,
  ),
  'new dead letters': deadLetters,
  'leaderboard requests': requests.length,
  'failed requests': failedRequests,
  'request p50, ms': percentile(0.5),
  'request p95, ms': percentile(0.95),
  'request p99, ms': percentile(0.99),
  'totals match the published events': matchesPublished,
});
await connection.close();

// The whole database and not only this run: the sums above may match by chance.
const { violations } = await checkTotals(database, currencyRates);
console.table(violations);
await database.destroy();
const hasViolations = Object.values(violations).some((count) => count > 0);
if (!matchesPublished || hasViolations || failedRequests > 0)
  process.exitCode = 1;

/** Publishes a settled bet, sometimes with a rollback, in any order, and with repeats. */
function publishBet(): void {
  const betId = randomUUID();
  const playerId = `bench-${run}-${Math.floor(Math.random() * players)}`;
  const winAmount = Math.floor(Math.random() * 10_000);
  const currency = CURRENCIES[Math.floor(Math.random() * CURRENCIES.length)];
  const currencyRate = currencyRates.get(currency);
  if (!currencyRate) throw new Error(`no rate for currency ${currency}`);
  const settled = {
    betId,
    playerId,
    stake: 1_000,
    winAmount,
    currency,
    settledAt: new Date().toISOString(),
  };
  const messages: [string, object][] = [[BET_SETTLED, settled]];
  expected.accepted += 1;
  if (Math.random() < rollbackShare) {
    messages.push([BET_ROLLBACK, { betId, playerId }]);
    expected.cancelled += 1;
    if (Math.random() < 0.5) messages.reverse();
  } else {
    expected.points += Number(toUsdCents(BigInt(winAmount), currencyRate));
  }
  if (Math.random() < DUPLICATE_SHARE) messages.push(messages[0]);

  for (const [routingKey, body] of messages) {
    channel.publish(
      BET_EVENTS_EXCHANGE,
      routingKey,
      Buffer.from(JSON.stringify(body)),
      { contentType: 'application/json', persistent: true },
    );
    published += 1;
  }
}

async function requestLeaderboard(): Promise<void> {
  const headers = {
    'X-Player-Id': `bench-${run}-${Math.floor(Math.random() * players)}`,
  };
  const requestStart = performance.now();
  try {
    const response = await fetch(`${API_URL}/leaderboard`, { headers });
    await response.arrayBuffer();
    if (!response.ok) failedRequests += 1;
  } catch {
    failedRequests += 1;
  }
  requestDurationsMs.push(performance.now() - requestStart);
}

/** Waits until everything is counted. Returns whether the totals are what they must be. */
async function waitForTotals(): Promise<boolean> {
  let emptySince: number | undefined;
  for (;;) {
    const left =
      (await countMessages(BET_EVENTS_QUEUE)) +
      (await countMessages(PLAYER_STATS_QUEUE));
    const [totals] = await database.query<(typeof expected)[]>(
      `SELECT coalesce(sum(accepted_bets_count), 0)::float8 AS accepted,
              coalesce(sum(cancelled_bets_count), 0)::float8 AS cancelled,
              coalesce(sum(points_hundredths), 0)::float8 AS points
       FROM player_stats WHERE starts_with(player_id, $1)`,
      [`bench-${run}-`],
    );
    if (
      totals.accepted === expected.accepted &&
      totals.cancelled === expected.cancelled &&
      totals.points === expected.points
    ) {
      return true;
    }
    // A queue does not count the messages that the worker has taken but not acknowledged.
    emptySince = left === 0 ? (emptySince ?? performance.now()) : undefined;
    if (emptySince && performance.now() - emptySince > EMPTY_QUEUES_MS) {
      console.error('Expected', expected, 'got', totals);
      return false;
    }
    await setTimeout(500);
  }
}

async function countMessages(queue: string): Promise<number> {
  return (await channel.checkQueue(queue)).messageCount;
}

function percentile(share: number): number {
  const index = Math.ceil(requestDurationsMs.length * share) - 1;
  return round(requestDurationsMs[index] ?? NaN);
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function positive(name: Exclude<keyof typeof options, 'help'>): number {
  const value = Number(options[name]);
  if (value > 0) return value;
  console.error(`--${name} must be a positive number\n${USAGE}`);
  process.exit(1);
}

import { randomUUID } from 'node:crypto';
import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import { Test, type TestingModule } from '@nestjs/testing';
import { type ChannelModel, connect, type ConfirmChannel } from 'amqplib';
import { DataSource } from 'typeorm';
import type { MockInstance } from 'vitest';
import { BetEventsProcessor } from '../src/bets/bet-events.processor.js';
import { BetEventStore } from '../src/bets/bet-event-store.js';
import {
  CURRENCY_RATES,
  type CurrencyRate,
} from '../src/config/currency-rates.js';
import type {
  BetRollbackEvent,
  BetSettledEvent,
} from '../src/messaging/bet-events.js';
import { RetryPause } from '../src/messaging/retry-pause.js';
import { replayDeadLetters } from '../src/messaging/replay-dead-letters.js';
import {
  BET_EVENTS_EXCHANGE,
  BET_ROLLBACK,
  BET_SETTLED,
  PLAYER_STATS_QUEUE,
  BET_EVENTS_DEAD_LETTER_QUEUE,
  BET_EVENTS_QUEUE,
} from '../src/messaging/topology.js';
import { PlayerStatsPublisher } from '../src/players/player-stats.publisher.js';
import { checkTotals } from '../src/players/check-totals.js';
import { PlayerStatsUpdater } from '../src/players/player-stats.updater.js';
import { TransientError } from '../src/messaging/transient-error.js';
import { WorkerModule } from '../src/worker.module.js';
import { readMetrics } from './read-metrics.js';

const PLAYER = 'player-1';
const JPY = 392;

function settled(change: Partial<BetSettledEvent> = {}): BetSettledEvent {
  return {
    betId: randomUUID(),
    playerId: PLAYER,
    currency: 978,
    stake: 500,
    winAmount: 1250,
    settledAt: '2026-12-19T10:00:00Z',
    ...change,
  };
}

function rollbackOf({ betId, playerId }: BetSettledEvent): BetRollbackEvent {
  return { betId, playerId };
}

// Needs PostgreSQL and RabbitMQ from docker-compose.yml, see global-setup.ts.
describe('worker (e2e)', () => {
  let worker: TestingModule;
  let database: DataSource;
  let connection: ChannelModel;
  let channel: ConfirmChannel;
  let processing: MockInstance<BetEventsProcessor['process']>;
  let counting: MockInstance<PlayerStatsUpdater['addToTotals']>;
  const rates = new Map<number, CurrencyRate>();

  beforeAll(async () => {
    worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(CURRENCY_RATES)
      .useValue(rates)
      .overrideProvider(RetryPause)
      .useValue({ isShuttingDown: false, wait: () => Promise.resolve() })
      .compile();
    processing = vi.spyOn(worker.get(BetEventsProcessor), 'process');
    counting = vi.spyOn(worker.get(PlayerStatsUpdater), 'addToTotals');
    await worker.init();
    database = worker.get(DataSource);
    connection = await connect(process.env.RABBITMQ_URL!);
    channel = await connection.createConfirmChannel();
  });

  afterAll(async () => {
    await connection?.close();
    await worker?.close();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    processing = vi.spyOn(worker.get(BetEventsProcessor), 'process');
    counting = vi.spyOn(worker.get(PlayerStatsUpdater), 'addToTotals');
    rates.clear();
    rates.set(840, { minorUnitDigits: 2, usdRateE8: 100_000_000n });
    rates.set(978, { minorUnitDigits: 2, usdRateE8: 108_000_000n });
    await database.query('TRUNCATE players, player_stats, bets, bets_counted');
    await channel.purgeQueue(BET_EVENTS_DEAD_LETTER_QUEUE);
  });

  async function publish(routingKey: string, body: unknown): Promise<void> {
    channel.publish(
      BET_EVENTS_EXCHANGE,
      routingKey,
      Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
      { contentType: 'application/json', messageId: 'message-1' },
    );
    await channel.waitForConfirms();
  }

  /** Waits until the given number of deliveries of bet events is handled, retries included. */
  async function waitForProcessed(count: number): Promise<void> {
    await vi.waitFor(
      () => {
        const done = processing.mock.settledResults.filter(
          ({ type }) => type !== 'incomplete',
        );
        expect(done).toHaveLength(count);
      },
      { timeout: 15_000, interval: 10 },
    );
  }

  /** The same for stats messages, which come in batches. */
  async function waitForCounted(count: number): Promise<void> {
    await vi.waitFor(
      () => {
        const done = counting.mock.calls
          .filter((_, i) => {
            const result = counting.mock.settledResults[i];
            return result && result.type !== 'incomplete';
          })
          .flatMap(([events]) => events);
        expect(done).toHaveLength(count);
      },
      { timeout: 15_000, interval: 10 },
    );
  }

  /** Waits for events that are all saved and passed on to the stats queue. */
  async function waitForEvents(count: number): Promise<void> {
    await waitForProcessed(count);
    await waitForCounted(count);
  }

  async function waitForDeadLetters(count: number): Promise<void> {
    await vi.waitFor(
      async () => {
        const queue = await channel.checkQueue(BET_EVENTS_DEAD_LETTER_QUEUE);
        expect(queue.messageCount).toBe(count);
      },
      { timeout: 15_000, interval: 10 },
    );
  }

  async function getStats(playerId = PLAYER): Promise<unknown> {
    const rows = await database.query<unknown[]>(
      `SELECT accepted_bets_count::int AS accepted, cancelled_bets_count::int AS cancelled,
              points_hundredths::int AS points, net_win_usd_cents::int AS net_win
       FROM player_stats WHERE player_id = $1`,
      [playerId],
    );
    return rows[0];
  }

  it('gives points for a settled bet', async () => {
    const event = settled();
    await publish(BET_SETTLED, event);
    await waitForEvents(1);

    // 12.50 EUR at 1.08 is 13.50 USD, less the stake of 5 EUR is 8.10 USD.
    expect(await getStats()).toEqual({
      accepted: 1,
      cancelled: 0,
      points: 1350,
      net_win: 810,
    });
    expect(await database.query('SELECT * FROM bets')).toMatchObject([
      {
        bet_id: event.betId,
        bet_action: 'settled',
        player_id: PLAYER,
        currency: 978,
        stake: '500',
        win_amount: '1250',
        usd_rate_e8: '108000000',
        settled_at: new Date(event.settledAt),
      },
    ]);
  });

  it('counts a lost bet into the net win', async () => {
    await publish(BET_SETTLED, settled({ currency: 840, winAmount: 0 }));
    await waitForEvents(1);
    expect(await getStats()).toMatchObject({ points: 0, net_win: -500 });
  });

  it('counts an event delivered twice once', async () => {
    const event = settled();
    for (let i = 0; i < 3; i++) await publish(BET_SETTLED, event);
    for (let i = 0; i < 3; i++) await publish(BET_ROLLBACK, rollbackOf(event));
    await waitForEvents(6);
    expect(await getStats()).toEqual({
      accepted: 1,
      cancelled: 1,
      points: 0,
      net_win: 0,
    });
  });

  it.each([
    ['after', [BET_SETTLED, BET_ROLLBACK]],
    ['before', [BET_ROLLBACK, BET_SETTLED]],
  ])('cancels a bet rolled back %s it is settled', async (_name, order) => {
    const kept = settled();
    await publish(BET_SETTLED, kept);
    const cancelled = settled();
    for (const [i, routingKey] of order.entries()) {
      await publish(
        routingKey,
        routingKey === BET_SETTLED ? cancelled : rollbackOf(cancelled),
      );
      await waitForEvents(i + 2);
    }
    expect(await getStats()).toEqual({
      accepted: 2,
      cancelled: 1,
      points: 1350,
      net_win: 810,
    });
  });

  it('keeps the totals right when events of one player come all at once', async () => {
    const bets = Array.from({ length: 100 }, () => settled({ currency: 840 }));
    await Promise.all(
      bets.flatMap((bet, i) => [
        publish(BET_SETTLED, bet),
        ...(i % 2 ? [publish(BET_ROLLBACK, rollbackOf(bet))] : []),
      ]),
    );
    await waitForEvents(150);
    expect(counting.mock.calls.length).toBeLessThan(150);
    expect(await getStats()).toEqual({
      accepted: 100,
      cancelled: 50,
      points: 50 * 1250,
      net_win: 50 * 750,
    });
  });

  it('counts a saved bet after a failure to pass it on', async () => {
    vi.spyOn(worker.get(PlayerStatsPublisher), 'publish').mockRejectedValueOnce(
      new TransientError('no confirm'),
    );
    await publish(BET_SETTLED, settled());
    await waitForProcessed(2);
    await waitForCounted(1);
    expect(await getStats()).toMatchObject({ accepted: 1, points: 1350 });
  });

  it('counts an event once when the stats queue delivers it again', async () => {
    const event = settled();
    await publish(BET_SETTLED, event);
    await waitForEvents(1);
    for (let i = 0; i < 2; i++) {
      await worker
        .get(PlayerStatsPublisher)
        .publish({ bet_id: event.betId, bet_action: 'settled' });
    }
    await waitForCounted(3);
    expect(await getStats()).toMatchObject({ accepted: 1, points: 1350 });
  });

  it('counts a batch with repeats, cancelled bets and several players', async () => {
    const store = worker.get(BetEventStore);
    const usd = {
      usdRateE8: 100_000_000n,
      pointsHundredths: 1_000n,
      netWinUsdCents: 600n,
    };
    const save = async (playerId: string) => {
      const event = settled({ playerId });
      await store.saveSettled(event, usd);
      return { bet_id: event.betId, bet_action: 'settled' as const };
    };
    const cancel = async (bet: { bet_id: string }, playerId: string) => {
      await store.saveRollback({ betId: bet.bet_id, playerId });
      return { bet_id: bet.bet_id, bet_action: 'rollback' as const };
    };
    const kept = await save('player-a');
    const cancelledTogether = await save('player-a');
    const cancelledLater = await save('player-b');
    const batch = [
      kept,
      kept,
      await cancel(cancelledTogether, 'player-a'),
      cancelledTogether,
      cancelledLater,
    ];

    // Several workers may get the same messages at the same time.
    const updater = worker.get(PlayerStatsUpdater);
    await Promise.all(
      Array.from({ length: 5 }, () => updater.addToTotals(batch)),
    );
    expect(await getStats('player-a')).toEqual({
      accepted: 2,
      cancelled: 1,
      points: 1_000,
      net_win: 600,
    });
    expect(await getStats('player-b')).toMatchObject({ points: 1_000 });

    await updater.addToTotals([await cancel(cancelledLater, 'player-b')]);
    expect(await getStats('player-b')).toEqual({
      accepted: 1,
      cancelled: 1,
      points: 0,
      net_win: 0,
    });
  });

  it('rejects only the bad event of a batch', async () => {
    const good = [settled(), settled(), settled()];
    // Its points do not fit into bigint, so the whole INSERT fails.
    rates.set(392, { minorUnitDigits: 0, usdRateE8: 10n ** 15n });
    const bad = settled({
      currency: 392,
      winAmount: Number.MAX_SAFE_INTEGER,
    });
    await Promise.all(
      [good[0], bad, good[1], good[2]].map((event) =>
        publish(BET_SETTLED, event),
      ),
    );
    // The bad one is tried 6 times: 5 retries are allowed.
    await waitForProcessed(9);
    await waitForCounted(3);
    await waitForDeadLetters(1);
    expect(await getStats()).toMatchObject({ accepted: 3, points: 3 * 1350 });
  });

  it('finds repeats and conflicts inside a batch', async () => {
    const store = worker.get(BetEventStore);
    const usd = {
      usdRateE8: 100_000_000n,
      pointsHundredths: 1_000n,
      netWinUsdCents: 600n,
    };
    const event = settled();
    const results = await Promise.allSettled([
      store.saveSettled(event, usd),
      store.saveSettled(event, usd),
      store.saveSettled({ ...event, winAmount: 1 }, usd),
      store.saveRollback({ betId: event.betId, playerId: 'other' }),
      store.saveRollback({ betId: event.betId, playerId: event.playerId }),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      'fulfilled',
      'fulfilled',
      'rejected',
      'rejected',
      'fulfilled',
    ]);
    expect(results[2]).toMatchObject({
      reason: { errorType: 'save_settled.data_conflict' },
    });
    expect(results[3]).toMatchObject({
      reason: { errorType: 'save_rollback.data_conflict' },
    });
  });

  it('retries an update of the totals without a limit', async () => {
    for (let i = 0; i < 25; i++) {
      counting.mockRejectedValueOnce(new Error('any error'));
    }
    await publish(BET_SETTLED, settled());
    await waitForProcessed(1);
    await waitForCounted(26);
    expect(await getStats()).toMatchObject({ accepted: 1, points: 1350 });
    await waitForDeadLetters(0);
  });

  it('retries a transient error beyond the delivery limit', async () => {
    const save = vi.spyOn(worker.get(BetEventStore), 'saveSettled');
    const error = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
    for (let i = 0; i < 20; i++) save.mockRejectedValueOnce(error);
    await publish(BET_SETTLED, settled());
    await waitForProcessed(21);
    await waitForCounted(1);
    expect(await getStats()).toMatchObject({ accepted: 1, points: 1350 });
    await waitForDeadLetters(0);
  });

  it('moves an unexpected error to the dead letters after 5 retries', async () => {
    vi.spyOn(worker.get(BetEventStore), 'saveSettled').mockRejectedValue(
      new TypeError('a bug'),
    );
    await publish(BET_SETTLED, settled());
    await waitForDeadLetters(1);
    expect(processing).toHaveBeenCalledTimes(6);
    const message = await channel.get(BET_EVENTS_DEAD_LETTER_QUEUE, {
      noAck: true,
    });
    expect(message && message.properties.headers).toMatchObject({
      error_type: 'save_settled.unexpected',
      error_message: 'save_settled: a bug',
    });
  });

  const saved = settled({ betId: 'saved' });
  it.each<[string, string, string, unknown]>([
    ['parse_event.invalid_body', 'not JSON', BET_SETTLED, '{'],
    [
      'parse_event.invalid_body',
      'a fractional amount',
      BET_SETTLED,
      settled({ winAmount: 12.5 }),
    ],
    [
      'parse_event.invalid_body',
      'a rollback without a player',
      BET_ROLLBACK,
      { betId: 'saved' },
    ],
    [
      'convert_to_usd.unknown_currency',
      'a currency without a rate',
      BET_SETTLED,
      settled({ currency: JPY }),
    ],
    [
      'save_settled.data_conflict',
      'a settled bet with another amount',
      BET_SETTLED,
      { ...saved, winAmount: 1 },
    ],
    [
      'save_rollback.data_conflict',
      'a rollback for another player',
      BET_ROLLBACK,
      { betId: 'saved', playerId: 'player-2' },
    ],
  ])('marks with %s %s', async (errorType, _name, routingKey, body) => {
    await publish(BET_SETTLED, saved);
    await waitForEvents(1);
    await publish(routingKey, body);
    await waitForDeadLetters(1);

    const message = await channel.get(BET_EVENTS_DEAD_LETTER_QUEUE, {
      noAck: true,
    });
    if (!message) throw new Error('no dead letter');
    expect(message.properties.headers?.error_type).toBe(errorType);
    expect(message.properties.messageId).toBe('message-1');
    expect(message.fields.routingKey).toBe(routingKey);
    expect(message.content.toString()).toBe(
      typeof body === 'string' ? body : JSON.stringify(body),
    );
    expect(processing).toHaveBeenCalledTimes(2);
    expect(await getStats()).toMatchObject({ accepted: 1, cancelled: 0 });
  });

  it('replays the dead letters of one error type', async () => {
    const event = settled({ currency: JPY, stake: 0, winAmount: 1000 });
    await publish(BET_SETTLED, '{');
    await publish(BET_SETTLED, event);
    await waitForDeadLetters(2);

    rates.set(JPY, { minorUnitDigits: 0, usdRateE8: 650_000n });
    expect(
      await replayDeadLetters(channel, 'convert_to_usd.unknown_currency'),
    ).toEqual({ replayed: 1, unroutable: 0, left: 1 });

    await waitForProcessed(3);
    await waitForCounted(1);
    expect(await getStats()).toMatchObject({ accepted: 1, points: 650 });
    await waitForDeadLetters(1);
    const left = await channel.get(BET_EVENTS_DEAD_LETTER_QUEUE, {
      noAck: true,
    });
    expect(left && left.properties.headers?.error_type).toBe(
      'parse_event.invalid_body',
    );
  });

  it('checks the totals against the bets', async () => {
    const bets = [settled(), settled({ currency: 840, winAmount: 333 })];
    const cancelled = settled();
    for (const event of [...bets, cancelled]) await publish(BET_SETTLED, event);
    await publish(BET_ROLLBACK, rollbackOf(cancelled));
    await waitForEvents(4);
    const check = await checkTotals(database, rates);
    expect(Object.values(check.violations)).toEqual([0, 0, 0]);
    expect(check.notCountedYet).toBe(0);

    await database.query(
      'UPDATE player_stats SET points_hundredths = points_hundredths + 1',
    );
    await database.query(
      'UPDATE bets SET net_win_usd_cents = net_win_usd_cents + 1 WHERE bet_id = $1',
      [bets[0].betId],
    );
    const broken = await checkTotals(database, rates);
    expect(Object.values(broken.violations)).toEqual([1, 1, 0]);
  });

  it('exposes metrics', async () => {
    const before = await readMetrics(worker);
    await publish(BET_SETTLED, settled());
    await publish(BET_SETTLED, '{');
    await waitForProcessed(2);
    await waitForCounted(1);
    await waitForDeadLetters(1);
    const after = await readMetrics(worker);
    const increase = (series: string) =>
      (after.get(series) ?? NaN) - (before.get(series) ?? 0);

    const attempts = 'tournament_bet_event_duration_seconds_count';
    expect(increase(`${attempts}{event="bet.settled",result="ok"}`)).toBe(1);
    expect(increase(`${attempts}{event="bet.settled",result="error"}`)).toBe(1);
    expect(
      increase(
        'tournament_bet_event_dead_letters_total{error_type="parse_event.invalid_body"}',
      ),
    ).toBe(1);
    expect(increase('tournament_player_stats_lag_seconds_count')).toBe(1);
    expect(increase('tournament_player_stats_batch_size_sum')).toBe(1);
  });

  it.each([BET_EVENTS_QUEUE, PLAYER_STATS_QUEUE])(
    'leaves nothing in %s',
    async (name) => {
      const queue = await worker.get(AmqpConnection).channel.checkQueue(name);
      expect(queue.messageCount).toBe(0);
    },
  );
});

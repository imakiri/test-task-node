import { randomUUID } from 'node:crypto';
import { Test, type TestingModule } from '@nestjs/testing';
import { type ChannelModel, connect, type ConfirmChannel } from 'amqplib';
import { DataSource } from 'typeorm';
import type { MockInstance } from 'vitest';
import { BetEventsProcessor } from '../src/bets/bet-events.processor.js';
import { loadCurrencyRates } from '../src/config/currency-rates.js';
import {
  BET_EVENTS_DEAD_LETTER_QUEUE,
  BET_EVENTS_EXCHANGE,
  BET_ROLLBACK,
  BET_SETTLED,
} from '../src/messaging/topology.js';
import { checkTotals } from '../src/players/check-totals.js';
import { PlayerStatsUpdater } from '../src/players/player-stats.updater.js';
import { WorkerModule } from '../src/worker.module.js';
import { readMetrics } from './read-metrics.js';

type Message = [routingKey: string, body: object];

const BETS = 1_000;
const PLAYERS = 5;

/**
 * Two workers take messages from the same two queues. Few players and a copy of every event make
 * them work on the same rows at the same time.
 */
describe('two workers (e2e)', () => {
  const workers: {
    app: TestingModule;
    process: MockInstance<BetEventsProcessor['process']>;
    addToTotals: MockInstance<PlayerStatsUpdater['addToTotals']>;
  }[] = [];
  let database: DataSource;
  let connection: ChannelModel;
  let channel: ConfirmChannel;

  beforeAll(async () => {
    for (let i = 0; i < 2; i++) {
      const app = await Test.createTestingModule({
        imports: [WorkerModule],
      }).compile();
      workers.push({
        app,
        process: vi.spyOn(app.get(BetEventsProcessor), 'process'),
        addToTotals: vi.spyOn(app.get(PlayerStatsUpdater), 'addToTotals'),
      });
      await app.init();
    }
    database = workers[0].app.get(DataSource);
    connection = await connect(process.env.RABBITMQ_URL!);
    channel = await connection.createConfirmChannel();
  });

  afterAll(async () => {
    await connection?.close();
    await Promise.all(workers.map(({ app }) => app.close()));
  });

  beforeEach(async () => {
    for (const { process, addToTotals } of workers) {
      process.mockClear();
      addToTotals.mockClear();
    }
    await database.query('TRUNCATE players, player_stats, bets, bets_counted');
    await channel.purgeQueue(BET_EVENTS_DEAD_LETTER_QUEUE);
  });

  async function publish(messages: Message[]): Promise<void> {
    for (const [routingKey, body] of messages) {
      channel.publish(
        BET_EVENTS_EXCHANGE,
        routingKey,
        Buffer.from(JSON.stringify(body)),
        { contentType: 'application/json' },
      );
    }
    await channel.waitForConfirms();
  }

  /** Returns how many events each worker has saved and how many it has added to the totals. */
  async function waitForWorkers(
    processed: number,
    counted: number,
  ): Promise<{ saved: number[]; added: number[] }> {
    return vi.waitFor(
      () => {
        const processedBy = workers.map(
          ({ process }) =>
            process.mock.settledResults.filter(
              ({ type }) => type !== 'incomplete',
            ).length,
        );
        const saved = workers.map(
          ({ process }) =>
            process.mock.settledResults.filter(
              ({ type }) => type === 'fulfilled',
            ).length,
        );
        const added = workers.map(({ addToTotals }) =>
          addToTotals.mock.calls
            .filter(
              (_, i) =>
                addToTotals.mock.settledResults[i]?.type === 'fulfilled',
            )
            .reduce((sum, [events]) => sum + events.length, 0),
        );
        expect(processedBy[0] + processedBy[1]).toBe(processed);
        expect(added[0] + added[1]).toBe(counted);
        return { saved, added };
      },
      { timeout: 15_000, interval: 20 },
    );
  }

  async function expectNoRetries(): Promise<void> {
    for (const { app, addToTotals } of workers) {
      for (const [series, value] of await readMetrics(app)) {
        if (series.startsWith('tournament_bet_event_retries_total')) {
          expect([series, value]).toEqual([series, 0]);
        }
      }
      expect(
        addToTotals.mock.settledResults.filter(
          ({ type }) => type === 'rejected',
        ),
      ).toEqual([]);
    }
  }

  async function expectNoViolations(): Promise<void> {
    const check = await checkTotals(
      database,
      loadCurrencyRates('config/currency-rates.json'),
    );
    expect(Object.values(check.violations)).toEqual([0, 0, 0]);
    expect(check.notCountedYet).toBe(0);
  }

  function settled(playerId: string, winAmount: number) {
    return {
      betId: randomUUID(),
      playerId,
      currency: 840,
      stake: 500,
      winAmount,
      settledAt: '2026-12-19T10:00:00Z',
    };
  }

  it('count every event once, whichever worker gets its copies', async () => {
    const expected = Array.from({ length: PLAYERS }, (_, i) => ({
      player_id: `player-${i}`,
      accepted: 0,
      cancelled: 0,
      points: 0,
      net_win: 0,
    }));
    const messages: Message[] = [];
    for (let i = 0; i < BETS; i++) {
      const stats = expected[i % PLAYERS];
      const bet = settled(stats.player_id, i);
      messages.push([BET_SETTLED, bet], [BET_SETTLED, bet]);
      stats.accepted += 1;
      if (i % 3 === 0) {
        const rollback = { betId: bet.betId, playerId: bet.playerId };
        messages.push([BET_ROLLBACK, rollback], [BET_ROLLBACK, rollback]);
        stats.cancelled += 1;
      } else {
        stats.points += bet.winAmount;
        stats.net_win += bet.winAmount - bet.stake;
      }
    }
    // Every other bet is reversed: its rollback goes first. The queue hands out neighbours to
    // different workers, so both events of a bet and both copies are handled at once.
    await publish(messages.map((_, i) => messages[i ^ 2] ?? messages[i]));
    const { saved, added } = await waitForWorkers(
      messages.length,
      messages.length,
    );

    expect(Math.min(...saved, ...added)).toBeGreaterThan(0);
    expect(
      await database.query(
        `SELECT player_id, accepted_bets_count::int AS accepted, cancelled_bets_count::int AS cancelled,
                points_hundredths::int AS points, net_win_usd_cents::int AS net_win
         FROM player_stats ORDER BY player_id`,
      ),
    ).toEqual(expected);
    await expectNoViolations();
    await expectNoRetries();
    const { messageCount } = await channel.checkQueue(
      BET_EVENTS_DEAD_LETTER_QUEUE,
    );
    expect(messageCount).toBe(0);
  });

  it('save one of two different events with the same bet_id', async () => {
    const messages = Array.from({ length: BETS }, (_, i): Message[] => {
      const bet = settled(`player-${i % PLAYERS}`, 1_000);
      return [
        [BET_SETTLED, bet],
        [BET_SETTLED, { ...bet, winAmount: 2_000 }],
      ];
    }).flat();
    await publish(messages);
    await waitForWorkers(2 * BETS, BETS);

    await vi.waitFor(async () => {
      const queue = await channel.checkQueue(BET_EVENTS_DEAD_LETTER_QUEUE);
      expect(queue.messageCount).toBe(BETS);
    }, 10_000);
    const [{ count }] = await database.query<{ count: number }[]>(
      'SELECT count(*)::int AS count FROM bets',
    );
    expect(count).toBe(BETS);
    await expectNoViolations();
    await expectNoRetries();
  });

  it('subtract a cancelled bet when its events are in two batches at once', async () => {
    const rounds = 20;
    await database.query(`INSERT INTO players (player_id) VALUES ('player-0')`);
    for (let round = 0; round < rounds; round++) {
      const betIds = Array.from({ length: 100 }, () => randomUUID());
      await database.query(
        `INSERT INTO bets (bet_id, bet_action, player_id, currency, stake, win_amount,
                           usd_rate_e8, points_hundredths, net_win_usd_cents, settled_at)
         SELECT bet_id, 'settled', 'player-0', 840, 500, 1250, 100000000, 1250, 750, now()
         FROM unnest($1::text[]) AS bet_id
         UNION ALL
         SELECT bet_id, 'rollback', 'player-0', NULL, NULL, NULL, NULL, NULL, NULL, NULL
         FROM unnest($1::text[]) AS bet_id`,
        [betIds],
      );
      await Promise.all(
        (['settled', 'rollback'] as const).map((betAction, i) =>
          workers[i].app
            .get(PlayerStatsUpdater)
            .addToTotals(
              betIds.map((betId) => ({ bet_id: betId, bet_action: betAction })),
            ),
        ),
      );
    }
    expect(
      await database.query(
        `SELECT accepted_bets_count::int AS accepted, cancelled_bets_count::int AS cancelled,
                points_hundredths::int AS points, net_win_usd_cents::int AS net_win
         FROM player_stats`,
      ),
    ).toEqual([
      {
        accepted: rounds * 100,
        cancelled: rounds * 100,
        points: 0,
        net_win: 0,
      },
    ]);
    await expectNoViolations();
  });
});

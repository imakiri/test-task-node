import { Injectable } from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { BatchCollector } from '../messaging/batch-collector.js';
import type {
  BetRollbackEvent,
  BetSettledEvent,
} from '../messaging/bet-events.js';
import { PermanentBetEventError } from '../messaging/bet-event-errors.js';
import { isTransientError } from '../messaging/transient-error.js';
import { Player } from '../players/player.entity.js';
import { PlayerStatsMetrics } from '../players/player-stats.metrics.js';
import {
  PlayerStatsUpdater,
  type SavedEvent,
} from '../players/player-stats.updater.js';
import { BetEventsMetrics } from './bet-events.metrics.js';
import { BetEvent } from './bet-event.entity.js';

export interface SettledInUsd {
  usdRateE8: bigint;
  pointsHundredths: bigint;
  netWinUsdCents: bigint;
}

type NewBetEvent = Partial<BetEvent> &
  Pick<BetEvent, 'betId' | 'betAction' | 'playerId'>;

type Comparison = 'new' | 'duplicate' | 'conflict';

type ConflictErrorType =
  'save_settled.data_conflict' | 'save_rollback.data_conflict';

/**
 * Saves events, those that come at the same time in one batch, and adds them to the totals of their
 * players in the same transaction: a saved event is a counted one. An event that is already saved
 * changes nothing, so a message may be delivered any number of times. See DECISIONS.md, 2 and 23.
 */
@Injectable()
export class BetEventStore {
  private readonly batches = new BatchCollector((events: NewBetEvent[]) =>
    this.saveBatch(events),
  );

  constructor(
    private readonly dataSource: DataSource,
    private readonly metrics: BetEventsMetrics,
    private readonly statsUpdater: PlayerStatsUpdater,
    private readonly statsMetrics: PlayerStatsMetrics,
  ) {}

  async saveSettled(event: BetSettledEvent, usd: SettledInUsd): Promise<void> {
    await this.save(
      {
        betId: event.betId,
        betAction: 'settled',
        playerId: event.playerId,
        currency: event.currency,
        stake: String(event.stake),
        winAmount: String(event.winAmount),
        usdRateE8: String(usd.usdRateE8),
        pointsHundredths: String(usd.pointsHundredths),
        netWinUsdCents: String(usd.netWinUsdCents),
        settledAt: new Date(event.settledAt),
      },
      'save_settled.data_conflict',
    );
  }

  async saveRollback(event: BetRollbackEvent): Promise<void> {
    await this.save(
      {
        betId: event.betId,
        betAction: 'rollback',
        playerId: event.playerId,
      },
      'save_rollback.data_conflict',
    );
  }

  private async save(
    event: NewBetEvent,
    conflictErrorType: ConflictErrorType,
  ): Promise<void> {
    const result = await this.batches.add(event);
    if (result instanceof Error) throw result;
    if (result === 'conflict') {
      throw new PermanentBetEventError(
        conflictErrorType,
        `bet ${event.betId} is already saved with other data`,
      );
    }
  }

  /**
   * Returns a result per event. One that the database refuses fails the whole statement, so the
   * batch is halved until that event is alone and the others are saved.
   */
  private async saveBatch(
    events: NewBetEvent[],
  ): Promise<(Comparison | Error)[]> {
    try {
      return await this.metrics.measureSaveBatch(events.length, () =>
        this.compareAndInsert(events),
      );
    } catch (error) {
      if (isTransientError(error)) throw error;
      if (events.length === 1) return [error as Error];
      const middle = Math.ceil(events.length / 2);
      return [
        ...(await this.saveBatch(events.slice(0, middle))),
        ...(await this.saveBatch(events.slice(middle))),
      ];
    }
  }

  private async compareAndInsert(events: NewBetEvent[]): Promise<Comparison[]> {
    const comparisons = await this.compareWithSaved(events);
    const newEvents = events.filter((_, i) => comparisons[i] === 'new');
    if (newEvents.length === 0) return comparisons;
    if ((await this.insert(newEvents)) === newEvents.length) return comparisons;
    // Another batch has saved some of these events in between.
    return this.compareWithSaved(events);
  }

  /** Compares every event with the saved ones and with those before it in the batch. */
  private async compareWithSaved(events: NewBetEvent[]): Promise<Comparison[]> {
    const saved = await this.dataSource.manager.findBy(BetEvent, {
      betId: In([...new Set(events.map(({ betId }) => betId))]),
    });
    const known = new Map<string, NewBetEvent[]>();
    const remember = (event: NewBetEvent) => {
      known.set(event.betId, [...(known.get(event.betId) ?? []), event]);
    };
    saved.forEach(remember);
    return events.map((event) => {
      const comparison = compare(event, known.get(event.betId) ?? []);
      if (comparison === 'new') remember(event);
      return comparison;
    });
  }

  /** Saves the events with the totals of their players. Returns how many were not saved yet. */
  private async insert(events: NewBetEvent[]): Promise<number> {
    // Batches that run at the same time lock rows in the same order, so there is no deadlock.
    const playerIds = [
      ...new Set(events.map(({ playerId }) => playerId)),
    ].sort();
    const sortedEvents = events.toSorted(
      (a, b) =>
        compareStrings(a.betId, b.betId) ||
        compareStrings(a.betAction, b.betAction),
    );
    await this.dataSource
      .createQueryBuilder()
      .insert()
      .into(Player)
      .values(playerIds.map((playerId) => ({ playerId })))
      .orIgnore()
      .execute();
    return this.dataSource.transaction(async (manager) => {
      await this.statsUpdater.lockPlayers(manager, playerIds);
      const result = await manager
        .createQueryBuilder()
        .insert()
        .into(BetEvent)
        .values(sortedEvents)
        .orIgnore()
        .returning('bet_id, bet_action')
        // By default TypeORM writes the returned rows into the events one after another. The rows that
        // were skipped are not returned, so events would get the bet_id of other events.
        .updateEntity(false)
        .execute();
      const saved = result.raw as SavedEvent[];
      if (saved.length > 0) {
        await this.statsMetrics.measureBatch(saved.length, () =>
          this.statsUpdater.addToTotals(manager, saved),
        );
      }
      return saved.length;
    });
  }
}

/** Compares an event with the known ones of the same bet_id. */
function compare(event: NewBetEvent, known: NewBetEvent[]): Comparison {
  if (known.some((row) => row.playerId !== event.playerId)) return 'conflict';
  const sameAction = known.find((row) => row.betAction === event.betAction);
  if (!sameAction) return 'new';
  return hasSameEventData(sameAction, event) ? 'duplicate' : 'conflict';
}

/** The rate may have changed since the first delivery, so only the data of the event counts. */
function hasSameEventData(a: NewBetEvent, b: NewBetEvent): boolean {
  return (
    (a.currency ?? null) === (b.currency ?? null) &&
    (a.stake ?? null) === (b.stake ?? null) &&
    (a.winAmount ?? null) === (b.winAmount ?? null) &&
    a.settledAt?.getTime() === b.settledAt?.getTime()
  );
}

function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

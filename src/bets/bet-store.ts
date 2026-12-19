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
import { BetEventsMetrics } from './bet-events.metrics.js';
import { Bet } from './bet.entity.js';

export interface SettledInUsd {
  usdRateE8: bigint;
  pointsHundredths: bigint;
  netWinUsdCents: bigint;
}

type NewBet = Partial<Bet> & Pick<Bet, 'betId' | 'betAction' | 'playerId'>;

type Comparison = 'new' | 'duplicate' | 'conflict';

type ConflictErrorType =
  'save_settled.data_conflict' | 'save_rollback.data_conflict';

/**
 * Saves events, those that come at the same time in one batch. Every statement commits by itself,
 * there is no transaction here. An event that is already saved changes nothing, so a message may
 * be delivered any number of times. See DECISIONS.md, 23.
 */
@Injectable()
export class BetStore {
  private readonly batches = new BatchCollector((bets: NewBet[]) =>
    this.saveBatch(bets),
  );

  constructor(
    private readonly dataSource: DataSource,
    private readonly metrics: BetEventsMetrics,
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
    bet: NewBet,
    conflictErrorType: ConflictErrorType,
  ): Promise<void> {
    const result = await this.batches.add(bet);
    if (result instanceof Error) throw result;
    if (result === 'conflict') {
      throw new PermanentBetEventError(
        conflictErrorType,
        `bet ${bet.betId} is already saved with other data`,
      );
    }
  }

  /**
   * Returns a result per bet. One bet that the database refuses fails the whole statement, so the
   * batch is halved until that bet is alone and the others are saved.
   */
  private async saveBatch(bets: NewBet[]): Promise<(Comparison | Error)[]> {
    try {
      return await this.metrics.measureSaveBatch(bets.length, () =>
        this.compareAndInsert(bets),
      );
    } catch (error) {
      if (isTransientError(error)) throw error;
      if (bets.length === 1) return [error as Error];
      const middle = Math.ceil(bets.length / 2);
      return [
        ...(await this.saveBatch(bets.slice(0, middle))),
        ...(await this.saveBatch(bets.slice(middle))),
      ];
    }
  }

  private async compareAndInsert(bets: NewBet[]): Promise<Comparison[]> {
    const comparisons = await this.compareWithSaved(bets);
    const newBets = bets.filter((_, i) => comparisons[i] === 'new');
    if (newBets.length === 0) return comparisons;
    if ((await this.insert(newBets)) === newBets.length) return comparisons;
    // Another batch has saved some of these events in between.
    return this.compareWithSaved(bets);
  }

  /** Compares every bet with the saved ones and with those before it in the batch. */
  private async compareWithSaved(bets: NewBet[]): Promise<Comparison[]> {
    const saved = await this.dataSource.manager.findBy(Bet, {
      betId: In([...new Set(bets.map(({ betId }) => betId))]),
    });
    const known = new Map<string, NewBet[]>();
    const remember = (bet: NewBet) => {
      known.set(bet.betId, [...(known.get(bet.betId) ?? []), bet]);
    };
    saved.forEach(remember);
    return bets.map((bet) => {
      const comparison = compare(bet, known.get(bet.betId) ?? []);
      if (comparison === 'new') remember(bet);
      return comparison;
    });
  }

  /** Returns how many bets were not saved yet. */
  private async insert(bets: NewBet[]): Promise<number> {
    // Batches that run at the same time lock rows in the same order, so there is no deadlock.
    const playerIds = [...new Set(bets.map(({ playerId }) => playerId))].sort();
    const sortedBets = bets.toSorted(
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
    const result = await this.dataSource
      .createQueryBuilder()
      .insert()
      .into(Bet)
      .values(sortedBets)
      .orIgnore()
      .returning('bet_id')
      .execute();
    return (result.raw as unknown[]).length;
  }
}

/** Compares a bet with the known events of the same bet_id. */
function compare(bet: NewBet, known: NewBet[]): Comparison {
  if (known.some((row) => row.playerId !== bet.playerId)) return 'conflict';
  const sameAction = known.find((row) => row.betAction === bet.betAction);
  if (!sameAction) return 'new';
  return hasSameEventData(sameAction, bet) ? 'duplicate' : 'conflict';
}

/** The rate may have changed since the first delivery, so only the data of the event counts. */
function hasSameEventData(a: NewBet, b: NewBet): boolean {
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

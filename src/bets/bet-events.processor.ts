import { Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import {
  CURRENCY_RATES,
  type CurrencyRates,
} from '../config/currency-rates.js';
import {
  betRollbackEventSchema,
  betSettledEventSchema,
  type BetSettledEvent,
} from '../messaging/bet-events.js';
import {
  type BetEventStep,
  BetEventStepError,
  PermanentBetEventError,
} from '../messaging/bet-event-errors.js';
import { BET_ROLLBACK, BET_SETTLED } from '../messaging/topology.js';
import { PlayerStatsPublisher } from '../players/player-stats.publisher.js';
import { BetEventsMetrics } from './bet-events.metrics.js';
import type { BetAction } from './bet-event.entity.js';
import { BetEventStore, type SettledInUsd } from './bet-event-store.js';
import { toUsdCents } from './usd-cents.js';

/**
 * Takes a message apart, saves the event and asks to add it to the totals of the player. Runs
 * again from the start on a retry, so the request may be repeated, also for an event that was
 * saved before. Every failure says at which step it happened.
 */
@Injectable()
export class BetEventsProcessor {
  constructor(
    @Inject(CURRENCY_RATES) private readonly rates: CurrencyRates,
    private readonly store: BetEventStore,
    private readonly statsPublisher: PlayerStatsPublisher,
    private readonly metrics: BetEventsMetrics,
  ) {}

  async process(routingKey: string, body: Buffer): Promise<void> {
    if (routingKey === BET_SETTLED) return this.processSettled(body);
    if (routingKey === BET_ROLLBACK) return this.processRollback(body);
    throw new PermanentBetEventError(
      'parse_event.unknown_routing_key',
      `unknown routing key ${routingKey}`,
    );
  }

  private async processSettled(body: Buffer): Promise<void> {
    const event = await this.runStep('parse_event', () =>
      parseBody(betSettledEventSchema, body),
    );
    const usd = await this.runStep('convert_to_usd', () =>
      this.convertToUsd(event),
    );
    await this.runStep('save_settled', () =>
      this.store.saveSettled(event, usd),
    );
    await this.publishStatsMessage(event.betId, 'settled');
  }

  private async processRollback(body: Buffer): Promise<void> {
    const event = await this.runStep('parse_event', () =>
      parseBody(betRollbackEventSchema, body),
    );
    await this.runStep('save_rollback', () => this.store.saveRollback(event));
    await this.publishStatsMessage(event.betId, 'rollback');
  }

  private publishStatsMessage(
    betId: string,
    betAction: BetAction,
  ): Promise<void> {
    return this.runStep('publish_stats_message', () =>
      this.statsPublisher.publish({ bet_id: betId, bet_action: betAction }),
    );
  }

  /** Measures a step and names it in the error when it fails. */
  private async runStep<T>(
    step: BetEventStep,
    run: () => T | Promise<T>,
  ): Promise<T> {
    try {
      return await this.metrics.measureStep(step, run);
    } catch (error) {
      if (error instanceof PermanentBetEventError) throw error;
      throw new BetEventStepError(step, error);
    }
  }

  private convertToUsd(event: BetSettledEvent): SettledInUsd {
    const rate = this.rates.get(event.currency);
    if (!rate) {
      throw new PermanentBetEventError(
        'convert_to_usd.unknown_currency',
        `no rate for currency ${event.currency}`,
      );
    }
    const stake = BigInt(event.stake);
    const winAmount = BigInt(event.winAmount);
    return {
      usdRateE8: rate.usdRateE8,
      // 1 USD is 1 point, so a US cent is a hundredth of a point.
      pointsHundredths: toUsdCents(winAmount, rate),
      netWinUsdCents: toUsdCents(winAmount - stake, rate),
    };
  }
}

function parseBody<T>(schema: z.ZodType<T>, body: Buffer): T {
  let json: unknown;
  try {
    json = JSON.parse(body.toString('utf8'));
  } catch (error) {
    throw new PermanentBetEventError(
      'parse_event.invalid_body',
      `not JSON: ${(error as Error).message}`,
    );
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    throw new PermanentBetEventError(
      'parse_event.invalid_body',
      z.prettifyError(result.error),
    );
  }
  return result.data;
}

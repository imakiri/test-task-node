import { Injectable } from '@nestjs/common';
import { Counter, Histogram, Registry } from 'prom-client';
import {
  BET_EVENT_STEPS,
  ERROR_TYPES,
  type BetEventStep,
  type ErrorType,
} from '../messaging/bet-event-errors.js';
import { BET_ROLLBACK, BET_SETTLED } from '../messaging/topology.js';
import { BATCH_SIZE_BUCKETS, DURATION_BUCKETS } from '../metrics/buckets.js';

const RETRY_REASONS = ['transient', 'unexpected'] as const;
export type RetryReason = (typeof RETRY_REASONS)[number];

/** What happens to the messages of the bet events queue. */
@Injectable()
export class BetEventsMetrics {
  private readonly duration: Histogram<'event' | 'result'>;
  private readonly stepDuration: Histogram<'step'>;
  private readonly saveBatchDuration: Histogram;
  private readonly saveBatchSize: Histogram;
  private readonly retries: Counter<'step' | 'reason'>;
  private readonly deadLetters: Counter<'error_type'>;

  constructor(registry: Registry) {
    const registers = [registry];
    this.duration = new Histogram({
      name: 'tournament_bet_event_duration_seconds',
      help: 'Time of one attempt to handle a bet event, without the pause before a retry',
      labelNames: ['event', 'result'],
      buckets: DURATION_BUCKETS,
      registers,
    });
    this.stepDuration = new Histogram({
      name: 'tournament_bet_event_step_duration_seconds',
      help: 'Time of one step of handling a bet event, failed steps and the wait for a batch included',
      labelNames: ['step'],
      buckets: DURATION_BUCKETS,
      registers,
    });
    this.saveBatchDuration = new Histogram({
      name: 'tournament_bet_save_batch_duration_seconds',
      help: 'Time of one attempt to save a batch of bet events, failed attempts included',
      buckets: DURATION_BUCKETS,
      registers,
    });
    this.saveBatchSize = new Histogram({
      name: 'tournament_bet_save_batch_size',
      help: 'Bet events in a batch, repeats included',
      buckets: BATCH_SIZE_BUCKETS,
      registers,
    });
    this.retries = new Counter({
      name: 'tournament_bet_event_retries_total',
      help: 'Bet events returned to the queue after a failed attempt',
      labelNames: ['step', 'reason'],
      registers,
    });
    this.deadLetters = new Counter({
      name: 'tournament_bet_event_dead_letters_total',
      help: 'Bet events the worker has moved to the dead letter queue',
      labelNames: ['error_type'],
      registers,
    });

    // Prometheus sees the first increase of a counter only if it has been 0 before.
    for (const error_type of ERROR_TYPES)
      this.deadLetters.inc({ error_type }, 0);
    for (const step of BET_EVENT_STEPS) {
      this.stepDuration.zero({ step });
      for (const reason of RETRY_REASONS) this.retries.inc({ step, reason }, 0);
    }
    for (const event of [BET_SETTLED, BET_ROLLBACK]) {
      for (const result of ['ok', 'error'])
        this.duration.zero({ event, result });
    }
  }

  /** Runs one attempt to handle an event and measures it. */
  async measure(
    routingKey: string,
    attempt: () => Promise<void>,
  ): Promise<void> {
    const event =
      routingKey === BET_SETTLED || routingKey === BET_ROLLBACK
        ? routingKey
        : 'unknown';
    const stop = this.duration.startTimer({ event });
    try {
      await attempt();
    } catch (error) {
      stop({ result: 'error' });
      throw error;
    }
    stop({ result: 'ok' });
  }

  async measureStep<T>(
    step: BetEventStep,
    run: () => T | Promise<T>,
  ): Promise<T> {
    const stop = this.stepDuration.startTimer({ step });
    try {
      return await run();
    } finally {
      stop();
    }
  }

  async measureSaveBatch<T>(size: number, save: () => Promise<T>): Promise<T> {
    this.saveBatchSize.observe(size);
    const stop = this.saveBatchDuration.startTimer();
    try {
      return await save();
    } finally {
      stop();
    }
  }

  countRetry(step: BetEventStep | 'unknown', reason: RetryReason): void {
    this.retries.inc({ step, reason });
  }

  countDeadLetter(errorType: ErrorType): void {
    this.deadLetters.inc({ error_type: errorType });
  }
}

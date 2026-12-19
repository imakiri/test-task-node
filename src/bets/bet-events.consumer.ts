import { AmqpConnection } from '@golevelup/nestjs-rabbitmq';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { Channel, ConsumeMessage } from 'amqplib';
import {
  BetEventStepError,
  type ErrorType,
  PermanentBetEventError,
} from '../messaging/bet-event-errors.js';
import {
  ERROR_MESSAGE_HEADER,
  ERROR_TYPE_HEADER,
  PUBLISH_TIMEOUT_MS,
  republishOptions,
} from '../messaging/publish-options.js';
import { readCounterHeader, RetryPause } from '../messaging/retry-pause.js';
import {
  BET_EVENTS_DEAD_LETTER_EXCHANGE,
  DELIVERY_LIMIT,
  BET_EVENTS_QUEUE,
  BET_EVENTS_QUEUE_OPTIONS,
} from '../messaging/topology.js';
import { isTransientError } from '../messaging/transient-error.js';
import { BetEventsMetrics } from './bet-events.metrics.js';
import { BetEventsProcessor } from './bet-events.processor.js';

const ERROR_MESSAGE_MAX_LENGTH = 1_000;

/**
 * Feeds the queue to the processor and decides what happens to a message that fails, see
 * DECISIONS.md: 6, 14, 20. The library acknowledges a message once the processor is done.
 */
@Injectable()
export class BetEventsConsumer implements OnApplicationBootstrap {
  private readonly logger = new Logger(BetEventsConsumer.name);

  constructor(
    private readonly connection: AmqpConnection,
    private readonly processor: BetEventsProcessor,
    private readonly retryPause: RetryPause,
    private readonly metrics: BetEventsMetrics,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.connection.createSubscriber(
      async (_parsed: unknown, message?: ConsumeMessage) => {
        if (!message) throw new Error('the library passed no message');
        const { routingKey } = message.fields;
        await this.metrics.measure(routingKey, () =>
          this.processor.process(routingKey, message.content),
        );
      },
      {
        queue: BET_EVENTS_QUEUE,
        queueOptions: BET_EVENTS_QUEUE_OPTIONS,
        // The processor parses the body itself to tell a bad body from other errors.
        deserializer: () => undefined,
        errorHandler: (channel, message, error: unknown) =>
          this.handleFailure(channel, message as ConsumeMessage, error),
      },
      BetEventsConsumer.name,
    );
  }

  private async handleFailure(
    channel: Channel,
    message: ConsumeMessage,
    error: unknown,
  ): Promise<void> {
    if (error instanceof PermanentBetEventError) {
      return this.deadLetter(channel, message, error.errorType, error.message);
    }

    // On shutdown the database may be closed already, so the error says nothing about the message.
    const isTransient =
      this.retryPause.isShuttingDown ||
      !(error instanceof BetEventStepError) ||
      isTransientError(error.cause);
    if (
      !isTransient &&
      readCounterHeader(message, 'x-delivery-count') >= DELIVERY_LIMIT
    ) {
      return this.deadLetter(
        channel,
        message,
        `${error.step}.unexpected`,
        error.message,
      );
    }

    this.metrics.countRetry(
      error instanceof BetEventStepError ? error.step : 'unknown',
      isTransient ? 'transient' : 'unexpected',
    );
    await this.retryPause.wait(message);
    // Only reject counts towards the delivery limit of the broker, nack does not.
    if (isTransient || this.retryPause.isShuttingDown) {
      channel.nack(message, false, true);
    } else {
      channel.reject(message, true);
    }
  }

  /** The broker cannot add a header when it moves a message itself, so the worker publishes it. */
  private async deadLetter(
    channel: Channel,
    message: ConsumeMessage,
    errorType: ErrorType,
    errorMessage: string,
  ): Promise<void> {
    const options = {
      ...republishOptions(message, {
        [ERROR_TYPE_HEADER]: errorType,
        [ERROR_MESSAGE_HEADER]: errorMessage.slice(0, ERROR_MESSAGE_MAX_LENGTH),
      }),
      timeout: PUBLISH_TIMEOUT_MS,
    };
    try {
      // Resolves when the broker has confirmed the message.
      await this.connection.publish(
        BET_EVENTS_DEAD_LETTER_EXCHANGE,
        message.fields.routingKey,
        message.content,
        options,
      );
    } catch (error) {
      this.logger.error(`Cannot publish a dead letter: ${String(error)}`);
      await this.retryPause.wait(message);
      channel.nack(message, false, true);
      return;
    }
    channel.ack(message);
    this.metrics.countDeadLetter(errorType);
    this.logger.warn(`Moved a message to the dead letter queue: ${errorType}`);
  }
}

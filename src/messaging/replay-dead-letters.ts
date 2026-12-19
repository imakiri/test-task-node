import type { ConfirmChannel, GetMessage, Message } from 'amqplib';
import type { ErrorType } from './bet-event-errors.js';
import { ERROR_TYPE_HEADER, republishOptions } from './publish-options.js';
import {
  BET_EVENTS_REPLAY_EXCHANGE,
  BET_EVENTS_DEAD_LETTER_QUEUE,
} from './topology.js';

/**
 * Returns the dead letters of one error type to the main queue. The rest stay in the
 * dead letter queue. Goes through the messages that were there at the start, so a message that fails again
 * is not picked up twice.
 */
export async function replayDeadLetters(
  channel: ConfirmChannel,
  errorType: ErrorType,
): Promise<{ replayed: number; unroutable: number; left: number }> {
  const { messageCount } = await channel.checkQueue(
    BET_EVENTS_DEAD_LETTER_QUEUE,
  );
  // Held without ack until the end, otherwise the queue would hand them out again.
  const left: GetMessage[] = [];
  let replayed = 0;
  let unroutable = 0;

  // The broker sends a message that no queue accepts back before it confirms the publish.
  let returned: Message | undefined;
  const onReturn = (message: Message): void => void (returned = message);
  channel.on('return', onReturn);

  try {
    for (let i = 0; i < messageCount; i++) {
      const message = await channel.get(BET_EVENTS_DEAD_LETTER_QUEUE);
      if (!message) break;
      if (message.properties.headers?.[ERROR_TYPE_HEADER] !== errorType) {
        left.push(message);
        continue;
      }

      returned = undefined;
      channel.publish(
        BET_EVENTS_REPLAY_EXCHANGE,
        message.fields.routingKey,
        message.content,
        { ...republishOptions(message), mandatory: true },
      );
      await channel.waitForConfirms();
      if (returned) {
        unroutable++;
        left.push(message);
      } else {
        channel.ack(message);
        replayed++;
      }
    }
  } finally {
    channel.off('return', onReturn);
    for (const message of left) channel.nack(message, false, true);
  }
  return { replayed, unroutable, left: left.length };
}

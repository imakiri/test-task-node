import type { Message, Options } from 'amqplib';

/** After it a publish that the broker has not confirmed counts as failed. */
export const PUBLISH_TIMEOUT_MS = 10_000;

export const ERROR_TYPE_HEADER = 'error_type';
export const ERROR_MESSAGE_HEADER = 'error_message';

/**
 * Options to publish a received message again with its own properties. Headers of the previous
 * failure and those of the broker (x-delivery-count and others) are left out.
 */
export function republishOptions(
  { properties }: Message,
  headers: Record<string, string> = {},
): Options.Publish {
  const ownHeaders = Object.entries(properties.headers ?? {}).filter(
    ([name]) =>
      !name.startsWith('x-') &&
      name !== ERROR_TYPE_HEADER &&
      name !== ERROR_MESSAGE_HEADER,
  );
  return {
    contentType: properties.contentType,
    contentEncoding: properties.contentEncoding,
    correlationId: properties.correlationId,
    messageId: properties.messageId,
    timestamp: properties.timestamp,
    type: properties.type,
    appId: properties.appId,
    persistent: true,
    headers: { ...Object.fromEntries(ownHeaders), ...headers },
  };
}

/**
 * Places in the code where processing of an event can fail, see DECISIONS.md, 20.
 * A message in the dead letter queue carries one of them in the error_type header, and
 * `npm run replay` selects messages by it. So a value that has been in use is never renamed.
 */
export const ERROR_TYPES = [
  'parse_event.unknown_routing_key',
  'parse_event.invalid_body',
  'parse_event.unexpected',
  'convert_to_usd.unknown_currency',
  'convert_to_usd.unexpected',
  'save_settled.data_conflict',
  'save_settled.unexpected',
  'save_rollback.data_conflict',
  'save_rollback.unexpected',
  'publish_stats_message.unexpected',
] as const;

export type ErrorType = (typeof ERROR_TYPES)[number];

type StepOf<T> = T extends `${infer Step}.unexpected` ? Step : never;
export type BetEventStep = StepOf<ErrorType>;

export const BET_EVENT_STEPS = ERROR_TYPES.filter((type) =>
  type.endsWith('.unexpected'),
).map((type) => type.split('.')[0] as BetEventStep);

/** A retry will not help: the message goes to the dead letter queue at once. */
export class PermanentBetEventError extends Error {
  constructor(
    readonly errorType: Exclude<ErrorType, `${BetEventStep}.unexpected`>,
    message: string,
  ) {
    super(message);
    this.name = PermanentBetEventError.name;
  }
}

/** Any other failure of a step. Whether to retry it without a limit depends on the cause. */
export class BetEventStepError extends Error {
  constructor(
    readonly step: BetEventStep,
    cause: unknown,
  ) {
    super(
      `${step}: ${cause instanceof Error ? cause.message : String(cause)}`,
      {
        cause,
      },
    );
    this.name = BetEventStepError.name;
  }
}

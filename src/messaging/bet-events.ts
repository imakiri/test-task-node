import { z } from 'zod';

/**
 * Message bodies of the bet_events exchange. The event type is the routing key.
 * Field names are those of the task, in camelCase. In the database and in the API the same data
 * is in snake_case. The formats are assumptions, see DECISIONS.md: 3, 9, 18, 19.
 */

const id = z
  .string()
  .min(1)
  .max(255)
  .refine((value) => !value.includes('\0'), 'PostgreSQL cannot store \\0');

/** Integer in minor units of the currency by ISO 4217: 12.50 EUR is 1250. */
const minorUnits = z.int().nonnegative();

export const betSettledEventSchema = z.object({
  betId: id,
  playerId: id,
  /** Numeric code by ISO 4217: 840 is USD, 417 is KGS. */
  currency: z.int().min(1).max(999),
  stake: minorUnits,
  winAmount: minorUnits,
  /** ISO 8601 with a time zone. */
  settledAt: z.iso.datetime({ offset: true }),
});

export const betRollbackEventSchema = z.object({
  betId: id,
  playerId: id,
});

export type BetSettledEvent = z.infer<typeof betSettledEventSchema>;
export type BetRollbackEvent = z.infer<typeof betRollbackEventSchema>;

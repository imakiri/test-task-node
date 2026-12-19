import type { DataSource } from 'typeorm';
import {
  type CurrencyRates,
  USD_RATE_DECIMAL_PLACES,
} from '../config/currency-rates.js';

export interface TotalsCheckResult {
  /** Number of violations by invariant. All must be 0 at any moment, also under load. */
  violations: Record<string, number>;
  /** Saved events that wait in the queue. 0 when the worker has nothing left to do. */
  notCountedYet: number;
}

/**
 * Recalculates everything that is derived from the events in bets and compares it with what is
 * stored. Reads whole tables in one snapshot and changes nothing.
 */
export async function checkTotals(
  dataSource: DataSource,
  rates: CurrencyRates,
): Promise<TotalsCheckResult> {
  return dataSource.transaction('REPEATABLE READ', async (manager) => {
    await manager.query('SET TRANSACTION READ ONLY');
    const count = async (from: string, parameters?: unknown[]) => {
      const rows = await manager.query<{ count: number }[]>(
        `SELECT count(*)::float8 AS count ${from}`,
        parameters,
      );
      return rows[0].count;
    };
    const currencies = [...rates];
    return {
      violations: {
        'totals differ from the counted bets': await count(DIFFERENT_TOTALS),
        'points or net win differ from the amounts at the saved rate':
          await count(DIFFERENT_AMOUNTS, [
            currencies.map(([currency]) => currency),
            currencies.map(
              ([, rate]) => rate.minorUnitDigits + USD_RATE_DECIMAL_PLACES,
            ),
          ]),
        'rollback has another player than its bet':
          await count(DIFFERENT_PLAYERS),
      },
      notCountedYet: await count(NOT_COUNTED),
    };
  });
}

const DIFFERENT_TOTALS = `
  FROM (
    SELECT player_id,
           count(*) FILTER (WHERE bet_action = 'settled') AS accepted,
           count(*) FILTER (WHERE bet_action = 'rollback') AS cancelled,
           coalesce(sum(points_hundredths) FILTER (WHERE NOT is_cancelled), 0) AS points,
           coalesce(sum(net_win_usd_cents) FILTER (WHERE NOT is_cancelled), 0) AS net_win
    FROM (
      SELECT bets.*, bool_or(bet_action = 'rollback') OVER (PARTITION BY bet_id) AS is_cancelled
      FROM bets
      JOIN bets_counted USING (bet_id, bet_action)
    ) counted
    GROUP BY player_id
  ) expected
  FULL JOIN player_stats USING (player_id)
  WHERE (accepted, cancelled, points, net_win) IS DISTINCT FROM
        (accepted_bets_count, cancelled_bets_count, points_hundredths::numeric, net_win_usd_cents::numeric)`;

/** div() drops the part below a cent, as the worker does. */
const DIFFERENT_AMOUNTS = `
  FROM bets
  JOIN unnest($1::int[], $2::int[]) AS currencies (currency, digits) USING (currency)
  WHERE points_hundredths <> div(win_amount::numeric * usd_rate_e8 * 100, 10::numeric ^ digits)
     OR net_win_usd_cents <> div((win_amount - stake)::numeric * usd_rate_e8 * 100, 10::numeric ^ digits)`;

const DIFFERENT_PLAYERS = `
  FROM bets settled
  JOIN bets cancelled USING (bet_id)
  WHERE settled.bet_action = 'settled' AND cancelled.bet_action = 'rollback'
    AND settled.player_id <> cancelled.player_id`;

const NOT_COUNTED = `
  FROM bets
  LEFT JOIN bets_counted USING (bet_id, bet_action)
  WHERE bets_counted.bet_id IS NULL`;

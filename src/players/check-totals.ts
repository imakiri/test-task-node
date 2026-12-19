import type { DataSource } from 'typeorm';
import {
  type CurrencyRates,
  USD_RATE_DECIMAL_PLACES,
} from '../config/currency-rates.js';

/**
 * Recalculates everything that is derived from the events in bets and compares it with what is
 * stored. Returns the number of violations by invariant: all must be 0 at any moment, also under
 * load. Reads whole tables in one snapshot and changes nothing.
 */
export async function checkTotals(
  dataSource: DataSource,
  rates: CurrencyRates,
): Promise<Record<string, number>> {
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
      'totals differ from the saved bets': await count(DIFFERENT_TOTALS),
      'points or net win differ from the amounts at the saved rate':
        await count(DIFFERENT_AMOUNTS, [
          currencies.map(([currency]) => currency),
          currencies.map(
            ([, rate]) => rate.minorUnitDigits + USD_RATE_DECIMAL_PLACES,
          ),
        ]),
      'rollback has another player than its bet':
        await count(DIFFERENT_PLAYERS),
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
    ) saved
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

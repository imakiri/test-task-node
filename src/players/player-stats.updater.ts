import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { PlayerStatsMessage } from './player-stats.publisher.js';

/**
 * Any number that no other advisory lock in this database uses. Not LOCK TABLE: that one keeps
 * autovacuum away from player_stats, see DECISIONS.md, 27. The comments on the tables name this
 * number, change them in a migration together with it.
 */
const PLAYER_STATS_LOCK_KEY = 1;

/**
 * Adds a batch of saved events to the totals of their players. An event is added once, however
 * many times it is asked for, and the order of events does not matter. See DECISIONS.md, 2.
 */
@Injectable()
export class PlayerStatsUpdater {
  constructor(private readonly dataSource: DataSource) {}

  /** Returns the lag of every event it has added: seconds since the event was saved. */
  async addToTotals(events: PlayerStatsMessage[]): Promise<number[]> {
    return this.dataSource.transaction(async (manager) => {
      // Makes batches of all workers go one by one. Does not block reads, so the API goes on.
      await manager.query('SELECT pg_advisory_xact_lock($1)', [
        PLAYER_STATS_LOCK_KEY,
      ]);

      // Skips the events counted before and repeats within the batch.
      const newEvents = await manager.query<PlayerStatsMessage[]>(
        `INSERT INTO bets_counted (bet_id, bet_action)
         SELECT * FROM unnest($1::text[], $2::text[])
         ON CONFLICT DO NOTHING
         RETURNING bet_id, bet_action`,
        toColumns(events),
      );
      if (newEvents.length === 0) return [];

      // Not an upsert of the changes: a negative one would break the CHECK on points before
      // PostgreSQL looks for the existing row.
      await manager.query(
        `INSERT INTO player_stats (player_id)
         SELECT DISTINCT player_id
         FROM bets
         JOIN unnest($1::text[], $2::text[]) AS new_events (bet_id, bet_action)
           USING (bet_id, bet_action)
         ON CONFLICT DO NOTHING`,
        toColumns(newEvents),
      );
      await manager.query(ADD_NEW_EVENTS, toColumns(newEvents));

      const rows = await manager.query<{ lag: number }[]>(
        `SELECT extract(epoch FROM clock_timestamp() - received_at)::float8 AS lag
         FROM bets
         JOIN unnest($1::text[], $2::text[]) AS new_events (bet_id, bet_action)
           USING (bet_id, bet_action)`,
        toColumns(newEvents),
      );
      return rows.map(({ lag }) => lag);
    });
  }
}

/**
 * A cancelled bet is subtracted in the batch after which both its events are counted. There is one
 * such batch whatever the order of the events, so the bet is subtracted exactly once.
 * A rollback brings no points of its own, its amounts are NULL.
 */
const ADD_NEW_EVENTS = `
  WITH new_events AS (
    SELECT * FROM unnest($1::text[], $2::text[]) AS new_events (bet_id, bet_action)
  ),
  changes AS (
    SELECT player_id, bet_action,
           coalesce(points_hundredths, 0) AS points_hundredths,
           coalesce(net_win_usd_cents, 0) AS net_win_usd_cents
    FROM bets
    JOIN new_events USING (bet_id, bet_action)
    UNION ALL
    SELECT player_id, 'subtract_cancelled', -settled.points_hundredths, -settled.net_win_usd_cents
    FROM bets settled
    JOIN bets cancelled USING (bet_id, player_id)
    WHERE settled.bet_action = 'settled' AND cancelled.bet_action = 'rollback'
      AND bet_id IN (SELECT new_events.bet_id FROM new_events)
      AND (SELECT count(*) FROM bets_counted WHERE bets_counted.bet_id = settled.bet_id) = 2
  ),
  player_changes AS (
    SELECT player_id,
           count(*) FILTER (WHERE bet_action = 'settled') AS accepted,
           count(*) FILTER (WHERE bet_action = 'rollback') AS cancelled,
           sum(points_hundredths) AS points_hundredths,
           sum(net_win_usd_cents) AS net_win_usd_cents
    FROM changes
    GROUP BY player_id
  )
  UPDATE player_stats
  SET -- now() is the start of the transaction, which may have waited for the lock.
      updated_at = clock_timestamp(),
      accepted_bets_count = accepted_bets_count + player_changes.accepted,
      cancelled_bets_count = cancelled_bets_count + player_changes.cancelled,
      points_hundredths = player_stats.points_hundredths + player_changes.points_hundredths,
      net_win_usd_cents = player_stats.net_win_usd_cents + player_changes.net_win_usd_cents
  FROM player_changes
  WHERE player_stats.player_id = player_changes.player_id`;

/** One array per column: the form unnest() takes. */
function toColumns(events: PlayerStatsMessage[]): [string[], string[]] {
  return [
    events.map(({ bet_id }) => bet_id),
    events.map(({ bet_action }) => bet_action),
  ];
}

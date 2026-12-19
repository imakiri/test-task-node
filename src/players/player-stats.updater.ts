import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { BetAction } from '../bets/bet-event.entity.js';

/** Key of a row in bets. */
export interface SavedEvent {
  bet_id: string;
  bet_action: BetAction;
}

/** Keeps the totals of players in step with bets, in the transaction that saves the events. */
@Injectable()
export class PlayerStatsUpdater {
  /**
   * Goes before saving. Batches with common players go one by one, so a batch sees the other event
   * of a bet if it is saved. All lock in the same order, so there is no deadlock.
   */
  async lockPlayers(
    manager: EntityManager,
    playerIds: string[],
  ): Promise<void> {
    // Not FOR UPDATE: it would wait for the foreign key checks of other batches.
    await manager.query(
      `SELECT FROM players WHERE player_id = ANY($1::text[])
       ORDER BY player_id FOR NO KEY UPDATE`,
      [playerIds],
    );
  }

  /** Goes after saving. Takes only the events that this transaction has saved. */
  async addToTotals(
    manager: EntityManager,
    newEvents: SavedEvent[],
  ): Promise<void> {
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
  }
}

/**
 * A cancelled bet is subtracted in the batch after which both its events are counted. There is one
 * such batch whatever the order of the events, so the bet is subtracted exactly once.
 * A rollback brings no points of its own, its amounts are NULL.
 *
 * The events of a cancelled bet are joined on whole primary keys. With a condition on a part of the
 * key a new database, which has no statistics yet, overestimates the cost so much that it compiles
 * the query with JIT for every batch. See DECISIONS.md, 28.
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
    SELECT settled.player_id, 'subtract_cancelled', -settled.points_hundredths, -settled.net_win_usd_cents
    FROM (SELECT DISTINCT bet_id FROM new_events) changed_bets
    JOIN bets settled
      ON settled.bet_id = changed_bets.bet_id AND settled.bet_action = 'settled'
    JOIN bets cancelled
      ON cancelled.bet_id = changed_bets.bet_id AND cancelled.bet_action = 'rollback'
     AND cancelled.player_id = settled.player_id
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
function toColumns(events: SavedEvent[]): [string[], string[]] {
  return [
    events.map(({ bet_id }) => bet_id),
    events.map(({ bet_action }) => bet_action),
  ];
}

import type { MigrationInterface, QueryRunner } from 'typeorm';

/** An event is saved and counted in one transaction now, so every row in bets is counted. */
export class DropBetsCounted1797670800000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    const [{ left }] = (await queryRunner.query(
      'SELECT (SELECT count(*) FROM bets) - (SELECT count(*) FROM bets_counted) AS left',
    )) as { left: string }[];
    if (left !== '0') {
      throw new Error(
        `${left} events are not counted yet, let the old worker finish first`,
      );
    }
    await queryRunner.query('DROP TABLE bets_counted');
    await queryRunner.query(
      `COMMENT ON TABLE player_stats IS 'Totals of players. Changed only in the transaction that saves the events in bets. Locks: that transaction first locks the rows of its players in players, in the order of player_id. Reads need no lock.'`,
    );
    await queryRunner.query(
      `COMMENT ON TABLE bets IS 'Append-only, one row per bet event. Saved in one transaction with the change of player_stats, so every row is counted there. Locks: the transaction first locks the players, see players. The primary key lets only one copy of an event in.'`,
    );
    await queryRunner.query(
      `COMMENT ON TABLE players IS 'Locks: a batch inserts its players with ON CONFLICT DO NOTHING in the order of player_id. The transaction that saves events then locks the rows of their players FOR NO KEY UPDATE in the same order, before it writes to bets and player_stats. The same order keeps batches from deadlocks.'`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE bets_counted (
        bet_id     text NOT NULL,
        bet_action text NOT NULL,
        CONSTRAINT bets_counted_pkey PRIMARY KEY (bet_id, bet_action),
        CONSTRAINT bets_counted_bet_fkey FOREIGN KEY (bet_id, bet_action) REFERENCES bets (bet_id, bet_action)
      )
    `);
    await queryRunner.query(
      'INSERT INTO bets_counted SELECT bet_id, bet_action FROM bets',
    );
    await queryRunner.query(
      `COMMENT ON TABLE bets_counted IS 'Events already added to player_stats. Locks: written only in the transaction that updates player_stats and holds pg_advisory_xact_lock(1).'`,
    );
    await queryRunner.query(
      `COMMENT ON TABLE player_stats IS 'Totals of players. Locks: every transaction that changes this table must first take pg_advisory_xact_lock(1), so changes go one by one. The database does not enforce it. Not LOCK TABLE: it would keep autovacuum away. Reads need no lock.'`,
    );
    await queryRunner.query(
      `COMMENT ON TABLE bets IS 'Append-only, one row per bet event. Locks: none taken explicitly. The primary key lets only one copy of an event in; batches insert with ON CONFLICT DO NOTHING in the order of the key, so they do not deadlock.'`,
    );
    await queryRunner.query(
      `COMMENT ON TABLE players IS 'Locks: none taken explicitly. Batches insert with ON CONFLICT DO NOTHING in the order of player_id, so they do not deadlock.'`,
    );
  }
}

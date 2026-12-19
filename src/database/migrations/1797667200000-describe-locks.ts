import type { MigrationInterface, QueryRunner } from 'typeorm';

export class DescribeLocks1797667200000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `COMMENT ON TABLE players IS 'Locks: none taken explicitly. Batches insert with ON CONFLICT DO NOTHING in the order of player_id, so they do not deadlock.'`,
    );
    await queryRunner.query(
      `COMMENT ON TABLE bets IS 'Append-only, one row per bet event. Locks: none taken explicitly. The primary key lets only one copy of an event in; batches insert with ON CONFLICT DO NOTHING in the order of the key, so they do not deadlock.'`,
    );
    await queryRunner.query(
      `COMMENT ON TABLE bets_counted IS 'Events already added to player_stats. Locks: written only in the transaction that updates player_stats and holds pg_advisory_xact_lock(1).'`,
    );
    await queryRunner.query(
      `COMMENT ON TABLE player_stats IS 'Totals of players. Locks: every transaction that changes this table must first take pg_advisory_xact_lock(1), so changes go one by one. The database does not enforce it. Not LOCK TABLE: it would keep autovacuum away. Reads need no lock.'`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('COMMENT ON TABLE players IS NULL');
    await queryRunner.query('COMMENT ON TABLE bets IS NULL');
    await queryRunner.query('COMMENT ON TABLE bets_counted IS NULL');
    await queryRunner.query('COMMENT ON TABLE player_stats IS NULL');
  }
}

import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Nothing has written bets before this migration, so there is nothing to mark as counted. */
export class CountBetsSeparately1797660000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE bets ADD COLUMN is_counted boolean NOT NULL DEFAULT false',
    );
    await queryRunner.query(`
      CREATE INDEX bets_not_counted_player_id_idx ON bets (player_id) WHERE NOT is_counted
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE bets DROP COLUMN is_counted');
  }
}
